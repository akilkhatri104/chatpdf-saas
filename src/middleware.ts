import { clerkMiddleware,createRouteMatcher } from '@clerk/nextjs/server';
import { type NextFetchEvent, type NextRequest, NextResponse } from "next/server";

const isPublicRoute = createRouteMatcher([
    "/", "/sign-in(.*)", "/sign-up(.*)", "/subscription",
]);

const authenticate = clerkMiddleware(async (auth,req) => {
    if(!isPublicRoute(req)){
        await auth.protect()
    }
});

export default function middleware(request: NextRequest, event: NextFetchEvent) {
    // Razorpay requests authenticate with the signature checked by the webhook handler.
    if (request.nextUrl.pathname === "/api/webhook/razorpay") return NextResponse.next();
    return authenticate(request, event);
}

export const config = {
  matcher: [
    // Skip Next.js internals and all static files, unless found in search params
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)',
  ],
};
