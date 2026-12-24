// Optional Firebase Authentication user management for /admin via firebase-admin.
// Loaded only on first use when FIREBASE_SERVICE_ACCOUNT_FILE is set; credentials never leave the server.
import fs from 'node:fs';
import path from 'node:path';
import { Refusal } from '../http.mjs';

const rowOf = user => ({
    uid: user.uid,
    email: user.email || null,
    disabled: Boolean(user.disabled),
    createdAt: Date.parse(user.metadata?.creationTime) || null,
    lastSignInAt: Date.parse(user.metadata?.lastSignInTime) || null,
    providers: (user.providerData || []).map(provider => provider.providerId)
});

export function createAdminUsers({ file = process.env.FIREBASE_SERVICE_ACCOUNT_FILE, projectId = () => null, sdk = null } = {}) {
    const keyFile = String(file || '').trim();
    const resolved = keyFile && !path.isAbsolute(keyFile) && !fs.existsSync(keyFile)
        ? path.resolve(import.meta.dirname, '../..', keyFile)
        : keyFile;
    let ready = null;

    async function load() {
        if (sdk) return { auth: sdk };
        let key;
        try { key = JSON.parse(await fs.promises.readFile(resolved, 'utf8')); }
        catch (error) {
            // Never quote file contents in JSON syntax errors.
            throw error.code
                ? new Refusal(503, 'server.firebaseKeyUnread', { code: error.code })
                : new Refusal(503, 'server.firebaseKeyJson');
        }
        if (key?.type !== 'service_account' || !key.project_id || !key.client_email || !key.private_key) {
            throw new Refusal(503, 'server.firebaseNotKey');
        }
        const expected = projectId();
        if (expected && expected !== key.project_id) {
            throw new Refusal(503, 'server.firebaseProject', { project: key.project_id, expected });
        }
        let appMod, authMod;
        try {
            [appMod, authMod] = await Promise.all([import('firebase-admin/app'), import('firebase-admin/auth')]);
        } catch (error) {
            if (error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'MODULE_NOT_FOUND') {
                throw new Refusal(503, 'server.firebasePackage');
            }
            throw error;
        }
        const app = appMod.initializeApp({ credential: appMod.cert(key), projectId: key.project_id }, `ink-admin-${Date.now()}`);
        return { auth: authMod.getAuth(app) };
    }

    function failure(error) {
        if (error instanceof Refusal) return error;
        if (error.code === 'auth/user-not-found') return new Refusal(404, 'server.noFirebaseUser');
        // Extract only the message string so request headers and Google access tokens stay off logs and responses.
        const text = String(error.message || error.code || '').slice(0, 300);
        const denied = /permission|insufficient|forbidden|denied/iu.test(`${error.code || ''} ${text}`);
        return new Refusal(502, denied ? 'server.firebaseDenied' : 'server.firebaseFailed', { error: text || 'error' });
    }

    async function run(work) {
        if (!keyFile && !sdk) throw new Refusal(503, 'server.firebaseOff');
        try {
            // Retry loading on the next request if initialization failed; once loaded, reuse the initialized client.
            ready ||= load().catch(error => { ready = null; throw error; });
            return await work(await ready);
        } catch (error) { throw failure(error); }
    }

    return {
        configured: Boolean(keyFile || sdk),
        listUsers: pageToken => run(async ({ auth }) => {
            const page = await auth.listUsers(1000, pageToken || undefined);
            return { users: page.users.map(rowOf), nextPageToken: page.pageToken || null };
        }),
        findUser: query => run(async ({ auth }) => {
            try {
                const user = await (query.includes('@') ? auth.getUserByEmail(query) : auth.getUser(query));
                return { users: [rowOf(user)], nextPageToken: null };
            } catch (error) {
                if (['auth/user-not-found', 'auth/invalid-email', 'auth/invalid-uid'].includes(error.code)) {
                    return { users: [], nextPageToken: null };
                }
                throw error;
            }
        }),
        setDisabled: (uid, disabled) => run(async ({ auth }) => rowOf(await auth.updateUser(uid, { disabled }))),
        revokeSessions: uid => run(({ auth }) => auth.revokeRefreshTokens(uid)),
        deleteUser: uid => run(({ auth }) => auth.deleteUser(uid))
    };
}
