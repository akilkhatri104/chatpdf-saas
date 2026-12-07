export const PDF_CONTENT_TYPE = "application/pdf";
export const MAX_PDF_UPLOAD_BYTES = 10 * 1024 * 1024;

export class InvalidPdfUploadError extends Error {}
export class PdfDeliveryDeniedError extends Error {}

export function utcUploadDay(now = new Date()) {
    return now.toISOString().slice(0, 10);
}
