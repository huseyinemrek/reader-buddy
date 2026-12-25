// Character switcher dropdown (Book Assistant or fiction wiki characters) and voice mute toggle.
import { memo, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { hasArt, initialOf } from '../../hooks/characterFaces.js';
import { Icon } from '../layout/Icon.jsx';

function CharacterAvatar({ item, account, shownStyleFor, faceCacheRef, ensureFaces, faceTick }) {
    const style = item ? shownStyleFor(item, account) : null;
    const version = style ? item.art?.[style] : null;
    const cacheKey = item?.id && style ? `${item.id}:${style}` : '';
    const cachedEntry = cacheKey ? faceCacheRef.current.get(cacheKey) : null;
    const cached = cachedEntry && cachedEntry.version === version ? cachedEntry.urls?.idle : null;

    useEffect(() => {
        if (item?.id && style && !cached) void ensureFaces(item, style);
    }, [item, style, cached, ensureFaces, faceTick]);

    if (!item) {
        return (
            <span className="ai-face-icon" aria-hidden="true">
                <Icon name="bookOpen" />
            </span>
        );
    }
    return (
        <span className="ai-face-icon" aria-hidden="true">
            {cached ? <img src={cached} alt="" /> : initialOf(item.name)}
        </span>
    );
}

export const CharacterBar = memo(function CharacterBar({
    visible,
    characters,
    hasWiki,
    listed,
    selected,
    soundOn,
    busy,
    account,
    shownStyleFor,
    faceCacheRef,
    ensureFaces,
    faceTick,
    onSelect,
    onToggleSound
}) {
    useLocale();
    const [open, setOpen] = useState(false);
    const barRef = useRef(null);
    const buttonRef = useRef(null);
    const menuRef = useRef(null);

    useEffect(() => {
        if (busy) setOpen(false);
    }, [busy]);

    useEffect(() => {
        if (!open) return;
        const focusTarget = menuRef.current?.querySelector('[aria-checked="true"]') || menuRef.current?.querySelector('button');
        focusTarget?.focus({ preventScroll: true });
        const onPointerDown = event => {
            if (barRef.current && !barRef.current.contains(event.target)) setOpen(false);
        };
        document.addEventListener('pointerdown', onPointerDown);
        return () => document.removeEventListener('pointerdown', onPointerDown);
    }, [open]);

    if (!visible) return null;

    const currentName = selected ? selected.name : t('characterChat.assistant');
    const pick = key => {
        setOpen(false);
        buttonRef.current?.focus();
        onSelect(key);
    };

    const handleMenuKeyDown = event => {
        const items = [...(menuRef.current?.querySelectorAll('button') || [])];
        const at = items.indexOf(document.activeElement);
        const next = {
            ArrowDown: at + 1,
            ArrowUp: at - 1,
            Home: 0,
            End: items.length - 1
        }[event.key];
        if (next != null && items.length) {
            event.preventDefault();
            items[(next + items.length) % items.length].focus();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            buttonRef.current?.focus();
        } else if (event.key === 'Tab') {
            setOpen(false);
        }
    };

    return (
        <div ref={barRef} id="ai-character-bar" className="ai-row">
            <button
                ref={buttonRef}
                type="button"
                id="ai-who"
                disabled={busy}
                aria-haspopup="menu"
                aria-expanded={String(open)}
                aria-label={t('characterChat.talkingTo', { name: currentName })}
                onClick={() => setOpen(prev => !prev)}
            >
                <CharacterAvatar
                    item={selected}
                    account={account}
                    shownStyleFor={shownStyleFor}
                    faceCacheRef={faceCacheRef}
                    ensureFaces={ensureFaces}
                    faceTick={faceTick}
                />
                <b>{currentName}</b>
                <Icon name="under" />
            </button>

            {selected && (
                <button
                    type="button"
                    id="ai-sound"
                    aria-pressed={String(soundOn)}
                    onClick={onToggleSound}
                >
                    {t(soundOn ? 'characterChat.soundOn' : 'characterChat.soundOff')}
                </button>
            )}

            {open && (
                <div
                    ref={menuRef}
                    id="ai-who-menu"
                    role="menu"
                    aria-label={t('chat.characterMenuAria')}
                    onKeyDown={handleMenuKeyDown}
                >
                    <button
                        type="button"
                        className="ai-who-option"
                        role="menuitemradio"
                        aria-checked={String(!selected)}
                        onClick={() => pick(null)}
                    >
                        <CharacterAvatar
                            item={null}
                            account={account}
                            shownStyleFor={shownStyleFor}
                            faceCacheRef={faceCacheRef}
                            ensureFaces={ensureFaces}
                            faceTick={faceTick}
                        />
                        <span className="ai-who-text">
                            <span>{t('characterChat.assistant')}</span>
                            <small>{t('characterChat.assistantHint')}</small>
                        </span>
                    </button>

                    {characters.map(item => (
                        <button
                            key={item.key}
                            type="button"
                            className="ai-who-option"
                            role="menuitemradio"
                            aria-checked={String(selected?.key === item.key)}
                            onClick={() => pick(item.key)}
                        >
                            <CharacterAvatar
                                item={item}
                                account={account}
                                shownStyleFor={shownStyleFor}
                                faceCacheRef={faceCacheRef}
                                ensureFaces={ensureFaces}
                                faceTick={faceTick}
                            />
                            <span className="ai-who-text">
                                <span>{item.name}</span>
                                <small>{t(hasArt(item, 'svg') || hasArt(item, 'image') ? 'characterChat.drawn' : 'characterChat.drawnOnPick')}</small>
                            </span>
                        </button>
                    ))}

                    {!characters.length && (
                        <p className="ai-who-empty">
                            {!listed
                                ? t('characterChat.loading')
                                : hasWiki
                                    ? t('characterChat.noneYet')
                                    : (
                                        <>
                                            {t('characterChat.fromWiki')}{' '}
                                            <a href="/wiki">{t('characterChat.makeWiki')}</a>
                                        </>
                                    )}
                        </p>
                    )}
                </div>
            )}
        </div>
    );
});
