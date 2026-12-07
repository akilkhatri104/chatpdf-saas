import { Pinecone, PineconeRecord, RecordMetadata, } from "@pinecone-database/pinecone";
import { downloadFromS3 } from "./s3-server";
import { extractPDFPages } from "./pdf";
import { Document } from "@langchain/core/documents";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { readFile } from "node:fs/promises";
import { getEmbeddings } from "./embeddings";
import md5 from "md5";
import { convertToASCII } from "./utils";
import { unlinkSync } from "fs";

let pinecone: Pinecone | null = null;

export const getPineconeClient = async () => {
    try {
        if (!pinecone) {
            pinecone = new Pinecone({
                apiKey: process.env.PINECONE_API_KEY!,
            });
        }
        return pinecone;
    } catch (error) {
        console.error("Error initializing Pinecone client:", error);
        throw new Error("Failed to initialize Pinecone client");
    }
};

type PDFPage = {
    pageContent: string;
    metadata: {
        loc: { pageNumber: number };
    };
};

export const loadS3IntoPinecone = async (fileKey: string) => {
    // download PDF from S3 and load it
    const fileName = await downloadFromS3(fileKey);
    if (!fileName || typeof fileName !== "string") {
        throw new Error("Failed to download file from S3");
    }
    const pages = await extractPDFPages(new Uint8Array(await readFile(fileName)));
    console.log("Pages loaded: ", pages);

    // split and segment the pages
    const documents = await Promise.all(pages.map(prepareDocument));

    // vectorize each document
    let vectors = await Promise.all(documents.flat().map(embedDocument)) as PineconeRecord<RecordMetadata>[] 
    vectors = vectors.filter(vector => vector)
    if(!vectors || vectors === undefined || vectors.length === 0){
        throw new Error("No vectors generated for the document")
    }

    // upload to pinecone
    const client = await getPineconeClient();
    // const pineconeIndex = client.Index(process.env.PINECONE_INDEX!)

    // console.log("Inserting vectors into Pinecone");
    const namespace = convertToASCII(fileKey);
    // PineconeUtils.chunkedUpsert(pineconeIndex,vectors,namespace,10)
    const index = client
        .Index(process.env.PINECONE_INDEX!)
        .namespace(namespace);

    await index.upsert(vectors);

    unlinkSync(fileName); // clean up the downloaded file

    return documents[0];
};

export const deletePineconeNameSpace = async (fileKey: string): Promise<{
    message ?: string,
    error ?: string,
    success: boolean
}> => {
    try {
        const client = await getPineconeClient();
        // const pineconeIndex = client.Index(process.env.PINECONE_INDEX!)

        // console.log("Inserting vectors into Pinecone");
        const namespace = convertToASCII(fileKey);
        // PineconeUtils.chunkedUpsert(pineconeIndex,vectors,namespace,10)
        const res = await client
            .Index(process.env.PINECONE_INDEX!)
            .deleteNamespace(namespace);

        

        return {
            message: 'namesapce deleted succesfully',
            success: true
        }
    } catch (error) {
        return {
            error: error instanceof Error ? error.message : "An error occured while deleting namespace",
            success: false
        }
    }
};

export function truncateStringByBytes(str: string, bytes: number) {
    const enc = new TextEncoder();
    return new TextDecoder("utf-8").decode(enc.encode(str).slice(0, bytes));
}

async function prepareDocument(pdf: PDFPage) {
    let { pageContent } = pdf;
    const { metadata } = pdf;
    pageContent = pageContent.replace(/\n/g, " ");

    const splitter = new RecursiveCharacterTextSplitter();
    const docs = await splitter.splitDocuments([
        new Document({
            pageContent,
            metadata: {
                pageNumber: metadata.loc.pageNumber,
                text: truncateStringByBytes(pageContent, 36000),
            },
        }),
    ]);
    return docs;
}

export async function embedDocument(doc: Document) {
    try {
        if(doc.pageContent.replace(/\n/g,' ').length == 0){
            return 
        }
        const embeddings = await getEmbeddings(doc.pageContent);
        const hash = md5(doc.pageContent);

        return {
            id: hash,
            values: embeddings,
            metadata: {
                text: doc.metadata.text,
                pageNumber: doc.metadata.pageNumber,
            },
        };
    } catch (error) {
        console.error("Error:: embedDocument :: ", error);
    }
}
