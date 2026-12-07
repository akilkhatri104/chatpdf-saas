import { PDFParse } from "pdf-parse";

export async function extractPDFPages(data: Uint8Array) {
    const parser = new PDFParse({ data });
    try {
        const result = await parser.getText();
        return result.pages.map(page => ({
            pageContent: page.text,
            metadata: { loc: { pageNumber: page.num } },
        }));
    } finally {
        await parser.destroy();
    }
}
