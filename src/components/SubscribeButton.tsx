import Link from "next/link";
import { Button } from "@/components/ui/button";

type Props = {
    variant?: React.ComponentProps<typeof Button>["variant"];
    className?: string;
    signedIn?: boolean;
};

export function SubscribeButton({ variant, className, signedIn = true }: Props) {
    return (
        <Button asChild variant={variant} className={className}>
            <Link href={signedIn ? "/subscription" : "/sign-up?redirect_url=%2Fsubscription"}>
                {signedIn ? "Plans & billing" : "Sign up for Pro"}
            </Link>
        </Button>
    );
}
