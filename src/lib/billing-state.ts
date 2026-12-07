export const subscriptionStatuses = [
    "created", "authenticated", "active", "pending", "halted",
    "cancelled", "paused", "expired", "completed",
] as const;

export type SubscriptionStatus = typeof subscriptionStatuses[number];

export type BillingStatus = {
    state: "free" | "awaiting_payment" | "verifying" | "pro" | "payment_failed" | "paused" | "ended";
    hasPro: boolean;
    canCheckout: boolean;
    canCancel: boolean;
    cancelAtCycleEnd: boolean;
    paidThrough: string | null;
    nextCharge: string | null;
};

export function isSubscriptionStatus(status: unknown): status is SubscriptionStatus {
    return typeof status === "string" && subscriptionStatuses.some(value => value === status);
}

export function providerDate(seconds: unknown) {
    return typeof seconds === "number" && Number.isSafeInteger(seconds) &&
        seconds > 0 && seconds <= 8_640_000_000_000
        ? new Date(seconds * 1000)
        : null;
}

export function paidCoverage(
    previous: { paidCount: number | null; paidThrough: Date | null },
    latest: { status: SubscriptionStatus; paidCount: number; currentEnd: Date | null },
) {
    const paidCycle = latest.status === "active" || latest.status === "completed" ||
        (latest.status === "cancelled" && previous.paidCount === null);
    if (paidCycle && latest.paidCount > (previous.paidCount ?? 0) && latest.currentEnd) {
        return {
            paidCount: latest.paidCount,
            paidThrough: previous.paidThrough && previous.paidThrough > latest.currentEnd
                ? previous.paidThrough
                : latest.currentEnd,
        };
    }
    return previous;
}

export function billingStatus(subscription: {
    razorpaySubscriptionId: string | null;
    subscriptionStatus: SubscriptionStatus | null;
    checkoutVerifiedAt: Date | null;
    paidThrough: Date | null;
    chargeAt: Date | null;
    cancelAtCycleEnd: boolean;
} | null, now = new Date()): BillingStatus {
    const status = subscription?.razorpaySubscriptionId ? subscription.subscriptionStatus : null;
    const paidThrough = subscription?.paidThrough ?? null;
    const hasPro = !!paidThrough && paidThrough > now;
    const failed = status === "pending" || status === "halted";
    const ended = status === "cancelled" || status === "completed" || status === "expired";
    const awaiting = status === "created" && !subscription?.checkoutVerifiedAt;
    const cancelAtCycleEnd = subscription?.cancelAtCycleEnd ?? false;
    let state: BillingStatus["state"] = "free";
    if (failed) state = "payment_failed";
    else if (status === "paused") state = "paused";
    else if (hasPro) state = "pro";
    else if (ended) state = "ended";
    else if (awaiting) state = "awaiting_payment";
    else if (status) state = "verifying";

    return {
        state,
        hasPro,
        canCheckout: !hasPro && (!status || awaiting || ended),
        canCancel: !cancelAtCycleEnd && (status === "active" || status === "authenticated" ||
            status === "pending" || status === "halted" || status === "paused"),
        cancelAtCycleEnd,
        paidThrough: paidThrough?.toISOString() ?? null,
        nextCharge: status === "active" && !cancelAtCycleEnd
            ? subscription?.chargeAt?.toISOString() ?? null
            : null,
    };
}
