// Character speech synthesis playback queue via /api/speech with Web Audio loudness metering.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getLanguage, onLanguage, t } from '../i18n/index.js';
import { soundOf } from '../../../reader-core/voice.js';
import { fetchSpeechVoices } from '../services/ai.js';
import { isNativeFor, resolveVoice, speaksLanguage, speechPieces, spokenText } from './characterVoice.js';
import { useLocale } from './useLocale.js';

const decodeBase64 = base64 => Uint8Array.from(atob(base64), ch => ch.charCodeAt(0)).buffer;

export function useCharacterVoice({ onError = () => {}, onBeforeSpeak = () => {} } = {}) {
    const { language } = useLocale();
    const [voices, setVoices] = useState([]);
    const [speakingKey, setSpeakingKey] = useState(null);
    const voicesRef = useRef(null);
    const loadingRef = useRef(null);
    const audioRef = useRef(null);
    const runRef = useRef(null);
    const onErrorRef = useRef(onError);
    const onBeforeSpeakRef = useRef(onBeforeSpeak);
    onErrorRef.current = onError;
    onBeforeSpeakRef.current = onBeforeSpeak;

    const unlock = useCallback(() => {
        const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!audioRef.current) {
            const context = new AudioCtx();
            const analyser = context.createAnalyser();
            analyser.fftSize = 512;
            analyser.connect(context.destination);
            if (navigator.audioSession) navigator.audioSession.type = 'playback';
            audioRef.current = { context, analyser, samples: new Float32Array(512) };
        }
        void audioRef.current.context.resume().catch(() => {});
        return audioRef.current;
    }, []);

    const getLoudness = useCallback(() => {
        const current = audioRef.current;
        if (!current) return 0;
        current.analyser.getFloatTimeDomainData(current.samples);
        let sum = 0;
        for (const value of current.samples) sum += value * value;
        return Math.sqrt(sum / current.samples.length);
    }, []);

    const isSpeaking = useCallback(() => Boolean(runRef.current?.source), []);

    const stop = useCallback(() => {
        const active = runRef.current;
        if (!active) return;
        runRef.current = null;
        active.controller.abort();
        try { active.source?.stop(); } catch { /* Already ended or never started. */ }
        setSpeakingKey(null);
    }, []);

    const loadVoices = useCallback(async () => {
        if (voicesRef.current) return voicesRef.current;
        if (!loadingRef.current) {
            loadingRef.current = fetchSpeechVoices()
                .then(list => {
                    voicesRef.current = Array.isArray(list) ? list : [];
                    setVoices(voicesRef.current);
                    return voicesRef.current;
                })
                .catch(() => {
                    loadingRef.current = null;
                    return [];
                });
        }
        return loadingRef.current;
    }, []);

    const offeredVoices = useMemo(() => (
        voices
            .filter(voice => speaksLanguage(voice.name, language))
            .sort((a, b) => Number(isNativeFor(b.name, language)) - Number(isNativeFor(a.name, language)))
    ), [voices, language]);

    const speak = useCallback(async (text, messageKey, character) => {
        stop();
        const lang = getLanguage();
        const pieces = speechPieces(spokenText(text), lang);
        if (!pieces.length) return;
        const audio = unlock();
        if (!audio) return;
        onBeforeSpeakRef.current();

        const run = { controller: new AbortController(), source: null };
        runRef.current = run;
        const { signal } = run.controller;
        const voice = resolveVoice(character, lang, voicesRef.current || []);
        setSpeakingKey(messageKey);

        const requestPiece = async piece => {
            const answer = await soundOf(piece, voice, signal);
            signal.throwIfAborted();
            if (!answer?.audio) return null;
            return audio.context.decodeAudioData(decodeBase64(answer.audio));
        };

        try {
            let pending = requestPiece(pieces[0]);
            for (let i = 0; i < pieces.length; i += 1) {
                const buffer = await pending;
                if (signal.aborted) return;
                pending = i + 1 < pieces.length ? requestPiece(pieces[i + 1]) : null;
                pending?.catch(() => {});
                if (buffer) {
                    await new Promise(resolve => {
                        const source = audio.context.createBufferSource();
                        run.source = source;
                        source.buffer = buffer;
                        source.connect(audio.analyser);
                        source.onended = resolve;
                        source.start();
                    });
                }
                if (signal.aborted) return;
                run.source = null;
            }
        } catch (error) {
            if (!signal.aborted) onErrorRef.current(t('characterChat.voiceFailed', { error: error.message }));
        } finally {
            if (runRef.current === run) stop();
        }
    }, [stop, unlock]);

    useEffect(() => onLanguage(() => stop()), [stop]);
    useEffect(() => () => {
        stop();
        audioRef.current?.context.close().catch(() => {});
        audioRef.current = null;
    }, [stop]);

    return { voices, offeredVoices, loadVoices, speakingKey, isSpeaking, getLoudness, unlock, speak, stop };
}
