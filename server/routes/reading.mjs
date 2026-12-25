// Express router for reading content, EPUB export, pages, figures, embedded files, and positions.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createReadingRouter({ controller, limits }) {
    const router = Router();
    const limit = (method, pattern) => limits ? limits.middleware(method, pattern) : (req, res, next) => next();

    router.route('/api/books/:id/position')
        .get(handle(controller.getPosition))
        .put(handle(controller.putPosition))
        .delete(handle(controller.deletePosition))
        .all(methodNotAllowed);
    router.route('/api/books/:id/epub')
        .get(limit('GET', '/api/books/:id/epub'), handle(controller.getEpub))
        .all(methodNotAllowed);
    router.route('/api/books/:id/content')
        .get(handle(controller.getContent))
        .all(methodNotAllowed);
    router.route('/api/books/:id/pictures/:picture')
        .get(handle(controller.getPicture))
        .all(methodNotAllowed);
    router.route('/api/books/:id/files/*')
        .get(handle(controller.getFile))
        .all(methodNotAllowed);
    router.route('/api/books/:id/pages/:number/words')
        .get(handle(controller.getWords))
        .all(methodNotAllowed);
    router.route('/api/books/:id/pages/:number')
        .get(handle(controller.getPage))
        .all(methodNotAllowed);

    return router;
}
