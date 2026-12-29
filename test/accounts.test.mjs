import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { AUTH_POLICY, BASE_POLICY, authPolicy } from '../server/config/env.mjs';
import { createRateLimit } from '../server/middleware/limits.mjs';
import { authErrorMessage, signInWithGoogle } from '../frontend/src/services/auth.js';
import { setLanguage } from '../frontend/src/i18n/index.js';
import { startServer, makePdf, makeEpub } from './helpers.mjs';

const goodKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const evilKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PROJECT_ID = 'ink-test-project';
const KID = 'test-key-1';
const CERTS = { [KID]: goodKey.publicKey.export({ type: 'spki', format: 'pem' }) };
const SMALL_PDF = makePdf([[['Hello Reader', 60, 520, 18], ['A short line of text.', 60, 480]]]);

function paddedPdf(paddingBytes) {
    const stream = `BT /F1 18 Tf 60 520 Td (Quota Book) Tj ET\n%${'x'.repeat(paddingBytes)}`;
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [4 0 R] >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 600] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    ];
    let body = '%PDF-1.4\n';
    const offsets = objects.map((object, index) => { const at = body.length; body += `${index + 1} 0 obj\n${object}\nendobj\n`; return at; });
    const xref = body.length;
    return Buffer.from(`${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`, 'latin1');
}

function signToken(claims = {}, { key = goodKey.privateKey, header = { alg: 'RS256', kid: KID, typ: 'JWT' }, nowMs = Date.now() } = {}) {
    const nowSec = Math.floor(nowMs / 1000);
    const payload = {
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        aud: PROJECT_ID,
        iat: nowSec - 10,
        exp: nowSec + 3600,
        sub: 'uid-alice',
        email: 'alice@example.com',
        email_verified: true,
        ...claims
    };
    const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${encodedHeader}.${encodedPayload}`);
    return `${encodedHeader}.${encodedPayload}.${signer.sign(key).toString('base64url')}`;
}

const bearer = (token, extra = {}) => ({ Authorization: `Bearer ${token}`, ...extra });

const startAuthServer = (t, { auth = {}, env = {}, limits, adminUsers } = {}) => startServer(t, {
    env,
    auth: {
        projectId: PROJECT_ID,
        firebaseConfig: { configured: true, projectId: PROJECT_ID, apiKey: 'test-api-key', authDomain: `${PROJECT_ID}.firebaseapp.com`, messagingSenderId: '', appId: '' },
        certs: CERTS,
        ...auth
    },
    ...(limits ? { limits } : {}),
    ...(adminUsers ? { adminUsers } : {})
});

test('forged signatures, invalid claims, missing auth, and query tokens are refused in the reader language', async t => {
    const { call } = await startAuthServer(t);

    const runtime = await call('GET', '/runtime-config');
    assert.equal(runtime.status, 200);
    assert.equal(runtime.json.authEnabled, true);
    assert.equal((await call('GET', '/firebase-config')).json.projectId, PROJECT_ID);

    const missingTr = await call('GET', '/books');
    assert.equal(missingTr.status, 401);
    assert.match(missingTr.json.error, /giriş/iu);
    const missingEn = await call('GET', '/books', undefined, { 'X-Language': 'en' });
    assert.equal(missingEn.status, 401);
    assert.equal(missingEn.json.error, 'You need to sign in.');

    const forged = signToken({}, { key: evilKey.privateKey });
    const forgedRes = await call('GET', '/books', undefined, bearer(forged, { 'X-Language': 'en' }));
    assert.equal(forgedRes.status, 401);
    assert.equal(forgedRes.json.error, 'Invalid token signature.');

    for (const bad of [
        'not-a-jwt',
        signToken({}, { header: { alg: 'HS256', kid: KID } }),
        signToken({}, { header: { alg: 'RS256', kid: 'unknown-kid' } }),
        signToken({ aud: 'other-project' }),
        signToken({ iss: 'https://securetoken.google.com/other-project' }),
        signToken({ sub: '../escape' })
    ]) {
        assert.equal((await call('GET', '/books', undefined, bearer(bad))).status, 401);
    }

    // Tokens in the URL query string (?token=) are never accepted.
    const valid = signToken();
    assert.equal((await call('GET', `/books?token=${encodeURIComponent(valid)}`)).status, 401);
    assert.equal((await call('GET', `/books/book_1/cover?token=${encodeURIComponent(valid)}`)).status, 401);
});

test('expired tokens and tokens issued too far in the future are refused', async t => {
    let clock = Date.now();
    const { call } = await startAuthServer(t, { auth: { now: () => clock } });

    const expired = signToken({ exp: Math.floor(clock / 1000) - 30 }, { nowMs: clock });
    const expiredEn = await call('GET', '/books', undefined, bearer(expired, { 'X-Language': 'en' }));
    assert.equal(expiredEn.status, 401);
    assert.equal(expiredEn.json.error, 'Your session has expired. Please sign in again.');

    const futureIat = signToken({ iat: Math.floor(clock / 1000) + 600 }, { nowMs: clock });
    assert.equal((await call('GET', '/books', undefined, bearer(futureIat))).status, 401);

    const shortLived = signToken({ exp: Math.floor(clock / 1000) + 60 }, { nowMs: clock });
    assert.equal((await call('GET', '/books', undefined, bearer(shortLived))).status, 200);
    clock += 120_000;
    assert.equal((await call('GET', '/books', undefined, bearer(shortLived))).status, 401);
});

test('two readers cannot see each other’s libraries, asset cookie works only on assets, and PUBLIC_ORIGIN is accepted', async t => {
    const { call, site } = await startAuthServer(t, { auth: { publicOrigin: 'https://reader.example.com' } });
    const alice = signToken({ sub: 'uid-alice', email: 'alice@example.com' });
    const bob = signToken({ sub: 'uid-bob', email: 'bob@example.com' });

    const uploaded = await call('POST', '/books?name=alice.pdf', SMALL_PDF, bearer(alice));
    assert.equal(uploaded.status, 201);
    const book = uploaded.json;
    assert.equal((await call('POST', '/shelves', { name: 'Gizli' }, bearer(alice))).status, 201);
    assert.equal((await call('POST', `/books/${book.id}/notes`, { quote: 'Hello', text: 'note', place: { block: 'b1', char: 0 } }, bearer(alice))).status, 201);

    assert.deepEqual((await call('GET', '/books', undefined, bearer(bob))).json, []);
    assert.deepEqual((await call('GET', '/notes', undefined, bearer(bob))).json, []);
    assert.equal((await call('GET', `/books/${book.id}`, undefined, bearer(bob))).status, 404);
    assert.equal((await call('DELETE', `/books/${book.id}`, undefined, bearer(bob))).status, 404);

    // Issue HttpOnly asset cookie and verify it grants asset reads but never JSON/mutating API access.
    const session = await call('POST', '/auth/asset-session', undefined, bearer(alice));
    assert.equal(session.status, 200);
    const setCookie = session.headers.get('set-cookie') || '';
    assert.match(setCookie, /^reader_assets=/u);
    assert.match(setCookie, /HttpOnly/u);
    assert.match(setCookie, /SameSite=Strict/u);
    const cookieHeader = setCookie.split(';')[0];

    assert.equal((await call('GET', `/books/${book.id}/cover`, undefined, { Cookie: cookieHeader })).status, 200);
    assert.equal((await call('GET', `/books/${book.id}/pages/1?width=400`, undefined, { Cookie: cookieHeader })).status, 200);
    assert.equal((await call('GET', '/books', undefined, { Cookie: cookieHeader })).status, 401);
    assert.equal((await call('POST', '/shelves', { name: 'Nope' }, { Cookie: cookieHeader })).status, 401);

    // Tampered cookie signature is rejected.
    const tampered = `${cookieHeader.slice(0, -1)}${cookieHeader.endsWith('a') ? 'b' : 'a'}`;
    assert.equal((await call('GET', `/books/${book.id}/cover`, undefined, { Cookie: tampered })).status, 401);

    const cleared = await call('DELETE', '/auth/asset-session');
    assert.equal(cleared.status, 200);
    assert.match(cleared.headers.get('set-cookie') || '', /Max-Age=0/u);

    // Host header check allows PUBLIC_ORIGIN and refuses unrelated hosts.
    const askHost = host => new Promise(resolve => http.get(`${site}/api/runtime-config`, { headers: { Host: host } }, res => { res.resume(); resolve(res.statusCode); }));
    assert.equal(await askHost('reader.example.com'), 200);
    assert.equal(await askHost('evil.example'), 403);
});

test('per-account storage quota rejects uploads that exceed the limit and recovers after deletion', async t => {
    const bigPdf = paddedPdf(2_000_000);
    const { call } = await startAuthServer(t, { limits: { maxAccountBytes: 3_200_000 } });
    const alice = signToken({ sub: 'uid-alice', email: 'alice@example.com' });

    const first = await call('POST', '/books?name=first.pdf', bigPdf, bearer(alice));
    assert.equal(first.status, 201);

    const second = await call('POST', '/books?name=second.pdf', bigPdf, bearer(alice, { 'X-Language': 'en' }));
    assert.equal(second.status, 413);
    assert.match(second.json.error, /storage limit/iu);
    assert.equal((await call('GET', '/books', undefined, bearer(alice))).json.length, 1);

    assert.equal((await call('DELETE', `/books/${first.json.id}`, undefined, bearer(alice))).status, 200);
    assert.equal((await call('POST', '/books?name=after-delete.pdf', bigPdf, bearer(alice))).status, 201);
});

test('per-account rate limit returns 429 with Retry-After without blocking other accounts, and concurrency queue returns 503', async t => {
    let clock = Date.now();
    const { call } = await startAuthServer(t, {
        auth: { now: () => clock },
        limits: { now: () => clock, overrides: { upload: { perMinute: 2, burst: 2 } } }
    });
    const alice = signToken({ sub: 'uid-alice', email: 'alice@example.com' }, { nowMs: clock });
    const bob = signToken({ sub: 'uid-bob', email: 'bob@example.com' }, { nowMs: clock });
    const epub = makeEpub({ title: 'Quick', chapters: 1, paragraphs: 1 });

    assert.equal((await call('POST', '/books?name=a1.epub', epub, bearer(alice))).status, 201);
    assert.equal((await call('POST', '/books?name=a2.epub', epub, bearer(alice))).status, 201);
    const limited = await call('POST', '/books?name=a3.epub', epub, bearer(alice, { 'X-Language': 'en' }));
    assert.equal(limited.status, 429);
    assert.equal(limited.json.code, 'rate-limited');
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);

    // Another account has its own bucket.
    assert.equal((await call('POST', '/books?name=b1.epub', epub, bearer(bob))).status, 201);

    // Advancing the clock refills Alice's bucket.
    clock += 31_000;
    assert.equal((await call('POST', '/books?name=a4.epub', epub, bearer(alice))).status, 201);

    // Concurrency queue rejects overflow with 503 busy.
    const gate = createRateLimit('test-gate', { perMinute: 100, burst: 100, concurrency: 1, queueSize: 1, queueTimeoutMs: 200, env: {} });
    const releaseFirst = await gate.admit('uid-alice');
    const queuedPromise = gate.admit('uid-alice');
    assert.equal(gate.running, 1);
    assert.equal(gate.queued, 1);
    await assert.rejects(gate.admit('uid-alice'), error => error.status === 503 && error.code === 'busy' && error.retryAfter === 2);
    releaseFirst();
    const releaseSecond = await queuedPromise;
    assert.equal(gate.running, 1);
    assert.equal(gate.queued, 0);
    releaseSecond();
    assert.equal(gate.running, 0);
});

test('only an administrator may give a book to the home computer', async t => {
    const { call } = await startAuthServer(t, { auth: { adminUids: ['uid-admin'] }, env: { WORKER_SECRET: 'a-secret' } });
    const asked = async uid => {
        const who = bearer(signToken({ sub: uid, email: `${uid}@example.com`, email_verified: true })), { id } = (await call('POST', '/books?name=b.pdf', SMALL_PDF, who)).json;
        return [(await call('GET', `/books/${id}/ocr`, undefined, who)).json.home, (await call('POST', `/books/${id}/ocr`, { place: 'home' }, who)).status];
    };
    assert.deepEqual(await asked('uid-admin'), [{ ready: false }, 202]);
    assert.deepEqual(await asked('uid-bob'), [null, 400]);
});

test('admin authorization requires UID or verified email, and manages access, books, accounts, and Firebase users', async t => {
    const firebaseUsers = new Map([
        ['uid-admin', { uid: 'uid-admin', email: 'admin@example.com', disabled: false, metadata: { creationTime: '2026-01-01T00:00:00Z', lastSignInTime: '2026-06-01T00:00:00Z' }, providerData: [{ providerId: 'password' }] }],
        ['uid-bob', { uid: 'uid-bob', email: 'bob@example.com', disabled: false, metadata: { creationTime: '2026-02-01T00:00:00Z', lastSignInTime: '2026-06-02T00:00:00Z' }, providerData: [{ providerId: 'password' }] }]
    ]);
    const revoked = [];
    const mockSdk = {
        listUsers: async () => ({ users: [...firebaseUsers.values()], pageToken: null }),
        getUserByEmail: async email => { const found = [...firebaseUsers.values()].find(user => user.email === email); if (!found) throw Object.assign(new Error('not found'), { code: 'auth/user-not-found' }); return found; },
        getUser: async uid => { const found = firebaseUsers.get(uid); if (!found) throw Object.assign(new Error('not found'), { code: 'auth/user-not-found' }); return found; },
        updateUser: async (uid, patch) => { const found = firebaseUsers.get(uid); Object.assign(found, patch); return found; },
        revokeRefreshTokens: async uid => { revoked.push(uid); },
        deleteUser: async uid => { firebaseUsers.delete(uid); }
    };

    const { call } = await startAuthServer(t, {
        auth: { adminUids: ['uid-admin'], adminEmails: ['verified-admin@example.com'] },
        adminUsers: { sdk: mockSdk }
    });

    const uidAdmin = signToken({ sub: 'uid-admin', email: 'admin@example.com', email_verified: true });
    const emailAdmin = signToken({ sub: 'uid-email-admin', email: 'verified-admin@example.com', email_verified: true });
    const unverifiedSpoof = signToken({ sub: 'uid-spoof', email: 'verified-admin@example.com', email_verified: false });
    const bob = signToken({ sub: 'uid-bob', email: 'bob@example.com', email_verified: true });

    // Only UID or verified email grants admin access.
    assert.equal((await call('GET', '/admin/me', undefined, bearer(bob))).json.admin, false);
    assert.equal((await call('GET', '/admin/summary', undefined, bearer(bob))).status, 403);
    assert.equal((await call('GET', '/admin/me', undefined, bearer(unverifiedSpoof))).json.admin, false);
    assert.equal((await call('GET', '/admin/summary', undefined, bearer(unverifiedSpoof))).status, 403);
    assert.equal((await call('GET', '/admin/me', undefined, bearer(emailAdmin))).json.admin, true);
    assert.equal((await call('GET', '/admin/summary', undefined, bearer(emailAdmin))).status, 200);

    // Bob adds two books and creates an asset session.
    const book1 = (await call('POST', '/books?name=b1.pdf', SMALL_PDF, bearer(bob))).json;
    const book2 = (await call('POST', '/books?name=b2.epub', makeEpub({ title: 'Bob Book', chapters: 1, paragraphs: 2 }), bearer(bob))).json;
    const bobCookie = (await call('POST', '/auth/asset-session', undefined, bearer(bob))).headers.get('set-cookie').split(';')[0];

    const summary = await call('GET', '/admin/summary', undefined, bearer(uidAdmin));
    assert.equal(summary.status, 200);
    assert.equal(summary.json.firebase, true);
    assert.equal(summary.json.books, 2);
    assert.ok(summary.json.queue && typeof summary.json.queue.pending === 'number');
    const bobSummary = summary.json.accounts.find(account => account.uid === 'uid-bob');
    assert.equal(bobSummary.books, 2);
    assert.ok(bobSummary.usage.total > 0);
    assert.ok(bobSummary.lastSeenAt > 0);

    const bobBooks = await call('GET', '/admin/accounts/uid-bob/books', undefined, bearer(uidAdmin));
    assert.equal(bobBooks.status, 200);
    assert.equal(bobBooks.json.books.length, 2);

    // Blocking Bob stops both Bearer and asset-cookie requests immediately.
    assert.equal((await call('POST', '/admin/accounts/uid-admin/access', { blocked: true }, bearer(uidAdmin))).status, 400);
    assert.equal((await call('POST', '/admin/accounts/uid-bob/access', { blocked: true }, bearer(uidAdmin))).status, 200);
    const blockedApi = await call('GET', '/books', undefined, bearer(bob));
    assert.equal(blockedApi.status, 403);
    assert.equal(blockedApi.json.code, 'account-disabled');
    assert.equal((await call('GET', `/books/${book1.id}/cover`, undefined, { Cookie: bobCookie })).status, 403);

    // Reopening restores access.
    assert.equal((await call('POST', '/admin/accounts/uid-bob/access', { blocked: false }, bearer(uidAdmin))).status, 200);
    assert.equal((await call('GET', '/books', undefined, bearer(bob))).status, 200);

    // Admin deletes a single book of Bob.
    const removedBook = await call('DELETE', `/admin/accounts/uid-bob/books/${book1.id}`, undefined, bearer(uidAdmin));
    assert.equal(removedBook.status, 200);
    assert.ok(removedBook.json.freedBytes > 0);
    assert.deepEqual((await call('GET', '/books', undefined, bearer(bob))).json.map(({ id }) => id), [book2.id]);

    // Firebase user management endpoints.
    assert.equal((await call('GET', '/admin/firebase/users', undefined, bearer(uidAdmin))).json.users.length, 2);
    assert.equal((await call('GET', '/admin/firebase/users?search=bob@example.com', undefined, bearer(uidAdmin))).json.users[0].uid, 'uid-bob');
    assert.equal((await call('GET', `/admin/firebase/users?search=${'a'.repeat(321)}`, undefined, bearer(uidAdmin))).status, 400);
    assert.equal((await call('POST', '/admin/firebase/users/uid-admin/disabled', { disabled: true }, bearer(uidAdmin))).status, 400);
    assert.equal((await call('POST', '/admin/firebase/users/uid-bob/disabled', { disabled: true }, bearer(uidAdmin))).json.disabled, true);
    assert.equal((await call('POST', '/admin/firebase/users/uid-bob/revoke', undefined, bearer(uidAdmin))).status, 200);
    assert.deepEqual(revoked, ['uid-bob']);

    // Admin cannot delete own account, but can delete Bob's account completely.
    assert.equal((await call('DELETE', '/admin/accounts/uid-admin', undefined, bearer(uidAdmin))).status, 400);
    const deletedAccount = await call('DELETE', '/admin/accounts/uid-bob', undefined, bearer(uidAdmin));
    assert.equal(deletedAccount.status, 200);
    assert.equal(deletedAccount.json.deletedBooks, 1);
    assert.ok(deletedAccount.json.freedBytes > 0);
    assert.equal(deletedAccount.json.blocked, true);
    assert.deepEqual(deletedAccount.json.firebase, { deleted: true });
    assert.equal((await call('GET', '/books', undefined, bearer(bob))).status, 403);
});

test('auth mode sets CSP and COOP headers required for Firebase Google Sign-In popups', async t => {
    const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-site-'));
    t.after(() => fs.rmSync(siteDir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(siteDir, 'index.html'), '<!doctype html><html><body>ok</body></html>');

    const local = await startServer(t, { site: siteDir });
    const localPage = await fetch(`${local.site}/`);
    assert.equal(localPage.headers.get('content-security-policy'), BASE_POLICY);
    assert.equal(localPage.headers.get('cross-origin-opener-policy'), null);

    const enabled = await startServer(t, {
        site: siteDir,
        env: {},
        auth: {
            projectId: PROJECT_ID,
            firebaseConfig: { configured: true, projectId: PROJECT_ID, apiKey: 'test-api-key', authDomain: `${PROJECT_ID}.firebaseapp.com`, messagingSenderId: '', appId: '' },
            certs: CERTS
        }
    });
    for (const pathname of ['/', '/terms', '/admin', '/api/runtime-config']) {
        const res = await fetch(`${enabled.site}${pathname}`);
        assert.equal(res.status, 200, pathname);
        const csp = res.headers.get('content-security-policy') || '';
        assert.equal(csp, AUTH_POLICY, pathname);
        assert.match(csp, /script-src 'self' https:\/\/www\.gstatic\.com https:\/\/apis\.google\.com/u);
        assert.match(csp, /frame-src 'self' https:\/\/\*\.firebaseapp\.com https:\/\/accounts\.google\.com/u);
        assert.match(csp, /connect-src 'self' wss:\/\/speech\.platform\.bing\.com https:\/\/identitytoolkit\.googleapis\.com https:\/\/securetoken\.googleapis\.com https:\/\/www\.googleapis\.com/u);
        assert.match(csp, /img-src 'self' data: blob:/u);
        assert.equal(csp.match(/connect-src/gu).length, 1, 'a second one would be ignored');
        assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups', pathname);
    }

    assert.equal(authPolicy(`${PROJECT_ID}.firebaseapp.com`), AUTH_POLICY);
    assert.match(authPolicy('auth.reader.example'), /frame-src 'self' https:\/\/\*\.firebaseapp\.com https:\/\/accounts\.google\.com https:\/\/auth\.reader\.example/u);
    assert.equal(authPolicy('evil.example; script-src *'), AUTH_POLICY);
});

test('Google-authenticated Firebase ID tokens work for API and admin email access', async t => {
    const { call } = await startAuthServer(t, {
        auth: { adminEmails: ['google-admin@example.com'] }
    });
    const googleToken = signToken({
        sub: 'uid-google-1',
        email: 'google-admin@example.com',
        email_verified: true,
        name: 'Google Reader',
        picture: 'https://lh3.googleusercontent.com/a/example',
        firebase: {
            identities: { 'google.com': ['109876543210'], email: ['google-admin@example.com'] },
            sign_in_provider: 'google.com'
        }
    });
    const books = await call('GET', '/books', undefined, bearer(googleToken));
    assert.equal(books.status, 200);
    assert.deepEqual(books.json, []);
    const me = await call('GET', '/admin/me', undefined, bearer(googleToken));
    assert.equal(me.status, 200);
    assert.equal(me.json.admin, true);
    assert.equal(me.json.uid, 'uid-google-1');
    assert.equal(me.json.email, 'google-admin@example.com');
});

test('server-side /api/speech streaming is restricted to admins in auth mode while voices and local mode remain open', async t => {
    const speech = {
        voices: async () => [{ name: 'tr-TR-AhmetNeural', locale: 'tr-TR' }],
        say: async text => ({ audio: Buffer.from(`mp3:${text}`).toString('base64'), words: [[0, 0]] })
    };
    const { call } = await startServer(t, {
        env: {},
        speech,
        auth: {
            projectId: PROJECT_ID,
            firebaseConfig: { configured: true, projectId: PROJECT_ID, apiKey: 'test-api-key', authDomain: `${PROJECT_ID}.firebaseapp.com`, messagingSenderId: '', appId: '' },
            certs: CERTS,
            adminUids: ['uid-admin']
        }
    });
    const admin = signToken({ sub: 'uid-admin', email: 'admin@example.com' });
    const reader = signToken({ sub: 'uid-reader', email: 'reader@example.com' });

    // Asset session tells the client whether the signed-in reader is an admin.
    assert.equal((await call('POST', '/auth/asset-session', undefined, bearer(admin))).json.admin, true);
    assert.equal((await call('POST', '/auth/asset-session', undefined, bearer(reader))).json.admin, false);

    // Voice list stays available to non-admin users (for Edge and extension direct speech).
    const voices = await call('GET', '/speech/voices', undefined, bearer(reader));
    assert.equal(voices.status, 200);
    assert.equal(voices.json[0].name, 'tr-TR-AhmetNeural');

    // Non-admin server-side streaming is refused with guidance to install the extension or use Edge.
    const deniedTr = await call('POST', '/speech', { text: 'Merhaba', voice: 'tr-TR-AhmetNeural' }, bearer(reader, { 'X-Language': 'tr' }));
    assert.equal(deniedTr.status, 403);
    assert.equal(deniedTr.json.code, 'speech-admin-only');
    assert.match(deniedTr.json.error, /eklenti.*Edge/iu);
    const deniedEn = await call('POST', '/speech', { text: 'Hello', voice: 'tr-TR-AhmetNeural' }, bearer(reader, { 'X-Language': 'en' }));
    assert.equal(deniedEn.status, 403);
    assert.match(deniedEn.json.error, /extension.*Microsoft Edge/iu);

    // Admin can still stream speech through the server.
    const allowed = await call('POST', '/speech', { text: 'Merhaba', voice: 'tr-TR-AhmetNeural' }, bearer(admin));
    assert.equal(allowed.status, 200);
    assert.equal(Buffer.from(allowed.json.audio, 'base64').toString('utf8'), 'mp3:Merhaba');

    // Local single-user mode (auth disabled) keeps /api/speech open.
    const local = await startServer(t, { speech });
    const localRes = await local.call('POST', '/speech', { text: 'Yerel', voice: 'tr-TR-AhmetNeural' });
    assert.equal(localRes.status, 200);
});

test('signInWithGoogle configures select_account popup and authErrorMessage localizes popup errors', async t => {
    t.after(() => setLanguage('tr'));
    const calls = [];
    class FakeGoogleAuthProvider {
        setCustomParameters(params) { this.customParameters = params; }
    }
    const fakeAuth = { name: 'test-auth' };
    const expectedResult = { user: { uid: 'uid-g1', email: 'g1@example.com' } };
    const result = await signInWithGoogle({
        auth: fakeAuth,
        sdk: {
            GoogleAuthProvider: FakeGoogleAuthProvider,
            signInWithPopup: async (auth, provider) => {
                calls.push({ auth, provider });
                return expectedResult;
            }
        }
    });
    assert.equal(result, expectedResult);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].auth, fakeAuth);
    assert.ok(calls[0].provider instanceof FakeGoogleAuthProvider);
    assert.deepEqual(calls[0].provider.customParameters, { prompt: 'select_account' });

    for (const [lang, expected] of [
        ['tr', { blocked: /penceresini engelledi/u, diff: /başka bir giriş yöntemiyle/u, domain: /yetkili değil/u, googleOff: /Google ile giriş kapalı/u, emailOff: /e-posta ile giriş/u }],
        ['en', { blocked: /blocked the sign-in window/u, diff: /different sign-in method/u, domain: /not authorized/u, googleOff: /Google is turned off/u, emailOff: /by email is turned off/u }]
    ]) {
        setLanguage(lang);
        assert.equal(authErrorMessage({ code: 'auth/popup-closed-by-user' }, 'google'), '');
        assert.equal(authErrorMessage({ code: 'auth/cancelled-popup-request' }, 'google'), '');
        assert.match(authErrorMessage({ code: 'auth/popup-blocked' }, 'google'), expected.blocked);
        assert.match(authErrorMessage({ code: 'auth/account-exists-with-different-credential' }, 'google'), expected.diff);
        assert.match(authErrorMessage({ code: 'auth/unauthorized-domain' }, 'google'), expected.domain);
        assert.match(authErrorMessage({ code: 'auth/operation-not-allowed' }, 'google'), expected.googleOff);
        assert.match(authErrorMessage({ code: 'auth/operation-not-allowed' }, 'signin'), expected.emailOff);
    }
});

test('each user account has 5 isolated theme slots plus 1 previous custom backup (6 themes) via /api/themes', async t => {
    const { call } = await startAuthServer(t);
    const alice = signToken({ sub: 'uid-alice-t', email: 'alice-t@example.com' });
    const bob = signToken({ sub: 'uid-bob-t', email: 'bob-t@example.com' });

    const initial = await call('GET', '/themes', undefined, bearer(alice));
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.json, { slots: [null, null, null, null, null], previousCustom: null });

    // Reject wrong slot count or malformed hex colors in slots or previousCustom.
    assert.equal((await call('PUT', '/themes', { slots: [null, null, null, null] }, bearer(alice))).status, 400);
    assert.equal((await call('PUT', '/themes', { slots: [{ side: 'red', page: '#111111', ink: '#ffffff' }, null, null, null, null] }, bearer(alice))).status, 400);
    assert.equal((await call('PUT', '/themes', { slots: [null, null, null, null, null], previousCustom: { side: '#111111', page: 'bad', ink: '#ffffff' } }, bearer(alice))).status, 400);

    // Alice overrides preset slot 2, sets custom slot 5, and stores a 6th backup custom theme; Bob still sees defaults.
    const slots = [null, { side: '#162028', page: '#202d38', ink: '#e6dec8' }, null, null, { side: '#1f1520', page: '#3b2430', ink: '#f2e6d8' }];
    const previousCustom = { side: '#101820', page: '#182430', ink: '#d8e4f0' };
    const saved = await call('PUT', '/themes', { slots, previousCustom }, bearer(alice));
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json, { slots, previousCustom });
    assert.deepEqual((await call('GET', '/themes', undefined, bearer(alice))).json, { slots, previousCustom });
    assert.deepEqual((await call('GET', '/themes', undefined, bearer(bob))).json, { slots: [null, null, null, null, null], previousCustom: null });
});
