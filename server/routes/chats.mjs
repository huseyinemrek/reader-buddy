// Express router for chats, undo, and model accounts.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createChatsRouter({ controller, limits }) {
    const router = Router();
    const limit = (method, pattern) => limits ? limits.middleware(method, pattern) : (req, res, next) => next();

    router.route('/api/accounts')
        .get(limit('GET', '/api/accounts'), handle(controller.listAccounts))
        .all(methodNotAllowed);
    router.route('/api/accounts/:id/login')
        .post(limit('POST', '/api/accounts/:id/login'), handle(controller.login))
        .delete(handle(controller.cancelLogin))
        .all(methodNotAllowed);
    router.route('/api/accounts/:id/answer')
        .post(limit('POST', '/api/accounts/:id/answer'), handle(controller.answerLogin))
        .all(methodNotAllowed);
    router.route('/api/accounts/:id/use')
        .put(handle(controller.useAccount))
        .all(methodNotAllowed);
    router.route('/api/accounts/:id')
        .delete(limit('DELETE', '/api/accounts/:id'), handle(controller.logout))
        .all(methodNotAllowed);
    router.route('/api/chats')
        .get(limit('GET', '/api/chats'), handle(controller.listChats))
        .post(limit('POST', '/api/chats'), handle(controller.createChat))
        .all(methodNotAllowed);
    router.route('/api/chats/:id')
        .get(limit('GET', '/api/chats/:id'), handle(controller.getChat))
        .delete(limit('DELETE', '/api/chats/:id'), handle(controller.deleteChat))
        .all(methodNotAllowed);
    router.route('/api/chats/:id/turn')
        .get(handle(controller.followTurn))
        .delete(handle(controller.stopTurn))
        .all(methodNotAllowed);
    router.route('/api/chats/:id/fullness')
        .get(handle(controller.fullness))
        .all(methodNotAllowed);
    router.route('/api/chats/:id/shorten')
        .post(limit('POST', '/api/chats/:id/shorten'), handle(controller.shorten))
        .all(methodNotAllowed);
    router.route('/api/undo/:turn')
        .post(handle(controller.undo))
        .all(methodNotAllowed);

    return router;
}
