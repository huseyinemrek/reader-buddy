// Express router for the reader's own files.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createFilesRouter({ controller }) {
    const router = Router();
    router.route('/api/files').get(handle(controller.list)).all(methodNotAllowed);
    router.route('/api/files/content').get(handle(controller.content)).all(methodNotAllowed);
    return router;
}
