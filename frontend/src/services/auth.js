// Firebase Auth SDK loader, runtime config, and HttpOnly asset cookie lifecycle.
import { getLanguage, t } from '../i18n/index.js';
import { setAuth } from './api.js';

const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.8.1/';
const REFRESH_MARGIN_MS = 10 * 60 * 1000;

export function authErrorMessage(error, mode = 'signin') {
    switch (error?.code) {
        case 'auth/invalid-credential':
        case 'auth/invalid-login-credentials':
        case 'auth/wrong-password':
        case 'auth/user-not-found':
            return t('signIn.badCredentials');
        case 'auth/email-already-in-use':
            return t('signIn.emailInUse');
        case 'auth/weak-password':
            return t('signIn.weakPassword');
        case 'auth/invalid-email':
        case 'auth/missing-email':
            return t('signIn.badEmail');
        case 'auth/missing-password':
            return t('signIn.noPassword');
        case 'auth/too-many-requests':
            return t('signIn.tooMany');
        case 'auth/network-request-failed':
            return t('signIn.offline');
        case 'auth/user-disabled':
            return t('signIn.disabled');
        case 'auth/operation-not-allowed':
            return mode === 'google' ? t('signIn.googleNotAllowed') : t('signIn.notAllowed');
        case 'auth/popup-closed-by-user':
        case 'auth/cancelled-popup-request':
            return '';
        case 'auth/popup-blocked':
            return t('signIn.popupBlocked');
        case 'auth/account-exists-with-different-credential':
            return t('signIn.differentCredential');
        case 'auth/unauthorized-domain':
            return t('signIn.unauthorizedDomain');
        default:
            return t(mode === 'signup' ? 'signIn.signUpFailed' : 'signIn.signInFailed', { error: error?.message || String(error) });
    }
}

export function signInWithGoogle(firebase) {
    const provider = new firebase.sdk.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    return firebase.sdk.signInWithPopup(firebase.auth, provider);
}

export async function loadRuntime() {
    const response = await fetch('/api/runtime-config', { cache: 'no-store' });
    if (!response.ok) throw new Error(t('requests.runtime'));
    return response.json();
}

export async function loadFirebase() {
    let config = null;
    try {
        const response = await fetch('/api/firebase-config', { cache: 'no-store' });
        const data = response.ok ? await response.json() : null;
        if (data?.configured && data.apiKey) config = data;
    } catch { return null; }
    if (!config) return null;
    try {
        const [{ getApps, initializeApp }, sdk] = await Promise.all([
            import(/* @vite-ignore */ `${FIREBASE_SDK}firebase-app.js`),
            import(/* @vite-ignore */ `${FIREBASE_SDK}firebase-auth.js`)
        ]);
        const app = getApps().length ? getApps()[0] : initializeApp(config);
        return { sdk, auth: sdk.getAuth(app) };
    } catch (error) {
        console.warn('Firebase SDK failed to initialize:', error.message);
        return null;
    }
}

let assetSession = { uid: null, expiresAt: 0, admin: false, timer: 0, pending: null };

async function ensureAssetSession(user) {
    if (!user) return { ok: false, admin: false };
    if (assetSession.uid === user.uid && Date.now() < assetSession.expiresAt - REFRESH_MARGIN_MS) return { ok: true, admin: assetSession.admin };
    if (assetSession.uid === user.uid && assetSession.pending) return assetSession.pending;
    clearTimeout(assetSession.timer);
    const request = (async () => {
        const token = await user.getIdToken();
        const response = await fetch('/api/auth/asset-session', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'X-Language': getLanguage() }
        });
        if (!response.ok) return { ok: false, admin: false };
        const { expiresAt, admin = false } = await response.json();
        assetSession = { uid: user.uid, expiresAt, admin: Boolean(admin), timer: 0, pending: null };
        const wait = Math.max(60_000, expiresAt - Date.now() - REFRESH_MARGIN_MS);
        assetSession.timer = setTimeout(() => { void ensureAssetSession(user); }, wait);
        return { ok: true, admin: Boolean(admin) };
    })().catch(() => {
        if (assetSession.pending === request) assetSession.pending = null;
        return { ok: false, admin: false };
    });
    assetSession = { uid: user.uid, expiresAt: 0, admin: false, timer: 0, pending: request };
    return request;
}

function clearAssetSession() {
    clearTimeout(assetSession.timer);
    assetSession = { uid: null, expiresAt: 0, admin: false, timer: 0, pending: null };
    fetch('/api/auth/asset-session', { method: 'DELETE' }).catch(() => {});
}

/** Connects Firebase auth state to api.js Bearer headers and HttpOnly asset cookies. */
export async function startAuth({ onReady, onSignedOut, onDisabled }) {
    const runtime = await loadRuntime().catch(() => ({ authEnabled: false }));
    if (!runtime.authEnabled) {
        setAuth({ token: null });
        onReady?.({ uid: 'local', email: null, authEnabled: false, admin: true });
        return { enabled: false, signOut: async () => {} };
    }
    const firebase = await loadFirebase();
    if (!firebase) {
        onSignedOut?.({ firebase: null, errorMessage: t('admin.noFirebase') });
        return { enabled: true, firebase: null, signOut: async () => {} };
    }
    let current = null;
    const signOut = async () => { clearAssetSession(); await firebase.sdk.signOut(firebase.auth); };
    setAuth({
        token: () => current?.getIdToken() ?? null,
        onUnauthorized: () => signOut(),
        onDisabled: message => onDisabled?.(message)
    });
    const unsubscribe = firebase.sdk.onAuthStateChanged(firebase.auth, async user => {
        current = user;
        if (user) {
            const { admin } = await ensureAssetSession(user);
            onReady?.({ uid: user.uid, email: user.email || null, authEnabled: true, admin, user });
        } else {
            clearAssetSession();
            onSignedOut?.({ firebase });
        }
    });
    return { enabled: true, firebase, signOut, stop: unsubscribe };
}
