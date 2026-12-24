// Reader server connection and Firebase REST sign-in for the extension (service worker & options page only).
import { t } from './words.js';

const SIGN_IN = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=';
const RENEW = 'https://securetoken.googleapis.com/v1/token?key=';
const ERROR_KEYS = {
    INVALID_LOGIN_CREDENTIALS: 'signIn.badCredentials',
    EMAIL_NOT_FOUND: 'signIn.badCredentials',
    INVALID_PASSWORD: 'signIn.badCredentials',
    INVALID_EMAIL: 'signIn.badEmail',
    MISSING_PASSWORD: 'signIn.noPassword',
    USER_DISABLED: 'signIn.disabled',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'signIn.tooMany',
    TOKEN_EXPIRED: 'extensionUi.sessionExpired',
    INVALID_REFRESH_TOKEN: 'extensionUi.sessionExpired',
    USER_NOT_FOUND: 'extensionUi.sessionExpired'
};

export const readServer = async () => (await chrome.storage.local.get('server')).server || null;
const saveServer = server => (server ? chrome.storage.local.set({ server }) : chrome.storage.local.remove('server'));

async function firebasePost(url, init) {
    const response = await fetch(url, { method: 'POST', ...init });
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;
    const code = String(data.error?.message || response.status).split(/[\s:]/u)[0];
    throw new Error(ERROR_KEYS[code] ? t(ERROR_KEYS[code]) : t('signIn.signInFailed', { error: code }));
}

/** Checks a Reader server at `origin` and saves it when TTS is available. Returns whether sign-in is required. */
export async function connect(origin) {
    let runtime;
    try {
        const res = await fetch(`${origin}/api/runtime-config`);
        if (!res.ok) throw new Error();
        runtime = await res.json();
    } catch {
        throw new Error(t('extensionUi.serverUnreachable'));
    }
    if (runtime.speech === false) throw new Error(t('extensionUi.noSpeechOnServer'));
    let apiKey = null;
    if (runtime.authEnabled) {
        const config = await fetch(`${origin}/api/firebase-config`).then(res => res.json()).catch(() => ({}));
        if (!config.configured || !config.apiKey) throw new Error(t('extensionUi.badFirebaseConfig'));
        apiKey = config.apiKey;
    }
    await saveServer({ url: origin, apiKey });
    return Boolean(apiKey);
}

export async function signIn(email, password) {
    const server = await readServer();
    const data = await firebasePost(SIGN_IN + server.apiKey, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    await saveServer({
        ...server,
        email: data.email,
        idToken: data.idToken,
        refreshToken: data.refreshToken,
        expires: Date.now() + Number(data.expiresIn) * 1000
    });
}

export async function signOut() {
    const server = await readServer();
    if (!server) return;
    await saveServer({ url: server.url, apiKey: server.apiKey });
}

export const forget = () => saveServer(null);

// Renew shortly before expiry, one flight at a time; ignore result if user signed out mid-flight.
let renewing = null;
async function idToken(server) {
    if (!server.refreshToken) return null;
    if (server.expires - Date.now() > 60000) return server.idToken;
    renewing ||= firebasePost(RENEW + server.apiKey, {
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: server.refreshToken })
    }).then(async data => {
        const latest = await readServer();
        if (latest?.url === server.url && latest?.refreshToken === server.refreshToken) {
            await saveServer({
                ...latest,
                idToken: data.id_token,
                refreshToken: data.refresh_token,
                expires: Date.now() + Number(data.expires_in) * 1000
            });
        }
        return data.id_token;
    }).finally(() => { renewing = null; });
    return renewing;
}

/** Connected server `{ url, token }` (null token when no auth), or null when no server is configured. */
export async function serverToken() {
    const server = await readServer();
    if (!server) return null;
    if (server.apiKey && !server.refreshToken) throw new Error(t('extensionUi.signInRequired'));
    return { url: server.url, token: await idToken(server) };
}
