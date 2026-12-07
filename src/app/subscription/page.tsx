import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SubscriptionCheckout } from "@/components/SubscriptionCheckout";
import { getBillingStatus } from "@/lib/razorpay";

export default async function SubscriptionPage() {
    const { userId } = await auth();
    if (!userId) redirect("/sign-up?redirect_url=%2Fsubscription");
    const status = await getBillingStatus(userId);

    return (
        <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-5 py-12">
            <Button asChild variant="ghost" className="self-start">
                <Link href="/" prefetch={false}>Back to uploads</Link>
            </Button>
            <section className="rounded-xl border bg-card p-6 text-card-foreground sm:p-8">
                <h1 className="text-2xl font-semibold">Plans &amp; billing</h1>
                <dl className="my-6 grid gap-4 rounded-lg bg-muted p-4 sm:grid-cols-2">
                    <div>
                        <dt className="font-semibold">Free</dt>
                        <dd className="text-sm text-muted-foreground">One PDF per day. Resets at midnight UTC.</dd>
                    </div>
                    <div>
                        <dt className="font-semibold">Pro</dt>
                        <dd className="text-sm text-muted-foreground">Unlimited PDF uploads. Razorpay shows your recurring price at checkout.</dd>
                    </div>
                </dl>
                <SubscriptionCheckout initialStatus={status} />
            </section>
        </main>
    );
}
