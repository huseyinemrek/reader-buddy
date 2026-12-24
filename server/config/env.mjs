// Environment settings, filesystem paths, and security policies for the server.
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = path.join(import.meta.dirname, '../..');
const DEFAULT_DIST = path.join(PROJECT_ROOT, 'frontend', 'dist');
const FALLBACK_WEB = path.join(PROJECT_ROOT, 'web');

export const STYLE_FILE = path.join(PROJECT_ROOT, 'document', 'document.css');
export const ASSET_ROUTE = /^\/api\/books\/[^/]+\/(?:cover|pictures\/[^/]+|pages\/[^/]+|files\/.+|epub|text\.pdf)$/u;
export const BASE_POLICY = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
export const AUTH_POLICY = `${BASE_POLICY}; script-src 'self' https://www.gstatic.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com`;
export const DEFAULT_EXTENSION_ORIGINS = ['chrome-extension://eihojopagnlgfggmnkkebbafdhmdehik'];

export const listSetting = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);

/** Resolves the static frontend folder: explicit `site`, built `frontend/dist`, or fallback `web/`. */
export function resolveSiteDir(site) {
    if (site) return site;
    return fs.existsSync(path.join(DEFAULT_DIST, 'index.html')) ? DEFAULT_DIST : FALLBACK_WEB;
}

/** Parses allowed browser-extension origins from env (or the built-in extension ID). */
export function resolveExtensionOrigins(env = process.env) {
    if (env.READER_EXTENSION_ORIGINS === undefined) return DEFAULT_EXTENSION_ORIGINS;
    return listSetting(env.READER_EXTENSION_ORIGINS);
}
