import { getPdfIndex } from "./pinecone";
import { convertToASCII } from "./utils";
import { getEmbeddings } from "./embeddings";
import type { EmbeddingProfile } from "./ai-models";

const MAX_EXCERPT_CHARACTERS = 3000;

type PdfExcerpt = {
    text: string;
    pageNumber?: number;
};

export async function getMatchesFromEmbeddings(embeddings: number[], namespace: string) {
    const { matches } = await getPdfIndex().namespace(convertToASCII(namespace)).query({
        vector: embeddings,
        topK: 10,
        includeMetadata: true,
        includeValues: false,
    });
    return matches ?? [];
}

export async function getContext(query: string, namespace: string, profile: EmbeddingProfile): Promise<PdfExcerpt[]> {
    const [queryEmbeddings] = await getEmbeddings([query], profile, "query");
    const matches = await getMatchesFromEmbeddings(queryEmbeddings, namespace);
    const excerpts: PdfExcerpt[] = [];
    const seen = new Set<string>();
    let remainingCharacters = MAX_EXCERPT_CHARACTERS;

    // Pinecone ranks matches within this PDF. Absolute scores vary by embedding model.
    for (const { metadata } of matches) {
        if (typeof metadata?.text !== "string") continue;

        const text = metadata.text.trim();
        if (!text) continue;

        const page = metadata.pageNumber;
        const pageNumber = typeof page === "number" && Number.isInteger(page) && page > 0 ? page : undefined;
        const key = JSON.stringify({ pageNumber, text });
        if (seen.has(key)) continue;
        seen.add(key);

        const excerpt = text.slice(0, remainingCharacters);
        excerpts.push({ pageNumber, text: excerpt });
        remainingCharacters -= excerpt.length;
        if (remainingCharacters === 0) break;
    }

    return excerpts;
}
