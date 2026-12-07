type LogFields = Record<string, string | number | boolean | undefined>;

// Use only fixed, application-authored messages here. Provider errors can embed
// SQL parameters, document content, credentials, or entire HTTP responses.
export class DiagnosticError extends Error {}

function errorToken(value: unknown) {
    return typeof value === "string" && /^[\w.-]{1,64}$/.test(value) ? value : undefined;
}

function stackFrames(error: Error) {
    const heading = Error.prototype.toString.call(error);
    if (!error.stack?.startsWith(heading)) return undefined;
    return error.stack.slice(heading.length).split("\n")
        .filter(line => /^\s*at .*:\d+:\d+\)?$/.test(line))
        .slice(0, 8).map(line => line.trim().replace(/\?[^)\s]*(?=:\d+:\d+)/g, ""));
}

function describeError(error: unknown, depth = 0): object {
    if (!error || typeof error !== "object") return { type: typeof error };

    const details = error as {
        name?: unknown;
        code?: unknown;
        status?: unknown;
        statusCode?: unknown;
        digest?: unknown;
        cause?: unknown;
        error?: { code?: unknown };
        $metadata?: { httpStatusCode?: unknown };
    };
    const status = details.statusCode ?? details.status ?? details.$metadata?.httpStatusCode;
    return {
        name: errorToken(details.name) ?? "Error",
        message: error instanceof DiagnosticError ? error.message : undefined,
        code: errorToken(details.code) ?? errorToken(details.error?.code),
        status: typeof status === "number" ? status : undefined,
        digest: errorToken(details.digest),
        // Keep source locations and omit the heading, which contains the raw message.
        stack: error instanceof Error ? stackFrames(error) : undefined,
        cause: details.cause !== undefined && depth < 2 ? describeError(details.cause, depth + 1) : undefined,
        errors: error instanceof AggregateError && depth < 2
            ? error.errors.slice(0, 3).map(cause => describeError(cause, depth + 1)) : undefined,
    };
}

export function createLogger(operation: string, fields: LogFields = {}) {
    function write(level: "info" | "warn" | "error", event: string, extra: LogFields, error?: unknown) {
        let diagnostic: object | undefined;
        if (level === "error") {
            try {
                diagnostic = describeError(error);
            } catch {
                diagnostic = { name: "UninspectableError" };
            }
        }
        console[level]("[ChatPDF]", JSON.stringify({
            timestamp: new Date().toISOString(), level, operation, event, ...fields, ...extra, error: diagnostic,
        }));
    }

    return {
        info: (event: string, extra: LogFields = {}) => write("info", event, extra),
        warn: (event: string, extra: LogFields = {}) => write("warn", event, extra),
        error: (event: string, error: unknown, extra: LogFields = {}) => write("error", event, extra, error),
    };
}
