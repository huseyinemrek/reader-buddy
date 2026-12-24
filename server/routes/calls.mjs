// Express router for background model calls.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createCallsRouter({ controller, limits }) {
    const router = Router();
    const limit = (method, pattern) => limits ? limits.middleware(method, pattern) : (req, res, next) => next();

    router.route('/api/calls')
        .get(limit('GET', '/api/calls'), handle(controller.list))
        .all(methodNotAllowed);
    router.route('/api/calls/:id')
        .get(limit('GET', '/api/calls/:id'), handle(controller.follow))
        .all(methodNotAllowed);
    router.route('/api/calls/:id/ask')
        .post(limit('POST', '/api/calls/:id/ask'), handle(controller.ask))
        .all(methodNotAllowed);

    return router;
}
