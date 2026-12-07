import { PDF_CONTENT_TYPE } from "./pdf-upload";
import { ApiError, readApiResponse } from "./api-client";
import { DiagnosticError } from "./logging";

export type UploadedPdf = { fileKey: string; fileName: string };

type UploadPolicy = {
    url: string;
    fields: Record<string, string>;
    fileKey: string;
};

export async function uploadToCloudinary(file: File): Promise<UploadedPdf> {
    const policyResponse = await fetch("/api/uploads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ size: file.size }),
    });
    const requestId = policyResponse.headers.get("x-request-id") ?? undefined;
    const policy = await readApiResponse<UploadPolicy>(policyResponse, "Could not authorize the PDF upload.");
    if (typeof policy.url !== "string" || typeof policy.fileKey !== "string" ||
        !policy.fields || typeof policy.fields !== "object") {
        throw new ApiError("Could not authorize the PDF upload.", policyResponse.status, requestId, "INVALID_UPLOAD_POLICY");
    }

    const form = new FormData();
    for (const [name, value] of Object.entries<string>(policy.fields)) {
        form.append(name, value);
    }
    form.append("file", file.slice(0, file.size, PDF_CONTENT_TYPE), file.name);

    const uploadResponse = await fetch(policy.url, { method: "POST", body: form }).catch(error => {
        throw new DiagnosticError("The PDF upload could not reach Cloudinary.", { cause: error });
    });
    if (uploadResponse.status === 401 || uploadResponse.status === 403) {
        throw new ApiError("Cloudinary rejected the upload. Check the configured API credentials and permissions.", uploadResponse.status, requestId, "CLOUDINARY_UPLOAD_FAILED");
    }
    const uploaded = uploadResponse.ok ? await uploadResponse.json().catch(() => null) : null;
    if (uploaded?.public_id !== policy.fileKey || uploaded?.resource_type !== "raw") {
        throw new ApiError("Could not upload the PDF. Please try again.", uploadResponse.status, requestId, "CLOUDINARY_UPLOAD_FAILED");
    }

    return { fileKey: policy.fileKey, fileName: file.name };
}
