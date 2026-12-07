import { createLogger } from "./logging";

type RequestLog = ReturnType<typeof createLogger> & {
    setStage: (stage: string) => void;
};

export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
    try {
        const body: unknown = await request.json();
        return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
    } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
    }
}

export function withApiLogging(
    operation: string,
    failure: { message: string; status?: number },
    handler: (request: Request, log: RequestLog) => Promise<Response>,
) {
    return async (request: Request) => {
        const requestId = crypto.randomUUID();
        const logger = createLogger(operation, { requestId, method: request.method });
        const start = performance.now();
        let stage = "request";
        const log: RequestLog = { ...logger, setStage: value => { stage = value; } };

        let response: Response;
        try {
            response = await handler(request, log);
        } catch (error) {
            const status = failure.status ?? 500;
            logger.error("request.failed", error, { stage, status, durationMs: Math.round(performance.now() - start) });
            response = Response.json({ error: failure.message }, { status });
            response.headers.set("x-request-id", requestId);
            return response;
        }

        response.headers.set("x-request-id", requestId);
        const fields = { stage, status: response.status, durationMs: Math.round(performance.now() - start) };
        if (response.ok) logger.info("response.sent", fields);
        else logger.warn("request.rejected", fields);
        return response;
    };
}
