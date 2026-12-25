// Manages resizable chat drawer width (persisted per device), fullscreen toggle, and --chat-width layout sync.
import { useCallback, useEffect, useRef, useState } from 'react';
import { kept } from '../services/api.js';

const DEFAULT_CHAT_WIDTH = 440;
const MIN_CHAT_WIDTH = 360;
const KEY_STEP = 24;
const KEY_BIG_STEP = 64;

const clampWidth = (value, viewport = globalThis.innerWidth || 1280) => {
    const max = Math.max(MIN_CHAT_WIDTH, viewport - 40);
    return Math.round(Math.min(max, Math.max(MIN_CHAT_WIDTH, value)));
};

export function useChatDrawerSize({ opened, drawerRef }) {
    const [width, setWidth] = useState(() => {
        const saved = Number(kept.get('chat.width', DEFAULT_CHAT_WIDTH));
        return Number.isFinite(saved) && saved >= MIN_CHAT_WIDTH ? clampWidth(saved) : DEFAULT_CHAT_WIDTH;
    });
    const [viewportWidth, setViewportWidth] = useState(() => globalThis.innerWidth || 1280);
    const [fullscreen, setFullscreen] = useState(false);
    const dragRef = useRef(null);

    const applyCssWidth = useCallback((nextWidth, isFull = fullscreen) => {
        const root = document.documentElement;
        if (!opened || isFull) root.style.removeProperty('--chat-width');
        else root.style.setProperty('--chat-width', `${nextWidth}px`);
    }, [opened, fullscreen]);

    useEffect(() => {
        applyCssWidth(width, fullscreen);
        document.body.classList.toggle('chat-fullscreen', opened && fullscreen);
        return () => {
            document.documentElement.style.removeProperty('--chat-width');
            document.body.classList.remove('chat-fullscreen');
        };
    }, [opened, width, fullscreen, applyCssWidth]);

    useEffect(() => {
        const onResize = () => {
            const nextViewport = globalThis.innerWidth || 1280;
            setViewportWidth(nextViewport);
            setWidth(prev => {
                const next = clampWidth(prev, nextViewport);
                return next === prev ? prev : next;
            });
        };
        addEventListener('resize', onResize);
        return () => removeEventListener('resize', onResize);
    }, []);

    const commitWidth = useCallback(next => {
        const clamped = clampWidth(next);
        setWidth(clamped);
        kept.set('chat.width', clamped);
    }, []);

    const toggleFullscreen = useCallback(() => {
        setFullscreen(prev => !prev);
    }, []);

    useEffect(() => () => {
        dragRef.current?.cleanup?.();
    }, []);

    const onHandlePointerDown = useCallback(event => {
        if (fullscreen || event.button !== 0 || !drawerRef.current) return;
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture?.(event.pointerId);
        const startX = event.clientX;
        const startWidth = drawerRef.current.getBoundingClientRect().width;
        drawerRef.current.classList.add('is-resizing');

        const cleanup = () => {
            drawerRef.current?.classList.remove('is-resizing');
            if (drawerRef.current) drawerRef.current.style.width = '';
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onEnd);
            handle.removeEventListener('pointercancel', onEnd);
        };
        const onMove = moveEvent => {
            const drag = dragRef.current;
            if (!drag || moveEvent.pointerId !== drag.pointerId) return;
            const next = clampWidth(drag.startWidth + (drag.startX - moveEvent.clientX));
            drag.lastWidth = next;
            if (drawerRef.current) drawerRef.current.style.width = `${next}px`;
            document.documentElement.style.setProperty('--chat-width', `${next}px`);
        };
        const onEnd = endEvent => {
            const drag = dragRef.current;
            if (!drag || (endEvent.pointerId != null && endEvent.pointerId !== drag.pointerId)) return;
            dragRef.current = null;
            cleanup();
            commitWidth(drag.lastWidth);
        };
        dragRef.current = { startX, startWidth, lastWidth: startWidth, pointerId: event.pointerId, cleanup };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onEnd);
        handle.addEventListener('pointercancel', onEnd);
    }, [fullscreen, drawerRef, commitWidth]);

    const onHandleKeyDown = useCallback(event => {
        if (fullscreen) return;
        const step = event.shiftKey ? KEY_BIG_STEP : KEY_STEP;
        if (event.key === 'ArrowLeft') commitWidth(width + step);
        else if (event.key === 'ArrowRight') commitWidth(width - step);
        else if (event.key === 'Home') commitWidth(MIN_CHAT_WIDTH);
        else if (event.key === 'End') commitWidth(globalThis.innerWidth - 40);
        else return;
        event.preventDefault();
    }, [fullscreen, width, commitWidth]);

    return {
        width,
        minWidth: MIN_CHAT_WIDTH,
        maxWidth: Math.max(MIN_CHAT_WIDTH, viewportWidth - 40),
        fullscreen,
        setFullscreen,
        toggleFullscreen,
        onHandlePointerDown,
        onHandleKeyDown
    };
}
