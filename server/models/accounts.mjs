// SQLite account records and UID validation shared by auth middleware and admin routes.
import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Refusal } from '../http.mjs';

export const LOCAL_READER = 'local';
/** The folder with the library of one reader; without sign-in there is one library, in `folder` itself. */
export const libraryFolder = (folder, reader) => reader === LOCAL_READER ? folder : path.join(folder, 'accounts', crypto.createHash('sha256').update(reader).digest('hex').slice(0, 32));
const SEEN_INTERVAL_MS = 10 * 60 * 1000;

export function validUid(uid) {
    if (typeof uid !== 'string' || !uid || uid.length > 128 || /[\\/\0]/u.test(uid)) throw new Refusal(400, 'server.badAccountId');
    return uid;
}

const ACCOUNTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  uid TEXT PRIMARY KEY, email TEXT, email_verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL DEFAULT 0,
  blocked INTEGER NOT NULL DEFAULT 0, blocked_at INTEGER, deleted_at INTEGER
);`;

export function openAccounts(folder, { now = Date.now, seenInterval = SEEN_INTERVAL_MS } = {}) {
    const db = new DatabaseSync(path.join(folder, 'accounts.db'));
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; ${ACCOUNTS_SCHEMA}`);
    let assetSecret = db.prepare('SELECT value FROM meta WHERE key = ?').get('asset-cookie-secret')?.value;
    if (!assetSecret) {
        assetSecret = crypto.randomBytes(32).toString('base64url');
        db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('asset-cookie-secret', assetSecret);
    }
    const upsert = db.prepare(`INSERT INTO accounts (uid, email, email_verified, created_at, last_seen_at, blocked, blocked_at, deleted_at)
        VALUES (:uid, :email, :email_verified, :created_at, :last_seen_at, :blocked, :blocked_at, :deleted_at)
        ON CONFLICT(uid) DO UPDATE SET email = :email, email_verified = :email_verified, last_seen_at = :last_seen_at,
        blocked = :blocked, blocked_at = :blocked_at, deleted_at = :deleted_at`);
    const drop = db.prepare('DELETE FROM accounts WHERE uid = ?'), records = new Map();
    const blank = uid => ({ uid, email: null, emailVerified: false, createdAt: now(), lastSeenAt: 0, blocked: false, blockedAt: null, deletedAt: null });
    for (const row of db.prepare('SELECT * FROM accounts').all()) {
        records.set(row.uid, {
            uid: row.uid, email: row.email || null, emailVerified: Boolean(row.email_verified),
            createdAt: row.created_at || null, lastSeenAt: row.last_seen_at || null,
            blocked: Boolean(row.blocked), blockedAt: row.blocked_at || null, deletedAt: row.deleted_at || null
        });
    }
    const save = entry => upsert.run({
        uid: entry.uid, email: entry.email || null, email_verified: entry.emailVerified ? 1 : 0,
        created_at: entry.createdAt || now(), last_seen_at: entry.lastSeenAt || 0,
        blocked: entry.blocked ? 1 : 0, blocked_at: entry.blockedAt || null, deleted_at: entry.deletedAt || null
    });

    return {
        assetSecret,
        get: uid => { const entry = records.get(validUid(uid)); return entry ? { ...entry } : null; },
        isBlocked: uid => Boolean(records.get(uid)?.blocked),
        touch(user) {
            const uid = validUid(user.uid);
            let entry = records.get(uid), changed = false;
            if (!entry) { entry = blank(uid); records.set(uid, entry); changed = true; }
            const email = typeof user.email === 'string' ? user.email.slice(0, 320) : null;
            if (email && entry.email !== email) { entry.email = email; changed = true; }
            if (typeof user.emailVerified === 'boolean' && entry.emailVerified !== user.emailVerified) { entry.emailVerified = user.emailVerified; changed = true; }
            if (now() - (entry.lastSeenAt || 0) >= seenInterval) { entry.lastSeenAt = now(); changed = true; }
            if (changed) save(entry);
            return { ...entry };
        },
        setBlocked(uid, blocked) {
            const id = validUid(uid), entry = records.get(id) || blank(id);
            records.set(id, entry);
            entry.blocked = Boolean(blocked);
            entry.blockedAt = blocked ? now() : null;
            if (!blocked) entry.deletedAt = null;
            save(entry);
            return { ...entry };
        },
        markDeleted(uid, { block = true } = {}) {
            const id = validUid(uid), previous = records.get(id);
            if (!block) { records.delete(id); drop.run(id); return; }
            const entry = { ...blank(id), email: previous?.email || null, emailVerified: Boolean(previous?.emailVerified), createdAt: previous?.createdAt || now(), lastSeenAt: previous?.lastSeenAt || 0, blocked: true, blockedAt: now(), deletedAt: now() };
            records.set(id, entry);
            save(entry);
        },
        list: () => [...records.values()].map(entry => ({ ...entry })),
        close: () => db.close()
    };
}
