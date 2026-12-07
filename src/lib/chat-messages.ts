import type { UIMessage } from "ai";

// Existing database rows store assistant replies with the legacy "system" role.
export function toUIMessages(messages: {
    id: string | number;
    role: string;
    content: string;
}[]): UIMessage[] {
    return messages.map(message => ({
        id: String(message.id),
        role: message.role === "user" ? "user" : "assistant",
        parts: [{ type: "text", text: message.content }],
    }));
}
