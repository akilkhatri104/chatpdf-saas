"use client";

import { useEffect } from "react";
import { createLogger } from "@/lib/logging";

const logger = createLogger("app");

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
    useEffect(() => { logger.error("app.render-failed", error); }, [error]);

    return (
        <html lang="en">
            <body>
                <main style={{ maxWidth: "32rem", margin: "15vh auto", padding: "1.5rem", fontFamily: "system-ui" }}>
                    <h1>ChatPDF couldn’t load</h1>
                    <p role="alert">Reload the page to try again.</p>
                    <button type="button" onClick={() => window.location.reload()}>Reload page</button>
                </main>
            </body>
        </html>
    );
}
