// Per-account rate limits, concurrency queues, and route limiter Express middleware.
import { Refusal } from '../http.mjs';
import { accountBytes, bookUsage, createQuota, envNumber, pathBytes } from '../models/quota.mjs';

export { accountBytes, bookUsage, createQuota, pathBytes };

const MAX_BUCKETS = 10000;

/** Per-account token bucket with an optional concurrency queue. */
export function createRateLimit(name, {
    perMinute,
    burst,
    concurrency = 0,
    queueSize = 0,
    queueTimeoutMs = 15_000,
    env = process.env,
    now = Date.now
} = {}) {
    const key = name.toUpperCase().replace(/-/gu, '_');
    const rate = envNumber(env, `RATE_${key}_PER_MIN`, perMinute, 0);
    const maxBurst = envNumber(env, `RATE_${key}_BURST`, burst, 0);
    const maxConcurrent = envNumber(env, `${key}_CONCURRENCY`, concurrency, 0);
    const maxQueue = envNumber(env, `${key}_QUEUE_SIZE`, queueSize, 0);
    const timeoutMs = envNumber(env, `${key}_QUEUE_TIMEOUT_MS`, queueTimeoutMs, 100);

    const buckets = new Map();
    const waiters = [];
    let running = 0;

    /** Seconds until the account may make another request (0 means allowed now). */
    function take(account) {
        if (rate <= 0 || maxBurst <= 0) return 0;
        const time = now();
        let bucket = buckets.get(account);
        if (!bucket) {
            if (buckets.size >= MAX_BUCKETS) {
                for (const [other, entry] of buckets) {
                    if (entry.tokens + (time - entry.at) * rate / 60000 >= maxBurst) buckets.delete(other);
                }
                if (buckets.size >= MAX_BUCKETS) buckets.delete(buckets.keys().next().value);
            }
            bucket = { tokens: maxBurst, at: time };
            buckets.set(account, bucket);
        }
        bucket.tokens = Math.min(maxBurst, bucket.tokens + (time - bucket.at) * rate / 60000);
        bucket.at = time;
        if (bucket.tokens < 1) return Math.max(1, Math.ceil((1 - bucket.tokens) * 60 / rate));
        bucket.tokens -= 1;
        return 0;
    }

    function makeRelease() {
        let released = false;
        return () => {
            if (released) return;
            released = true;
            running = Math.max(0, running - 1);
            while (running < maxConcurrent && waiters.length) {
                const waiter = waiters.shift();
                if (waiter.done) continue;
                waiter.done = true;
                clearTimeout(waiter.timer);
                waiter.cleanup();
                running += 1;
                waiter.resolve(makeRelease());
            }
        };
    }

    async function admit(account, signal) {
        const wait = take(account);
        if (wait) throw new Refusal(429, 'server.tooMany', {}, { code: 'rate-limited', retryAfter: wait });
        if (!maxConcurrent) return () => {};
        if (running < maxConcurrent) { running += 1; return makeRelease(); }
        if (maxQueue <= 0 || waiters.length >= maxQueue) {
            throw new Refusal(503, 'server.busy', {}, { code: 'busy', retryAfter: 2 });
        }
        return new Promise((resolve, reject) => {
            const waiter = { done: false, resolve, timer: null, cleanup: () => {} };
            const drop = () => { const at = waiters.indexOf(waiter); if (at >= 0) waiters.splice(at, 1); };
            const onAbort = () => {
                if (waiter.done) return;
                waiter.done = true;
                clearTimeout(waiter.timer);
                drop();
                reject(new Refusal(503, 'server.requestCancelled'));
            };
            waiter.cleanup = () => signal?.removeEventListener('abort', onAbort);
            signal?.addEventListener('abort', onAbort, { once: true });
            waiter.timer = setTimeout(() => {
                if (waiter.done) return;
                waiter.done = true;
                waiter.cleanup();
                drop();
                reject(new Refusal(503, 'server.busy', {}, { code: 'busy', retryAfter: 2 }));
            }, timeoutMs);
            waiter.timer.unref?.();
            waiters.push(waiter);
        });
    }

    return { take, admit, get running() { return running; }, get queued() { return waiters.length; } };
}

const ROUTE_LIMITS = new Map([
    ['POST /api/speech', 'speech'],
    ['POST /api/books', 'upload'],
    ['PUT /api/books/:id/cover', 'upload'],
    ['POST /api/books/:id/ocr', 'text-layer'],
    ['GET /api/books/:id/epub', 'epub'],
    ['POST /api/chats', 'ai'],
    ['POST /api/chats/:id/shorten', 'ai'],
    ['POST /api/accounts/:id/login', 'ai_connect'],
    ['POST /api/accounts/:id/answer', 'ai_confirm'],
    ['GET /api/accounts', 'ai_accounts'],
    ['DELETE /api/accounts/:id', 'ai_accounts'],
    ['GET /api/chats', 'ai_chats'],
    ['GET /api/chats/:id', 'ai_chats'],
    ['DELETE /api/chats/:id', 'ai_chats'],
    ['GET /api/calls', 'ai_reads'],
    ['GET /api/calls/:id', 'ai_watch'],
    ['POST /api/calls/:id/ask', 'ai'],
    ['GET /api/vault', 'ai_reads'],
    ['GET /api/vault.zip', 'ai_accounts'],
    ['PUT /api/vault/search-mode', 'ai_reads'],
    ['POST /api/vault/search', 'ai_reads']
]);

export function createLimits({ env = process.env, overrides = {}, now = Date.now } = {}) {
    const make = (name, defaults) => createRateLimit(name, { ...defaults, ...(overrides[name] || {}), env, now });
    const buckets = {
        speech: make('speech', { perMinute: 60, burst: 20, concurrency: 8, queueSize: 24, queueTimeoutMs: 15_000 }),
        upload: make('upload', { perMinute: 30, burst: 30 }),
        'text-layer': make('text-layer', { perMinute: 20, burst: 10 }),
        epub: make('epub', { perMinute: 12, burst: 6, concurrency: 2, queueSize: 6, queueTimeoutMs: 20_000 }),
        ai: make('ai', { perMinute: 20, burst: 8, concurrency: 4, queueSize: 16, queueTimeoutMs: 30_000 }),
        ai_connect: make('ai_connect', { perMinute: 12, burst: 6, concurrency: 8 }),
        ai_confirm: make('ai_confirm', { perMinute: 12, burst: 6 }),
        ai_accounts: make('ai_accounts', { perMinute: 24, burst: 8, concurrency: 6, queueSize: 24, queueTimeoutMs: 10_000 }),
        ai_chats: make('ai_chats', { perMinute: 60, burst: 25, concurrency: 6, queueSize: 24, queueTimeoutMs: 10_000 }),
        ai_reads: make('ai_reads', { perMinute: 120, burst: 40, concurrency: 8, queueSize: 24, queueTimeoutMs: 10_000 }),
        ai_watch: make('ai_watch', { perMinute: 60, burst: 20 })
    };
    const quota = createQuota({ maxBytes: overrides.maxAccountBytes, env });
    const forRoute = (method, pattern) => buckets[ROUTE_LIMITS.get(`${method} ${pattern}`)] || null;

    /** Express middleware enforcing the bucket configured for a given method + pattern. */
    const middleware = (method, pattern) => {
        const limiter = forRoute(method, pattern);
        if (!limiter) return (req, res, next) => next();
        return (req, res, next) => {
            limiter.admit(req.user?.uid || 'local', req.gone).then(release => {
                let done = false;
                const finish = () => { if (!done) { done = true; release(); } };
                res.once('finish', finish);
                res.once('close', finish);
                next();
            }, next);
        };
    };

    return { buckets, quota, forRoute, middleware };
}
