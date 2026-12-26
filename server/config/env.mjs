// Environment settings, filesystem paths, and security policies for the server.
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = path.join(import.meta.dirname, '../..');
const DEFAULT_DIST = path.join(PROJECT_ROOT, 'frontend', 'dist');

export const STYLE_FILE = path.join(PROJECT_ROOT, 'document', 'document.css');
export const ASSET_ROUTE = /^\/api\/(?:books\/[^/]+\/(?:cover|(?:wiki\/)?pictures\/[^/]+|pages\/[^/]+|files\/.+|epub|text\.pdf)|characters\/[^/]+\/[^/]+\/[^/]+|files\/content)$/u;
export const BASE_POLICY = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
export const AUTH_POLICY = `${BASE_POLICY}; script-src 'self' https://www.gstatic.com https://apis.google.com; frame-src 'self' https://*.firebaseapp.com https://accounts.google.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com`;
const AUTH_DOMAIN_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/iu;
const DEFAULT_EXTENSION_ORIGINS = ['chrome-extension://eihojopagnlgfggmnkkebbafdhmdehik'];

export const listSetting = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);

/** Builds the auth CSP, adding a custom Firebase authDomain to frame-src when it is not *.firebaseapp.com. */
export function authPolicy(authDomain) {
    const host = String(authDomain || '').trim().toLowerCase();
    if (!host || host.endsWith('.firebaseapp.com') || !AUTH_DOMAIN_HOST.test(host)) return AUTH_POLICY;
    return `${BASE_POLICY}; script-src 'self' https://www.gstatic.com https://apis.google.com; frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://${host}; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com`;
}

/** Resolves the static frontend folder: explicit `site`, or the built `frontend/dist`. */
export function resolveSiteDir(site) {
    return site || DEFAULT_DIST;
}

/** Parses allowed browser-extension origins from env (or the built-in extension ID). */
export function resolveExtensionOrigins(env = process.env) {
    if (env.READER_EXTENSION_ORIGINS === undefined) return DEFAULT_EXTENSION_ORIGINS;
    return listSetting(env.READER_EXTENSION_ORIGINS);
}
