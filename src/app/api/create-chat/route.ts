import { readJsonBody, withApiLogging } from "@/lib/api-route";
import { getCloudinaryUrl, isUserUploadKey } from "@/lib/cloudinary-server";
import { db } from "@/lib/db";
import { chats } from "@/lib/db/schema";
import { loadPdfIntoPinecone } from "@/lib/index-pdf";
import { InvalidPdfUploadError, PdfDeliveryDeniedError } from "@/lib/pdf-upload";
import { freeLimitResponse, releasePdfUpload, reservePdfUpload } from "@/lib/pdf-quota";
import { auth } from "@clerk/nextjs/server";
import { and, eq } from "drizzle-orm";

export const POST = withApiLogging("chat.create", { message: "Could not create the chat." }, async (request, log) => {
    log.setStage("authenticate");
    const { userId } = await auth();
    if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

    log.setStage("validate");
    const { fileKey, fileName } = await readJsonBody(request) ?? {};
    if (typeof fileKey !== "string" || typeof fileName !== "string" || !fileName.trim()) {
        return Response.json({ error: "Missing fileKey or fileName" }, { status: 400 });
    }
    if (!isUserUploadKey(fileKey, userId)) return Response.json({ error: "Upload not found" }, { status: 404 });

    log.setStage("find-existing-chat");
    const [existing] = await db.select({ chatId: chats.id }).from(chats)
        .where(and(eq(chats.userId, userId), eq(chats.fileKey, fileKey))).limit(1);
    if (existing) return Response.json({ ...existing, success: true });

    log.setStage("reserve-quota");
    const quota = await reservePdfUpload(userId, fileKey);
    if (!quota.allowed) return Response.json(freeLimitResponse, { status: 402 });

    try {
        log.setStage("index-pdf");
        const pdfUrl = getCloudinaryUrl(fileKey);
        const embeddingProfile = await loadPdfIntoPinecone(fileKey);
        log.setStage("save-chat");
        const [chat] = await db.insert(chats).values({
            fileKey,
            ...embeddingProfile,
            pdfName: fileName,
            pdfUrl,
            userId,
        }).returning({ chatId: chats.id });
        return Response.json({ chatId: chat.chatId, success: true });
    } catch (error) {
        if (quota.day) {
            try {
                await releasePdfUpload(userId, quota.day, fileKey);
            } catch (cleanupError) {
                log.error("upload.quota-release-failed", cleanupError);
            }
        }
        if (error instanceof InvalidPdfUploadError) {
            log.setStage("invalid-pdf");
            return Response.json({ error: error.message }, { status: 422 });
        }
        if (error instanceof PdfDeliveryDeniedError) {
            log.setStage("pdf-delivery-denied");
            return Response.json({ error: error.message }, { status: 503 });
        }
        throw error;
    }
});
