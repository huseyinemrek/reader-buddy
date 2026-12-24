// Express router for the virtual Obsidian vault and search.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createVaultRouter({ controller, limits }) {
    const router = Router();
    const limit = (method, pattern) => limits ? limits.middleware(method, pattern) : (req, res, next) => next();

    router.route('/api/vault')
        .get(limit('GET', '/api/vault'), handle(controller.status))
        .all(methodNotAllowed);
    router.route('/api/vault.zip')
        .get(limit('GET', '/api/vault.zip'), handle(controller.exportZip))
        .all(methodNotAllowed);
    router.route('/api/vault/search-mode')
        .put(limit('PUT', '/api/vault/search-mode'), handle(controller.setSearchMode))
        .all(methodNotAllowed);
    router.route('/api/vault/search')
        .post(limit('POST', '/api/vault/search'), handle(controller.search))
        .all(methodNotAllowed);

    return router;
}
