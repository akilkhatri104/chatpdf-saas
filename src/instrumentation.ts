import type { Instrumentation } from "next";
import { createLogger } from "./lib/logging";

const logger = createLogger("next.request");

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
    logger.error("request.unhandled", error, {
        method: request.method,
        route: context.routePath,
        routeType: context.routeType,
    });
};
