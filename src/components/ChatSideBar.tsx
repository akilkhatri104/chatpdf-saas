"use client";
import { DrizzleChat } from "@/lib/db/schema";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Ellipsis, MessageCircle, PlusCircle, Trash2, Pen } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "./ui/button";
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    Sidebar,
    SidebarContent,
    SidebarFooter,
    SidebarHeader,
} from "@/components/ui/sidebar";
import { Input } from "./ui/input";
import toast from "react-hot-toast";
import { ApiError, postJson } from "@/lib/api-client";
import { createLogger } from "@/lib/logging";
import { useRouter } from "next/navigation";
import { SubscribeButton } from "./SubscribeButton";

type Props = {
    chats: DrizzleChat[];
    chatId: number;
};

const menuItemClass = "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 outline-none focus:bg-accent focus:text-accent-foreground";
const logger = createLogger("chat.actions");

function ChatActions({ chat }: { chat: DrizzleChat }) {
    const router = useRouter();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const [action, setAction] = useState<"rename" | "delete">("rename");
    const [dialogOpen, setDialogOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const isRename = action === "rename";
    const chatName = chat.chatName || chat.pdfName;

    function openDialog(action: "rename" | "delete") {
        setAction(action);
        setFailure(null);
        setDialogOpen(true);
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const payload = isRename
            ? { chatId: chat.id, chatName: new FormData(event.currentTarget).get("chatName") }
            : { chatId: chat.id };

        const fallback = isRename ? "Could not rename the chat." : "Could not delete the chat.";
        setFailure(null);
        setPending(true);
        try {
            await postJson(isRename ? "/api/rename-chat" : "/api/delete-chat", payload, fallback);
            setDialogOpen(false);
            toast.success(isRename ? "Chat Renamed!" : "Chat Deleted!");
            router.refresh();
        } catch (error) {
            logger.error(`${action}.failed`, error, {
                chatId: chat.id,
                requestId: error instanceof ApiError ? error.requestId : undefined,
            });
            setFailure(error instanceof ApiError ? error.message : fallback);
        } finally {
            setPending(false);
        }
    }

    return (
        <>
            <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                    <Button ref={triggerRef} variant="ghost" size="icon" aria-label={`Actions for ${chatName}`}>
                        <Ellipsis />
                    </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                    <DropdownMenu.Content
                        align="end"
                        sideOffset={4}
                        className="z-50 min-w-36 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
                        onCloseAutoFocus={(event) => {
                            if (dialogOpen) event.preventDefault();
                        }}
                    >
                        <DropdownMenu.Item className={menuItemClass} onSelect={() => openDialog("rename")}>
                            <Pen className="size-4" /> Rename
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                            className={`${menuItemClass} text-red-600 focus:text-red-600 dark:text-red-400 dark:focus:text-red-400`}
                            onSelect={() => openDialog("delete")}
                        >
                            <Trash2 className="size-4" /> Delete
                        </DropdownMenu.Item>
                    </DropdownMenu.Content>
                </DropdownMenu.Portal>
            </DropdownMenu.Root>

            <Dialog open={dialogOpen} onOpenChange={open => { if (!pending) setDialogOpen(open); }}>
                <DialogContent
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        triggerRef.current?.focus();
                    }}
                >
                    <DialogHeader>
                        <DialogTitle>{isRename ? "Rename Chat" : "Delete Chat?"}</DialogTitle>
                        {!isRename && (
                            <DialogDescription>
                                This permanently deletes the chat and its messages.
                            </DialogDescription>
                        )}
                    </DialogHeader>
                    <form onSubmit={handleSubmit} className="space-y-3">
                        {isRename && (
                            <Input name="chatName" aria-label="Chat name" placeholder="Chat name" defaultValue={chatName} required disabled={pending} />
                        )}
                        {failure && <p role="alert" className="text-sm text-red-300">{failure}</p>}
                        <DialogFooter>
                            <DialogClose asChild>
                                <Button type="button" disabled={pending}>Cancel</Button>
                            </DialogClose>
                            <Button type="submit" variant={isRename ? "default" : "destructive"} disabled={pending}>
                                {pending ? (isRename ? "Saving…" : "Deleting…") : (isRename ? "Save" : "Delete")}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    );
}

const ChatSideBar = ({ chats, chatId }: Props) => {
    return (
        <Sidebar className="w-64 h-screen bg-gray-900 text-gray-200 dark:bg-gray-800 dark:text-gray-300">
            <SidebarHeader>
                <Link href="/">
                    <Button className="border-dashed border border-white w-full">
                        <PlusCircle className="mr-2 h-4 w-4" /> New Chat
                    </Button>
                </Link>
            </SidebarHeader>
            <SidebarContent>
                {chats.map((chat) => (
                    <div key={chat.id} className={`flex items-center rounded-md text-gray-300 hover:bg-gray-800 ${chat.id === chatId ? "bg-gray-700" : ""}`}>
                        <Link
                            href={`/chat/${chat.id}`}
                            className="flex min-w-0 flex-1 items-center gap-2 p-2"
                            title={chat.chatName || chat.pdfName}
                            aria-current={chat.id === chatId ? "page" : undefined}
                        >
                            <MessageCircle className="shrink-0" />
                            <span className="truncate text-sm">{chat.chatName || chat.pdfName}</span>
                        </Link>
                        <ChatActions chat={chat} />
                    </div>
                ))}
            </SidebarContent>
            <SidebarFooter>
                <Button asChild variant="outline" className="w-full">
                    <Link href="/" className="">Home</Link>
                </Button>
                <SubscribeButton variant="outline" className="w-full" />
            </SidebarFooter>
        </Sidebar>
    );
};


export default ChatSideBar;
