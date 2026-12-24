// Core HTTP/stream client, auth token headers, and safe localStorage wrapper.

export const kept = {
    get: (name, otherwise) => { try { return JSON.parse(localStorage.getItem(name)) ?? otherwise; } catch { return otherwise; } },
    set: (name, value) => { try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* A full or closed store only means it is asked again. */ } }
};

let authState = { token: null, onUnauthorized: null, onDisabled: null };
export function setAuth(next) { authState = { token: null, onUnauthorized: null, onDisabled: null, ...next }; }

// Avoid importing i18n/index.js at top level because it reads `kept` during initialization.
const word = async key => (await import('../i18n/index.js')).t(key);

export async function authHeaders(extra = {}) {
    const headers = new Headers(extra);
    headers.set('X-Language', document.documentElement.lang || kept.get('language', 'tr') || 'tr');
    const token = await authState.token?.().catch(() => null);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
}

async function handleAuthStatus(response, answer) {
    if (response.status === 401) await authState.onUnauthorized?.();
    if (response.status === 403 && answer?.code === 'account-disabled') await authState.onDisabled?.(answer.error);
}

export async function api(path, { method = 'GET', body, file, headers: extra, ...more } = {}) {
    const headers = await authHeaders(extra);
    if (body !== undefined && !file && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    let response;
    try {
        response = await fetch(`/api${path}`, { method, headers, body: file || (body === undefined ? undefined : JSON.stringify(body)), ...more });
    } catch (error) {
        if (error?.name === 'AbortError') throw error;
        throw new Error(await word('requests.unreachable'));
    }
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) {
        await handleAuthStatus(response, answer);
        throw Object.assign(new Error(answer.error || await word('requests.failed')), { status: response.status, answer });
    }
    return answer;
}

/** The events of an answer that is told line by line (NDJSON). */
export async function* stream(path, { method = 'GET', body, headers: extra, ...more } = {}) {
    const headers = await authHeaders(extra);
    if (body !== undefined && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    let response;
    try {
        response = await fetch(`/api${path}`, { method, headers, body: body && JSON.stringify(body), ...more });
    } catch (error) {
        if (error?.name === 'AbortError') throw error;
        throw new Error(await word('requests.unreachable'));
    }
    if (!response.ok) {
        const answer = await response.json().catch(() => ({}));
        await handleAuthStatus(response, answer);
        throw Object.assign(new Error(answer.error || await word('requests.failed')), { status: response.status, answer });
    }
    let rest = '';
    for (const reader = response.body.pipeThrough(new TextDecoderStream()).getReader(); ;) {
        const { done, value } = await reader.read().catch(async error => {
            if (error?.name === 'AbortError') throw error;
            throw new Error(await word('requests.interrupted'));
        });
        if (done) return;
        const lines = (rest + value).split('\n');
        rest = lines.pop();
        yield* lines.filter(Boolean).map(line => JSON.parse(line));
    }
}

export async function fetchText(url, options = {}) {
    const response = await fetch(url, options);
    return response.ok ? response.text() : '';
}
