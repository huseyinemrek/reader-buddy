// Express error handling and 404/405 helpers matching the Refusal JSON format.
import { Refusal, languageOf, say, send } from '../http.mjs';

export const methodNotAllowed = (req, res, next) => next(new Refusal(405, 'server.methodNotAllowed'));
export const apiNotFound = (req, res, next) => next(new Refusal(404, 'server.noApiPath'));

export function createErrorHandler(policy) {
    // Express requires four parameters to recognize an error-handling middleware.
    return (error, req, res, _next) => {
        const language = languageOf(req);
        const isRefusal = error instanceof Refusal;
        const status = isRefusal ? error.status : (error instanceof URIError || error.code === 'ERR_INVALID_URL' ? 400 : 500);
        if (status === 500) console.error(error);
        if (res.headersSent) { res.destroy(); return; }
        req.resume();   // drain remaining request bytes so the sender receives the error JSON
        const message = isRefusal ? error.tell(language) : say(language, status === 400 ? 'server.badRequest' : 'server.internalError');
        const payload = {
            error: message,
            ...(isRefusal && error.code ? { code: error.code } : {}),
            ...(isRefusal && error.retryAfter !== undefined ? { retryAfter: error.retryAfter } : {}),
            ...(isRefusal && error.details ? error.details : {})
        };
        const headers = isRefusal && error.retryAfter !== undefined ? { 'Retry-After': String(error.retryAfter) } : undefined;
        send(req, res, { status, json: payload, headers, noStore: true }, policy).catch(() => res.destroy());
    };
}
