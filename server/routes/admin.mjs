// Express router for administrator endpoints.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createAdminRouter({ controller, auth }) {
    const router = Router();
    const requireAdmin = auth.adminMiddleware;

    router.route('/api/admin/me')
        .get(handle(controller.me))
        .all(methodNotAllowed);
    router.route('/api/admin/summary')
        .get(requireAdmin, handle(controller.summary))
        .all(methodNotAllowed);
    router.route('/api/admin/accounts/:uid/books')
        .get(requireAdmin, handle(controller.accountBooks))
        .all(methodNotAllowed);
    router.route('/api/admin/accounts/:uid/access')
        .post(requireAdmin, handle(controller.setAccess))
        .all(methodNotAllowed);
    router.route('/api/admin/accounts/:uid')
        .delete(requireAdmin, handle(controller.deleteAccount))
        .all(methodNotAllowed);
    router.route('/api/admin/accounts/:uid/books/:id')
        .delete(requireAdmin, handle(controller.deleteAccountBook))
        .all(methodNotAllowed);
    router.route('/api/admin/books/:id')
        .delete(requireAdmin, handle(controller.deleteBook))
        .all(methodNotAllowed);
    router.route('/api/admin/firebase/users')
        .get(requireAdmin, handle(controller.listFirebaseUsers))
        .all(methodNotAllowed);
    router.route('/api/admin/firebase/users/:uid/disabled')
        .post(requireAdmin, handle(controller.setFirebaseDisabled))
        .all(methodNotAllowed);
    router.route('/api/admin/firebase/users/:uid/revoke')
        .post(requireAdmin, handle(controller.revokeFirebaseSessions))
        .all(methodNotAllowed);

    return router;
}
