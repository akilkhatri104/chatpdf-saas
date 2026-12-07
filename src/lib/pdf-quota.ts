import "server-only";

import { and, eq, notExists } from "drizzle-orm";
import { db } from "@/lib/db";
import { chats, pdfDailyUsage } from "@/lib/db/schema";
import { utcUploadDay } from "@/lib/pdf-upload";
import { hasProAccess } from "@/lib/razorpay";

export const freeLimitResponse = {
    code: "FREE_PDF_LIMIT",
    error: "You have used your one free PDF for today. Try again after midnight UTC or upgrade to Pro.",
};

export async function hasReachedPdfLimit(userId: string) {
    if (await hasProAccess(userId)) return false;
    const [usage] = await db.select({ userId: pdfDailyUsage.userId }).from(pdfDailyUsage)
        .where(and(eq(pdfDailyUsage.userId, userId), eq(pdfDailyUsage.day, utcUploadDay()))).limit(1);
    return !!usage;
}

export async function reservePdfUpload(userId: string, fileKey: string) {
    if (await hasProAccess(userId)) return { allowed: true as const };

    const day = utcUploadDay();
    const [reservation] = await db.insert(pdfDailyUsage).values({ userId, day, fileKey })
        .onConflictDoNothing().returning({ day: pdfDailyUsage.day });
    return reservation
        ? { allowed: true as const, day }
        : { allowed: false as const };
}

export async function releasePdfUpload(userId: string, day: string, fileKey: string) {
    await db.delete(pdfDailyUsage).where(and(
        eq(pdfDailyUsage.userId, userId),
        eq(pdfDailyUsage.day, day),
        eq(pdfDailyUsage.fileKey, fileKey),
        notExists(db.select({ id: chats.id }).from(chats)
            .where(and(eq(chats.userId, userId), eq(chats.fileKey, fileKey)))),
    ));
}
