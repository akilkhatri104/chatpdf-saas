import { MAX_PDF_UPLOAD_BYTES } from "@/lib/pdf-upload";
import { freeLimitResponse, hasReachedPdfLimit } from "@/lib/pdf-quota";
import { authorizePdfUpload } from "@/lib/s3-server";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
    const { userId } = await auth();
    if (!userId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const size = body?.size;
    if (!Number.isInteger(size) || size <= 0 || size > MAX_PDF_UPLOAD_BYTES) {
        return NextResponse.json({ error: "Select a PDF of 10 MB or less." }, { status: 400 });
    }

    try {
        if (await hasReachedPdfLimit(userId)) {
            return NextResponse.json(freeLimitResponse, { status: 402 });
        }
        return NextResponse.json(await authorizePdfUpload(userId), {
            headers: { "Cache-Control": "no-store" },
        });
    } catch (error) {
        console.error("Failed to authorize PDF upload:", error);
        return NextResponse.json({ error: "Could not authorize the PDF upload." }, { status: 500 });
    }
}
