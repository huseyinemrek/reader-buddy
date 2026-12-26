// Sign-in, Firebase ID token verification, signed HttpOnly asset cookies, and Express auth middlewares.
import crypto from 'node:crypto';
import https from 'node:https';
import os from 'node:os';
import { Refusal } from '../http.mjs';
import { LOCAL_READER, openAccounts, validUid } from '../models/accounts.mjs';

export { LOCAL_READER, validUid };
const ASSET_COOKIE = 'reader_assets';
const ASSET_SESSION_MS = 3 * 60 * 60 * 1000;

/** The addresses of this computer on its networks: a page of another site cannot take one of them as its name. */
export const ownAddresses = () => Object.values(os.networkInterfaces()).flat().filter(({ family, internal }) => family === 'IPv4' && !internal).map(({ address }) => address);
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/iu;
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const MAX_VERIFIED_CACHE = 10000;

const listSetting = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);

export function resolveFirebaseConfig(env = process.env) {
    const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
    if (!projectId) return null;
    return {
        configured: true, projectId,
        apiKey: String(env.FIREBASE_API_KEY || '').trim(),
        authDomain: String(env.FIREBASE_AUTH_DOMAIN || '').trim() || `${projectId}.firebaseapp.com`,
        messagingSenderId: String(env.FIREBASE_MESSAGING_SENDER_ID || '').trim(),
        appId: String(env.FIREBASE_APP_ID || '').trim()
    };
}

let cachedCerts = null, certsExpiry = 0, fetchPromise = null;

async function getGooglePublicCerts(now = Date.now) {
    if (cachedCerts && now() < certsExpiry) return cachedCerts;
    return fetchPromise ||= new Promise((resolve, reject) => {
        https.get(GOOGLE_CERTS_URL, response => {
            if (response.statusCode !== 200) { fetchPromise = null; response.resume(); return reject(new Error(`HTTP ${response.statusCode}`)); }
            const maxAge = Number(/max-age=(\d+)/iu.exec(response.headers['cache-control'] || '')?.[1]) || 3600;
            let text = '';
            response.setEncoding('utf8').on('data', part => { text += part; }).on('end', () => {
                fetchPromise = null;
                try { cachedCerts = JSON.parse(text); certsExpiry = now() + maxAge * 1000; resolve(cachedCerts); }
                catch (error) { reject(error); }
            });
        }).on('error', error => { fetchPromise = null; reject(error); });
    });
}

/** Verifies a Firebase ID token (RS256 JWT): signature, expiry, issued-at, audience, issuer and subject. */
async function verifyFirebaseToken(token, expectedProjectId, { certs, now = Date.now } = {}) {
    if (!token || typeof token !== 'string') throw new Refusal(401, 'server.noToken');
    const parts = token.split('.');
    if (parts.length !== 3) throw new Refusal(401, 'server.badJwt');
    const [headerB64, payloadB64, signatureB64] = parts;
    let header, payload;
    try {
        header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
        payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch { throw new Refusal(401, 'server.jwtUnreadable'); }

    if (header?.alg !== 'RS256') throw new Refusal(401, 'server.jwtAlgorithm', { algorithm: String(header?.alg || '') });
    if (!header.kid || typeof header.kid !== 'string') throw new Refusal(401, 'server.jwtNoKid');
    const cert = (certs || await getGooglePublicCerts(now))?.[header.kid];
    if (!cert) throw new Refusal(401, 'server.jwtUnknownKid', { kid: header.kid });

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    if (!verifier.verify(cert, Buffer.from(signatureB64, 'base64url'))) throw new Refusal(401, 'server.jwtSignature');

    const nowSeconds = Math.floor(now() / 1000);
    if (!Number.isFinite(payload?.exp) || payload.exp <= nowSeconds) throw new Refusal(401, 'server.sessionExpired');
    // Allow 5 minutes of clock drift between Firebase and this server.
    if (!Number.isFinite(payload?.iat) || payload.iat > nowSeconds + 300) throw new Refusal(401, 'server.jwtTime');
    if (expectedProjectId) {
        if (payload.aud !== expectedProjectId) throw new Refusal(401, 'server.jwtAudience', { audience: String(payload.aud || ''), expected: expectedProjectId });
        if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) throw new Refusal(401, 'server.jwtIssuer', { issuer: String(payload.iss || '') });
    }
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128 || /[\\/\0]/u.test(payload.sub)) throw new Refusal(401, 'server.jwtNoUser');
    return {
        uid: payload.sub, email: typeof payload.email === 'string' ? payload.email : null,
        emailVerified: payload.email_verified === true, name: typeof payload.name === 'string' ? payload.name : null,
        authTime: Number.isFinite(payload.auth_time) ? payload.auth_time : null, exp: payload.exp
    };
}

export function createAuth({ folder, env = process.env, firebaseConfig, projectId, certs, adminUids, adminEmails, publicOrigin, assetSessionMs = ASSET_SESSION_MS, now = Date.now, seenInterval } = {}) {
    const config = firebaseConfig !== undefined ? firebaseConfig : resolveFirebaseConfig(env);
    const resolvedProjectId = projectId !== undefined ? projectId : (config?.projectId || null);
    const enabled = Boolean(resolvedProjectId) && env.DISABLE_AUTH !== 'true';
    const uids = new Set(adminUids ?? listSetting(env.ADMIN_UIDS));
    const emails = new Set((adminEmails ?? listSetting(env.ADMIN_EMAILS)).map(email => email.toLowerCase()));
    const originText = String(publicOrigin ?? env.PUBLIC_ORIGIN ?? '').trim();
    let publicHost = null, normalizedOrigin = null;
    if (originText) {
        try { const parsed = new URL(originText); publicHost = parsed.host.toLowerCase(); normalizedOrigin = parsed.origin; } catch { /* Ignored when malformed. */ }
    }

    const homeNetwork = !enabled && env.HOME_NETWORK === 'true';
    const accounts = openAccounts(folder, { now, seenInterval }), verified = new Map();
    const sign = payload => crypto.createHmac('sha256', accounts.assetSecret).update(payload).digest('base64url');
    const secureFlag = request => Boolean(request?.socket?.encrypted || request?.headers?.['x-forwarded-proto'] === 'https' || normalizedOrigin?.startsWith('https://'));

    function verifyAssetCookie(request) {
        const cookie = (request.headers.cookie || '').split(/;\s*/u).find(part => part.startsWith(`${ASSET_COOKIE}=`))?.slice(ASSET_COOKIE.length + 1);
        const [uid64, until, signature] = (cookie || '').split('.');
        if (!uid64 || !signature || !/^\d+$/u.test(until) || Number(until) <= now()) return null;
        const expected = Buffer.from(sign(`${uid64}.${until}`)), actual = Buffer.from(signature);
        if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
        try { return { uid: validUid(Buffer.from(uid64, 'base64url').toString('utf8')), email: null, emailVerified: false }; }
        catch { return null; }
    }

    const isAdmin = user => Boolean(user && (uids.has(user.uid) || (user.emailVerified === true && typeof user.email === 'string' && emails.has(user.email.toLowerCase()))));

    async function authenticate(request, { allowCookie = false } = {}) {
        if (!enabled) {
            if (accounts.isBlocked(LOCAL_READER)) throw new Refusal(403, 'server.accountClosed', {}, { code: 'account-disabled' });
            const local = { uid: LOCAL_READER, email: null, emailVerified: false };
            accounts.touch(local);
            return local;
        }
        const header = request.headers.authorization || '';
        const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        let user = null;
        if (bearer) {
            const cached = verified.get(bearer);
            if (cached && cached.expires > now()) user = { ...cached.user };
            else {
                user = await verifyFirebaseToken(bearer, resolvedProjectId, { certs, now });
                if (verified.size >= MAX_VERIFIED_CACHE) verified.delete(verified.keys().next().value);
                verified.set(bearer, { user, expires: user.exp * 1000 });
            }
        } else if (allowCookie) {
            user = verifyAssetCookie(request);
        }
        if (!user) throw new Refusal(401, 'server.authRequired');
        if (accounts.isBlocked(user.uid)) throw new Refusal(403, 'server.accountClosed', {}, { code: 'account-disabled' });
        if (bearer) accounts.touch(user);
        return user;
    }

    function requireAdmin(user) {
        if (!isAdmin(user)) throw new Refusal(403, 'server.adminOnly', {}, { code: 'admin-required', details: { uid: user.uid, email: user.email || null } });
    }

    /** Express middleware authenticating API requests; asset cookies apply only to matching GET asset paths. */
    const middleware = assetRoute => (req, res, next) => {
        const method = req.method === 'HEAD' ? 'GET' : req.method;
        const pathname = new URL(req.originalUrl, 'http://ink').pathname;
        const allowCookie = Boolean(assetRoute && method === 'GET' && assetRoute.test(pathname));
        authenticate(req, { allowCookie }).then(user => { req.user = user; next(); }, next);
    };

    const adminMiddleware = (req, res, next) => {
        try { requireAdmin(req.user); next(); }
        catch (error) { next(error); }
    };

    return {
        enabled, projectId: resolvedProjectId, publicOrigin: normalizedOrigin, accounts, isAdmin,
        clientConfig: () => (enabled && config ? config : { configured: false }),
        hostAllowed: host => LOCAL_HOST.test(host) || (homeNetwork && ownAddresses().includes(host.replace(/:\d+$/u, ''))) || Boolean(enabled && publicHost && host.toLowerCase() === publicHost),
        requireAdmin,
        middleware,
        adminMiddleware,
        issueAssetCookie(uid, request) {
            const expiresAt = now() + assetSessionMs;
            const payload = `${Buffer.from(validUid(uid), 'utf8').toString('base64url')}.${expiresAt}`;
            const parts = [`${ASSET_COOKIE}=${payload}.${sign(payload)}`, 'HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${Math.floor(assetSessionMs / 1000)}`];
            if (secureFlag(request)) parts.push('Secure');
            return { cookie: parts.join('; '), expiresAt };
        },
        clearAssetCookie(request) {
            const parts = [`${ASSET_COOKIE}=`, 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=0'];
            if (secureFlag(request)) parts.push('Secure');
            return parts.join('; ');
        },
        authenticate
    };
}
