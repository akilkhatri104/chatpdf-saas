import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInThisContext } from "node:vm";
import { drizzle } from "drizzle-orm/neon-http";
import ts from "typescript";

const require = createRequire(import.meta.url);

// Load the actual route handlers with fixture services in place of live providers.
function loadSource(path, dependencies = {}, env = {}) {
    const filename = new URL(`../src/${path}`, import.meta.url);
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const load = runInThisContext(`(function (exports, require, process) {${outputText}\n})`, {
        filename: filename.pathname,
    });
    const exports = {};
    load(exports, name => dependencies[name] ?? require(name), { env });
    return exports;
}

const schema = loadSource("lib/db/schema.ts");
const chatAccess = loadSource("lib/chat-access.ts", { "@/lib/db/schema": schema });
const pdfUpload = loadSource("lib/pdf-upload.ts");
const owner = "user_fixture_owner";
const nonOwner = "user_fixture_other";
const chatId = 42;
const key = "uploads/existing.pdf";
const post = (body) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });

test("chat routes require the authenticated owner in their SQL before exposing data or calling providers", async () => {
    let userId = nonOwner;
    const operations = [];
    const client = {
        query: async (sql, params) => {
            if (sql.startsWith("insert")) {
                operations.push("save message");
                return { rows: [] };
            }
            assert.match(sql, /where \("chats"\."id" = \$1 and "chats"\."user_id" = \$2\)/);
            assert.deepEqual(params, [chatId, userId]);
            if (params[1] !== owner) return { rows: [] };
            if (sql.includes("left join")) return { rows: [[1, chatId, "Saved text", "2026-01-01 00:00:00", "user"]] };
            if (sql.startsWith('delete from "messages"')) return { rows: [] };
            return { rows: [[key]] };
        },
        transaction: async queries => Promise.all(queries),
    };
    const dependencies = {
        "@/lib/chat-access": chatAccess,
        "@/lib/db/schema": schema,
        "@/lib/db": { db: drizzle({ client }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId }) },
        "@/lib/context": { getContext: async (_, fileKey) => operations.push(`context ${fileKey}`) },
        "@ai-sdk/google": { google: () => "fixture-model" },
        ai: {
            convertToModelMessages: async () => [],
            streamText: () => ({ toUIMessageStreamResponse: () => new Response("Answer") }),
        },
        "@/lib/pinecone": { deletePineconeNameSpace: async fileKey => {
            operations.push(`delete vectors ${fileKey}`);
            return { success: true };
        } },
        "@/lib/s3-server": { deleteFromS3: async fileKey => {
            operations.push(`delete PDF ${fileKey}`);
            return { success: true };
        } },
    };
    const history = loadSource("app/api/get-messages/route.ts", dependencies).POST;
    const chat = loadSource("app/api/chat/route.ts", dependencies, { GOOGLE_GENERATIVE_AI_LLM_MODEL: "fixture" }).POST;
    const remove = loadSource("app/api/delete-chat/route.ts", dependencies).POST;
    const question = { chatId, messages: [{ role: "user", parts: [{ type: "text", text: "Question" }] }] };
    const cases = [[history, { chatId }], [chat, question], [remove, { chatId }]];

    for (const [route, body] of cases) {
        assert.equal((await route(post(body))).status, 404);
    }
    userId = null;
    for (const [route, body] of cases) {
        assert.equal((await route(post(body))).status, 401);
    }
    assert.deepEqual(operations, []);

    userId = owner;
    assert.equal((await (await history(post({ chatId }))).json()).messages[0].content, "Saved text");
    assert.equal((await chat(post(question))).status, 200);
    assert.equal((await remove(post({ chatId }))).status, 200);
    assert.deepEqual(operations, [`context ${key}`, "save message", `delete PDF ${key}`, `delete vectors ${key}`]);
});

test("S3 upload authorization signs only the issued PDF key, enforces size, and withholds the secret", async () => {
    const secret = "test-fixture-secret-that-must-stay-on-the-server";
    const aws = require("@aws-sdk/client-s3");
    function FixtureS3Client(config) {
        return new aws.S3Client({
            ...config,
            credentials: { accessKeyId: "test-fixture-access-key", secretAccessKey: secret },
        });
    }
    const s3 = loadSource("lib/s3-server.ts", {
        "server-only": {},
        "@aws-sdk/client-s3": { ...aws, S3Client: FixtureS3Client },
        "./pdf-upload": pdfUpload,
    }, { AWS_REGION: "us-east-1", AWS_BUCKET_NAME: "chatpdf-fixture" });

    let userId = null;
    const dependencies = {
        "@clerk/nextjs/server": { auth: async () => ({ userId }) },
        "@/lib/pdf-upload": pdfUpload,
        "@/lib/pdf-quota": {
            hasReachedPdfLimit: async () => false,
            reservePdfUpload: () => assert.fail("Rejected uploads must never reserve quota"),
        },
        "@/lib/s3-server": s3,
        "@/lib/db": {},
        "@/lib/db/schema": schema,
        "@/lib/pinecone": { loadS3IntoPinecone: () => assert.fail("Rejected uploads must never be indexed") },
    };
    const authorize = loadSource("app/api/uploads/route.ts", dependencies).POST;
    const createChat = loadSource("app/api/create-chat/route.ts", dependencies).POST;
    assert.equal((await authorize(post({ size: 500 }))).status, 401);
    userId = owner;
    assert.equal((await authorize(post({ size: pdfUpload.MAX_PDF_UPLOAD_BYTES + 1 }))).status, 400);

    const before = Date.now();
    const response = await authorize(post({ size: 500 }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(JSON.stringify(body).includes(secret), false);
    assert.equal(body.fields.key, body.fileKey);
    assert.equal(s3.isUserUploadKey(body.fileKey, owner), true);
    assert.equal(s3.isUserUploadKey(body.fileKey, nonOwner), false);
    const policy = JSON.parse(Buffer.from(body.fields.Policy, "base64").toString("utf8"));
    assert.ok(Date.parse(policy.expiration) >= before + 299_000);
    assert.ok(Date.parse(policy.expiration) <= Date.now() + 300_000);
    assert.ok(policy.conditions.some(condition => condition.key === body.fileKey));
    assert.ok(policy.conditions.some(condition => condition["Content-Type"] === pdfUpload.PDF_CONTENT_TYPE));
    assert.ok(policy.conditions.some(condition => Array.isArray(condition) &&
        condition.join(",") === `content-length-range,1,${pdfUpload.MAX_PDF_UPLOAD_BYTES}`));

    const upload = { fileKey: body.fileKey, fileName: "fixture.pdf" };
    userId = nonOwner;
    assert.equal((await createChat(post(upload))).status, 404);
    assert.equal((await createChat(post({ ...upload, fileKey: key }))).status, 404);
});
