import { isChatId, ownedChat } from "@/lib/chat-access";
import { db } from "@/lib/db";
import { chats, messages } from "@/lib/db/schema";
import { auth } from "@clerk/nextjs/server";
import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
    const { userId } = await auth();
    if (!userId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const chatId = body?.chatId;
    if (!isChatId(chatId)) {
        return NextResponse.json({ error: "A valid chat ID is required" }, { status: 400 });
    }

    const rows = await db.select({ message: messages })
        .from(chats)
        .leftJoin(messages, eq(messages.chatId, chats.id))
        .where(ownedChat(chatId, userId))
        .orderBy(asc(messages.id));
    if (rows.length === 0) {
        return NextResponse.json({ error: "Chat not found" }, { status: 404 });
    }

    return NextResponse.json({ messages: rows.flatMap(({ message }) => message ? [message] : []) });
}
