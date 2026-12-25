// Shared character portrait metadata helpers and blob-URL face frame cache.
import { locale } from '../i18n/index.js';
import { fetchCharacterFace } from '../services/ai.js';

export const PORTRAIT_FRAMES = ['idle', 'talk', 'blink'];

export const initialOf = name => [...String(name || '?').trim()][0]?.toLocaleUpperCase(locale()) || '?';

export function hasArt(item, style) {
    return Boolean(item?.art && item.art[style]);
}

export function canUseStyle(targetStyle, item, account) {
    return targetStyle === 'svg' || Boolean(account?.canImage || hasArt(item, 'image'));
}

export function accountForChat(accountsList, options) {
    return {
        provider: options.provider,
        model: options.model,
        level: options.level,
        canImage: Boolean(accountsList.find(item => item.id === options.provider)?.canImage)
    };
}

export function revokeFaceEntry(cache, cacheKey) {
    const entry = cache.get(cacheKey);
    if (!entry) return;
    for (const url of Object.values(entry.urls)) URL.revokeObjectURL(url);
    cache.delete(cacheKey);
}

export function clearFaceCache(cache, pending) {
    for (const key of [...cache.keys()]) revokeFaceEntry(cache, key);
    pending.clear();
}

export function loadFaceFrames({ item, targetStyle, cache, pending, isMounted, onLoaded }) {
    if (!item?.id || !hasArt(item, targetStyle)) return Promise.resolve(null);
    const version = item.art[targetStyle];
    const cacheKey = `${item.id}:${targetStyle}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.version === version) return Promise.resolve(cached.urls);
    if (cached) revokeFaceEntry(cache, cacheKey);

    const pendingKey = `${cacheKey}:${version}`;
    if (!pending.has(pendingKey)) {
        const promise = Promise.allSettled(PORTRAIT_FRAMES.map(async face => {
            const blob = await fetchCharacterFace(item.id, targetStyle, face, version);
            return [face, URL.createObjectURL(blob)];
        }))
            .then(results => {
                const fulfilled = results.filter(result => result.status === 'fulfilled').map(result => result.value);
                if (!isMounted() || fulfilled.length !== PORTRAIT_FRAMES.length) {
                    for (const [, url] of fulfilled) URL.revokeObjectURL(url);
                    return null;
                }
                revokeFaceEntry(cache, cacheKey);
                const urls = Object.fromEntries(fulfilled);
                cache.set(cacheKey, { version, urls });
                onLoaded();
                return urls;
            })
            .finally(() => pending.delete(pendingKey));
        pending.set(pendingKey, promise);
    }
    return pending.get(pendingKey);
}
