import { PDFParse } from "pdf-parse";

export async function extractPDFPages(data: Uint8Array) {
    const parser = new PDFParse({ data });
    let extractionFailure: { error: unknown } | undefined;
    try {
        const result = await parser.getText();
        return result.pages.map(page => ({
            pageContent: page.text,
            metadata: { loc: { pageNumber: page.num } },
        }));
    } catch (error) {
        extractionFailure = { error };
        throw error;
    } finally {
        try {
            await parser.destroy();
        } catch (cleanupError) {
            if (extractionFailure) {
                throw new AggregateError([extractionFailure.error, cleanupError], "PDF extraction and cleanup failed.");
            }
            throw cleanupError;
        }
    }
}
