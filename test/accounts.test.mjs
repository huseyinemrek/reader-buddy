import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { createRateLimit } from '../server/middleware/limits.mjs';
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

const startAuthServer = (t, { auth = {}, limits, adminUsers } = {}) => startServer(t, {
    env: {},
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
