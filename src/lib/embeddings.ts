import { GoogleGenAI } from "@google/genai";
import { DiagnosticError } from "./logging";

const embeddingDimensions = 1536;

export async function getEmbeddings(text: string) {
    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) throw new DiagnosticError("GOOGLE_GENERATIVE_AI_API_KEY is not configured.");

    const embeddingModel = process.env.GOOGLE_GENERATIVE_AI_EMBEDDING_MODEL;
    if (!embeddingModel) throw new DiagnosticError("GOOGLE_GENERATIVE_AI_EMBEDDING_MODEL is not configured.");

    const contents = text.replace(/\n/g, " ");
    if (!contents.trim()) throw new DiagnosticError("Embedding input was empty.");

    const gemini = new GoogleGenAI({ apiKey });
    const response = await gemini.models.embedContent({
        model: embeddingModel,
        contents,
        config: { outputDimensionality: embeddingDimensions },
    });
    const values = response.embeddings?.[0]?.values;
    if (!values || values.length !== embeddingDimensions || !values.every(Number.isFinite)) {
        throw new DiagnosticError("Google returned an invalid embedding vector.");
    }
    return values;
}
