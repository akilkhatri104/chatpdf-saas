"use client";

import { useEffect, useState } from "react";
import { createLogger } from "@/lib/logging";
import Link from "next/link";
import Script from "next/script";
import {
    beginProCheckout, cancelProSubscription, confirmProCheckout, refreshProStatus,
} from "@/app/subscription/actions";
import { Button } from "@/components/ui/button";
import type { BillingStatus } from "@/lib/billing-state";

type CheckoutResponse = {
    razorpay_subscription_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
};

type CheckoutOptions = {
    key: string;
    subscription_id: string;
    name: string;
    description: string;
    handler: (response: CheckoutResponse) => void;
    modal: { ondismiss: () => void };
};

type RazorpayWindow = Window & {
    Razorpay?: new (options: CheckoutOptions) => {
        on: (event: "payment.failed", handler: () => void) => void;
        open: () => void;
    };
};

const stateCopy: Record<BillingStatus["state"], { title: string; text: string }> = {
    free: { title: "Free plan", text: "Upgrade to upload more than one PDF per day." },
    awaiting_payment: { title: "Checkout ready", text: "Continue to Razorpay to finish subscribing." },
    verifying: { title: "Payment verification pending", text: "Waiting for Razorpay to confirm your paid billing cycle. You can check again here." },
    pro: { title: "Pro is active", text: "You can upload unlimited PDFs." },
    payment_failed: { title: "Subscription payment failed", text: "Razorpay has not confirmed the latest charge. Check your status again after the payment is retried." },
    paused: { title: "Subscription paused", text: "Check your status again after your subscription resumes." },
    ended: { title: "Subscription ended", text: "Subscribe again to regain unlimited PDF uploads." },
};

type Notice = { text: string; error?: boolean };

const logger = createLogger("billing.client");

function actionFailure(action: string, result: { error: string; requestId?: string }): Notice {
    logger.warn("action.failed", { action, requestId: result.requestId });
    return { text: result.error, error: true };
}

function formatDate(value: string) {
    return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));
}

export function SubscriptionCheckout({ initialStatus }: { initialStatus: BillingStatus }) {
    const [status, setStatus] = useState(initialStatus);
    const [notice, setNotice] = useState<Notice | null>(null);
    const [busy, setBusy] = useState<"checkout" | "verify" | "refresh" | "cancel" | null>(null);
    const [checkoutReady, setCheckoutReady] = useState(false);
    const [checkoutUnavailable, setCheckoutUnavailable] = useState(false);
    const [confirmCancellation, setConfirmCancellation] = useState(false);
    const copy = stateCopy[status.state];

    useEffect(() => {
        if (status.state !== "verifying" || busy) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        let remaining = 8;
        async function poll() {
            let failure: Notice | undefined;
            try {
                const result = await refreshProStatus();
                if ("status" in result) {
                    if (!stopped) setStatus(result.status);
                    if (result.status.state !== "verifying") return;
                } else {
                    failure = actionFailure("poll", result);
                }
            } catch (error) {
                logger.error("status.poll-failed", error);
                failure = { text: "Could not check your subscription. Use Check status to try again.", error: true };
            }
            if (stopped) return;
            if (--remaining > 0) timer = setTimeout(poll, 4000);
            else if (failure) setNotice(failure);
        }
        timer = setTimeout(poll, 4000);
        return () => {
            stopped = true;
            clearTimeout(timer);
        };
    }, [status.state, busy]);

    async function checkStatus() {
        setBusy("refresh");
        setNotice(null);
        try {
            const result = await refreshProStatus();
            if ("status" in result) setStatus(result.status);
            else setNotice(actionFailure("refresh", result));
        } catch (error) {
            logger.error("status.refresh-failed", error);
            setNotice({ text: "Could not check your subscription. Please try again.", error: true });
        } finally {
            setBusy(null);
        }
    }

    async function confirmPayment(response: CheckoutResponse) {
        setBusy("verify");
        setNotice(null);
        try {
            const result = await confirmProCheckout(response);
            if ("status" in result) setStatus(result.status);
            else setNotice(actionFailure("verify", result));
        } catch (error) {
            logger.error("checkout.verification-failed", error);
            setNotice({ text: "Could not confirm payment. Check your subscription status before paying again.", error: true });
        } finally {
            setBusy(null);
        }
    }

    async function openCheckout() {
        const Razorpay = (window as RazorpayWindow).Razorpay;
        if (!Razorpay) {
            logger.warn("checkout.unavailable");
            setNotice({ text: "Razorpay Checkout is unavailable. Reload this page and try again.", error: true });
            return;
        }

        setBusy("checkout");
        setNotice(null);
        try {
            const result = await beginProCheckout();
            if (!("subscriptionId" in result)) {
                if ("status" in result) setStatus(result.status);
                else setNotice(actionFailure("start-checkout", result));
                setBusy(null);
                return;
            }

            let settled = false;
            let paymentFailed = false;
            const checkout = new Razorpay({
                key: result.keyId,
                subscription_id: result.subscriptionId,
                name: "ChatPDF",
                description: "Pro subscription",
                handler: response => {
                    if (settled) return;
                    settled = true;
                    void confirmPayment(response);
                },
                modal: {
                    ondismiss: () => {
                        if (settled) return;
                        settled = true;
                        if (!paymentFailed) setNotice({ text: "Checkout closed. You can continue when you’re ready." });
                        setBusy(null);
                    },
                },
            });
            checkout.on("payment.failed", () => {
                if (settled) return;
                paymentFailed = true;
                logger.warn("checkout.payment-failed");
                setNotice({ text: "Payment failed. Try again in Razorpay or close checkout to return here.", error: true });
            });
            checkout.open();
        } catch (error) {
            logger.error("checkout.open-failed", error);
            setNotice({ text: "Could not open Razorpay Checkout. Please try again.", error: true });
            setBusy(null);
        }
    }

    async function cancel() {
        setBusy("cancel");
        setNotice(null);
        try {
            const result = await cancelProSubscription();
            if ("status" in result) {
                setStatus(result.status);
                setNotice({ text: result.status.cancelAtCycleEnd ? "Subscription renewal cancelled." : "Subscription cancelled." });
            } else {
                setNotice(actionFailure("cancel", result));
            }
        } catch (error) {
            logger.error("subscription.cancel-failed", error);
            setNotice({ text: "Could not cancel your subscription. Check your status before trying again.", error: true });
        } finally {
            setConfirmCancellation(false);
            setBusy(null);
        }
    }

    return (
        <div className="space-y-4">
            {status.canCheckout && (
                <Script
                    src="https://checkout.razorpay.com/v1/checkout.js"
                    onReady={() => setCheckoutReady(true)}
                    onError={error => {
                        logger.error("checkout.script-load-failed", error);
                        setCheckoutUnavailable(true);
                    }}
                />
            )}
            <div aria-live="polite">
                <h2 className="font-semibold">{copy.title}</h2>
                <p className="text-sm text-muted-foreground">{copy.text}</p>
                {status.hasPro && status.paidThrough && (
                    <p className="mt-1 text-sm">Pro access through {formatDate(status.paidThrough)} (UTC).</p>
                )}
                {status.cancelAtCycleEnd && <p className="mt-1 text-sm">Automatic renewal is off.</p>}
                {status.nextCharge && <p className="mt-1 text-sm">Next charge {formatDate(status.nextCharge)} (UTC).</p>}
                {busy === "verify" && <p className="mt-1 text-sm">Verifying your payment with Razorpay…</p>}
            </div>
            {notice && (
                <p role={notice.error ? "alert" : "status"} className={notice.error ? "text-sm text-destructive" : "text-sm"}>
                    {notice.text}
                </p>
            )}
            {status.canCheckout && checkoutUnavailable && (
                <p role="alert" className="text-sm text-destructive">Razorpay Checkout did not load. Reload this page to try again.</p>
            )}
            <div className="flex flex-wrap gap-2">
                {status.canCheckout && (
                    <Button disabled={!!busy || !checkoutReady} onClick={openCheckout}>
                        {busy === "checkout" ? "Opening checkout…" : status.state === "awaiting_payment" ? "Continue checkout" : "Subscribe to Pro"}
                    </Button>
                )}
                {status.hasPro && <Button asChild><Link href="/" prefetch={false}>Upload a PDF</Link></Button>}
                <Button variant="outline" disabled={!!busy} onClick={checkStatus}>
                    {busy === "refresh" ? "Checking…" : "Check status"}
                </Button>
                {status.canCancel && !confirmCancellation && (
                    <Button variant="ghost" disabled={!!busy} onClick={() => setConfirmCancellation(true)}>Cancel subscription</Button>
                )}
            </div>
            {confirmCancellation && (
                <div className="space-y-2 rounded-md border p-3">
                    <p className="text-sm">Stop renewing your subscription? Any time you’ve already paid for remains available.</p>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="destructive" disabled={!!busy} onClick={cancel}>
                            {busy === "cancel" ? "Cancelling…" : "Confirm cancellation"}
                        </Button>
                        <Button variant="outline" disabled={!!busy} onClick={() => setConfirmCancellation(false)}>Keep subscription</Button>
                    </div>
                </div>
            )}
        </div>
    );
}
