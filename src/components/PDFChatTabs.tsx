"use client";
import type { DrizzleChat } from "@/lib/db/schema";
import { GripVertical } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import PDFViewer from "./PDFViewer";
import ChatComponent from "./ChatComponent";
import { SidebarTrigger } from "./ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

type Props = {
    currentChat: DrizzleChat;
};

const MIN_PDF_WIDTH = 30;
const MAX_PDF_WIDTH = 70;

function clampPdfWidth(width: number) {
    return Math.min(MAX_PDF_WIDTH, Math.max(MIN_PDF_WIDTH, width));
}

function DesktopChatPanels({ currentChat }: Props) {
    const [pdfWidth, setPdfWidth] = useState(50);
    const [isResizing, setIsResizing] = useState(false);
    const panelsRef = useRef<HTMLDivElement>(null);
    const pointerOffset = useRef(0);
    const pdfPanelId = useId();

    function startResize(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary || event.button !== 0) return;

        const divider = event.currentTarget.getBoundingClientRect();
        pointerOffset.current = event.clientX - (divider.left + divider.width / 2);
        event.currentTarget.setPointerCapture(event.pointerId);
        setIsResizing(true);
    }

    function resize(event: PointerEvent<HTMLDivElement>) {
        if (!event.currentTarget.hasPointerCapture(event.pointerId) || !panelsRef.current) return;

        const panels = panelsRef.current.getBoundingClientRect();
        const dividerWidth = event.currentTarget.getBoundingClientRect().width;
        const pdfPixels = event.clientX - panels.left - pointerOffset.current - dividerWidth / 2;
        setPdfWidth(clampPdfWidth(pdfPixels / (panels.width - dividerWidth) * 100));
    }

    function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
        switch (event.key) {
            case "ArrowLeft":
                setPdfWidth((width) => clampPdfWidth(width - 5));
                break;
            case "ArrowRight":
                setPdfWidth((width) => clampPdfWidth(width + 5));
                break;
            case "Home":
                setPdfWidth(MIN_PDF_WIDTH);
                break;
            case "End":
                setPdfWidth(MAX_PDF_WIDTH);
                break;
            default:
                return;
        }
        event.preventDefault();
    }

    return (
        <div
            ref={panelsRef}
            className={`hidden h-full md:grid ${isResizing ? "cursor-col-resize select-none" : ""}`}
            style={{ gridTemplateColumns: `minmax(0, ${pdfWidth}fr) 0.75rem minmax(0, ${100 - pdfWidth}fr)` }}
        >
            <div id={pdfPanelId} className={`min-h-0 bg-gray-800 p-2 ${isResizing ? "pointer-events-none" : ""}`}>
                <PDFViewer pdfUrl={currentChat.pdfUrl} />
            </div>
            <div
                role="separator"
                aria-label="PDF viewer width"
                aria-controls={pdfPanelId}
                aria-orientation="vertical"
                aria-valuemin={MIN_PDF_WIDTH}
                aria-valuemax={MAX_PDF_WIDTH}
                aria-valuenow={Math.round(pdfWidth)}
                tabIndex={0}
                onPointerDown={startResize}
                onPointerMove={resize}
                onLostPointerCapture={() => setIsResizing(false)}
                onKeyDown={resizeWithKeyboard}
                className="flex touch-none cursor-col-resize items-center justify-center border-x border-gray-700 bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-100 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-sky-400 active:bg-gray-700"
            >
                <GripVertical className="pointer-events-none size-3 shrink-0" aria-hidden="true" />
            </div>
            <div className={`min-h-0 ${isResizing ? "pointer-events-none" : ""}`}>
                <ChatComponent chatId={currentChat.id} />
            </div>
        </div>
    );
}

const PDFChatTabs = ({ currentChat }: Props) => {
    return (
        <div className="h-full min-w-0 flex-1">
            <DesktopChatPanels currentChat={currentChat} />
            <Tabs defaultValue="chat" className="h-full md:hidden">
                <div className="sticky top-0 z-10 flex shrink-0 items-center border-b bg-background p-3">
                    <SidebarTrigger className="md:hidden inline sticky right-0 w-5 p-2" />
                    <TabsList className="mx-auto min-w-0">
                        <TabsTrigger value="pdf" className="min-w-0">
                            <span className="truncate">{currentChat.pdfName}</span>
                        </TabsTrigger>
                        <TabsTrigger value="chat">Chat</TabsTrigger>
                    </TabsList>
                </div>
                <TabsContent value="pdf" className="min-h-0">
                    <PDFViewer pdfUrl={currentChat.pdfUrl} />
                </TabsContent>
                <TabsContent value="chat" className="min-h-0">
                    <ChatComponent chatId={currentChat.id} />
                </TabsContent>
            </Tabs>
        </div>
    );
};

export default PDFChatTabs;
