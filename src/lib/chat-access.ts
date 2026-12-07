import { and, eq } from "drizzle-orm";
import { chats } from "@/lib/db/schema";

export function isChatId(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) &&
        value > 0 && value <= 2_147_483_647;
}

export function ownedChat(chatId: number, userId: string) {
    return and(eq(chats.id, chatId), eq(chats.userId, userId));
}
