import { NextResponse } from "next/server";
import { z } from "zod";
import { syncSubscriptionWebhook } from "@/lib/razorpay";
import { verifyRazorpaySignature } from "@/lib/razorpay-signatures";

const subscriptionEvents = new Set([
    "subscription.authenticated", "subscription.activated", "subscription.charged",
    "subscription.completed", "subscription.updated", "subscription.pending",
    "subscription.halted", "subscription.cancelled", "subscription.paused",
    "subscription.resumed", "subscription.expired",
]);

const eventSchema = z.object({ event: z.string(), payload: z.unknown() });
const subscriptionPayload = z.object({
    subscription: z.object({ entity: z.object({ id: z.string().regex(/^sub_[a-zA-Z0-9]+$/) }) }),
});

export async function POST(request: Request) {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return NextResponse.json({ error: "Webhook is unavailable." }, { status: 503 });

    const body = await request.text();
    const signature = request.headers.get("x-razorpay-signature") ?? "";
    if (!verifyRazorpaySignature(body, signature, secret)) {
        return NextResponse.json({ error: "Invalid webhook signature." }, { status: 400 });
    }

    try {
        const event = eventSchema.safeParse(JSON.parse(body));
        if (!event.success) return NextResponse.json({ error: "Invalid webhook body." }, { status: 400 });
        if (subscriptionEvents.has(event.data.event)) {
            const payload = subscriptionPayload.safeParse(event.data.payload);
            if (!payload.success) return NextResponse.json({ error: "Invalid subscription." }, { status: 400 });
            await syncSubscriptionWebhook(payload.data.subscription.entity.id);
        }
        return NextResponse.json({ received: true });
    } catch (error) {
        if (error instanceof SyntaxError) {
            return NextResponse.json({ error: "Invalid webhook body." }, { status: 400 });
        }
        console.error("Could not reconcile Razorpay webhook", error);
        return NextResponse.json({ error: "Webhook reconciliation failed." }, { status: 503 });
    }
}
