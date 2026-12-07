import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { DiagnosticError } from "./logging";
import { InvalidPdfUploadError, MAX_PDF_UPLOAD_BYTES, PdfDeliveryDeniedError } from "./pdf-upload";

const uploadFolder = "chatpdf";
const storageOptions = { resource_type: "raw", type: "upload" } as const;

function getCloudinaryConfig() {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (!cloudName || !apiKey || !apiSecret) {
        throw new DiagnosticError("Cloudinary credentials are not configured.");
    }
    if (apiKey === apiSecret) {
        throw new DiagnosticError("CLOUDINARY_API_SECRET must be the API secret paired with CLOUDINARY_API_KEY. The configured values are identical.");
    }
    return { cloudName, apiKey, apiSecret };
}

function userUploadPrefix(userId: string) {
    const owner = createHash("sha256").update(userId).digest("hex");
    return `${uploadFolder}/${owner}-`;
}

export function isUserUploadKey(fileKey: string, userId: string) {
    const prefix = userUploadPrefix(userId);
    return fileKey.startsWith(prefix) &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.pdf$/.test(fileKey.slice(prefix.length));
}

export function authorizePdfUpload(userId: string) {
    const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
    const fileKey = `${userUploadPrefix(userId)}${randomUUID()}.pdf`;
    const params = {
        allowed_formats: "pdf",
        asset_folder: uploadFolder,
        overwrite: "false",
        public_id: fileKey,
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: storageOptions.type,
    };
    return {
        url: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/raw/upload`,
        fields: { ...params, api_key: apiKey, signature: cloudinary.utils.api_sign_request(params, apiSecret) },
        fileKey,
    };
}

export function getCloudinaryUrl(fileKey: string) {
    const { cloudName } = getCloudinaryConfig();
    return cloudinary.url(fileKey, { ...storageOptions, cloud_name: cloudName, secure: true, analytics: false });
}

export async function downloadFromCloudinary(fileKey: string) {
    const response = await fetch(getCloudinaryUrl(fileKey), {
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 404) {
            throw new InvalidPdfUploadError("The uploaded PDF is missing. Please upload it again.");
        }
        if (response.status === 401 || response.status === 403) {
            throw new PdfDeliveryDeniedError("Cloudinary blocked delivery of the uploaded PDF. Check ‘Allow delivery of PDF and ZIP files’ in Cloudinary’s Security settings.");
        }
        throw new DiagnosticError("Could not download the PDF from Cloudinary.", { cause: { status: response.status } });
    }

    const sizeError = "Select a non-empty PDF of 10 MB or less.";
    if (!response.body || Number(response.headers.get("content-length")) > MAX_PDF_UPLOAD_BYTES) {
        await response.body?.cancel();
        throw new InvalidPdfUploadError(sizeError);
    }

    // Direct uploads can bypass the browser's size check. Bound the download before parsing it.
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_PDF_UPLOAD_BYTES) {
                await reader.cancel();
                throw new InvalidPdfUploadError(sizeError);
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    if (size === 0) throw new InvalidPdfUploadError(sizeError);
    return Buffer.concat(chunks, size);
}

export async function deleteFromCloudinary(fileKey: string) {
    // Older chats have S3 keys and can still be deleted from the app.
    if (!fileKey.startsWith(`${uploadFolder}/`)) return;

    const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
    cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret });
    const { result } = await cloudinary.uploader.destroy(fileKey, { ...storageOptions, invalidate: true });
    if (result !== "ok" && result !== "not found") {
        throw new DiagnosticError("Cloudinary did not confirm PDF deletion.");
    }
}
