// Express router for OCR jobs and original / OCR-enriched PDF downloads.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createOcrRouter({ controller, limits }) {
    const router = Router();
    const limit = (method, pattern) => limits ? limits.middleware(method, pattern) : (req, res, next) => next();

    router.route('/api/books/:id/ocr')
        .get(handle(controller.getStatus))
        .post(limit('POST', '/api/books/:id/ocr'), handle(controller.start))
        .patch(handle(controller.chooseText))
        .delete(handle(controller.cancelOrRemove))
        .all(methodNotAllowed);
    router.route('/api/books/:id/source.pdf')
        .get(handle(controller.getSourcePdf))
        .all(methodNotAllowed);
    router.route('/api/books/:id/text.pdf')
        .get(handle(controller.getTextPdf))
        .all(methodNotAllowed);

    return router;
}
