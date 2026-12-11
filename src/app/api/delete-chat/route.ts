import { readJsonBody, withApiLogging } from "@/lib/api-route";
import { isChatId, ownedChat } from "@/lib/chat-access";
import { deleteFromCloudinary } from "@/lib/cloudinary-server";
import { db } from "@/lib/db";
import { chats, messages } from "@/lib/db/schema";
import { deletePineconeNameSpace } from "@/lib/pinecone";
import { auth } from "@clerk/nextjs/server";
import { inArray } from "drizzle-orm";

export const POST = withApiLogging("chat.delete", { message: "Could not delete the chat. Please try again." }, async (request, log) => {
    log.setStage("authenticate");
    const { userId } = await auth();
    if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

    log.setStage("validate");
    const body = await readJsonBody(request);
    const chatId = body?.chatId;
    if (!isChatId(chatId)) return Response.json({ error: "A valid chat ID is required" }, { status: 400 });

    log.setStage("find-chat");
    const ownerFilter = ownedChat(chatId, userId);
    const [chat] = await db.select({ fileKey: chats.fileKey, vectorNamespace: chats.vectorNamespace }).from(chats).where(ownerFilter);
    if (!chat) return Response.json({ error: "Chat not found" }, { status: 404 });

    // Keep the row until both cleanups finish so an interrupted deletion can be retried.
    log.setStage("delete-storage");
    const [pdf, vectors] = await Promise.allSettled([
        deleteFromCloudinary(chat.fileKey),
        deletePineconeNameSpace(chat.vectorNamespace ?? chat.fileKey),
    ]);
    if (pdf.status === "rejected") log.error("delete.cloudinary-failed", pdf.reason, { chatId });
    if (vectors.status === "rejected") log.error("delete.pinecone-failed", vectors.reason, { chatId });
    if (pdf.status === "rejected" || vectors.status === "rejected") {
        return Response.json({ error: "Could not delete all chat files. Please try again." }, { status: 503 });
    }

    log.setStage("delete-chat");
    const ownedChatIds = db.select({ id: chats.id }).from(chats).where(ownerFilter);
    await db.batch([
        db.delete(messages).where(inArray(messages.chatId, ownedChatIds)),
        db.delete(chats).where(ownerFilter),
    ]);
    return Response.json({ message: "Chat deleted" });
});
