import { createLogger, DiagnosticError } from "./lib/logging";

const logger = createLogger("browser");

window.addEventListener("error", event => {
    logger.error("error.unhandled", event.error ?? new DiagnosticError("An uncaught browser error occurred."));
});

window.addEventListener("unhandledrejection", event => {
    logger.error("promise.unhandled", event.reason);
});
