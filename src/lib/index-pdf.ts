import { getPdfIndex } from "./pinecone";
import { InvalidPDFException, PasswordException } from "pdf-parse";
import { downloadFromCloudinary } from "./cloudinary-server";
import { extractPDFPages } from "./pdf";
import { InvalidPdfUploadError } from "./pdf-upload";
import { Document } from "@langchain/core/documents";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { getEmbeddings } from "./embeddings";
import { getNewEmbeddingProfile } from "./ai-models";
import md5 from "md5";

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
    const profile = getNewEmbeddingProfile();
    const vectors = [];
    const batchSize = 16;
    for (let i = 0; i < documents.length; i += batchSize) {
        const batch = documents.slice(i, i + batchSize);
        const embeddings = await getEmbeddings(batch.map(doc => doc.pageContent), profile, "passage");
        vectors.push(...batch.map((doc, index) => ({
            id: md5(doc.pageContent),
            values: embeddings[index],
            metadata: { text: doc.metadata.text, pageNumber: doc.metadata.pageNumber },
        })));
    }
    // Concurrent retries across deployments can index the same file with different models.
    const vectorNamespace = md5(JSON.stringify([fileKey, profile.embeddingProvider, profile.embeddingModel]));
    await getPdfIndex().namespace(vectorNamespace).upsert(vectors);
    return { ...profile, vectorNamespace };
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
