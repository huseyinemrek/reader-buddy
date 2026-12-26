// Security headers, request abort signal, host/same-origin guards, and browser-extension CORS.
import { Refusal } from '../http.mjs';

const EXTENSION_CORS_PATHS = /^\/api\/(?:runtime-config|firebase-config|speech(?:\/.*)?)$/u;

/** Tracks response cancellation, sets CSP/COOP policy, and guards host and cross-origin writes. */
export function createSecurity({ auth, policy, extensionOrigins = [] }) {
    const allowedOrigins = new Set(extensionOrigins);

    return (req, res, next) => {
        const gone = new AbortController();
        res.once('close', () => gone.abort());   // nobody waits for the answer any more
        req.gone = gone.signal;
        req.appPolicy = policy;
        // Firebase signInWithPopup requires window.opener communication across the OAuth popup.
        if (auth.enabled) res.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

        try {
            const pathname = new URL(req.originalUrl, 'http://ink').pathname;
            const method = req.method === 'HEAD' ? 'GET' : req.method;
            const origin = req.headers.origin;
            const fromExtension = Boolean(origin && allowedOrigins.has(origin));
            const allowExtensionPost = fromExtension && method === 'POST' && pathname === '/api/speech';

            if (!auth.hostAllowed(req.headers.host || '')) throw new Refusal(403, 'server.badHost');
            if (method !== 'GET' && method !== 'OPTIONS') {
                let originHost = null;
                if (origin) {
                    try { originHost = new URL(origin).host; }
                    catch { originHost = ''; }
                }
                const crossOrigin = Boolean(
                    (origin && originHost !== req.headers.host) ||
                    /^(?:cross-site|same-site)$/u.test(req.headers['sec-fetch-site'] || '')
                );
                if (crossOrigin && !allowExtensionPost) throw new Refusal(403, 'server.ownPageOnly');
            }
            next();
        } catch (error) {
            next(error);
        }
    };
}

/** Adds strict CORS headers only for configured browser-extension origins on config and speech endpoints. */
export function createExtensionCors(extensionOrigins = []) {
    const allowedOrigins = new Set(extensionOrigins);

    return (req, res, next) => {
        const pathname = new URL(req.originalUrl, 'http://ink').pathname;
        const origin = req.headers.origin;
        if (origin && allowedOrigins.has(origin) && EXTENSION_CORS_PATHS.test(pathname)) {
            res.set('Access-Control-Allow-Origin', origin);
            res.set('Vary', 'Origin');
            if (req.method === 'OPTIONS') {
                res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
                res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Language, X-Reader-Language');
                res.status(204).end();
                return;
            }
        }
        next();
    };
}
