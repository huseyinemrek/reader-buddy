// Pure chat streaming store, option normalization, model fallback, and NDJSON turn consumer.
import { t } from '../i18n/index.js';

export const DEFAULT_CHAT_OPTIONS = Object.freeze({
    provider: '',
    model: '',
    level: '',
    scope: 'auto',
    books: [],
    spoilers: false
});

const EMPTY_STREAM = Object.freeze({ active: false, text: '', activity: '', error: '', reason: '' });

export function createStreamStore() {
    let state = EMPTY_STREAM;
    const listeners = new Set();
    const emit = () => { for (const listener of listeners) listener(); };
    return {
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        getSnapshot: () => state,
        update(patch) { state = { ...state, ...patch }; emit(); },
        reset() { if (state !== EMPTY_STREAM) { state = EMPTY_STREAM; emit(); } }
    };
}

export function normalizeChatOptions(base, patch = {}) {
    const scope = typeof patch?.scope === 'string' && patch.scope ? patch.scope : (base.scope || 'auto');
    const books = Array.isArray(patch?.books) ? patch.books.map(String) : (Array.isArray(base.books) ? base.books : []);
    const spoilers = patch?.spoilers !== undefined ? Boolean(patch.spoilers) : Boolean(base.spoilers);
    return { ...base, ...patch, scope, books, spoilers };
}

export function pickValidModel(accounts, preferred) {
    const linked = accounts.filter(account => account.linked && account.models?.length);
    if (!linked.length) return { provider: '', model: '', level: '' };
    const matched = linked.find(account => account.id === preferred?.provider);
    const model = matched?.models.find(item => item.id === preferred?.model);
    if (matched && model) {
        const levels = model.levels?.length ? model.levels : [''];
        return { provider: matched.id, model: model.id, level: levels.includes(preferred.level) ? preferred.level : levels[0] };
    }
    const firstAccount = linked[0];
    const firstModel = firstAccount.models[0];
    return { provider: firstAccount.id, model: firstModel.id, level: firstModel.levels?.[0] || '' };
}

/** Reads an NDJSON turn stream into `store`, throttling text deltas to one paint per animation frame. */
export async function consumeTurnStream({ streamFactory, signal, isCurrent, store, onChat, onStatus, onMessage }) {
    let text = '', frame = 0, changed = false, begun = false, failed = false, finishedMessage = null;
    store.update({ active: true, text: '', activity: t('chatPanel.thinking'), error: '', reason: '' });
    const flush = () => { frame = 0; store.update({ text }); };
    try {
        for await (const event of streamFactory(signal)) {
            if (!isCurrent()) return { aborted: true, begun: true, changed, failed, finishedMessage };
            begun = true;
            if (event.chat) onChat(event.chat);
            if (event.delta) {
                text += event.delta;
                if (!frame) frame = requestAnimationFrame(flush);
            }
            if (event.status) {
                store.update({ activity: event.status });
                onStatus(event.status);
            }
            if (event.changed) changed = true;
            if (event.message) {
                if (frame) { cancelAnimationFrame(frame); frame = 0; }
                finishedMessage = { ...event.message, changed };
                text = event.message.text || text;
                store.update({ text: '', activity: '' });
                onMessage(finishedMessage);
            }
            if (event.error) {
                failed = true;
                store.update({ error: event.error, reason: event.reason || '' });
                onStatus(event.error);
            }
        }
        if (isCurrent() && !failed) onStatus(t('chatPanel.stored'));
    } catch (error) {
        if (signal.aborted) return { aborted: true, begun, changed, failed, finishedMessage };
        failed = true;
        if (isCurrent()) {
            store.update({ error: error.message, reason: '' });
            onStatus(error.message);
        }
    } finally {
        if (frame) cancelAnimationFrame(frame);
    }
    return { aborted: !isCurrent(), begun, changed, failed, finishedMessage };
}
