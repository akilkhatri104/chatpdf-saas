"use client";

import { uploadToCloudinary, type UploadedPdf } from "@/lib/cloudinary-upload";
import { ApiError, postJson } from "@/lib/api-client";
import { createLogger, DiagnosticError } from "@/lib/logging";
import { MAX_PDF_UPLOAD_BYTES, PDF_CONTENT_TYPE } from "@/lib/pdf-upload";
import { useMutation } from "@tanstack/react-query";
import { Inbox, Loader2 } from "lucide-react";
import { useDropzone } from "react-dropzone";
import { toast } from 'react-hot-toast'
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { Button } from "./ui/button";

const logger = createLogger("pdf.upload");
const uploadError = "Could not upload the PDF. Please try again.";
type UploadAttempt = { file: File; uploaded?: UploadedPdf };

const FileUpload = () => {
    const router = useRouter()
    const [limitReached, setLimitReached] = useState(false);
    const { mutate, isPending, error, variables } = useMutation({
        mutationFn: async (attempt: UploadAttempt) => {
            attempt.uploaded ??= await uploadToCloudinary(attempt.file);
            const data = await postJson<{ chatId: number }>("/api/create-chat", attempt.uploaded, uploadError);
            if (!Number.isSafeInteger(data?.chatId) || data.chatId <= 0) {
                throw new DiagnosticError("The create-chat response did not include a valid chat ID.");
            }
            return data;
        },
        onSuccess: ({ chatId }) => {
            toast.success("Chat created!");
            router.push(`/chat/${chatId}`);
        },
        onError: (error) => {
            if (error instanceof ApiError && error.code === "FREE_PDF_LIMIT") {
                setLimitReached(true);
                return;
            }
            logger.error("upload.failed", error, {
                requestId: error instanceof ApiError ? error.requestId : undefined,
            });
        },
    });
    const { getInputProps, getRootProps } = useDropzone({
        accept: {
            [PDF_CONTENT_TYPE]: [".pdf"],
        },
        disabled: isPending,
        maxFiles: 1,
        onDropAccepted: ([file]) => {
            if (!file || file.size === 0 || file.size > MAX_PDF_UPLOAD_BYTES) {
                toast.error("Select a PDF of 10 MB or less.");
                return;
            }
            setLimitReached(false);
            mutate({ file });
        },
        onDropRejected: () => {
            toast.error("Select one PDF file.");
        },
    });
    const canRetry = !(error instanceof ApiError) || error.status >= 500 || error.status === 429 ||
        error.code === "CLOUDINARY_UPLOAD_FAILED" || error.code === "INVALID_UPLOAD_POLICY";
    return (
        <div className="p-2 rounded-xl bg-gray-800">
            <div
                {...getRootProps()}
                className="flex flex-col items-center justify-center w-full h-64 border-2 border-dashed border-gray-600 rounded-lg cursor-pointer"
            >
                <input {...getInputProps()} />
                {isPending ? (
                    <>
                        <Loader2 className="h-10 w-10 animate-spin text-white" />
                        <p className="mt-2 text-sm">Uploading the PDF...</p>
                    </>
                ) : (
                    <>
                        <Inbox className="w-10 h-10" />
                        <p className="mt-2 text-sm">Drop PDF here</p>
                    </>
                )}

            </div>
            {error && !limitReached && (
                <div className="space-y-2 p-3">
                    <p role="alert" className="text-sm">{error instanceof ApiError ? error.message : uploadError}</p>
                    {canRetry && variables && (
                        <Button type="button" variant="outline" onClick={() => mutate(variables)}>Retry upload</Button>
                    )}
                </div>
            )}
            {limitReached && (
                <p role="status" className="p-3 text-sm text-white">
                    You’ve used today’s free PDF. Upload again after midnight UTC or{" "}
                    <Link href="/subscription" className="font-semibold underline underline-offset-2">upgrade to Pro</Link>.
                </p>
            )}
        </div>
    );
};

export default FileUpload;
