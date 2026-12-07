import { db } from "@/lib/db";
import { chats, DrizzleChat } from "@/lib/db/schema";
import { auth } from "@clerk/nextjs/server";
import {  desc, eq } from "drizzle-orm";
import React from "react";
import { redirect } from "next/navigation";
import ChatSideBar from "@/components/ChatSideBar";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import PDFChatTabs from "@/components/PDFChatTabs";

type Props = {
    params: Promise<{
        chatId: string;
    }>;
};

async function ChatPage({ params }: Props) {
    const { chatId } = await params;
    const { userId } = await auth();
    if (!userId) {
        return redirect("/sign-in");
    }

    const _chats = await db
        .select()
        .from(chats)
        .where(eq(chats.userId, userId))
        .orderBy(desc(chats.createdAt));

    if (!_chats) {
        return redirect("/");
    }
    

    const currentChat: DrizzleChat | undefined = _chats.find((chat) => chat.id === parseInt(chatId));
    if(!currentChat){
        return redirect('/')
    }
    
    return (
        <SidebarProvider>
            <ChatSideBar chats={_chats} chatId={parseInt(chatId)} />

            <main className="flex h-dvh min-w-0 flex-1 bg-gray-900 text-gray-200">
                <SidebarTrigger className="hidden md:grid"/>
                <PDFChatTabs currentChat={currentChat} />
            </main>
        </SidebarProvider>
    );
}

export default ChatPage;
