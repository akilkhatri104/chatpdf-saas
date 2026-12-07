import { getPineconeClient } from "./pinecone";
import { convertToASCII } from "./utils";
import { getEmbeddings } from "./embeddings";

const MAX_EXCERPT_CHARACTERS = 3000;

type PdfExcerpt = {
    text: string;
    pageNumber?: number;
};

export async function getMatchesFromEmbeddings(
    embeddings: number[],
    fileKey: string
) {
    const pinecone = await getPineconeClient();

    const index = pinecone.Index(process.env.PINECONE_INDEX!);

    try {
        const namespace = index.namespace(convertToASCII(fileKey));
        const queryResponse = await namespace.query({
            vector: embeddings,
            topK: 10,
            includeMetadata: true,
            includeValues: false,
        });

        return queryResponse.matches || [];
    } catch (error) {
        console.error("Error getting matches from embeddings:", error);
        throw error;
    }
}

export async function getContext(query: string, fileKey: string): Promise<PdfExcerpt[]> {
    try {
        const queryEmbeddings = await getEmbeddings(query);
        const matches = await getMatchesFromEmbeddings(queryEmbeddings || [], fileKey);
        const excerpts: PdfExcerpt[] = [];
        const seen = new Set<string>();
        let remainingCharacters = MAX_EXCERPT_CHARACTERS;

        for (const { score, metadata } of matches) {
            if (!(score && score > 0.5) || typeof metadata?.text !== "string") continue;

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
    } catch (error) {
        console.error("Error getting PDF excerpts:", error);
        return [];
    }
}
