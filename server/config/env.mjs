// Environment settings, filesystem paths, and security policies for the server.
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = path.join(import.meta.dirname, '../..');
const DEFAULT_DIST = path.join(PROJECT_ROOT, 'frontend', 'dist');

export const STYLE_FILE = path.join(PROJECT_ROOT, 'document', 'document.css');
export const ASSET_ROUTE = /^\/api\/(?:books\/[^/]+\/(?:cover|(?:wiki\/)?pictures\/[^/]+|pages\/[^/]+|files\/.+|epub|text\.pdf)|characters\/[^/]+\/[^/]+\/[^/]+|files\/content)$/u;
const VOICES = 'wss://speech.platform.bing.com';   // asked by the page itself in Edge (reader-core/voice.js)
const COMMON_POLICY = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
export const BASE_POLICY = `${COMMON_POLICY}; connect-src 'self' ${VOICES}`;
const AUTH_DOMAIN_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/iu;
const DEFAULT_EXTENSION_ORIGINS = ['chrome-extension://eihojopagnlgfggmnkkebbafdhmdehik'];

export const listSetting = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);

/** What a page with sign-in may load. A Firebase authDomain of one's own is added beside *.firebaseapp.com. */
export function authPolicy(authDomain) {
    const host = String(authDomain || '').trim().toLowerCase();
    const own = host && !host.endsWith('.firebaseapp.com') && AUTH_DOMAIN_HOST.test(host) ? ` https://${host}` : '';
    return `${COMMON_POLICY}; script-src 'self' https://www.gstatic.com https://apis.google.com; frame-src 'self' https://*.firebaseapp.com https://accounts.google.com${own}; connect-src 'self' ${VOICES} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com`;
}
export const AUTH_POLICY = authPolicy();

/** Resolves the static frontend folder: explicit `site`, or the built `frontend/dist`. */
export function resolveSiteDir(site) {
    return site || DEFAULT_DIST;
}

/** Parses allowed browser-extension origins from env (or the built-in extension ID). */
export function resolveExtensionOrigins(env = process.env) {
    if (env.READER_EXTENSION_ORIGINS === undefined) return DEFAULT_EXTENSION_ORIGINS;
    return listSetting(env.READER_EXTENSION_ORIGINS);
}
