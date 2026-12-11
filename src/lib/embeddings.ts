import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { openRouterBaseURL, type EmbeddingProfile } from "./ai-models";
import { DiagnosticError } from "./logging";

const embeddingDimensions = 1536;
const vector = z.array(z.number()).length(embeddingDimensions);
const openRouterResponse = z.object({
    data: z.array(z.object({ index: z.number().int(), embedding: vector })),
});

export async function getEmbeddings(texts: string[], profile: EmbeddingProfile, inputType: "passage" | "query"): Promise<number[][]> {
    const input = texts.map(text => text.replace(/\n/g, " "));
    if (!input.length || input.some(text => !text.trim())) throw new DiagnosticError("Embedding input was empty.");

    if (profile.embeddingProvider === "openrouter") {
        const apiKey = process.env.OPENROUTER_API_KEY;
        if (!apiKey) throw new DiagnosticError("OPENROUTER_API_KEY is not configured.");
        const response = await fetch(`${openRouterBaseURL}/embeddings`, {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
                model: profile.embeddingModel,
                input,
                input_type: inputType,
                dimensions: embeddingDimensions,
                encoding_format: "float",
            }),
        });
        if (!response.ok) throw new DiagnosticError(`OpenRouter embedding request failed (HTTP ${response.status}).`);
        const parsed = openRouterResponse.safeParse(await response.json());
        if (!parsed.success || parsed.data.data.length !== input.length) throw new DiagnosticError("OpenRouter returned invalid embeddings.");
        const ordered = parsed.data.data.sort((a, b) => a.index - b.index);
        if (ordered.some((item, i) => item.index !== i)) throw new DiagnosticError("OpenRouter returned invalid embedding indices.");
        return ordered.map(item => item.embedding);
    }

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) throw new DiagnosticError("GOOGLE_GENERATIVE_AI_API_KEY is not configured.");
    const gemini = new GoogleGenAI({ apiKey });
    return Promise.all(input.map(async contents => {
        const response = await gemini.models.embedContent({
            model: profile.embeddingModel,
            contents,
            config: { outputDimensionality: embeddingDimensions },
        });
        const values = response.embeddings?.[0]?.values;
        if (!values || values.length !== embeddingDimensions || !values.every(Number.isFinite)) {
            throw new DiagnosticError("Google returned an invalid embedding vector.");
        }
        return values;
    }));
}
