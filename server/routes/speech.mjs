// Express router for text-to-speech voices and synthesis.
import { Router } from 'express';
import { Refusal, handle } from '../http.mjs';
import { methodNotAllowed } from '../middleware/error.mjs';

export function createSpeechRouter({ controller, limits, auth }) {
    const router = Router();
    const limit = (method, pattern) => limits ? limits.middleware(method, pattern) : (req, res, next) => next();
    const allowServerSpeech = (req, res, next) => {
        if (auth?.enabled && !auth.isAdmin(req.user)) {
            return next(new Refusal(403, 'server.speechAdminOnly', {}, { code: 'speech-admin-only' }));
        }
        return next();
    };

    router.route('/api/speech/voices')
        .get(handle(controller.voices))
        .all(methodNotAllowed);
    router.route('/api/speech')
        .post(allowServerSpeech, limit('POST', '/api/speech'), handle(controller.speak))
        .all(methodNotAllowed);

    return router;
}
