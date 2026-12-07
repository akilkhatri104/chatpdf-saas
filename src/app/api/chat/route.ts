import { getContext } from "@/lib/context";
import { db } from "@/lib/db";
import { chats,messages as messagesSchema } from "@/lib/db/schema";
import { google } from "@ai-sdk/google";
import { streamText, convertToModelMessages, UIMessage } from "ai";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

// export const runtime = "edge";

// const google = createGoogleGenerativeAI({
//     apiKey: process.env.GOOGLE_GEMINI_API_KEY!,
// });

export async function POST(req: Request) {
    try {
        const llmModel = process.env.GOOGLE_GENERATIVE_AI_LLM_MODEL
        if(!llmModel){
            throw new Error("`GOOGLE_GENERATIVE_AI_LLM_MODEL` not configured in envrionment")
        }
        const { messages, chatId }: { messages: UIMessage[]; chatId: number } = await req.json();
        console.log("Received request:: POST /api/chat :: ", { messages, chatId });
        const _chats = await db
            .select()
            .from(chats)
            .where(eq(chats.id, chatId));

        console.log("Found chats:: ", _chats);

        if (_chats.length !== 1) {
            console.log("Error:: Chat not found");
            return NextResponse.json(
                { error: "Chat not found" },
                { status: 404 }
            );
        }
        const fileKey = _chats[0].fileKey;
        const lastMessage = messages[messages.length - 1];
        const lastMessageText = lastMessage.parts
            .filter(part => part.type === 'text')
            .map(part => part.text).join('');
        console.log("Getting context for last message:: ", lastMessageText);
        const context = await getContext(lastMessageText, fileKey);
        console.log("Context:: ", context);

        const prompt = {
            role: "system" as const,
            content: `AI assistant is a brand new, powerful, human-like artificial intelligence. The AI will be provided some context/text from a PDF and the AI will give answers based on the following instructions:
              The traits of AI include expert knowledge, helpfulness, cleverness, and articulateness.
              AI is a well-behaved and well-mannered individual.
              AI is always friendly, kind, and inspiring, and he is eager to provide vivid and thoughtful responses to the user.
              AI has the sum of all knowledge in their brain, and is able to accurately answer nearly any question about any topic in conversation.
              AI assistant is a big fan of Pinecone and Vercel.
              START CONTEXT BLOCK
              ${context}
              END OF CONTEXT BLOCK
              AI assistant will take into account any CONTEXT BLOCK that is provided in a conversation.
              If the context does not provide the answer to question, the AI assistant will say, "I'm sorry, but I don't know the answer to that question".
              AI assistant will not apologize for previous responses, but instead will indicated new information was gained.
              AI assistant will not invent anything that is not drawn directly from the context.
              `,
        };

        const result = streamText({
            model: google(llmModel),
            messages: [prompt, ...await convertToModelMessages(messages.filter(msg => msg.role === 'user'))],
            
            onFinish: async (message) => {
                console.log("Finished streaming:: ", message);
                await db.insert(messagesSchema).values({
                    role: 'system',
                    content: message.text,
                    chatId: chatId,
                })
            }
        });

        await db.insert(messagesSchema).values({
            role: 'user',
            content: lastMessageText,
            chatId: chatId,
        })

        console.log("Returning response:: ");
        return result.toUIMessageStreamResponse();
    } catch (error) {
        console.error("Error:: POST /api/chat :: ", error);
        return new Response(
            JSON.stringify({ error: "Internal Server Error" }),
            { status: 500 }
        );
    }
}
