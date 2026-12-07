import { PDF_CONTENT_TYPE } from "./pdf-upload";
import { ApiError, readApiResponse } from "./api-client";
import { DiagnosticError } from "./logging";

export type UploadedPdf = { fileKey: string; fileName: string };

type UploadPolicy = {
    url: string;
    fields: Record<string, string>;
    fileKey: string;
};

export async function uploadToS3(file: File): Promise<UploadedPdf> {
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
    // S3 expects the file to be the final field.
    form.append("file", file.slice(0, file.size, PDF_CONTENT_TYPE), file.name);

    const uploadResponse = await fetch(policy.url, { method: "POST", body: form }).catch(error => {
        throw new DiagnosticError("The PDF upload could not reach S3.", { cause: error });
    });
    if (!uploadResponse.ok) {
        throw new ApiError("Could not upload the PDF. Please try again.", uploadResponse.status, requestId, "S3_UPLOAD_FAILED");
    }

    return { fileKey: policy.fileKey, fileName: file.name };
}
