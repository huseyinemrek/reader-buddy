// Chat state, account/model defaults, history CRUD, undo, and isolated streaming store for zero full-log re-renders.
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import {
    deleteChat, fetchAccounts, fetchChat, fetchChats, fetchFullness, fetchLibraryBooks,
    followChatTurn, shortenChat, stopChatTurn, streamChatTurn, undoChatTurn, useAccountNumber
} from '../services/ai.js';
import { toast } from '../../../reader-core/ui.js';
import { consumeTurnStream, createStreamStore, DEFAULT_CHAT_OPTIONS, normalizeChatOptions, pickValidModel } from './chatStream.js';

export function useChatSession({ where, onChanged, onChatLoaded, onAnswerComplete }) {
    const [accounts, setAccounts] = useState([]);
    const [chats, setChats] = useState([]);
    const [books, setBooks] = useState([]);
    const [options, setOptions] = useState(DEFAULT_CHAT_OPTIONS);
    const [chat, setChat] = useState(null);
    const [messages, setMessages] = useState([]);
    const [view, setView] = useState('chat');
    const [running, setRunning] = useState(false);
    const [status, setStatus] = useState('');
    const [fullness, setFullness] = useState(null);
    const [currentBook, setCurrentBook] = useState(null);
    const [locationLabel, setLocationLabel] = useState('');
    const [passage, setPassage] = useState('');
    const [editedPassage, setEditedPassage] = useState(false);
    const [quote, setQuote] = useState('');

    const streamStoreRef = useRef(null);
    if (!streamStoreRef.current) streamStoreRef.current = createStreamStore();
    const followingRef = useRef(null);
    const streamAbortRef = useRef(null);
    const mountedRef = useRef(true);
    const loadedRef = useRef(false);
    const booksCountRef = useRef(0);
    const currentBookRef = useRef(null);
    const editedPassageRef = useRef(false);
    const optionsRef = useRef(options);
    const accountsRef = useRef(accounts);
    const chatRef = useRef(chat);
    const runningRef = useRef(running);
    const callbacksRef = useRef({ where, onChanged, onChatLoaded, onAnswerComplete });
    booksCountRef.current = books.length;
    currentBookRef.current = currentBook;
    editedPassageRef.current = editedPassage;
    optionsRef.current = options;
    accountsRef.current = accounts;
    chatRef.current = chat;
    runningRef.current = running;
    callbacksRef.current = { where, onChanged, onChatLoaded, onAnswerComplete };

    const abortStream = useCallback(() => {
        followingRef.current = null;
        streamAbortRef.current?.abort();
        streamAbortRef.current = null;
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; abortStream(); };
    }, [abortStream]);

    const refreshContext = useCallback((force = false) => {
        const { book = null, view: readerView = {} } = callbacksRef.current.where?.() || {};
        const bookChanged = (book || null) !== currentBookRef.current;
        currentBookRef.current = book || null;
        setCurrentBook(book || null);
        setLocationLabel(book ? (readerView.where || t('chatPanel.bookFallback')) : t('nav.library'));
        if (force || bookChanged || !editedPassageRef.current) {
            editedPassageRef.current = false;
            setEditedPassage(false);
            setPassage(readerView.selected || readerView.text || '');
        }
        return { book, view: readerView };
    }, []);

    const loadBooks = useCallback(async scopeValue => {
        if (scopeValue !== 'chosen' || booksCountRef.current) return;
        const data = await fetchLibraryBooks().catch(() => ({ books: [] }));
        if (mountedRef.current) setBooks(Array.isArray(data.books) ? data.books : []);
    }, []);

    const loadAccountsAndChats = useCallback(async ({ preferTab } = {}) => {
        const [{ accounts: nextAccounts = [], chosen = {} }, nextChats] = await Promise.all([
            fetchAccounts(),
            fetchChats().catch(() => [])
        ]);
        if (!mountedRef.current) return null;
        setAccounts(nextAccounts);
        setChats(Array.isArray(nextChats) ? nextChats : []);
        const current = optionsRef.current;
        const picked = pickValidModel(nextAccounts, current.provider ? current : chosen);
        if (!loadedRef.current) {
            loadedRef.current = true;
            setOptions(prev => normalizeChatOptions(prev, { ...chosen, ...picked }));
            if (chosen.scope === 'chosen') void loadBooks('chosen');
        } else {
            setOptions(prev => ({ ...prev, ...picked }));
        }
        const hasLinked = nextAccounts.some(account => account.linked);
        if (!hasLinked) setView('accounts');
        else if (preferTab) setView(preferTab);
        return { accounts: nextAccounts, linked: hasLinked, picked };
    }, [loadBooks]);

    const loadChats = useCallback(async () => {
        try {
            const list = await fetchChats();
            if (mountedRef.current && Array.isArray(list)) setChats(list);
        } catch { /* Keep previous list. */ }
    }, []);

    const updateOptions = useCallback(patch => {
        setOptions(prev => (typeof patch === 'function' ? patch(prev) : normalizeChatOptions(prev, patch)));
    }, []);

    const followTurn = useCallback(async (streamFactory, { liveCharacter = false } = {}) => {
        abortStream();
        const token = {};
        const controller = new AbortController();
        followingRef.current = token;
        streamAbortRef.current = controller;
        const store = streamStoreRef.current;
        const providerName = accountsRef.current.find(account => account.id === optionsRef.current.provider)?.name || '';
        setRunning(true);
        setStatus(t('chatPanel.answering', { name: providerName }));

        const result = await consumeTurnStream({
            streamFactory,
            signal: controller.signal,
            isCurrent: () => followingRef.current === token && mountedRef.current,
            store,
            onChat: nextChat => {
                chatRef.current = nextChat;
                setChat(nextChat);
                setChats(prev => {
                    const existing = prev.find(item => item.id === nextChat.id);
                    return [{ ...existing, ...nextChat }, ...prev.filter(item => item.id !== nextChat.id)];
                });
            },
            onStatus: setStatus,
            onMessage: finished => setMessages(prev => (
                prev.some(item => item.id === finished.id)
                    ? prev.map(item => (item.id === finished.id ? finished : item))
                    : [...prev, finished]
            ))
        });

        if (streamAbortRef.current === controller) streamAbortRef.current = null;
        if (result.aborted) return { ok: true, begun: result.begun };
        store.update({ active: false, text: '', activity: '' });
        if (!result.failed) store.reset();
        setRunning(false);
        if (result.changed) callbacksRef.current.onChanged?.();
        if (result.finishedMessage && liveCharacter) callbacksRef.current.onAnswerComplete?.(result.finishedMessage);
        void loadChats();
        return { ok: result.begun && !result.failed, begun: result.begun };
    }, [abortStream, loadChats]);

    // How full the chat is for the chosen model: asked again after every answer, and when another model is chosen.
    const chatId = chat?.id, { provider, model } = options;
    useEffect(() => {
        if (running) return undefined;
        let wanted = true;
        if (!chatId || !provider || !model) setFullness(null);
        else fetchFullness(chatId, { provider, model }).then(answer => { if (wanted) setFullness(answer.fullness); }, () => { if (wanted) setFullness(null); });
        return () => { wanted = false; };
    }, [chatId, provider, model, running]);

    const shorten = useCallback(async () => {
        const id = chatRef.current?.id;
        if (!id || runningRef.current) return;
        setRunning(true);
        setStatus(t('server.model.shortening'));
        try { await shortenChat(id); if (mountedRef.current) setStatus(t('chatPanel.shortened')); }
        catch (error) { toast(error.message); if (mountedRef.current) setStatus(''); }
        if (mountedRef.current) setRunning(false);
    }, []);

    const beginNew = useCallback(() => {
        abortStream();
        streamStoreRef.current.reset();
        chatRef.current = null;
        setChat(null);
        setMessages([]);
        setRunning(false);
        setStatus('');
    }, [abortStream]);

    const openChat = useCallback(async id => {
        if (runningRef.current) return null;
        try {
            const loaded = await fetchChat(id);
            if (!mountedRef.current) return null;
            abortStream();
            streamStoreRef.current.reset();
            chatRef.current = loaded;
            setChat(loaded);
            setMessages(Array.isArray(loaded.messages) ? loaded.messages : []);
            const nextOptions = normalizeChatOptions(
                optionsRef.current,
                { ...loaded.options, ...pickValidModel(accountsRef.current, loaded.options || optionsRef.current) }
            );
            setOptions(nextOptions);
            if (nextOptions.scope === 'chosen') void loadBooks('chosen');
            setStatus('');
            callbacksRef.current.onChatLoaded?.(loaded);
            if (loaded.running) await followTurn(signal => followChatTurn(id, { signal }));
            return loaded;
        } catch (error) {
            toast(error.message);
            return null;
        }
    }, [abortStream, followTurn, loadBooks]);

    const removeChat = useCallback(async id => {
        try {
            await deleteChat(id);
            setChats(prev => prev.filter(item => item.id !== id));
            if (chatRef.current?.id === id) beginNew();
            setStatus(t('chatPanel.chatDeleted'));
            return true;
        } catch (error) {
            toast(error.message);
            return false;
        }
    }, [beginNew]);

    const stopTurn = useCallback(() => {
        if (!chatRef.current?.id) return;
        setStatus(t('chatPanel.stopping'));
        stopChatTurn(chatRef.current.id).catch(error => toast(error.message));
    }, []);

    const undoTurn = useCallback(async messageId => {
        try {
            await undoChatTurn(messageId);
            setMessages(prev => prev.map(item => (item.id === messageId ? { ...item, changed: false } : item)));
            callbacksRef.current.onChanged?.();
            toast(t('chatPanel.undone'));
        } catch (error) {
            toast(error.message);
        }
    }, []);

    const switchAccount = useCallback(async (providerId, number) => {
        try {
            await useAccountNumber(providerId, number);
            toast(t('chatPanel.switchedAsk', { n: number }));
            const next = await fetchAccounts();
            if (mountedRef.current) setAccounts(next.accounts || []);
            return true;
        } catch (error) {
            toast(error.message);
            return false;
        }
    }, []);

    const sendQuestion = useCallback(async (rawQuestion, { bookOverride = null, characterKey = null } = {}) => {
        const question = rawQuestion.trim();
        if (!question || runningRef.current || !optionsRef.current.provider || !optionsRef.current.model) return false;
        const { book: readerBook = null, view: readerView = {} } = callbacksRef.current.where?.() || {};
        const targetBook = bookOverride || chatRef.current?.book || readerBook;
        const selectedText = quote || (editedPassageRef.current ? passage.trim() : readerView.selected);
        const tempId = `pending-${Date.now()}`;
        const outgoingOptions = { ...optionsRef.current };
        if (characterKey) { outgoingOptions.character = characterKey; outgoingOptions.spoilers = false; }
        else delete outgoingOptions.character;

        setMessages(prev => [...prev, { id: tempId, role: 'user', text: question }]);
        setQuote('');
        const { ok, begun } = await followTurn(
            signal => streamChatTurn({
                chat: chatRef.current?.id, question, book: targetBook,
                view: { ...readerView, selected: selectedText }, options: outgoingOptions
            }, { signal }),
            { liveCharacter: Boolean(characterKey) }
        );
        if (!begun && mountedRef.current) setMessages(prev => prev.filter(item => item.id !== tempId));
        return ok;
    }, [quote, passage, followTurn]);

    return {
        accounts, chats, books, options, updateOptions, chat, messages,
        streamStore: streamStoreRef.current, view, setView, running, status, setStatus,
        currentBook, locationLabel, passage, setPassage, setEditedPassage, quote, setQuote,
        refreshContext, loadAccountsAndChats, loadBooks, beginNew, openChat, removeChat,
        stopTurn, undoTurn, switchAccount, sendQuestion, fullness, shorten
    };
}
