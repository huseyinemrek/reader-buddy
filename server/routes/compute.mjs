// Express router of the home computer; it signs in with the secret both sides know, not with an account.
import { Router } from 'express';
import { handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createComputeRouter({ controller }) {
    const router = Router();
    router.use('/api/compute', controller.guard);
    router.route('/api/compute/claim').post(handle(controller.claim)).all(methodNotAllowed);
    router.route('/api/compute/jobs/:number/input').get(handle(controller.input)).all(methodNotAllowed);
    router.route('/api/compute/jobs/:number/progress').post(handle(controller.progress)).all(methodNotAllowed);
    router.route('/api/compute/jobs/:number/output').put(handle(controller.output)).all(methodNotAllowed);
    router.route('/api/compute/jobs/:number/end').post(handle(controller.give)).all(methodNotAllowed);
    return router;
}
