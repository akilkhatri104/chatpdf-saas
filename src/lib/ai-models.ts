import { google } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { DiagnosticError } from "./logging";

export const openRouterBaseURL = "https://openrouter.ai/api/v1";

export type EmbeddingProfile = {
    embeddingProvider: "google" | "openrouter";
    embeddingModel: string;
};

export function getChatModel() {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (apiKey) {
        const model = process.env.OPENROUTER_CHAT_MODEL || "openrouter/free";
        if (model !== "openrouter/free" && !model.endsWith(":free")) {
            throw new DiagnosticError("OPENROUTER_CHAT_MODEL must select a free model.");
        }
        return createOpenAICompatible({ name: "openrouter", apiKey, baseURL: openRouterBaseURL }).chatModel(model);
    }
    const model = process.env.GOOGLE_GENERATIVE_AI_LLM_MODEL;
    if (!model) throw new DiagnosticError("GOOGLE_GENERATIVE_AI_LLM_MODEL is not configured.");
    return google(model);
}

export function getNewEmbeddingProfile(): EmbeddingProfile {
    if (process.env.OPENROUTER_API_KEY) {
        const model = process.env.OPENROUTER_EMBEDDING_MODEL || "nvidia/nemotron-3.5-embed-1b:free";
        if (!model.endsWith(":free")) throw new DiagnosticError("OPENROUTER_EMBEDDING_MODEL must select a free embedding model.");
        return { embeddingProvider: "openrouter", embeddingModel: model };
    }
    const model = process.env.GOOGLE_GENERATIVE_AI_EMBEDDING_MODEL;
    if (!model) throw new DiagnosticError("GOOGLE_GENERATIVE_AI_EMBEDDING_MODEL is not configured.");
    return { embeddingProvider: "google", embeddingModel: model };
}

export function getStoredEmbeddingProfile(chat: {
    embeddingProvider: EmbeddingProfile["embeddingProvider"];
    embeddingModel: string | null;
}): EmbeddingProfile {
    if (chat.embeddingProvider === "google") {
        // Uploads before the migration only recorded the PDF's namespace.
        const model = chat.embeddingModel ?? (process.env.LEGACY_GOOGLE_EMBEDDING_MODEL || process.env.GOOGLE_GENERATIVE_AI_EMBEDDING_MODEL);
        if (model) return { embeddingProvider: "google", embeddingModel: model };
        throw new DiagnosticError("The legacy Google embedding model is not configured.");
    }
    if (chat.embeddingProvider === "openrouter" && chat.embeddingModel) {
        return { embeddingProvider: "openrouter", embeddingModel: chat.embeddingModel };
    }
    throw new DiagnosticError("The chat has an invalid embedding configuration.");
}
