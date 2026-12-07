import { db } from "@/lib/db";
import { chats } from "@/lib/db/schema";
import { loadS3IntoPinecone } from "@/lib/pinecone";
import { freeLimitResponse, releasePdfUpload, reservePdfUpload } from "@/lib/pdf-quota";
import { getS3Url, isUserUploadKey } from "@/lib/s3-server";
import { auth } from "@clerk/nextjs/server";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const body = await request.json().catch(() => null);
        const { fileKey, fileName } = body ?? {};
        if (typeof fileKey !== "string" || typeof fileName !== "string" || !fileName.trim()) {
            return NextResponse.json({ error: "Missing fileKey or fileName" }, { status: 400 });
        }

        if (!isUserUploadKey(fileKey, userId)) {
            return NextResponse.json({ error: "Upload not found" }, { status: 404 });
        }

        const [existing] = await db.select({ chatId: chats.id }).from(chats)
            .where(and(eq(chats.userId, userId), eq(chats.fileKey, fileKey))).limit(1);
        if (existing) {
            return NextResponse.json({ ...existing, success: true });
        }

        const quota = await reservePdfUpload(userId, fileKey);
        if (!quota.allowed) {
            return NextResponse.json(freeLimitResponse, { status: 402 });
        }

        try {
            const pdfUrl = getS3Url(fileKey);
            await loadS3IntoPinecone(fileKey);
            const [chat] = await db.insert(chats).values({
                fileKey,
                pdfName: fileName,
                pdfUrl,
                userId,
            }).returning({ chatId: chats.id });
            return NextResponse.json({ chatId: chat.chatId, success: true });
        } catch (error) {
            if (quota.day) await releasePdfUpload(userId, quota.day, fileKey);
            throw error;
        }
    } catch (error) {
        console.error("Failed to create chat:", error);
        return NextResponse.json({ error: "Could not create the chat." }, { status: 500 });
    }
}
