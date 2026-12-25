// Message history list (memoized), isolated streaming message view, empty starters, and scroll-to-bottom button.
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { Icon } from '../layout/Icon.jsx';
import { CopyButton, MessageMarkdown } from './MessageMarkdown.jsx';

const NEAR_BOTTOM_PX = 120;
const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const ChatMessage = memo(function ChatMessage({ message, onShowSource, onUndo, showListen, isSpeaking, onToggleSpeak }) {
    useLocale();
    const { id, role, text, sources = [], changed } = message;
    const knownSources = useMemo(() => new Map(sources.map(source => [source.id, source])), [sources]);

    const renderCite = useCallback((place, label) => {
        const source = knownSources.get(place);
        if (!source) return null;
        return (
            <button type="button" className="ai-inline-cite" title={`${source.title} · ${source.where}\n${source.quote}`} onClick={() => onShowSource(source)}>
                {label || source.where}
            </button>
        );
    }, [knownSources, onShowSource]);

    if (role === 'user') {
        return <div className="ai-user-wrap"><CopyButton text={text} /><div className="ai-user">{text}</div></div>;
    }

    return (
        <div className="ai-answer">
            <MessageMarkdown text={text} renderCite={renderCite} />
            {sources.length > 0 && (
                <div className="ai-sources">
                    {sources.map(source => (
                        <button key={source.id} type="button" className="ai-source-link" title={`${source.title} · ${source.where}\n${source.quote}`} onClick={() => onShowSource(source)}>
                            <Icon name="book" />
                            {source.where}
                        </button>
                    ))}
                </div>
            )}
            <div className="ai-msg-actions">
                <CopyButton text={text} />
                {showListen && (
                    <button type="button" className="ai-listen" onClick={() => onToggleSpeak(text, id)}>
                        {t(isSpeaking ? 'characterChat.stop' : 'characterChat.listen')}
                    </button>
                )}
                {changed && (
                    <button type="button" className="ai-msg-undo" onClick={() => onUndo(id)}>
                        <Icon name="undo" />
                        {t('chatPanel.undoChanges')}
                    </button>
                )}
            </div>
        </div>
    );
});

const StreamingMessage = memo(function StreamingMessage({ streamStore, accounts, providerId, onSwitchAccount, onContent }) {
    useLocale();
    const snap = useSyncExternalStore(streamStore.subscribe, streamStore.getSnapshot, streamStore.getSnapshot);
    useEffect(() => { onContent(); }, [snap.text, snap.activity, snap.error, onContent]);

    const otherAccounts = useMemo(() => {
        if (!['quota', 'signIn'].includes(snap.reason)) return [];
        return (accounts.find(account => account.id === providerId)?.accounts || []).filter(account => !account.used);
    }, [accounts, providerId, snap.reason]);

    const cleanedText = snap.text ? snap.text.replace(/\[(?:B\d+:\d+[\s,;]*)+\]?/gu, '') : '';
    if (!snap.active && !snap.error && !cleanedText && !snap.activity) return null;

    return (
        <>
            {cleanedText && <div className="ai-answer"><MessageMarkdown text={cleanedText} /></div>}
            {snap.error && (
                <p className="failed" role="alert">
                    {snap.error}
                    {otherAccounts.map(({ number }) => (
                        <button key={number} type="button" className="ai-go-on" onClick={() => onSwitchAccount(providerId, number)}>
                            {t('chatPanel.goOnWith', { n: number })}
                        </button>
                    ))}
                </p>
            )}
            {snap.activity && <p className="ai-activity" role="status">{snap.activity}</p>}
        </>
    );
});

function EmptyState({ linked, currentBook, character, onOpenAccounts, onStarter }) {
    if (!linked) {
        return (
            <div className="ai-empty">
                <p>{t('chatPanel.connectPrompt')}</p>
                <button type="button" className="ai-starter" onClick={onOpenAccounts}>{t('chatPanel.connectAccount')}</button>
            </div>
        );
    }
    if (character) return <div className="ai-empty"><p>{t('characterChat.knows', { name: character.name })}</p></div>;
    const keys = currentBook ? ['starterBook1', 'starterBook2', 'starterBook3'] : ['starterLibrary1', 'starterLibrary2', 'starterLibrary3'];
    return (
        <div className="ai-empty">
            <p>{t(currentBook ? 'chatPanel.emptyBook' : 'chatPanel.emptyLibrary')}</p>
            <div className="ai-starters">
                {keys.map(key => (
                    <button key={key} type="button" className="ai-starter" onClick={() => onStarter(t(`chatPanel.${key}`))}>
                        {t(`chatPanel.${key}`)}
                    </button>
                ))}
            </div>
        </div>
    );
}

export const MessageLog = memo(function MessageLog({
    messages, streamStore, accounts, providerId, linked, running, currentBook, character, speakingKey,
    onShowSource, onUndo, onToggleSpeak, onSwitchAccount, onOpenAccounts, onStarter
}) {
    useLocale();
    const logRef = useRef(null);
    const stickRef = useRef(true);
    const [showScrollDown, setShowScrollDown] = useState(false);

    const isNearBottom = useCallback(() => {
        const el = logRef.current;
        return !el || el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    }, []);

    const scrollBottom = useCallback(smooth => {
        const el = logRef.current;
        if (!el) return;
        el.scrollTo({ top: el.scrollHeight, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
        stickRef.current = true;
        setShowScrollDown(false);
    }, []);

    const handleScroll = useCallback(() => {
        const near = isNearBottom();
        stickRef.current = near;
        setShowScrollDown(!near);
    }, [isNearBottom]);

    const handleStreamContent = useCallback(() => {
        if (stickRef.current) scrollBottom(false);
        else setShowScrollDown(true);
    }, [scrollBottom]);

    useEffect(() => { if (stickRef.current) scrollBottom(false); }, [messages, scrollBottom]);

    return (
        <div className="ai-log-wrap">
            <div ref={logRef} id="ai-log" role="log" aria-live="polite" aria-label={t('chat.logAria')} onScroll={handleScroll}>
                {!messages.length && !running ? (
                    <EmptyState linked={linked} currentBook={currentBook} character={character} onOpenAccounts={onOpenAccounts} onStarter={onStarter} />
                ) : (
                    messages.map(message => (
                        <ChatMessage key={message.id} message={message} onShowSource={onShowSource} onUndo={onUndo}
                            showListen={Boolean(character)} isSpeaking={speakingKey === message.id} onToggleSpeak={onToggleSpeak} />
                    ))
                )}
                <StreamingMessage streamStore={streamStore} accounts={accounts} providerId={providerId} onSwitchAccount={onSwitchAccount} onContent={handleStreamContent} />
            </div>
            <button type="button" className="ai-scroll-down" hidden={!showScrollDown} title={t('chatPanel.scrollDown')} aria-label={t('chatPanel.scrollDown')} onClick={() => scrollBottom(true)}>
                <Icon name="down" />
            </button>
        </div>
    );
});
