// Slide-out chat history panel controlled by a side notch tab; takes zero space when closed.
import { memo, useMemo, useState } from 'react';
import { locale, t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { fold } from '../../../../reader-core/fold.js';
import { Icon } from '../layout/Icon.jsx';

const INITIAL_CHAT_COUNT = 6;

function relativeAge(ts) {
    if (!ts) return '';
    const min = Math.floor(Math.max(0, Date.now() - ts) / 60000);
    if (min < 1) return t('chatPanel.now');
    if (min < 60) return t('chatPanel.minutes', { count: min });
    const hr = Math.floor(min / 60);
    if (hr < 24) return t('chatPanel.hours', { count: hr });
    const day = Math.floor(hr / 24);
    if (day < 30) return t('chatPanel.days', { count: day });
    return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(ts);
}

export const HistoryNotch = memo(function HistoryNotch({ open, count, onToggle }) {
    useLocale();
    const label = t(open ? 'chatPanel.closeHistory' : 'chatPanel.openHistory');
    return (
        <button
            type="button"
            id="ai-history-tab"
            aria-expanded={String(open)}
            aria-controls="ai-sidebar"
            aria-label={label}
            title={label}
            onClick={onToggle}
        >
            <Icon name={open ? 'next' : 'back'} />
            <span className="ai-history-tab-count">{count}</span>
        </button>
    );
});

export const HistoryDrawer = memo(function HistoryDrawer({
    open,
    chats,
    activeChatId,
    running,
    onClose,
    onNewChat,
    onPickChat,
    onDeleteChat
}) {
    useLocale();
    const [searchQuery, setSearchQuery] = useState('');
    const [showAll, setShowAll] = useState(false);
    const [pendingDeleteId, setPendingDeleteId] = useState(null);

    const { filtered, visible } = useMemo(() => {
        const needle = fold(searchQuery.trim());
        const list = needle
            ? chats.filter(item => fold(`${item.title} ${item.book_title || ''}`).includes(needle))
            : chats;
        return {
            filtered: list,
            visible: needle || showAll ? list : list.slice(0, INITIAL_CHAT_COUNT)
        };
    }, [chats, searchQuery, showAll]);

    const showMoreHidden = Boolean(searchQuery.trim()) || filtered.length <= INITIAL_CHAT_COUNT;

    return (
        <>
            {open && <div className="ai-sidebar-backdrop" aria-hidden="true" onClick={onClose} />}
            <aside
                id="ai-sidebar"
                aria-label={t('chat.historyAria')}
                aria-hidden={String(!open)}
                inert={!open}
                onKeyDown={event => {
                    if (event.key === 'Escape') {
                        event.stopPropagation();
                        onClose();
                    }
                }}
            >
                <div className="ai-sidebar-head">
                    <strong>{t('chat.chatsHeading')}</strong>
                    <div className="ai-sidebar-actions">
                        <button type="button" id="ai-sidebar-new" disabled={running} onClick={onNewChat}>
                            {t('chat.newChat')}
                        </button>
                        <button
                            type="button"
                            className="ai-sidebar-close"
                            aria-label={t('chatPanel.closeHistory')}
                            title={t('chatPanel.closeHistory')}
                            onClick={onClose}
                        >
                            <Icon name="close" />
                        </button>
                    </div>
                </div>
                <input
                    type="search"
                    className="ai-chat-search"
                    value={searchQuery}
                    placeholder={t('chatPanel.searchChats')}
                    aria-label={t('chatPanel.searchChats')}
                    onChange={event => setSearchQuery(event.target.value)}
                />
                <div id="ai-chat-list" role="list">
                    {!visible.length ? (
                        <small className="ai-empty">
                            {t(searchQuery.trim() ? 'chatPanel.noMatchingChats' : 'chatPanel.noChats')}
                        </small>
                    ) : (
                        visible.map(item => (
                            <div
                                key={item.id}
                                className="ai-chat-row"
                                role="listitem"
                                data-active={String(item.id === activeChatId)}
                            >
                                <button
                                    type="button"
                                    className="ai-chat-pick"
                                    disabled={running}
                                    onClick={() => onPickChat(item.id)}
                                >
                                    <span className="ai-chat-title">{item.title}</span>
                                    <span className="ai-chat-meta">
                                        <span>{item.book_title || t(item.book ? 'chatPanel.bookFallback' : 'nav.library')}</span>
                                        <span>{relativeAge(item.updated)}</span>
                                    </span>
                                </button>
                                {pendingDeleteId === item.id ? (
                                    <>
                                        <button
                                            type="button"
                                            className="ai-chat-del-ok"
                                            disabled={running}
                                            onClick={() => {
                                                setPendingDeleteId(null);
                                                onDeleteChat(item.id);
                                            }}
                                        >
                                            {t('chatPanel.delete')}
                                        </button>
                                        <button
                                            type="button"
                                            className="ai-chat-del-no"
                                            aria-label={t('chat.giveUp')}
                                            onClick={() => setPendingDeleteId(null)}
                                        >
                                            ×
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        className="ai-chat-del"
                                        disabled={running}
                                        title={t('chatPanel.deleteTitle')}
                                        aria-label={t('chatPanel.deleteNamed', { title: item.title })}
                                        onClick={() => setPendingDeleteId(item.id)}
                                    >
                                        <Icon name="trash" />
                                    </button>
                                )}
                            </div>
                        ))
                    )}
                </div>
                {!showMoreHidden && (
                    <button type="button" id="ai-chat-more" onClick={() => setShowAll(prev => !prev)}>
                        {showAll
                            ? t('chatPanel.showLess')
                            : t('chatPanel.showMore', { count: filtered.length - visible.length })}
                    </button>
                )}
            </aside>
        </>
    );
});
