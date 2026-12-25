// Single compact button summarizing scope, spoiler mode, and passage; opens a popover to edit all three.
import { memo, useEffect, useRef, useState } from 'react';
import { locale, t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { Icon } from '../layout/Icon.jsx';

const SCOPES = {
    auto: 'scopeAuto',
    series: 'scopeSeries',
    chosen: 'scopeSelected',
    library: 'scopeLibrary',
    book: 'scopeBook'
};

export const ContextPopover = memo(function ContextPopover({
    options,
    books,
    currentBook,
    passage,
    hasQuote,
    characterMode,
    running,
    onChangeScope,
    onToggleSpoilers,
    onChangeBooks,
    onChangePassage,
    onRefreshPassage
}) {
    useLocale();
    const [open, setOpen] = useState(false);
    const wrapRef = useRef(null);
    const triggerRef = useRef(null);

    useEffect(() => {
        if (!open) return;
        const onPointerDown = event => {
            if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
        };
        document.addEventListener('pointerdown', onPointerDown);
        return () => document.removeEventListener('pointerdown', onPointerDown);
    }, [open]);

    const protectedOn = characterMode || !options.spoilers;
    const scopeShort = t(`chatPanel.${SCOPES[options.scope] || 'scopeAuto'}`, { count: options.books.length });
    const spoilerShort = t(protectedOn ? 'chatPanel.spoilerShortOn' : 'chatPanel.spoilerShortOff');
    const passageShort = currentBook
        ? (hasQuote
            ? t('chatPanel.selectedText')
            : t('chatPanel.passageChars', { count: passage.length.toLocaleString(locale()) }))
        : '';
    const summaryText = [scopeShort, spoilerShort, passageShort].filter(Boolean).join(' · ');
    const picked = new Set(options.books);

    return (
        <div
            ref={wrapRef}
            className="ai-context-wrap"
            onKeyDown={event => {
                if (event.key === 'Escape' && open) {
                    event.stopPropagation();
                    setOpen(false);
                    triggerRef.current?.focus();
                }
            }}
        >
            <button
                ref={triggerRef}
                type="button"
                id="ai-context-btn"
                data-protected={String(protectedOn)}
                aria-expanded={String(open)}
                aria-haspopup="dialog"
                aria-label={`${t('chatPanel.contextBtnAria')}: ${summaryText}`}
                title={summaryText}
                onClick={() => setOpen(prev => !prev)}
            >
                <span className="ai-context-dot" aria-hidden="true" />
                <span className="ai-context-text">{summaryText}</span>
                <Icon name="under" />
            </button>

            {open && (
                <div
                    id="ai-context-popover"
                    role="dialog"
                    aria-label={t('chatPanel.contextBtnAria')}
                >
                    <div className="ai-scope-controls">
                        <label>
                            <span>{t('chat.scopeLabel')}</span>
                            <select
                                id="ai-scope-mode"
                                value={options.scope}
                                disabled={running || characterMode}
                                aria-label={t('chat.scopeAria')}
                                onChange={event => onChangeScope(event.target.value)}
                            >
                                {Object.entries(SCOPES).map(([value, key]) => (
                                    <option key={value} value={value}>{t(`chat.${key}`)}</option>
                                ))}
                            </select>
                        </label>

                        <div className="ai-row">
                            <span>{t('chat.spoilerProtection')}</span>
                            <button
                                type="button"
                                id="ai-spoiler-toggle"
                                aria-pressed={String(protectedOn)}
                                disabled={running || characterMode}
                                title={t(protectedOn ? 'chatPanel.spoilerOnTitle' : 'chatPanel.spoilerOffTitle')}
                                onClick={onToggleSpoilers}
                            >
                                {t(protectedOn ? 'chatPanel.spoilerOn' : 'chatPanel.spoilerOff')}
                            </button>
                        </div>
                        <small className="ai-hint">
                            {t(characterMode ? 'chatPanel.characterSpoilerNote' : 'chat.spoilerHint')}
                        </small>

                        {!characterMode && options.scope === 'chosen' && (
                            <div id="ai-scope-books-wrap">
                                <div className="ai-row ai-scope-actions">
                                    <small>{t('chat.scopeBooksHeading')}</small>
                                    <div>
                                        <button
                                            type="button"
                                            id="ai-scope-all"
                                            onClick={() => onChangeBooks(books.map(book => book.id))}
                                        >
                                            {t('chat.selectAll')}
                                        </button>
                                        <button
                                            type="button"
                                            id="ai-scope-none"
                                            onClick={() => onChangeBooks([])}
                                        >
                                            {t('chat.clearAll')}
                                        </button>
                                    </div>
                                </div>
                                <div id="ai-scope-book-list">
                                    {books.map(({ id, title }) => (
                                        <label key={id}>
                                            <input
                                                type="checkbox"
                                                checked={picked.has(id)}
                                                onChange={event => {
                                                    const next = new Set(options.books);
                                                    if (event.target.checked) next.add(id);
                                                    else next.delete(id);
                                                    onChangeBooks([...next]);
                                                }}
                                            />
                                            <span>{title}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {currentBook && (
                        <div className="ai-passage-controls">
                            <div className="ai-row">
                                <label htmlFor="ai-passage">{t('chatPanel.passageTitle')}</label>
                                <small>{passage.length.toLocaleString(locale())}</small>
                            </div>
                            <textarea
                                id="ai-passage"
                                rows={4}
                                maxLength={12000}
                                value={passage}
                                aria-label={t('chat.passageAria')}
                                placeholder={t('chatPanel.passagePlaceholder')}
                                onChange={event => onChangePassage(event.target.value)}
                            />
                            <button type="button" id="ai-refresh" onClick={onRefreshPassage}>
                                {t('chat.refreshPassage')}
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
});
