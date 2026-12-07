import "server-only";

import { randomUUID } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import Razorpay from "razorpay";
import type { Subscriptions } from "razorpay/dist/types/subscriptions";
import { type BillingStatus, billingStatus, isSubscriptionStatus, paidCoverage, providerDate } from "@/lib/billing-state";
import { db } from "@/lib/db";
import { type DrizzleUserSubscription, userSubscriptions } from "@/lib/db/schema";
import { verifyRazorpaySignature } from "@/lib/razorpay-signatures";
import { createLogger, DiagnosticError } from "@/lib/logging";

const checkoutLeaseMs = 2 * 60 * 1000;
const checkoutExpirySeconds = 60 * 60;
const logger = createLogger("billing.razorpay");
type StatusResult = { status: BillingStatus } | { error: string };

function razorpayConfig() {
    const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) throw new DiagnosticError("Razorpay credentials are not configured.");
    return { keyId, keySecret, client: new Razorpay({ key_id: keyId, key_secret: keySecret }) };
}

export async function getSubscription(userId: string) {
    const [subscription] = await db.select().from(userSubscriptions)
        .where(eq(userSubscriptions.userId, userId)).limit(1);
    return subscription ?? null;
}

// Each caller reads the current provider state. A revision check prevents an older
// concurrent fetch from overwriting a newer reconciliation or checkout attempt.
async function reconcileSubscription(subscription: DrizzleUserSubscription) {
    const subscriptionId = subscription.razorpaySubscriptionId;
    if (!subscriptionId) return subscription;

    const { client } = razorpayConfig();
    for (let attempt = 0; attempt < 3; attempt++) {
        const remote: Subscriptions.RazorpaySubscription = await client.subscriptions.fetch(subscriptionId);
        if (remote.id !== subscriptionId || remote.plan_id !== subscription.razorpayPlanId ||
            !isSubscriptionStatus(remote.status) ||
            !Number.isSafeInteger(remote.paid_count) || remote.paid_count < 0) {
            throw new DiagnosticError("Unexpected Razorpay subscription state.");
        }

        const currentEnd = providerDate(remote.current_end);
        const coverage = paidCoverage({
            paidCount: subscription.paidCount,
            paidThrough: subscription.paidThrough,
        }, { status: remote.status, paidCount: remote.paid_count, currentEnd });
        const [updated] = await db.update(userSubscriptions).set({
            ...coverage,
            subscriptionStatus: remote.status,
            currentStart: providerDate(remote.current_start),
            currentEnd,
            chargeAt: providerDate(remote.charge_at),
            billingVersion: sql`${userSubscriptions.billingVersion} + 1`,
        }).where(and(
            eq(userSubscriptions.id, subscription.id),
            eq(userSubscriptions.razorpaySubscriptionId, subscriptionId),
            eq(userSubscriptions.billingVersion, subscription.billingVersion),
        )).returning();

        if (updated) return updated;
        const latest = await getSubscription(subscription.userId);
        if (!latest || latest.razorpaySubscriptionId !== subscriptionId) return latest;
        subscription = latest;
    }
    throw new DiagnosticError("Unable to reconcile after concurrent subscription updates.");
}

export async function getBillingStatus(userId: string, refresh = false) {
    const subscription = await getSubscription(userId);
    return billingStatus(subscription && refresh ? await reconcileSubscription(subscription) : subscription);
}

export async function hasProAccess(userId: string) {
    const subscription = await getSubscription(userId);
    if (!subscription?.razorpaySubscriptionId) return false;
    const local = billingStatus(subscription);
    if (local.hasPro) return true;

    // Recover existing or renewing paid members even if their webhook is delayed.
    if (local.state === "verifying" || local.state === "awaiting_payment" ||
        local.state === "payment_failed" || local.state === "paused") {
        try {
            return billingStatus(await reconcileSubscription(subscription)).hasPro;
        } catch (error) {
            throw new DiagnosticError("Could not confirm subscription entitlements for upload.", { cause: error });
        }
    }
    return false;
}

export async function startCheckout(userId: string): Promise<StatusResult | { keyId: string; subscriptionId: string }> {
    const { keyId, client } = razorpayConfig();
    const planId = process.env.RAZORPAY_PRO_PLAN_ID;
    if (!planId) throw new DiagnosticError("RAZORPAY_PRO_PLAN_ID is not configured.");

    let subscription = await getSubscription(userId);
    if (subscription?.razorpaySubscriptionId) {
        subscription = await reconcileSubscription(subscription);
    }
    const status = billingStatus(subscription);
    if (!status.canCheckout) return { status };
    if (status.state === "awaiting_payment" && subscription?.razorpaySubscriptionId) {
        return { keyId, subscriptionId: subscription.razorpaySubscriptionId };
    }

    const checkoutClaim = randomUUID();
    const now = new Date();
    // Reserve a single attempt before contacting Razorpay. An unpublished attempt
    // expires at Razorpay and the local claim can be recovered after its lease.
    const [claim] = subscription
        ? await db.update(userSubscriptions).set({ checkoutClaim, checkoutClaimedAt: now })
            .where(and(
                eq(userSubscriptions.id, subscription.id),
                eq(userSubscriptions.billingVersion, subscription.billingVersion),
                or(isNull(userSubscriptions.checkoutClaimedAt),
                    lt(userSubscriptions.checkoutClaimedAt, new Date(now.getTime() - checkoutLeaseMs))),
            )).returning({ id: userSubscriptions.id })
        : await db.insert(userSubscriptions).values({
            userId,
            razorpayPlanId: planId,
            checkoutClaim,
            checkoutClaimedAt: now,
        }).onConflictDoNothing({ target: userSubscriptions.userId }).returning({ id: userSubscriptions.id });

    if (!claim) return { error: "Checkout is being prepared. Try again in a moment." };

    try {
        const remote = await client.subscriptions.create({
            plan_id: planId,
            total_count: 12,
            quantity: 1,
            expire_by: Math.floor(now.getTime() / 1000) + checkoutExpirySeconds,
            customer_notify: 1,
        });
        const [saved] = await db.update(userSubscriptions).set({
            razorpaySubscriptionId: remote.id,
            razorpayPlanId: planId,
            subscriptionStatus: "created",
            currentStart: null,
            currentEnd: null,
            chargeAt: null,
            paidCount: null,
            paidThrough: null,
            checkoutVerifiedAt: null,
            checkoutClaim: null,
            checkoutClaimedAt: null,
            cancelAtCycleEnd: false,
            billingVersion: sql`${userSubscriptions.billingVersion} + 1`,
        }).where(and(eq(userSubscriptions.id, claim.id), eq(userSubscriptions.checkoutClaim, checkoutClaim)))
            .returning({ id: userSubscriptions.id });
        if (!saved) throw new DiagnosticError("Checkout claim expired.");
        return { keyId, subscriptionId: remote.id };
    } catch (error) {
        try {
            await db.update(userSubscriptions).set({ checkoutClaim: null, checkoutClaimedAt: null })
                .where(and(eq(userSubscriptions.id, claim.id), eq(userSubscriptions.checkoutClaim, checkoutClaim)));
        } catch (cleanupError) {
            logger.error("checkout.claim-release-failed", cleanupError);
        }
        throw error;
    }
}

export async function verifyCheckout(userId: string, response: {
    razorpay_subscription_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
}): Promise<StatusResult> {
    const subscription = await getSubscription(userId);
    const subscriptionId = subscription?.razorpaySubscriptionId;
    if (!subscriptionId || subscriptionId !== response.razorpay_subscription_id) {
        return { error: "This checkout does not match your subscription." };
    }
    const { keySecret } = razorpayConfig();
    if (!/^pay_[a-zA-Z0-9]+$/.test(response.razorpay_payment_id) ||
        !verifyRazorpaySignature(`${response.razorpay_payment_id}|${subscriptionId}`, response.razorpay_signature, keySecret)) {
        return { error: "Razorpay could not verify this payment. Check your subscription before trying again." };
    }

    const [verified] = await db.update(userSubscriptions)
        .set({ checkoutVerifiedAt: sql`coalesce(${userSubscriptions.checkoutVerifiedAt}, now())` })
        .where(and(eq(userSubscriptions.id, subscription.id), eq(userSubscriptions.razorpaySubscriptionId, subscriptionId)))
        .returning();
    if (!verified) return { error: "This checkout does not match your subscription." };

    try {
        // A signed response can represent mandate authorization. Only Razorpay's
        // paid billing cycle unlocks Pro.
        return { status: billingStatus(await reconcileSubscription(verified)) };
    } catch (error) {
        logger.error("checkout.reconciliation-deferred", error);
        return { status: billingStatus(verified) };
    }
}

export async function syncSubscriptionWebhook(subscriptionId: string) {
    const [subscription] = await db.select().from(userSubscriptions)
        .where(eq(userSubscriptions.razorpaySubscriptionId, subscriptionId)).limit(1);
    if (subscription) await reconcileSubscription(subscription);
}

export async function cancelSubscription(userId: string): Promise<StatusResult> {
    const saved = await getSubscription(userId);
    const subscription = saved && await reconcileSubscription(saved);
    const subscriptionId = subscription?.razorpaySubscriptionId;
    if (!subscriptionId || !billingStatus(subscription).canCancel) {
        return { error: "There is no subscription to cancel." };
    }

    const { client } = razorpayConfig();
    const schedule = subscription.subscriptionStatus === "active" &&
        !!subscription.currentEnd && subscription.currentEnd > new Date();
    const remote = await client.subscriptions.cancel(subscriptionId, schedule);
    await db.update(userSubscriptions).set({ cancelAtCycleEnd: schedule && remote.status !== "cancelled" })
        .where(and(eq(userSubscriptions.id, subscription.id), eq(userSubscriptions.razorpaySubscriptionId, subscriptionId)));
    return { status: billingStatus(await reconcileSubscription(subscription)) };
}
