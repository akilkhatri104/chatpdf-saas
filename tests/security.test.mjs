import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInThisContext } from "node:vm";
import { drizzle } from "drizzle-orm/neon-http";
import { generateText, simulateReadableStream, streamText } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const sharedDependencies = {};

// Load the actual route handlers with fixture services in place of live providers.
function loadSource(path, dependencies = {}, env = {}) {
    const filename = new URL(`../src/${path}`, import.meta.url);
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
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
const legacyEnvironment = { GOOGLE_GENERATIVE_AI_EMBEDDING_MODEL: "fixture-legacy", GOOGLE_GENERATIVE_AI_LLM_MODEL: "fixture" };
function chatModels(getModel) {
    return loadSource("lib/ai-models.ts", { "./logging": logging, "@ai-sdk/google": { google: getModel } }, legacyEnvironment);
}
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

function answerModel(error, doGenerate) {
    return new MockLanguageModelV3({
        doGenerate,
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
            if (sql.includes('"embedding_provider"')) return { rows: [[key, "google", null, null]] };
            return { rows: [[key, null]] };
        },
        transaction: async queries => Promise.all(queries),
    };
    const dependencies = {
        "@/lib/chat-access": chatAccess,
        "@/lib/db/schema": schema,
        "@/lib/db": { db: drizzle({ client }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId }) },
        "@/lib/context": { getContext: async (_, fileKey) => operations.push(`context ${fileKey}`) },
        "@/lib/ai-models": chatModels(() => answerModel()),
        "@/lib/pinecone": { deletePineconeNameSpace: async fileKey => {
            operations.push(`delete vectors ${fileKey}`);
            return { success: true };
        } },
        "@/lib/cloudinary-server": { deleteFromCloudinary: async fileKey => {
            operations.push(`delete PDF ${fileKey}`);
            return { success: true };
        } },
    };
    const history = loadSource("app/api/get-messages/route.ts", dependencies).POST;
    const chat = loadSource("app/api/chat/route.ts", dependencies).POST;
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
            if (!sql.startsWith("insert")) return { rows: [[key, "google", null]] };
            if (scenario === "save") throw new Error(privateText);
            writes.push(params);
            return { rows: [] };
        } } }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: owner }) },
        "@/lib/context": { getContext: async () => {
            if (scenario === "retrieve") throw new Error(privateText);
            return [];
        } },
        "@/lib/ai-models": chatModels(() => answerModel(scenario === "generate" ? new Error(privateText) : undefined)),
    }).POST;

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

test("a revision searches for the PDF topic and answers the original multiline request with the prior reply", async () => {
    const search = "full-stack resume projects, ChatPDF and blog";
    const excerpts = [{ pageNumber: 1, text: "Projects: ChatPDF and Blog Website." }];
    const model = answerModel(undefined, {
        content: [{ type: "text", text: search }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 2 } },
        warnings: [],
    });
    const searches = [];
    const writes = [];
    const chat = loadSource("app/api/chat/route.ts", {
        "@/lib/chat-access": chatAccess,
        "@/lib/db/schema": schema,
        "@/lib/db": { db: drizzle({ client: { query: async (sql, params) => {
            if (!sql.startsWith("insert")) return { rows: [[key, "openrouter", "older/embed:free", "stored-namespace"]] };
            writes.push(params);
            return { rows: [] };
        } } }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: owner }) },
        "@/lib/context": { getContext: async (query, fileKey, profile) => {
            searches.push([query, fileKey, profile]);
            return excerpts;
        } },
        "@/lib/ai-models": chatModels(() => model),
    }).POST;
    const history = [
        { role: "user", content: "Roast this resume for a full-stack role." },
        { role: "assistant", content: "The blog looks basic next to ChatPDF (p. 1)." },
    ];
    const followUp = "Be more brutal.\nKeep it short.";
    const turns = [...history, { role: "user", content: followUp }];
    const response = await chat(post({ chatId, messages: turns.map(({ role, content }) => ({
        role, parts: [{ type: "text", text: content }],
    })) }));
    assert.match(await response.text(), /PDF answer/);
    const rewritePrompt = model.doGenerateCalls[0].prompt.at(-1);
    assert.deepEqual(JSON.parse(rewritePrompt.content[0].text), { history, question: followUp });
    assert.deepEqual(searches, [[search, "stored-namespace", { embeddingProvider: "openrouter", embeddingModel: "older/embed:free" }]]);
    const [, ...answerTurns] = model.doStreamCalls[0].prompt;
    assert.deepEqual(answerTurns.slice(0, -1).map(({ role, content }) => ({ role, content: content[0].text })), history);
    assert.deepEqual(JSON.parse(answerTurns.at(-1).content[0].text), { question: followUp, excerpts });
    assert.deepEqual(writes, [[chatId, followUp, "user", chatId, "PDF answer", "system"]]);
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
            query: async () => ({ rows: [[key, "indexed-namespace"]] }),
            transaction: async queries => {
                operations.push("delete rows");
                return Promise.all(queries);
            },
        } }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: owner }) },
        "@/lib/cloudinary-server": { deleteFromCloudinary: async () => {
            operations.push("delete PDF");
            if (failStorage) throw new Error("Cloudinary failure");
        } },
        "@/lib/pinecone": { deletePineconeNameSpace: async namespace => {
            assert.equal(namespace, "indexed-namespace");
            operations.push("delete vectors");
        } },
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
        "@/lib/cloudinary-server": { isUserUploadKey: () => true, getCloudinaryUrl: () => "https://example.test/fixture.pdf" },
        "@/lib/index-pdf": { loadPdfIntoPinecone: async () => { throw new logging.DiagnosticError("Indexing failed."); } },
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

test("OpenRouter sends query rewrites and streamed answers to the free chat endpoint", async t => {
    const models = loadSource("lib/ai-models.ts", {}, { OPENROUTER_API_KEY: "fixture" });
    const model = models.getChatModel();
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
        assert.equal(String(url), "https://openrouter.ai/api/v1/chat/completions");
        assert.equal(new Headers(init.headers).get("authorization"), "Bearer fixture");
        const body = JSON.parse(init.body);
        calls.push(body.model);
        if (!body.stream) return Response.json({ choices: [{ message: { role: "assistant", content: "search" }, finish_reason: "stop" }] });
        const chunk = { choices: [{ index: 0, delta: { content: "answer" }, finish_reason: "stop" }] };
        return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
    });
    assert.equal((await generateText({ model, prompt: "rewrite", maxRetries: 0 })).text, "search");
    assert.equal(await streamText({ model, prompt: "answer", maxRetries: 0 }).text, "answer");
    assert.deepEqual(calls, ["openrouter/free", "openrouter/free"]);
});

test("an OpenRouter upload saves the model and namespace that produced its vectors", async t => {
    const env = { OPENROUTER_API_KEY: "fixture" };
    const models = loadSource("lib/ai-models.ts", {}, env);
    const embeddings = loadSource("lib/embeddings.ts", { "./ai-models": models }, env);
    const model = "nvidia/nemotron-3.5-embed-1b:free";
    assert.equal(models.getChatModel().modelId, "openrouter/free");
    const vectors = [Array(1536).fill(1), Array(1536).fill(2)];
    t.mock.method(globalThis, "fetch", async (url, init) => {
        assert.equal(url, "https://openrouter.ai/api/v1/embeddings");
        assert.equal(init.headers.Authorization, "Bearer fixture");
        assert.deepEqual(JSON.parse(init.body), {
            model, input: ["First", "Second"], input_type: "passage", dimensions: 1536, encoding_format: "float",
        });
        return Response.json({ data: vectors.map((embedding, index) => ({ embedding, index })).reverse() });
    });
    const indexed = [];
    const indexPdf = loadSource("lib/index-pdf.ts", {
        "./ai-models": models,
        "./embeddings": embeddings,
        "./cloudinary-server": { downloadFromCloudinary: async () => new Uint8Array() },
        "./pdf": { extractPDFPages: async () => ["First", "Second"].map((pageContent, index) => ({
            pageContent, metadata: { loc: { pageNumber: index + 1 } },
        })) },
        "./pdf-upload": pdfUpload,
        "./pinecone": { getPdfIndex: () => ({ namespace: name => ({
            upsert: async records => indexed.push({ name, records }),
        }) }) },
    });
    const writes = [];
    const create = loadSource("app/api/create-chat/route.ts", {
        "@/lib/db/schema": schema,
        "@/lib/db": { db: drizzle({ client: { query: async (sql, params) => {
            if (!sql.startsWith("insert")) return { rows: [] };
            writes.push(params);
            return { rows: [[chatId]] };
        } } }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: owner }) },
        "@/lib/cloudinary-server": { isUserUploadKey: () => true, getCloudinaryUrl: () => "fixture.pdf" },
        "@/lib/index-pdf": indexPdf,
        "@/lib/pdf-quota": { reservePdfUpload: async () => ({ allowed: true }) },
    }).POST;
    const response = await create(post({
        fileKey: key, fileName: "fixture.pdf", embeddingModel: "client-model", vectorNamespace: "client-namespace",
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(indexed[0].records.map(record => record.values), vectors);
    assert.deepEqual(writes[0].slice(-3), ["openrouter", model, indexed[0].name]);
    assert.notEqual(indexed[0].name, "client-namespace");
});

test("a broad project question keeps ranked PDF passages even when all scores are below 0.5", async () => {
    const profile = { embeddingProvider: "openrouter", embeddingModel: "stored/embed:free" };
    let matches = [];
    const { getContext } = loadSource("lib/context.ts", {
        "./utils": loadSource("lib/utils.ts"),
        "./embeddings": { getEmbeddings: async (texts, model, inputType) => {
            assert.deepEqual(texts, ["explain this project"]);
            assert.deepEqual(model, profile);
            assert.equal(inputType, "query");
            return [[1, 0]];
        } },
        "./pinecone": { getPdfIndex: () => ({ namespace: name => {
            assert.equal(name, "project-namespace");
            return { query: async () => ({ matches }) };
        } }) },
    });
    const search = () => getContext("explain this project", "project-namespace", profile);
    assert.deepEqual(await search(), []);
    const overview = { text: "The project makes archival maps searchable.", pageNumber: 1 };
    const method = { text: "It extracts place names from scanned maps.", pageNumber: 3 };
    matches = [
        { score: 0.308, metadata: overview },
        { score: 0.275, metadata: overview },
        { score: 0.249, metadata: { text: "  " } },
        { score: 0.245, metadata: method },
    ];
    assert.deepEqual(await search(), [overview, method]);
});

test("retrieval keeps the stored model after a switch and rejects incompatible vectors", async t => {
    const env = {
        OPENROUTER_API_KEY: "fixture",
        OPENROUTER_EMBEDDING_MODEL: "new/embed:free",
        GOOGLE_GENERATIVE_AI_API_KEY: "fixture-google",
        GOOGLE_GENERATIVE_AI_EMBEDDING_MODEL: "new-google",
        LEGACY_GOOGLE_EMBEDDING_MODEL: "historical-google",
    };
    const models = loadSource("lib/ai-models.ts", {}, env);
    const vector = Array(1536).fill(1);
    const googleCalls = [];
    const embeddings = loadSource("lib/embeddings.ts", {
        "./ai-models": models,
        "@google/genai": { GoogleGenAI: class {
            models = { embedContent: async params => {
                googleCalls.push(params);
                return { embeddings: [{ values: vector }] };
            } };
        } },
    }, env);
    const legacy = models.getStoredEmbeddingProfile({ embeddingProvider: "google", embeddingModel: null });
    await embeddings.getEmbeddings(["find\npassage"], legacy, "query");
    assert.deepEqual(googleCalls, [{
        model: "historical-google", contents: "find passage", config: { outputDimensionality: 1536 },
    }]);
    const pinned = models.getStoredEmbeddingProfile({ embeddingProvider: "openrouter", embeddingModel: "old/embed:free" });
    const requests = [];
    let result = [{ embedding: vector, index: 0 }];
    t.mock.method(globalThis, "fetch", async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return Response.json({ data: result });
    });
    assert.deepEqual(await embeddings.getEmbeddings(["find passage"], pinned, "query"), [vector]);
    assert.equal(requests[0].model, "old/embed:free");
    assert.equal(requests[0].input_type, "query");
    result = [{ embedding: [0.5], index: 0 }];
    await assert.rejects(embeddings.getEmbeddings(["find passage"], pinned, "query"), /invalid embeddings/);
});

const cloudinaryEnv = {
    CLOUDINARY_CLOUD_NAME: "chatpdf-fixture",
    CLOUDINARY_API_KEY: "fixture-key",
    CLOUDINARY_API_SECRET: "test-fixture-secret-that-must-stay-on-the-server",
};

function loadCloudinaryStorage(dependencies = {}, env = cloudinaryEnv) {
    return loadSource("lib/cloudinary-server.ts", {
        "server-only": {},
        "./pdf-upload": pdfUpload,
        ...dependencies,
    }, env);
}

test("Cloudinary upload authorization rejects an API key copied into the secret setting", () => {
    const storage = loadCloudinaryStorage({}, {
        ...cloudinaryEnv,
        CLOUDINARY_API_SECRET: cloudinaryEnv.CLOUDINARY_API_KEY,
    });
    assert.throws(() => storage.authorizePdfUpload(owner), { message: /configured values are identical/ });
});

test("Cloudinary upload authorization signs a PDF key in chatpdf, checks size, and withholds the secret", async () => {
    const storage = loadCloudinaryStorage();
    let userId = null;
    const dependencies = {
        "@clerk/nextjs/server": { auth: async () => ({ userId }) },
        "@/lib/pdf-upload": pdfUpload,
        "@/lib/pdf-quota": {
            hasReachedPdfLimit: async () => false,
            reservePdfUpload: () => assert.fail("Rejected uploads must never reserve quota"),
        },
        "@/lib/cloudinary-server": storage,
        "@/lib/db": {},
        "@/lib/db/schema": schema,
        "@/lib/index-pdf": { loadPdfIntoPinecone: () => assert.fail("Rejected uploads must never be indexed") },
    };
    const authorize = loadSource("app/api/uploads/route.ts", dependencies).POST;
    const createChat = loadSource("app/api/create-chat/route.ts", dependencies).POST;
    assert.equal((await authorize(post({ size: 500 }))).status, 401);
    userId = owner;
    assert.equal((await authorize(post({ size: pdfUpload.MAX_PDF_UPLOAD_BYTES + 1 }))).status, 400);

    const before = Math.floor(Date.now() / 1000);
    const response = await authorize(post({ size: 500 }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(JSON.stringify(body).includes(cloudinaryEnv.CLOUDINARY_API_SECRET), false);
    assert.equal(body.url, "https://api.cloudinary.com/v1_1/chatpdf-fixture/raw/upload");
    assert.match(body.fileKey, /^chatpdf\/[\da-f-]+\.pdf$/);
    assert.equal(storage.isUserUploadKey(body.fileKey, owner), true);
    assert.equal(storage.isUserUploadKey(body.fileKey, nonOwner), false);
    const { api_key, signature, ...params } = body.fields;
    assert.equal(api_key, cloudinaryEnv.CLOUDINARY_API_KEY);
    assert.deepEqual(params, {
        allowed_formats: "pdf",
        asset_folder: "chatpdf",
        overwrite: "false",
        public_id: body.fileKey,
        timestamp: params.timestamp,
        type: "upload",
    });
    assert.ok(Number(params.timestamp) >= before && Number(params.timestamp) <= Math.floor(Date.now() / 1000));
    const signatureInput = `allowed_formats=pdf&asset_folder=chatpdf&overwrite=false&public_id=${body.fileKey}&timestamp=${params.timestamp}&type=upload`;
    assert.equal(signature, createHash("sha1").update(signatureInput + cloudinaryEnv.CLOUDINARY_API_SECRET).digest("hex"));

    const upload = { fileKey: body.fileKey, fileName: "fixture.pdf" };
    userId = nonOwner;
    assert.equal((await createChat(post(upload))).status, 404);
    assert.equal((await createChat(post({ ...upload, fileKey: key }))).status, 404);
});

test("Cloudinary PDF downloads enforce the byte limit even without a Content-Length header", async t => {
    const storage = loadCloudinaryStorage();
    const { fileKey } = storage.authorizePdfUpload(owner);
    const url = `https://res.cloudinary.com/chatpdf-fixture/raw/upload/v1/${fileKey}`;
    const pdf = Buffer.from("%PDF-1.4\n");
    let response = new Response(pdf);
    t.mock.method(globalThis, "fetch", async input => {
        assert.equal(input, url);
        return response;
    });
    assert.deepEqual(await storage.downloadFromCloudinary(fileKey), pdf);

    response = new Response(null, { status: 404 });
    await assert.rejects(storage.downloadFromCloudinary(fileKey), { message: /missing/ });

    response = new Response(null, { status: 401 });
    await assert.rejects(storage.downloadFromCloudinary(fileKey), pdfUpload.PdfDeliveryDeniedError);

    let canceled = false;
    response = new Response(new ReadableStream({
        pull(controller) { controller.enqueue(new Uint8Array(pdfUpload.MAX_PDF_UPLOAD_BYTES / 2)); },
        cancel() { canceled = true; },
    }));
    await assert.rejects(storage.downloadFromCloudinary(fileKey), { message: /10 MB or less/ });
    assert.equal(canceled, true);
});

test("Cloudinary deletion ignores legacy S3 keys and accepts a retried deletion", async () => {
    const cloudinary = require("cloudinary").v2;
    const calls = [];
    const storage = loadCloudinaryStorage({
        cloudinary: { v2: {
            utils: cloudinary.utils,
            config: () => {},
            uploader: { destroy: async (...args) => {
                calls.push(args);
                return { result: "not found" };
            } },
        } },
    });
    await storage.deleteFromCloudinary(key);
    assert.deepEqual(calls, []);
    const { fileKey } = storage.authorizePdfUpload(owner);
    await storage.deleteFromCloudinary(fileKey);
    assert.deepEqual(calls, [[fileKey, { resource_type: "raw", type: "upload", invalidate: true }]]);
});
