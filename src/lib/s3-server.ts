import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import type { NodeJsClient } from "@smithy/types";
import { MAX_PDF_UPLOAD_BYTES, PDF_CONTENT_TYPE } from "./pdf-upload";

const s3 = new S3Client({
    region: process.env.AWS_REGION,
    requestChecksumCalculation: "WHEN_REQUIRED",
}) as NodeJsClient<S3Client>;

function getBucketName() {
    const bucket = process.env.AWS_BUCKET_NAME;
    if (!bucket) throw new Error("AWS_BUCKET_NAME is not configured.");
    return bucket;
}

function userUploadPrefix(userId: string) {
    const owner = createHash("sha256").update(userId).digest("hex");
    return `uploads/${owner}/`;
}

export function isUserUploadKey(fileKey: string, userId: string) {
    const prefix = userUploadPrefix(userId);
    return fileKey.startsWith(prefix) &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.pdf$/.test(fileKey.slice(prefix.length));
}

export async function authorizePdfUpload(userId: string) {
    const fileKey = `${userUploadPrefix(userId)}${randomUUID()}.pdf`;
    const post = await createPresignedPost(s3, {
        Bucket: getBucketName(),
        Key: fileKey,
        Expires: 300,
        Fields: { "Content-Type": PDF_CONTENT_TYPE },
        Conditions: [["content-length-range", 1, MAX_PDF_UPLOAD_BYTES]],
    });
    return { ...post, fileKey };
}

export function getS3Url(fileKey: string) {
    const keyPath = fileKey.split("/").map(encodeURIComponent).join("/");
    return `https://s3.${process.env.AWS_REGION}.amazonaws.com/${getBucketName()}/${keyPath}`;
}

export async function downloadFromS3(fileKey: string) {
    const { Body, ContentLength } = await s3.send(new GetObjectCommand({
        Bucket: getBucketName(),
        Key: fileKey,
    }));

    if (!Body || !ContentLength || ContentLength > MAX_PDF_UPLOAD_BYTES) {
        Body?.destroy();
        throw new Error("The uploaded PDF is missing, empty, or exceeds the size limit.");
    }

    return Body.transformToByteArray();
}

export async function deleteFromS3(fileKey: string) {
    try {
        await s3.send(new DeleteObjectCommand({ Bucket: getBucketName(), Key: fileKey }));
        return { success: true as const };
    } catch (error) {
        return {
            error: error instanceof Error ? error.message : "Failed to delete object",
            success: false as const,
        };
    }
}
