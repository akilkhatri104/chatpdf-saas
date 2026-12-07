import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInThisContext } from "node:vm";
import { drizzle } from "drizzle-orm/neon-http";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const sharedDependencies = {};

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
    load(exports, name => dependencies[name] ?? sharedDependencies[name] ?? require(name), { env });
    return exports;
}

const schema = loadSource("lib/db/schema.ts");
const chatAccess = loadSource("lib/chat-access.ts", { "@/lib/db/schema": schema });
const pdfUpload = loadSource("lib/pdf-upload.ts");
const logging = loadSource("lib/logging.ts");
Object.assign(sharedDependencies, {
    "@/lib/logging": logging,
    "./logging": logging,
    "@/lib/pdf-upload": pdfUpload,
    "@/lib/api-route": loadSource("lib/api-route.ts", { "./logging": logging }),
    "@/lib/chat-errors": loadSource("lib/chat-errors.ts"),
});
const owner = "user_fixture_owner";
const nonOwner = "user_fixture_other";
const chatId = 42;
const key = "uploads/existing.pdf";
const post = (body) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
const question = { chatId, messages: [{ role: "user", parts: [{ type: "text", text: "Question" }] }] };

function answerModel(error) {
    return new MockLanguageModelV3({
        doStream: {
            stream: simulateReadableStream({
                chunks: error ? [{ type: "error", error }] : [
                    { type: "text-start", id: "answer" },
                    { type: "text-delta", id: "answer", delta: "PDF answer" },
                    { type: "text-end", id: "answer" },
                    { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: {
                        inputTokens: { total: 1 }, outputTokens: { total: 2 },
                    } },
                ],
            }),
        },
    });
}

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
        "@ai-sdk/google": { google: () => answerModel() },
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
    const answer = await chat(post(question));
    assert.equal(answer.status, 200);
    assert.match(await answer.text(), /PDF answer/);
    assert.equal((await remove(post({ chatId }))).status, 200);
    assert.deepEqual(operations, [`context ${key}`, "save message", `delete PDF ${key}`, `delete vectors ${key}`]);
});

test("history failures return a safe message and correlate with sanitized server logs", async t => {
    const privateText = "private SQL parameter";
    const failure = new Error(privateText, { cause: Object.assign(new Error("database details"), { code: "08006" }) });
    const entries = [];
    t.mock.method(console, "error", (_prefix, entry) => entries.push(JSON.parse(entry)));
    const history = loadSource("app/api/get-messages/route.ts", {
        "@/lib/chat-access": chatAccess,
        "@/lib/db/schema": schema,
        "@/lib/db": { db: drizzle({ client: { query: async () => { throw failure; } } }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: owner }) },
    }).POST;

    const response = await history(post({ chatId }));
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Could not load the chat history." });
    assert.equal(entries[0].requestId, response.headers.get("x-request-id"));
    assert.equal(entries[0].stage, "load-messages");
    assert.match(JSON.stringify(entries[0]), /08006/);
    assert.doesNotMatch(JSON.stringify(entries), /private SQL parameter|database details/);
});

test("failed retrieval, generation, and persistence are visible and only a successful turn inserts both messages", async t => {
    const entries = [];
    t.mock.method(console, "error", (_prefix, entry) => entries.push(JSON.parse(entry)));
    const privateText = "raw provider request data";
    let scenario = "retrieve";
    const writes = [];
    const chat = loadSource("app/api/chat/route.ts", {
        "@/lib/chat-access": chatAccess,
        "@/lib/db/schema": schema,
        "@/lib/db": { db: drizzle({ client: { query: async (sql, params) => {
            if (!sql.startsWith("insert")) return { rows: [[key]] };
            if (scenario === "save") throw new Error(privateText);
            writes.push(params);
            return { rows: [] };
        } } }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: owner }) },
        "@/lib/context": { getContext: async () => {
            if (scenario === "retrieve") throw new Error(privateText);
            return [];
        } },
        "@ai-sdk/google": { google: () => answerModel(scenario === "generate" ? new Error(privateText) : undefined) },
    }, { GOOGLE_GENERATIVE_AI_LLM_MODEL: "fixture" }).POST;

    const lookupFailure = await chat(post(question));
    assert.equal(lookupFailure.status, 500);
    assert.doesNotMatch(await lookupFailure.text(), /raw provider request data/);
    assert.equal(entries[0].stage, "retrieve-excerpts");

    for (const [step, expected] of [["generate", /Could not finish generating/], ["save", /answer could not be saved/]]) {
        scenario = step;
        const response = await chat(post(question));
        assert.equal(response.status, 200);
        const stream = await response.text();
        assert.match(stream, expected);
        assert.doesNotMatch(stream, /raw provider request data/);
        assert.ok(entries.some(entry => entry.requestId === response.headers.get("x-request-id") && entry.level === "error"));
    }
    assert.deepEqual(writes, []);
    assert.doesNotMatch(JSON.stringify(entries), /raw provider request data/);

    scenario = "success";
    const success = await chat(post(question));
    assert.match(await success.text(), /PDF answer/);
    assert.deepEqual(writes, [[chatId, "Question", "user", chatId, "PDF answer", "system"]]);
});

test("a chat deletion retries both storage cleanups while retaining the database row on failure", async t => {
    const entries = [];
    t.mock.method(console, "error", (_prefix, entry) => entries.push(JSON.parse(entry)));
    const operations = [];
    let failStorage = true;
    const remove = loadSource("app/api/delete-chat/route.ts", {
        "@/lib/chat-access": chatAccess,
        "@/lib/db/schema": schema,
        "@/lib/db": { db: drizzle({ client: {
            query: async () => ({ rows: [[key]] }),
            transaction: async queries => {
                operations.push("delete rows");
                return Promise.all(queries);
            },
        } }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: owner }) },
        "@/lib/s3-server": { deleteFromS3: async () => {
            operations.push("delete PDF");
            if (failStorage) throw new Error("S3 failure");
        } },
        "@/lib/pinecone": { deletePineconeNameSpace: async () => { operations.push("delete vectors"); } },
    }).POST;
    const failure = await remove(post({ chatId }));
    assert.equal(failure.status, 503);
    assert.equal(entries[0].requestId, failure.headers.get("x-request-id"));
    assert.deepEqual(operations, ["delete PDF", "delete vectors"]);

    failStorage = false;
    assert.equal((await remove(post({ chatId }))).status, 200);
    assert.deepEqual(operations, ["delete PDF", "delete vectors", "delete PDF", "delete vectors", "delete rows"]);
});

test("upload logs the indexing and quota cleanup failures under the same request ID", async t => {
    const entries = [];
    t.mock.method(console, "error", (_prefix, entry) => entries.push(JSON.parse(entry)));
    const createChat = loadSource("app/api/create-chat/route.ts", {
        "@/lib/db/schema": schema,
        "@/lib/db": { db: drizzle({ client: { query: async () => ({ rows: [] }) } }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: owner }) },
        "@/lib/s3-server": { isUserUploadKey: () => true, getS3Url: () => "https://example.test/fixture.pdf" },
        "@/lib/pinecone": { loadS3IntoPinecone: async () => { throw new logging.DiagnosticError("Indexing failed."); } },
        "@/lib/pdf-quota": {
            reservePdfUpload: async () => ({ allowed: true, day: "2026-01-01" }),
            releasePdfUpload: async () => { throw new logging.DiagnosticError("Quota release failed."); },
        },
    }).POST;
    const response = await createChat(post({ fileKey: key, fileName: "fixture.pdf" }));
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Could not create the chat." });
    assert.deepEqual(entries.map(entry => entry.error.message), ["Quota release failed.", "Indexing failed."]);
    assert.ok(entries.every(entry => entry.requestId === response.headers.get("x-request-id")));
    assert.equal(entries[1].stage, "index-pdf");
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
