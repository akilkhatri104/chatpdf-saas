"use server";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { cancelSubscription, getBillingStatus, startCheckout, verifyCheckout } from "@/lib/razorpay";

const checkoutResponse = z.object({
    razorpay_subscription_id: z.string().regex(/^sub_[a-zA-Z0-9]+$/).max(64),
    razorpay_payment_id: z.string().regex(/^pay_[a-zA-Z0-9]+$/).max(64),
    razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/i),
});

async function withUser<T>(action: (userId: string) => Promise<T>, failureMessage: string) {
    try {
        const { userId } = await auth();
        if (!userId) return { error: "Sign in to manage your subscription." };
        return await action(userId);
    } catch (error) {
        console.error(failureMessage, error);
        return { error: failureMessage };
    }
}

export async function beginProCheckout() {
    return withUser(startCheckout, "Could not start Razorpay Checkout. Please try again.");
}

export async function confirmProCheckout(response: unknown) {
    const parsed = checkoutResponse.safeParse(response);
    if (!parsed.success) return { error: "Razorpay returned an invalid payment response." };
    return withUser(
        userId => verifyCheckout(userId, parsed.data),
        "Could not confirm payment. Check your subscription status before paying again.",
    );
}

export async function refreshProStatus() {
    return withUser(async userId => ({ status: await getBillingStatus(userId, true) }),
        "Could not check your subscription. Please try again.");
}

export async function cancelProSubscription() {
    return withUser(cancelSubscription, "Could not cancel your subscription. Please try again.");
}
