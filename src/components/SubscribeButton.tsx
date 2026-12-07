import Link from "next/link";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";

type Props = {
    variant?: ComponentProps<typeof Button>["variant"];
    className?: string;
    signedIn?: boolean;
    hasPro?: boolean;
};

export function SubscribeButton({ variant, className, signedIn = true, hasPro }: Props) {
    const label = signedIn ? hasPro === false ? "Upgrade to Pro" : "Plans & billing" : "Sign up for Pro";
    return (
        <Button asChild variant={variant} className={className}>
            <Link href={signedIn ? "/subscription" : "/sign-up?redirect_url=%2Fsubscription"}>
                {label}
            </Link>
        </Button>
    );
}
