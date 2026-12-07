"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { createLogger } from "@/lib/logging";

const logger = createLogger("page");

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    useEffect(() => { logger.error("page.render-failed", error); }, [error]);

    return (
        <main className="mx-auto flex min-h-[70vh] max-w-lg flex-col justify-center gap-4 p-6">
            <h1 className="text-2xl font-semibold">This page couldn’t load</h1>
            <p role="alert">Try loading the page again.</p>
            <div className="flex gap-2">
                <Button disabled={pending} onClick={() => startTransition(() => {
                    router.refresh();
                    reset();
                })}>{pending ? "Retrying…" : "Try again"}</Button>
                <Button asChild variant="outline"><Link href="/">Home</Link></Button>
            </div>
        </main>
    );
}
