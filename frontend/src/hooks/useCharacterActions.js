// Event handlers tying character selection, portrait drawing, style, sound, and voice playback to the chat session.
import { useCallback } from 'react';
import { t } from '../i18n/index.js';
import { accountForChat, hasArt } from './characterFaces.js';

export function useCharacterActions({ charactersRef, voiceRef, sessionRef, pinnedBookRef, setPinnedBook, setConfirmActiveDelete, focusComposer }) {
    const targetBookOf = () => pinnedBookRef.current || sessionRef.current.chat?.book || sessionRef.current.currentBook;

    const handleSelectCharacter = useCallback(key => {
        if ((charactersRef.current.selectedKey || null) === (key || null)) return;
        voiceRef.current?.stop();
        setConfirmActiveDelete(false);
        sessionRef.current.beginNew();
        if (!key) { setPinnedBook(null); charactersRef.current?.clearSelection(); return; }
        const picked = charactersRef.current.characters.find(item => item.key === key);
        if (!picked) return;
        const targetBook = targetBookOf();
        setPinnedBook(targetBook);
        charactersRef.current.selectByKey(picked.key, picked.name);
        const acct = accountForChat(sessionRef.current.accounts, sessionRef.current.options);
        if (targetBook && !charactersRef.current.shownStyleFor(picked, acct) && acct.provider) {
            void charactersRef.current.drawPortrait(picked, { bookId: targetBook, account: acct });
        }
        focusComposer();
    }, [focusComposer, setPinnedBook, setConfirmActiveDelete]);

    const handleToggleSpeak = useCallback((text, messageId) => {
        if (voiceRef.current.speakingKey === messageId) voiceRef.current.stop();
        else void voiceRef.current.speak(text, messageId, charactersRef.current?.selected);
    }, []);

    const handleChangeVoice = useCallback(async nextVoice => {
        const char = charactersRef.current?.selected;
        const targetBook = targetBookOf();
        if (!char || !targetBook) return;
        const saved = await charactersRef.current.saveVoice(char, nextVoice, targetBook);
        if (saved) void voiceRef.current.speak(t('characterChat.greeting', { name: char.name }), 'preview', { ...char, voice: nextVoice });
    }, []);

    const handleChangeStyle = useCallback(nextStyle => {
        charactersRef.current.setStyle(nextStyle);
        const char = charactersRef.current?.selected;
        const targetBook = targetBookOf();
        const acct = accountForChat(sessionRef.current.accounts, sessionRef.current.options);
        if (char && targetBook && !hasArt(char, nextStyle) && acct.provider) {
            void charactersRef.current.drawPortrait(char, { bookId: targetBook, account: acct, style: nextStyle });
        }
    }, []);

    const handleDrawPortrait = useCallback(() => {
        const char = charactersRef.current?.selected;
        const targetBook = targetBookOf();
        if (!char || !targetBook) return;
        void charactersRef.current.drawPortrait(char, { bookId: targetBook, account: accountForChat(sessionRef.current.accounts, sessionRef.current.options) });
    }, []);

    const handleToggleSound = useCallback(() => {
        const next = !charactersRef.current.soundOn;
        charactersRef.current.setSoundOn(next);
        if (!next) voiceRef.current?.stop();
    }, []);

    return { handleSelectCharacter, handleToggleSpeak, handleChangeVoice, handleChangeStyle, handleDrawPortrait, handleToggleSound };
}
