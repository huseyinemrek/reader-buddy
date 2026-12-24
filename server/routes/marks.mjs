// Express router for notes and bookmarks.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createMarksRouter({ controller }) {
    const router = Router();

    router.route('/api/notes')
        .get(handle(controller.listAllNotes))
        .all(methodNotAllowed);
    router.route('/api/books/:id/notes')
        .get(handle(controller.listBookNotes))
        .post(handle(controller.createNote))
        .all(methodNotAllowed);
    router.route('/api/books/:id/notes/:note')
        .patch(handle(controller.updateNote))
        .delete(handle(controller.deleteNote))
        .all(methodNotAllowed);
    router.route('/api/books/:id/bookmark')
        .get(handle(controller.getBookmark))
        .put(handle(controller.putBookmark))
        .all(methodNotAllowed);

    return router;
}
