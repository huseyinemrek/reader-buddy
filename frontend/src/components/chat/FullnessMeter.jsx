// How full a chat is for the chosen model, and the button that sums up its first part.
import { useEffect, useRef } from 'react';
import { locale, t } from '../../i18n/index.js';

export function FullnessMeter({ tokens, window: room, disabled, onShorten }) {
    const ref = useRef(null), share = Math.min(1, tokens / room);
    const count = value => new Intl.NumberFormat(locale()).format(value);
    const percent = new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: share < .1 ? 1 : 0 }).format(share);
    useEffect(() => {
        const close = event => { if (ref.current && !ref.current.contains(event.target)) ref.current.open = false; };
        document.addEventListener('pointerdown', close);
        return () => document.removeEventListener('pointerdown', close);
    }, []);
    return (
        <details ref={ref} className="ai-fullness" onKeyDown={event => { if (event.key === 'Escape' && ref.current.open) { event.stopPropagation(); ref.current.open = false; ref.current.firstChild.focus(); } }}>
            <summary aria-label={t('chatPanel.fullnessOf', { percent })} title={t('chatPanel.fullnessOf', { percent })}>
                <meter min={0} max={1} value={share} aria-hidden="true" />{percent}
            </summary>
            <div>
                <strong>{t('chatPanel.fullness')}</strong>
                <span>{t('chatPanel.fullnessTokens', { used: count(tokens), room: count(room), percent })}</span>
                <p>{t('chatPanel.fullnessNote')}</p>
                <button type="button" disabled={disabled} onClick={() => { ref.current.open = false; onShorten(); }}>{t('chatPanel.shorten')}</button>
            </div>
        </details>
    );
}
