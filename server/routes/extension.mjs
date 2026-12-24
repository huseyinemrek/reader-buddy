// Express router for downloading the browser extension archive.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createExtensionRouter({ controller }) {
    const router = Router();

    router.route('/reader-extension.zip')
        .get(handle(controller.download))
        .all(methodNotAllowed);

    return router;
}
