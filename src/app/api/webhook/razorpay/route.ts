import { NextResponse } from "next/server";
import { z } from "zod";
import { syncSubscriptionWebhook } from "@/lib/razorpay";
import { verifyRazorpaySignature } from "@/lib/razorpay-signatures";
import { withApiLogging } from "@/lib/api-route";
import { DiagnosticError } from "@/lib/logging";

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

export const POST = withApiLogging("billing.webhook", { message: "Webhook reconciliation failed.", status: 503 }, async (request, log) => {
    log.setStage("configure");
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) throw new DiagnosticError("RAZORPAY_WEBHOOK_SECRET is not configured.");

    log.setStage("verify-signature");
    const body = await request.text();
    const signature = request.headers.get("x-razorpay-signature") ?? "";
    if (!verifyRazorpaySignature(body, signature, secret)) {
        return NextResponse.json({ error: "Invalid webhook signature." }, { status: 400 });
    }

    log.setStage("validate");
    let json: unknown;
    try {
        json = JSON.parse(body);
    } catch {
        return NextResponse.json({ error: "Invalid webhook body." }, { status: 400 });
    }
    const event = eventSchema.safeParse(json);
    if (!event.success) return NextResponse.json({ error: "Invalid webhook body." }, { status: 400 });

    if (subscriptionEvents.has(event.data.event)) {
        const payload = subscriptionPayload.safeParse(event.data.payload);
        if (!payload.success) return NextResponse.json({ error: "Invalid subscription." }, { status: 400 });
        log.setStage("reconcile-subscription");
        await syncSubscriptionWebhook(payload.data.subscription.entity.id);
    }
    return NextResponse.json({ received: true });
});
