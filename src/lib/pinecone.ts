import { Errors, Pinecone } from "@pinecone-database/pinecone";
import { DiagnosticError } from "./logging";
import { convertToASCII } from "./utils";

let pinecone: Pinecone | undefined;

function getPineconeClient() {
    const apiKey = process.env.PINECONE_API_KEY;
    if (!apiKey) throw new DiagnosticError("PINECONE_API_KEY is not configured.");
    return pinecone ??= new Pinecone({ apiKey });
}

function getPdfIndexName() {
    const indexName = process.env.PINECONE_INDEX;
    if (!indexName) throw new DiagnosticError("PINECONE_INDEX is not configured.");
    return indexName;
}

export function getPdfIndex() {
    return getPineconeClient().index(getPdfIndexName());
}

export async function deletePineconeNameSpace(namespace: string) {
    const client = getPineconeClient();
    const indexName = getPdfIndexName();
    // Resolve the index first so a bad index name still surfaces as a failure.
    const { host } = await client.describeIndex(indexName);
    try {
        await client.index(indexName, host).deleteNamespace(convertToASCII(namespace));
    } catch (error) {
        if (!(error instanceof Errors.PineconeNotFoundError)) throw error;
    }
}
