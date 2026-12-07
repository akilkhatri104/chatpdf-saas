import { isChatId, ownedChat } from "@/lib/chat-access";
import { db } from "@/lib/db";
import { chats, messages } from "@/lib/db/schema";
import { deletePineconeNameSpace } from "@/lib/pinecone";
import { deleteFromS3 } from "@/lib/s3-server";
import { auth } from "@clerk/nextjs/server";
import { inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const body = await request.json().catch(() => null);
        const chatId = body?.chatId;
        if (!isChatId(chatId)) {
            return NextResponse.json({ error: "A valid chat ID is required" }, { status: 400 });
        }

        const ownerFilter = ownedChat(chatId, userId);
        const ownedChatIds = db.select({ id: chats.id }).from(chats).where(ownerFilter);
        const [, [chat]] = await db.batch([
            db.delete(messages).where(inArray(messages.chatId, ownedChatIds)),
            db.delete(chats).where(ownerFilter).returning({ fileKey: chats.fileKey }),
        ]);
        if (!chat) {
            return NextResponse.json({ error: "Chat not found" }, { status: 404 });
        }

        const s3Result = await deleteFromS3(chat.fileKey);
        if (!s3Result.success) throw new Error(s3Result.error);

        const pineconeResult = await deletePineconeNameSpace(chat.fileKey);
        if (!pineconeResult.success) throw new Error(pineconeResult.error);

        return NextResponse.json({ message: "Chat deleted" });
    } catch (error) {
        console.error("Failed to delete chat:", error);
        return NextResponse.json({ error: "Could not delete the chat." }, { status: 500 });
    }
}
