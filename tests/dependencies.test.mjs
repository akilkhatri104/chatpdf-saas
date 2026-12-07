import assert from 'node:assert/strict';
import test from 'node:test';
import { Chat } from '@ai-sdk/react';
import { DefaultChatTransport, convertToModelMessages, simulateReadableStream, streamText } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { extractPDFPages } from '../src/lib/pdf.ts';
import { toUIMessages } from '../src/lib/chat-messages.ts';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Streamdown } from 'streamdown';
import { math } from '@streamdown/math';

// A real two-page PDF with predictable content, without another PDF dependency.
function pdfFixture() {
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
        '',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
        '',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    for (const [index, text] of [[3, 'First page'], [5, 'Second page']]) {
        const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET\n`;
        objects[index] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`;
    }
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, index) => {
        offsets.push(Buffer.byteLength(pdf));
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xref = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    pdf += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new Uint8Array(Buffer.from(pdf));
}

test('PDF upgrade preserves page text and one-based citation numbers', async () => {
    const pages = await extractPDFPages(pdfFixture());
    assert.equal(pages.length, 2);
    assert.match(pages[0].pageContent, /First page/);
    assert.match(pages[1].pageContent, /Second page/);
    assert.deepEqual(pages.map(page => page.metadata.loc.pageNumber), [1, 2]);
});

test('PDF parser rejects invalid uploads', async () => {
    await assert.rejects(extractPDFPages(new Uint8Array(Buffer.from('not a PDF'))));
});

test('existing saved conversations remain readable with the new message format', () => {
    assert.deepEqual(toUIMessages([
        { id: 1, role: 'user', content: 'Question' },
        { id: 2, role: 'system', content: 'Saved answer' },
    ]), [
        { id: '1', role: 'user', parts: [{ type: 'text', text: 'Question' }] },
        { id: '2', role: 'assistant', parts: [{ type: 'text', text: 'Saved answer' }] },
    ]);
});

test('upgraded markdown renderer preserves math and blocks unsafe links', () => {
    const html = renderToStaticMarkup(React.createElement(Streamdown, {
        mode: 'static',
        plugins: { math },
    }, 'A formula:\n\n$$\nx^2\n$$\n\n[unsafe](javascript:alert%281%29)'));
    assert.match(html, /class="katex"/);
    assert.doesNotMatch(html, /href="javascript:/);
});

test('chat transport round-trips user messages, chat ID, and streamed assistant text', async () => {
    let savedAnswer;
    const model = new MockLanguageModelV3({
        doStream: {
            stream: simulateReadableStream({
                chunks: [
                    { type: 'text-start', id: 'answer' },
                    { type: 'text-delta', id: 'answer', delta: 'PDF answer' },
                    { type: 'text-end', id: 'answer' },
                    { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: {
                        inputTokens: { total: 1 }, outputTokens: { total: 2 },
                    } },
                ],
            }),
        },
    });
    const chat = new Chat({
        transport: new DefaultChatTransport({
            api: 'http://localhost/api/chat',
            body: { chatId: 42 },
            fetch: async (_url, init) => {
                const body = JSON.parse(init.body);
                assert.equal(body.chatId, 42);
                const messages = await convertToModelMessages(body.messages);
                assert.deepEqual(messages[0].content, [{ type: 'text', text: 'Question' }]);
                return streamText({
                    model, messages,
                    onFinish: ({ text }) => { savedAnswer = text; },
                }).toUIMessageStreamResponse();
            },
        }),
    });
    await chat.sendMessage({ text: 'Question' });
    assert.equal(chat.status, 'ready');
    assert.equal(chat.messages.at(-1).role, 'assistant');
    const textParts = chat.messages.at(-1).parts.filter(part => part.type === 'text');
    assert.equal(textParts.length, 1);
    assert.equal(textParts[0].text, 'PDF answer');
    assert.equal(textParts[0].state, 'done');
    assert.equal(savedAnswer, 'PDF answer');
});
