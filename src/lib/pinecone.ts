import { Errors, Pinecone } from "@pinecone-database/pinecone";
import { InvalidPDFException, PasswordException } from "pdf-parse";
import { downloadFromCloudinary } from "./cloudinary-server";
import { extractPDFPages } from "./pdf";
import { InvalidPdfUploadError } from "./pdf-upload";
import { Document } from "@langchain/core/documents";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { getEmbeddings } from "./embeddings";
import { DiagnosticError } from "./logging";
import md5 from "md5";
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

export async function loadPdfIntoPinecone(fileKey: string) {
    const data = await downloadFromCloudinary(fileKey);
    const pages = await extractPDFPages(data).catch(error => {
        if (error instanceof InvalidPDFException || error instanceof PasswordException) {
            throw new InvalidPdfUploadError("Select a valid PDF without password protection.", { cause: error });
        }
        throw error;
    });

    const documents = (await Promise.all(pages.map(prepareDocument))).flat()
        .filter(doc => doc.pageContent.trim());
    if (documents.length === 0) {
        throw new InvalidPdfUploadError("This PDF contains no readable text. Select a PDF with selectable text.");
    }

    // A failed embedding must fail the upload. A partial index gives misleading answers.
    const vectors = await Promise.all(documents.map(embedDocument));
    await getPdfIndex().namespace(convertToASCII(fileKey)).upsert(vectors);
}

export async function deletePineconeNameSpace(fileKey: string) {
    const client = getPineconeClient();
    const indexName = getPdfIndexName();
    // Resolve the index first so a bad index name still surfaces as a failure.
    const { host } = await client.describeIndex(indexName);
    try {
        await client.index(indexName, host).deleteNamespace(convertToASCII(fileKey));
    } catch (error) {
        if (!(error instanceof Errors.PineconeNotFoundError)) throw error;
    }
}

function truncateStringByBytes(str: string, bytes: number) {
    const enc = new TextEncoder();
    return new TextDecoder("utf-8").decode(enc.encode(str).slice(0, bytes));
}

async function prepareDocument(pdf: Awaited<ReturnType<typeof extractPDFPages>>[number]) {
    const pageContent = pdf.pageContent.replace(/\n/g, " ");
    const splitter = new RecursiveCharacterTextSplitter();
    return splitter.splitDocuments([
        new Document({
            pageContent,
            metadata: {
                pageNumber: pdf.metadata.loc.pageNumber,
                text: truncateStringByBytes(pageContent, 36000),
            },
        }),
    ]);
}

async function embedDocument(doc: Document) {
    const embeddings = await getEmbeddings(doc.pageContent);
    return {
        id: md5(doc.pageContent),
        values: embeddings,
        metadata: {
            text: doc.metadata.text,
            pageNumber: doc.metadata.pageNumber,
        },
    };
}
