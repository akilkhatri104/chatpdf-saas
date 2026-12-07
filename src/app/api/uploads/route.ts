import { MAX_PDF_UPLOAD_BYTES } from "@/lib/pdf-upload";
import { readJsonBody, withApiLogging } from "@/lib/api-route";
import { freeLimitResponse, hasReachedPdfLimit } from "@/lib/pdf-quota";
import { authorizePdfUpload } from "@/lib/cloudinary-server";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

export const POST = withApiLogging("pdf.authorize-upload", { message: "Could not authorize the PDF upload." }, async (request, log) => {
    log.setStage("authenticate");
    const { userId } = await auth();
    if (!userId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    log.setStage("validate");
    const body = await readJsonBody(request);
    const size = body?.size;
    if (typeof size !== "number" || !Number.isInteger(size) || size <= 0 || size > MAX_PDF_UPLOAD_BYTES) {
        return NextResponse.json({ error: "Select a PDF of 10 MB or less." }, { status: 400 });
    }

    log.setStage("check-quota");
    if (await hasReachedPdfLimit(userId)) {
        return NextResponse.json(freeLimitResponse, { status: 402 });
    }
    log.setStage("sign-upload");
    return NextResponse.json(authorizePdfUpload(userId), {
        headers: { "Cache-Control": "no-store" },
    });
});
