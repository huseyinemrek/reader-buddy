// Express router for the Library Map (Atlas) endpoints.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createMapRouter({ controller, limits }) {
    const router = Router();
    const limit = (method, pattern) => limits ? limits.middleware(method, pattern) : (_req, _res, next) => next();

    router.route('/api/map')
        .get(limit('GET', '/api/vault'), handle(controller.status))
        .post(limit('POST', '/api/chats'), handle(controller.start))
        .delete(handle(controller.forget))
        .all(methodNotAllowed);
    router.route('/api/map/classify')
        .post(limit('POST', '/api/chats'), handle(controller.classify))
        .all(methodNotAllowed);
    router.route('/api/map/model')
        .put(handle(controller.switchModel))
        .all(methodNotAllowed);
    router.route('/api/map/run')
        .delete(handle(controller.stop))
        .all(methodNotAllowed);
    router.route('/api/map/versions')
        .get(handle(controller.listVersions))
        .all(methodNotAllowed);
    router.route('/api/map/versions/:id')
        .get(handle(controller.getVersion))
        .delete(handle(controller.deleteVersion))
        .all(methodNotAllowed);
    router.route('/api/map/visual')
        .post(limit('POST', '/api/chats'), handle(controller.visual))
        .all(methodNotAllowed);
    router.route('/api/map/books/:id/finished')
        .put(handle(controller.setFinished))
        .all(methodNotAllowed);

    return router;
}
