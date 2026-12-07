"use server";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { cancelSubscription, getBillingStatus, startCheckout, verifyCheckout } from "@/lib/razorpay";
import { createLogger } from "@/lib/logging";

const checkoutResponse = z.object({
    razorpay_subscription_id: z.string().regex(/^sub_[a-zA-Z0-9]+$/).max(64),
    razorpay_payment_id: z.string().regex(/^pay_[a-zA-Z0-9]+$/).max(64),
    razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/i),
});

async function withUser<T>(operation: string, action: (userId: string) => Promise<T>, failureMessage: string) {
    const requestId = crypto.randomUUID();
    const logger = createLogger(operation, { requestId });
    let stage = "authenticate";
    try {
        const { userId } = await auth();
        if (!userId) {
            logger.warn("action.unauthorized", { stage });
            return { error: "Sign in to manage your subscription.", requestId };
        }
        stage = "execute";
        const result = await action(userId);
        if (result && typeof result === "object" && "error" in result) {
            logger.warn("action.rejected", { stage });
            return { ...result, requestId };
        }
        return result;
    } catch (error) {
        logger.error("action.failed", error, { stage });
        return { error: failureMessage, requestId };
    }
}

export async function beginProCheckout() {
    return withUser("billing.start-checkout", startCheckout, "Could not start Razorpay Checkout. Please try again.");
}

export async function confirmProCheckout(response: unknown) {
    const parsed = checkoutResponse.safeParse(response);
    if (!parsed.success) {
        const requestId = crypto.randomUUID();
        createLogger("billing.confirm-checkout", { requestId }).warn("action.rejected", { stage: "validate" });
        return { error: "Razorpay returned an invalid payment response.", requestId };
    }
    return withUser(
        "billing.confirm-checkout",
        userId => verifyCheckout(userId, parsed.data),
        "Could not confirm payment. Check your subscription status before paying again.",
    );
}

export async function refreshProStatus() {
    return withUser("billing.refresh", async userId => ({ status: await getBillingStatus(userId, true) }),
        "Could not check your subscription. Please try again.");
}

export async function cancelProSubscription() {
    return withUser("billing.cancel", cancelSubscription, "Could not cancel your subscription. Please try again.");
}
