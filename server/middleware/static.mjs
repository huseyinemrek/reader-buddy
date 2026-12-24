// Static frontend serving: built Vite assets (/assets/* immutable), /document.css, and SPA index.html fallback.
import path from 'node:path';
import { send } from '../http.mjs';

export function createStaticMiddleware({ siteDir, styleFile, policy }) {
    const root = path.resolve(siteDir);
    const indexFile = path.join(root, 'index.html');

    return (req, res, next) => {
        const pathname = new URL(req.originalUrl, 'http://ink').pathname;
        if (pathname.startsWith('/api/') || (req.method !== 'GET' && req.method !== 'HEAD')) {
            next();
            return;
        }
        let decoded;
        try { decoded = decodeURIComponent(pathname); }
        catch (error) { next(error); return; }

        if (decoded === '/document.css') {
            send(req, res, { file: styleFile }, policy).catch(next);
            return;
        }
        const normalized = path.posix.normalize(decoded);
        const candidate = path.join(root, path.normalize(decoded));
        const inside = candidate.startsWith(root + path.sep);
        const inAssets = normalized.startsWith('/assets/');
        const isAsset = inside && (inAssets || Boolean(path.extname(candidate)));
        const file = isAsset ? candidate : indexFile;
        const immutable = isAsset && inAssets;
        send(req, res, { file, immutable }, policy).catch(next);
    };
}
