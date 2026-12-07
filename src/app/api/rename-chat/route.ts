import { readJsonBody, withApiLogging } from "@/lib/api-route";
import { isChatId, ownedChat } from "@/lib/chat-access";
import { db } from "@/lib/db";
import { chats } from "@/lib/db/schema";
import { auth } from "@clerk/nextjs/server";

export const POST = withApiLogging("chat.rename", { message: "Could not rename the chat." }, async (request, log) => {
    log.setStage("authenticate");
    const { userId } = await auth();
    if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

    log.setStage("validate");
    const { chatId, chatName } = await readJsonBody(request) ?? {};
    if (!isChatId(chatId) || typeof chatName !== "string" || !chatName.trim()) {
        return Response.json({ error: "A valid chat ID and name are required." }, { status: 400 });
    }

    log.setStage("update-chat");
    const [updated] = await db.update(chats).set({ chatName: chatName.trim() })
        .where(ownedChat(chatId, userId)).returning({ id: chats.id });
    if (!updated) return Response.json({ error: "Chat not found" }, { status: 404 });

    return Response.json({ message: "Chat renamed" });
});
