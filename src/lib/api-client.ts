export class ApiError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly requestId?: string,
        readonly code?: string,
    ) {
        super(message);
        this.name = "ApiError";
    }
}

export async function readApiResponse<T>(response: Response, fallback: string): Promise<T> {
    const requestId = response.headers.get("x-request-id") ?? undefined;
    // Auth middleware and infrastructure can return HTML or an empty body.
    const body = await response.json().catch(() => null);
    if (!response.ok || body === null) {
        throw new ApiError(
            !response.ok && typeof body?.error === "string" ? body.error : fallback,
            response.status,
            requestId,
            typeof body?.code === "string" ? body.code : undefined,
        );
    }
    return body as T;
}

export async function postJson<T>(url: string, body: unknown, fallback: string, signal?: AbortSignal) {
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
    });
    return readApiResponse<T>(response, fallback);
}
