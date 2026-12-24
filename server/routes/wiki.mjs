// Express router for wikis, wiki work queue, pictures, and characters.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createWikiRouter({ controller }) {
    const router = Router();

    router.route('/api/wikis')
        .get(handle(controller.listWikis))
        .all(methodNotAllowed);
    router.route('/api/wikis/:id')
        .get(handle(controller.getWiki))
        .delete(handle(controller.deleteWiki))
        .all(methodNotAllowed);
    router.route('/api/wiki-work')
        .get(handle(controller.listWork))
        .all(methodNotAllowed);
    router.route('/api/wiki-work/:id')
        .delete(handle(controller.deleteWork))
        .all(methodNotAllowed);
    router.route('/api/books/:id/wiki')
        .post(handle(controller.startRead))
        .all(methodNotAllowed);
    router.route('/api/books/:id/wiki/pages')
        .post(handle(controller.startPages))
        .all(methodNotAllowed);
    router.route('/api/books/:id/wiki/remarks')
        .post(handle(controller.startRemark))
        .all(methodNotAllowed);
    router.route('/api/books/:id/wiki/pictures/:subject')
        .get(handle(controller.getPicture))
        .post(handle(controller.startPicture))
        .delete(handle(controller.deletePicture))
        .all(methodNotAllowed);
    router.route('/api/books/:id/characters')
        .get(handle(controller.listCharacters))
        .all(methodNotAllowed);
    router.route('/api/books/:id/characters/:key')
        .put(handle(controller.updateCharacter))
        .all(methodNotAllowed);
    router.route('/api/books/:id/characters/:key/portrait')
        .post(handle(controller.startPortrait))
        .all(methodNotAllowed);
    router.route('/api/characters/:id/:style/:face')
        .get(handle(controller.getCharacterDrawing))
        .all(methodNotAllowed);

    return router;
}
