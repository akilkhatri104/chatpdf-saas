"use client";

import { uploadToS3 } from "@/lib/s3";
import { MAX_PDF_UPLOAD_BYTES, PDF_CONTENT_TYPE } from "@/lib/pdf-upload";
import { useMutation } from "@tanstack/react-query";
import { Inbox, Loader2 } from "lucide-react";
import { useDropzone } from "react-dropzone";
import axios from "axios";
import { toast } from 'react-hot-toast'
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";

const FileUpload = () => {
    const router = useRouter()
    const [limitReached, setLimitReached] = useState(false);
    const { mutate, isPending } = useMutation({
        mutationFn: async (file: File) => {
            const upload = await uploadToS3(file);
            const { data } = await axios.post<{ chatId: number }>("/api/create-chat", upload);
            return data;
        },
        onSuccess: ({ chatId }) => {
            toast.success("Chat created!");
            router.push(`/chat/${chatId}`);
        },
        onError: (error) => {
            if (axios.isAxiosError<{ code?: string }>(error) && error.response?.data?.code === "FREE_PDF_LIMIT") {
                setLimitReached(true);
                return;
            }
            const message = axios.isAxiosError<{ error?: string }>(error)
                ? error.response?.data?.error
                : error.message;
            toast.error(message || "Could not upload the PDF. Please try again.");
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
            mutate(file);
        },
        onDropRejected: () => {
            toast.error("Select one PDF file.");
        },
    });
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
