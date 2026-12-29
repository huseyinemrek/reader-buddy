// The server: Express MVC wiring returning the same { server, auth, limits, libraryOf, store, close } contract.
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import {
    ASSET_ROUTE,
    BASE_POLICY,
    STYLE_FILE,
    authPolicy,
    resolveExtensionOrigins,
    resolveSiteDir
} from './config/env.mjs';
import { handle } from './http.mjs';
import { LOCAL_READER, libraryFolder } from './models/accounts.mjs';
import { createAdminUsers } from './models/admin-users.mjs';
import { Library } from './models/library.mjs';
import { createAuth } from './middleware/auth.mjs';
import { apiNotFound, createErrorHandler, methodNotAllowed } from './middleware/error.mjs';
import { createLimits } from './middleware/limits.mjs';
import { createExtensionCors, createSecurity } from './middleware/security.mjs';
import { createStaticMiddleware } from './middleware/static.mjs';
import { createBookUpload } from './middleware/upload.mjs';
import { startConverter } from './services/converter.mjs';
import { createOcr } from './services/ocr.mjs';
import { createSpeech } from './services/speech.mjs';
import { createAdminController } from './controllers/admin.mjs';
import { createBooksController } from './controllers/books.mjs';
import { createCallsController } from './controllers/calls.mjs';
import { createChatsController } from './controllers/chats.mjs';
import { createComputeController } from './controllers/compute.mjs';
import { createExtensionController } from './controllers/extension.mjs';
import { createFilesController } from './controllers/files.mjs';
import { createMarksController } from './controllers/marks.mjs';
import { createMapController } from './controllers/map.mjs';
import { createOcrController } from './controllers/ocr.mjs';
import { createReadingController } from './controllers/reading.mjs';
import { createSpeechController } from './controllers/speech.mjs';
import { createVaultController } from './controllers/vault.mjs';
import { createWikiController } from './controllers/wiki.mjs';
import { createAdminRouter } from './routes/admin.mjs';
import { createBooksRouter } from './routes/books.mjs';
import { createCallsRouter } from './routes/calls.mjs';
import { createChatsRouter } from './routes/chats.mjs';
import { createComputeRouter } from './routes/compute.mjs';
import { createExtensionRouter } from './routes/extension.mjs';
import { createFilesRouter } from './routes/files.mjs';
import { createMarksRouter } from './routes/marks.mjs';
import { createMapRouter } from './routes/map.mjs';
import { createOcrRouter } from './routes/ocr.mjs';
import { createReadingRouter } from './routes/reading.mjs';
import { createSpeechRouter } from './routes/speech.mjs';
import { createVaultRouter } from './routes/vault.mjs';
import { createWikiRouter } from './routes/wiki.mjs';

export function createApp({
    folder,
    accounts,
    speech = createSpeech(),
    engine,
    auth: authOptions,
    limits: limitOptions,
    adminUsers: adminUsersOptions,
    env = process.env,
    site
}) {
    const converter = startConverter();
    const libraries = new Map();
    const auth = createAuth({ folder, env, ...authOptions });
    const limits = createLimits({ env, overrides: limitOptions?.overrides || limitOptions, now: limitOptions?.now });
    const adminUsers = createAdminUsers({ file: env.FIREBASE_SERVICE_ACCOUNT_FILE, projectId: () => auth.projectId, ...adminUsersOptions });
    const policy = auth.enabled ? authPolicy(auth.clientConfig()?.authDomain) : BASE_POLICY;
    const extensionOrigins = resolveExtensionOrigins(env);
    const siteDir = resolveSiteDir(site);

    const libraryFolderOf = reader => libraryFolder(folder, reader);

    /** The library of a reader, opened when it is first asked for. */
    function libraryOf(reader) {
        if (!libraries.has(reader)) {
            libraries.set(reader, new Library({ reader, folder: libraryFolderOf(reader), converter, ocr, accounts }));
        }
        return libraries.get(reader);
    }

    const secret = String(env.WORKER_SECRET || '').trim();
    const ocr = createOcr({
        engine, folder, home: Boolean(secret),
        booksOf: reader => path.join(libraryFolderOf(reader), 'books'),
        finished: ({ reader, book, file }) => libraryOf(reader).changeText(book, file)
    });

    const expressApp = express();
    expressApp.disable('x-powered-by');

    expressApp.use(createSecurity({ auth, policy, extensionOrigins }));
    expressApp.use(createExtensionCors(extensionOrigins));

    // Extension archive must be served before the SPA static fallback.
    expressApp.use(createExtensionRouter({ controller: createExtensionController() }));
    expressApp.use(createStaticMiddleware({ siteDir, styleFile: STYLE_FILE, policy }));

    // Public endpoints (no authentication required).
    expressApp.route('/api/runtime-config')
        .get(handle(() => ({ noStore: true, json: { authEnabled: auth.enabled, publicOrigin: auth.publicOrigin, contact: env.CONTACT_EMAIL || undefined } })))
        .all(methodNotAllowed);
    expressApp.route('/api/firebase-config')
        .get(handle(() => ({ noStore: true, json: auth.clientConfig() })))
        .all(methodNotAllowed);
    expressApp.delete('/api/auth/asset-session', handle(req => ({
        noStore: true,
        cookie: auth.clearAssetCookie(req),
        json: { ok: true }
    })));

    expressApp.use(createComputeRouter({ controller: createComputeController({ ocr, secret, mostBytes: limits.quota.maxBytes || Infinity }) }));

    // Everything below under /api requires authentication.
    expressApp.use('/api', auth.middleware(ASSET_ROUTE));

    expressApp.route('/api/auth/asset-session')
        .post(handle(req => {
            const { cookie, expiresAt } = auth.issueAssetCookie(req.user.uid, req);
            return { noStore: true, cookie, json: { expiresAt, admin: auth.isAdmin(req.user) } };
        }))
        .all(methodNotAllowed);

    expressApp.use(createAdminRouter({
        auth,
        controller: createAdminController({ folder, auth, adminUsers, libraryFolderOf, libraries, ocr, maxAccountBytes: limits.quota.maxBytes })
    }));

    // Attach the authenticated reader's isolated library once per API request.
    expressApp.use('/api', (req, res, next) => {
        try { req.library = libraryOf(req.user.uid); next(); }
        catch (error) { next(error); }
    });

    const upload = createBookUpload(limits.quota);
    expressApp.use(createBooksRouter({ controller: createBooksController(limits.quota), limits, upload }));
    expressApp.use(createReadingRouter({ controller: createReadingController(), limits }));
    expressApp.use(createMarksRouter({ controller: createMarksController() }));
    expressApp.use(createOcrRouter({ controller: createOcrController({ auth }), limits }));
    expressApp.use(createChatsRouter({ controller: createChatsController(), limits }));
    expressApp.use(createWikiRouter({ controller: createWikiController() }));
    expressApp.use(createMapRouter({ controller: createMapController(), limits }));
    expressApp.use(createSpeechRouter({ controller: createSpeechController(speech), limits, auth }));
    expressApp.use(createCallsRouter({ controller: createCallsController(), limits }));
    expressApp.use(createFilesRouter({ controller: createFilesController() }));
    expressApp.use(createVaultRouter({ controller: createVaultController(), limits }));

    expressApp.use('/api', apiNotFound);
    expressApp.use(createErrorHandler(policy));

    const server = http.createServer(expressApp);

    return {
        server,
        auth,
        limits,
        libraryOf,
        get store() { return libraryOf(LOCAL_READER).store; },
        async close() {
            server.close();
            server.closeAllConnections();
            ocr.close();
            for (const library of libraries.values()) library.close();
            await accounts?.close?.();
            auth.accounts.close();
            await converter.stop();
        }
    };
}
