// The chat drawer; gives { opened, open, close, look, talk } to the bridge.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { useChatDrawerSize } from '../../hooks/useChatDrawerSize.js';
import { accountForChat } from '../../hooks/characterFaces.js';
import { useCharacters } from '../../hooks/useCharacters.js';
import { useCharacterActions } from '../../hooks/useCharacterActions.js';
import { useCharacterVoice } from '../../hooks/useCharacterVoice.js';
import { useChatSession } from '../../hooks/useChatSession.js';
import { toast } from '../../../../reader-core/ui.js';
import { Icon } from '../layout/Icon.jsx';
import { AccountsPanel } from './AccountsPanel.jsx';
import { ChatWorkspace } from './ChatWorkspace.jsx';
import { HistoryNotch } from './HistoryDrawer.jsx';

export const ChatDrawer = forwardRef(function ChatDrawer({ where, show, changed, onBeforeSpeak }, ref) {
    useLocale();
    const [opened, setOpened] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [question, setQuestion] = useState('');
    const [confirmActiveDelete, setConfirmActiveDelete] = useState(false);
    const [pinnedBook, setPinnedBook] = useState(null);

    const drawerRef = useRef(null);
    const inputRef = useRef(null);
    const accountsRef = useRef(null);
    const openedRef = useRef(false);
    const questionRef = useRef('');
    const pinnedBookRef = useRef(null);
    const charactersRef = useRef(null);
    const voiceRef = useRef(null);
    const sessionRef = useRef(null);
    openedRef.current = opened;
    questionRef.current = question;
    pinnedBookRef.current = pinnedBook;

    const { setFullscreen, ...drawerSize } = useChatDrawerSize({ opened, drawerRef });
    const voice = useCharacterVoice({ onError: msg => charactersRef.current?.setStageNote(msg), onBeforeSpeak });
    const characters = useCharacters({ onVoicesNeeded: voice.loadVoices });
    voiceRef.current = voice;
    charactersRef.current = characters;

    const session = useChatSession({
        where,
        onChanged: changed,
        onChatLoaded: loaded => {
            voiceRef.current?.stop();
            const targetBook = loaded.book || null;
            if (loaded.options?.character) {
                setPinnedBook(targetBook);
                if (targetBook) void charactersRef.current?.load(targetBook);
                charactersRef.current?.selectByKey(loaded.options.character);
            } else {
                setPinnedBook(null);
                charactersRef.current?.clearSelection();
                if (targetBook && targetBook !== charactersRef.current?.bookId) void charactersRef.current?.load(targetBook);
            }
        },
        onAnswerComplete: message => {
            const active = charactersRef.current;
            if (active?.soundOn && active.selected) void voiceRef.current?.speak(message.text, message.id, active.selected);
        }
    });
    sessionRef.current = session;

    const linked = useMemo(() => session.accounts.some(account => account.linked), [session.accounts]);
    const modelValue = session.options.provider && session.options.model
        ? (session.options.level ? `${session.options.provider}/${session.options.model}/${session.options.level}` : `${session.options.provider}/${session.options.model}`)
        : '';
    const activeAccount = useMemo(
        () => accountForChat(session.accounts, session.options),
        [session.accounts, session.options.provider, session.options.model, session.options.level]
    );
    const characterBookId = pinnedBook || session.chat?.book || session.currentBook;
    const selectedCharacter = characters.selected;
    const drawableCharacter = Boolean(characterBookId && selectedCharacter && characters.characters.some(item => item.key === selectedCharacter.key));

    useEffect(() => {
        document.body.classList.toggle('chatting', opened);
        return () => document.body.classList.remove('chatting');
    }, [opened]);

    const focusComposer = useCallback(() => {
        if (matchMedia('(pointer: fine)').matches) requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }, []);

    const ensureLoaded = useCallback(async preferTab => {
        sessionRef.current.setStatus(t('chatPanel.checkingAccounts'));
        try {
            const loaded = await sessionRef.current.loadAccountsAndChats({ preferTab });
            sessionRef.current.setStatus('');
            return { ok: true, loaded };
        } catch (error) {
            sessionRef.current.setStatus(error.message);
            return { ok: false, loaded: null };
        }
    }, []);

    const close = useCallback(() => {
        setOpened(false);
        setHistoryOpen(false);
        setConfirmActiveDelete(false);
        setFullscreen(false);
        voiceRef.current?.stop();
        charactersRef.current?.close();
        if (accountsRef.current?.isLoggingIn()) void accountsRef.current.cancelLogin();
    }, [setFullscreen]);

    const open = useCallback(async ({ quote = '', accounts: wantAccounts = false } = {}) => {
        const wasOpen = openedRef.current;
        setOpened(true);
        const { book: readerBook } = sessionRef.current.refreshContext();
        if (quote) {
            sessionRef.current.setQuote(quote);
            sessionRef.current.setPassage(quote);
            sessionRef.current.setEditedPassage(true);
        }
        if (wantAccounts) sessionRef.current.setView('accounts');
        else if (quote || !wasOpen) focusComposer();

        if (!wasOpen) {
            const { loaded } = await ensureLoaded(wantAccounts ? 'accounts' : (quote ? 'chat' : undefined));
            if (loaded && !loaded.linked) sessionRef.current.setView('accounts');
        } else if (!wantAccounts && quote && sessionRef.current.accounts.some(account => account.linked)) {
            sessionRef.current.setView('chat');
        }
        const targetBook = pinnedBookRef.current || sessionRef.current.chat?.book || readerBook;
        if (targetBook) void charactersRef.current?.load(targetBook);
    }, [ensureLoaded, focusComposer]);

    const talk = useCallback(async ({ book, character } = {}) => {
        if (!book || !character) return open();
        const wasOpen = openedRef.current;
        setOpened(true);
        sessionRef.current.refreshContext();
        sessionRef.current.setQuote('');
        let hasLinked = sessionRef.current.accounts.some(account => account.linked);
        let accountForDraw = accountForChat(sessionRef.current.accounts, sessionRef.current.options);
        if (!wasOpen || !sessionRef.current.accounts.length) {
            const { ok, loaded } = await ensureLoaded('chat');
            if (!ok) return;
            hasLinked = Boolean(loaded?.linked);
            if (loaded?.picked?.provider) accountForDraw = accountForChat(loaded.accounts, loaded.picked);
        }
        if (!hasLinked) { sessionRef.current.setView('accounts'); return; }
        sessionRef.current.setView('chat');
        const found = await charactersRef.current.meet(book, character);
        if (!found) {
            const name = typeof character === 'string' ? character : character.name || character.title || character.key || '';
            const message = t('chatPanel.notMet', { name });
            sessionRef.current.setStatus(message);
            toast(message);
            return;
        }
        setPinnedBook(book);
        sessionRef.current.beginNew();
        if (!charactersRef.current.shownStyleFor(found, accountForDraw) && accountForDraw.provider) {
            void charactersRef.current.drawPortrait(found, { bookId: book, account: accountForDraw });
        }
        focusComposer();
    }, [ensureLoaded, open, focusComposer]);

    /** The reader went on or opened another book: the drawer that stays open goes along. */
    const lookTimer = useRef(0);
    const look = useCallback(() => {
        clearTimeout(lookTimer.current);
        lookTimer.current = setTimeout(() => {
            if (!openedRef.current) return;
            const { book } = sessionRef.current.refreshContext();
            const shown = pinnedBookRef.current || sessionRef.current.chat?.book || book;
            if (shown && shown !== charactersRef.current?.bookId) void charactersRef.current?.load(shown);
        }, 200);
    }, []);
    useEffect(() => () => clearTimeout(lookTimer.current), []);

    useImperativeHandle(ref, () => ({ get opened() { return openedRef.current; }, open, close, look, talk }), [open, close, look, talk]);

    const characterActions = useCharacterActions({ charactersRef, voiceRef, sessionRef, pinnedBookRef, setPinnedBook, setConfirmActiveDelete, focusComposer });
    const closeHistory = useCallback(() => setHistoryOpen(false), []);
    const toggleHistory = useCallback(() => setHistoryOpen(prev => !prev), []);
    const toggleConfirmDelete = useCallback(() => setConfirmActiveDelete(prev => !prev), []);
    const openAccounts = useCallback(() => sessionRef.current.setView('accounts'), []);
    const clearQuote = useCallback(() => sessionRef.current.setQuote(''), []);
    const handleReloadAccounts = useCallback(() => sessionRef.current.loadAccountsAndChats(), []);

    const handleBeginNew = useCallback(() => {
        voiceRef.current?.stop();
        setConfirmActiveDelete(false);
        setPinnedBook(null);
        charactersRef.current?.clearSelection();
        sessionRef.current.beginNew();
        if (matchMedia('(max-width: 768px)').matches) setHistoryOpen(false);
        focusComposer();
    }, [focusComposer]);

    const handlePickChat = useCallback(async id => {
        setConfirmActiveDelete(false);
        const loaded = await sessionRef.current.openChat(id);
        if (loaded && matchMedia('(max-width: 768px)').matches) setHistoryOpen(false);
    }, []);

    const handleDeleteChat = useCallback(async id => {
        setConfirmActiveDelete(false);
        await sessionRef.current.removeChat(id);
    }, []);

    const handleSend = useCallback(async overrideText => {
        const text = typeof overrideText === 'string' ? overrideText : questionRef.current;
        const opts = sessionRef.current.options;
        if (!text.trim() || sessionRef.current.running || !opts.provider || !opts.model) return;
        const char = charactersRef.current?.selected;
        if (char && charactersRef.current.soundOn) voiceRef.current?.unlock();
        if (typeof overrideText !== 'string') setQuestion('');
        const targetBook = pinnedBookRef.current || sessionRef.current.chat?.book || sessionRef.current.currentBook;
        const ok = await sessionRef.current.sendQuestion(text, { bookOverride: char ? targetBook : null, characterKey: char?.key || null });
        if (!ok && typeof overrideText !== 'string') setQuestion(prev => prev || text);
    }, []);

    const handleModelChange = useCallback(event => {
        const opt = event.target.selectedOptions[0];
        if (opt) sessionRef.current.updateOptions({ provider: opt.dataset.provider || '', model: opt.dataset.id || '', level: opt.dataset.think || '' });
    }, []);
    const handleChangeScope = useCallback(scopeValue => { sessionRef.current.updateOptions({ scope: scopeValue }); void sessionRef.current.loadBooks(scopeValue); }, []);
    const handleToggleSpoilers = useCallback(() => sessionRef.current.updateOptions(prev => ({ ...prev, spoilers: !prev.spoilers })), []);
    const handleChangeBooks = useCallback(nextBooks => sessionRef.current.updateOptions({ scope: 'chosen', books: nextBooks }), []);
    const handleChangePassage = useCallback(value => { sessionRef.current.setEditedPassage(true); sessionRef.current.setPassage(value); }, []);
    const handleRefreshPassage = useCallback(() => sessionRef.current.refreshContext(true), []);

    const drawerClass = ['chat', opened && 'open', historyOpen && session.view === 'chat' && 'has-sidebar', drawerSize.fullscreen && 'is-fullscreen', selectedCharacter && 'has-character'].filter(Boolean).join(' ');

    return (
        <aside ref={drawerRef} id="personal-ai" className={drawerClass} aria-labelledby="ai-title" aria-hidden={String(!opened)} inert={!opened}
            onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); if (drawerSize.fullscreen) setFullscreen(false); else close(); } }}>
            {session.view === 'chat' && <HistoryNotch open={historyOpen} count={session.chats.length} onToggle={toggleHistory} />}
            <div className="ai-resize-handle" role="separator" tabIndex={drawerSize.fullscreen ? -1 : 0} aria-orientation="vertical"
                aria-label={t('chatPanel.resizeAria')} aria-valuemin={drawerSize.minWidth} aria-valuemax={drawerSize.maxWidth}
                aria-valuenow={drawerSize.fullscreen ? drawerSize.maxWidth : drawerSize.width} hidden={drawerSize.fullscreen}
                onPointerDown={drawerSize.onHandlePointerDown} onDoubleClick={drawerSize.toggleFullscreen} onKeyDown={drawerSize.onHandleKeyDown} />
            <div className="ai-shell">
                <header>
                    <div>
                        <h2 id="ai-title">{selectedCharacter?.name || t('chat.title')}</h2>
                        <p id="ai-location">{session.locationLabel || t('nav.library')}</p>
                    </div>
                    <div className="ai-header-actions">
                        <button type="button" id="ai-fullscreen" aria-pressed={String(drawerSize.fullscreen)}
                            aria-label={t(drawerSize.fullscreen ? 'chatPanel.restore' : 'chatPanel.expand')}
                            title={t(drawerSize.fullscreen ? 'chatPanel.restore' : 'chatPanel.expand')} onClick={drawerSize.toggleFullscreen}>
                            <Icon name={drawerSize.fullscreen ? 'minus' : 'scan'} />
                        </button>
                        <button type="button" id="ai-new-chat" hidden={session.view !== 'chat'} disabled={session.running} title={t('chat.newChatTitle')} onClick={handleBeginNew}>{t('chat.newChat')}</button>
                        <button type="button" id="ai-close" aria-label={t('common.close')} onClick={close}>×</button>
                    </div>
                </header>
                <nav aria-label={t('chat.navAria')}>
                    <button type="button" data-view="accounts" aria-pressed={String(session.view === 'accounts')} onClick={openAccounts}>{t('chat.tabAccounts')}</button>
                    <button type="button" data-view="chat" aria-pressed={String(session.view === 'chat')} disabled={!linked} onClick={() => session.setView('chat')}>{t('chat.tabChat')}</button>
                </nav>
                {session.view === 'accounts'
                    ? <AccountsPanel ref={accountsRef} accounts={session.accounts} onStatus={session.setStatus} onChanged={handleReloadAccounts} />
                    : <ChatWorkspace opened={opened} historyOpen={historyOpen} onCloseHistory={closeHistory} session={session} modelValue={modelValue} linked={linked}
                        activeAccount={activeAccount} characterBookId={characterBookId} characters={characters} selectedCharacter={selectedCharacter}
                        drawableCharacter={drawableCharacter} voice={voice} offeredVoices={voice.offeredVoices} question={question} onChangeQuestion={setQuestion}
                        inputRef={inputRef} confirmActiveDelete={confirmActiveDelete} onToggleConfirmDelete={toggleConfirmDelete}
                        onBeginNew={handleBeginNew} onPickChat={handlePickChat} onDeleteChat={handleDeleteChat} onModelChange={handleModelChange}
                        onChangeScope={handleChangeScope} onToggleSpoilers={handleToggleSpoilers} onChangeBooks={handleChangeBooks}
                        onChangePassage={handleChangePassage} onRefreshPassage={handleRefreshPassage} onSelectCharacter={characterActions.handleSelectCharacter}
                        onToggleSound={characterActions.handleToggleSound} onChangeStyle={characterActions.handleChangeStyle} onDrawPortrait={characterActions.handleDrawPortrait}
                        onChangeVoice={characterActions.handleChangeVoice} onToggleSpeak={characterActions.handleToggleSpeak} onShowSource={show} onOpenAccounts={openAccounts}
                        onSend={handleSend} onClearQuote={clearQuote} />}
                <footer>
                    <span id="ai-status" role="status">{session.status}</span>
                    {session.running && <button type="button" id="ai-stop" onClick={session.stopTurn}>{t('chatPanel.stop')}</button>}
                </footer>
            </div>
        </aside>
    );
});
