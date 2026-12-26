// Express router for books, shelves, library order, and covers.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createBooksRouter({ controller, limits, upload }) {
    const router = Router();
    const limit = (method, pattern) => limits ? limits.middleware(method, pattern) : (req, res, next) => next();

    router.route('/api/library')
        .get(handle(controller.getLibrary))
        .patch(handle(controller.updateLibrary))
        .all(methodNotAllowed);
    router.route('/api/themes')
        .get(handle(controller.getThemes))
        .put(handle(controller.putThemes))
        .all(methodNotAllowed);
    router.route('/api/shelves')
        .post(handle(controller.createShelf))
        .all(methodNotAllowed);
    router.route('/api/shelves/:name')
        .delete(handle(controller.deleteShelf))
        .all(methodNotAllowed);
    router.route('/api/series')
        .patch(handle(controller.updateSeries))
        .all(methodNotAllowed);
    router.route('/api/books')
        .get(handle(controller.listBooks))
        .post(limit('POST', '/api/books'), upload, handle(controller.createBook))
        .all(methodNotAllowed);
    router.route('/api/books/:id')
        .get(handle(controller.getBook))
        .patch(handle(controller.updateBook))
        .delete(handle(controller.deleteBook))
        .all(methodNotAllowed);
    router.route('/api/books/:id/cover')
        .get(handle(controller.getCover))
        .put(limit('PUT', '/api/books/:id/cover'), handle(controller.putCover))
        .delete(handle(controller.deleteCover))
        .all(methodNotAllowed);

    return router;
}
