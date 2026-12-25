// Animated three-frame character portrait stage (idle/talk/blink) with style toggle, draw action, and voice picker.
import { memo, useEffect, useRef } from 'react';
import { getLanguage, t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { canUseStyle, initialOf, PORTRAIT_FRAMES as FRAMES } from '../../hooks/characterFaces.js';
import { createMouth, labelOfVoice, resolveVoice } from '../../hooks/characterVoice.js';

export const CharacterStage = memo(function CharacterStage({
    character,
    drawable,
    visible,
    account,
    activeStyle,
    shownStyleFor,
    isDrawing,
    stageNote,
    faceCacheRef,
    faceTick,
    ensureFaces,
    isSpeaking,
    getLoudness,
    offeredVoices,
    onChangeStyle,
    onDraw,
    onChangeVoice
}) {
    useLocale();
    const faceRef = useRef(null);
    const frameRefs = useRef({});
    const isSpeakingRef = useRef(isSpeaking);
    const getLoudnessRef = useRef(getLoudness);
    isSpeakingRef.current = isSpeaking;
    getLoudnessRef.current = getLoudness;

    const drawnStyle = shownStyleFor(character, account);
    const version = drawnStyle ? character.art?.[drawnStyle] : null;
    const cacheKey = character.id && drawnStyle ? `${character.id}:${drawnStyle}` : '';
    const cachedEntry = cacheKey ? faceCacheRef.current.get(cacheKey) : null;
    const urls = cachedEntry && cachedEntry.version === version ? cachedEntry.urls || null : null;

    useEffect(() => {
        if (character.id && drawnStyle && !urls) void ensureFaces(character, drawnStyle);
    }, [character, drawnStyle, urls, ensureFaces, faceTick]);

    useEffect(() => {
        const face = faceRef.current;
        if (!visible || !urls || !face) {
            if (face) face.style.transform = '';
            return undefined;
        }
        const calm = matchMedia('(prefers-reduced-motion: reduce)');
        const mouth = createMouth();
        let blinkUntil = 0;
        let nextBlink = 0;
        let rafId = 0;

        const tick = now => {
            rafId = requestAnimationFrame(tick);
            const talking = isSpeakingRef.current();
            const open = mouth.step(now, talking ? getLoudnessRef.current() : 0, talking);
            if (now > nextBlink) {
                if (nextBlink) blinkUntil = now + 130;
                nextBlink = now + 2400 + Math.random() * 2600;
            }
            const shown = open ? 'talk' : now < blinkUntil ? 'blink' : 'idle';
            for (const name of FRAMES) {
                frameRefs.current[name]?.classList.toggle('on', name === shown);
            }
            if (calm.matches) {
                face.style.transform = '';
                return;
            }
            const lift = talking ? Math.sin(now / 280) * 1.8 - mouth.level * 10 : Math.sin(now / 1500);
            const turn = talking ? Math.sin(now / 560) * 1.1 : Math.sin(now / 2600) * 0.3;
            face.style.transform = `translateY(${lift.toFixed(2)}px) rotate(${turn.toFixed(2)}deg)`;
        };

        rafId = requestAnimationFrame(tick);
        return () => {
            cancelAnimationFrame(rafId);
            face.style.transform = '';
        };
    }, [visible, urls]);

    const currentVoice = resolveVoice(character, getLanguage(), offeredVoices);
    const showVoices = drawable && offeredVoices.length > 0;
    const drawLabel = t(drawnStyle ? 'characterChat.redraw' : 'characterChat.draw');

    return (
        <div id="ai-stage" className={isDrawing ? 'drawing' : undefined}>
            <div ref={faceRef} id="ai-face">
                {urls ? (
                    FRAMES.map(name => (
                        <img
                            key={name}
                            ref={el => { frameRefs.current[name] = el; }}
                            src={urls[name]}
                            alt=""
                            className={name === 'idle' ? 'on' : undefined}
                        />
                    ))
                ) : (
                    <span className="ai-face-letter">{initialOf(character.name)}</span>
                )}
            </div>

            {stageNote && <span id="ai-stage-note" role="status">{stageNote}</span>}

            <div className="ai-stage-tools">
                <div id="ai-style" className="ai-segment" role="group" aria-label={t('chat.characterStyleAria')}>
                    {['svg', 'image'].map(option => {
                        const possible = canUseStyle(option, character, account);
                        const active = (drawnStyle || activeStyle) === option;
                        return (
                            <button
                                key={option}
                                type="button"
                                data-style={option}
                                aria-pressed={String(active)}
                                disabled={!possible}
                                title={possible ? undefined : t('characterChat.noImages')}
                                onClick={() => onChangeStyle(option)}
                            >
                                {t(option === 'svg' ? 'chat.characterStyleSvg' : 'chat.characterStyleImage')}
                            </button>
                        );
                    })}
                </div>

                {drawable && !isDrawing && (
                    <button type="button" id="ai-redraw" onClick={onDraw}>
                        {drawLabel}
                    </button>
                )}

                {showVoices && (
                    <select
                        id="ai-voice"
                        aria-label={t('chat.characterVoiceAria')}
                        value={offeredVoices.some(voice => voice.name === currentVoice) ? currentVoice : offeredVoices[0].name}
                        onChange={event => onChangeVoice(event.target.value)}
                    >
                        {offeredVoices.map(voice => (
                            <option key={voice.name} value={voice.name}>
                                {labelOfVoice(voice)}
                            </option>
                        ))}
                    </select>
                )}
            </div>
        </div>
    );
});
