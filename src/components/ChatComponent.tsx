"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { Button } from "@/components/ui/button";
import { Send } from "lucide-react";
import MessageList from "./MessageList";
import { useQuery } from "@tanstack/react-query";
import { ApiError, postJson, readApiResponse } from "@/lib/api-client";
import { toUIMessages } from "@/lib/chat-messages";
import { chatResponseError, chatSaveError } from "@/lib/chat-errors";
import { createLogger, DiagnosticError } from "@/lib/logging";

const logger = createLogger("chat.client");
const historyError = "Could not load the chat history.";

type Props = { chatId: number };
type SavedMessage = Parameters<typeof toUIMessages>[0][number];

function ChatComponent({ chatId }: Props) {
    const { data, error, isPending, isFetching, refetch } = useQuery({
        queryKey: ["chat", chatId],
        queryFn: async ({ signal }) => {
            const response = await postJson<{ messages: SavedMessage[] }>(
                "/api/get-messages", { chatId }, historyError, signal,
            );
            if (!Array.isArray(response?.messages)) {
                throw new DiagnosticError("The chat history response did not contain messages.");
            }
            return toUIMessages(response.messages);
        },
        retry: (failureCount, error) => failureCount < 2 && (!(error instanceof ApiError) || error.status >= 500),
    });

    useEffect(() => {
        if (error) {
            logger.error("history.failed", error, {
                chatId,
                requestId: error instanceof ApiError ? error.requestId : undefined,
            });
        }
    }, [chatId, error]);

    if (isPending) return <MessageList messages={[]} isLoading status="ready" />;

    return (
        <div className="flex h-full min-h-0 flex-col">
            {error && (
                <div className="flex items-center gap-3 border-b p-3">
                    <p role="alert" className="text-sm text-red-300">{error instanceof ApiError ? error.message : historyError}</p>
                    <Button type="button" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
                        Retry history
                    </Button>
                </div>
            )}
            {data && <ChatSession key={chatId} chatId={chatId} initialMessages={data} />}
        </div>
    );
}

function ChatSession({ chatId, initialMessages }: Props & { initialMessages: UIMessage[] }) {
    const [input, setInput] = useState("");
    const [failure, setFailure] = useState<string | null>(null);
    const requestId = useRef<string | undefined>(undefined);
    const transport = useMemo(() => new DefaultChatTransport({
        api: "/api/chat",
        body: { chatId },
        fetch: async (url, options) => {
            const response = await fetch(url, options);
            requestId.current = response.headers.get("x-request-id") ?? undefined;
            if (!response.ok) await readApiResponse(response, chatResponseError);
            return response;
        },
    }), [chatId]);

    function handleAnswerError(error: unknown) {
        logger.error("answer.failed", error, { chatId, requestId: requestId.current });
        if (error instanceof ApiError) setFailure(error.message);
        else setFailure(error instanceof Error && error.message === chatSaveError ? chatSaveError : chatResponseError);
    }

    const { sendMessage, regenerate, messages, status } = useChat({
        transport,
        messages: initialMessages,
        onError: handleAnswerError,
    });
    const busy = status === "submitted" || status === "streaming";

    async function requestAnswer(action: () => Promise<void>) {
        requestId.current = undefined;
        setFailure(null);
        try {
            await action();
        } catch (error) {
            handleAnswerError(error);
        }
    }

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!input.trim() || busy) return;
        void requestAnswer(() => sendMessage({ text: input }));
        setInput("");
    }

    return (
        <div className="flex h-full min-h-0 w-full flex-col bg-gray-900 text-gray-200">
            <div className="sticky top-0 z-20 h-fit border-b bg-gray-900 p-3">
                <h3 className="text-xl font-bold">Chat</h3>
            </div>

            <div id="chat-container" className="flex-1 overflow-y-auto">
                <MessageList messages={messages} isLoading={false} status={status} />
            </div>

            {failure && (
                <div className="flex items-center gap-3 border-t px-3 py-2">
                    <p role="alert" className="text-sm text-red-300">{failure}</p>
                    {messages.length > 0 && (
                        <Button type="button" variant="outline" disabled={busy} onClick={() => void requestAnswer(regenerate)}>
                            Retry answer
                        </Button>
                    )}
                </div>
            )}

            <form onSubmit={handleSubmit} className="sticky bottom-0 z-20 flex items-center justify-center gap-2 border-t bg-gray-800 p-2">
                <textarea
                    rows={1}
                    aria-label="Question"
                    placeholder="Ask a question… (Shift+Enter for a new line)"
                    className="field-sizing-content max-h-40 min-h-9 min-w-0 flex-1 resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-ring"
                    value={input}
                    onChange={event => setInput(event.target.value)}
                    onKeyDown={event => {
                        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                        event.preventDefault();
                        if (!event.repeat) event.currentTarget.form?.requestSubmit();
                    }}
                />
                <Button type="submit" disabled={busy || !input.trim()} aria-label="Send question">
                    <Send className="h-4 w-4" />
                </Button>
            </form>
        </div>
    );
}

export default ChatComponent;
