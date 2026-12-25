// Question input box with active quote preview chip, Enter-to-send, and privacy notice.
import { memo } from 'react';
import { FullnessMeter } from './FullnessMeter.jsx';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { Icon } from '../layout/Icon.jsx';

export const ChatComposer = memo(function ChatComposer({
    inputRef,
    value,
    onChange,
    quote,
    onClearQuote,
    onSubmit,
    disabled,
    canSend,
    characterMode,
    fullness,
    onShorten
}) {
    useLocale();
    const preview = quote.length > 160 ? `${quote.slice(0, 160)}…` : quote;

    return (
        <form id="ai-form" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
            {quote && (
                <div className="asked">
                    <span>{preview}</span>
                    <button
                        type="button"
                        className="ai-quote-clear"
                        aria-label={t('chatPanel.clearQuote')}
                        title={t('chatPanel.clearQuote')}
                        onClick={onClearQuote}
                    >
                        <Icon name="close" />
                    </button>
                </div>
            )}
            <textarea
                ref={inputRef}
                id="ai-question"
                rows={2}
                maxLength={20000}
                value={value}
                aria-label={t('chat.question')}
                placeholder={t(characterMode ? 'characterChat.placeholder' : 'chat.questionPlaceholder')}
                onChange={event => onChange(event.target.value)}
                onKeyDown={event => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        onSubmit();
                    }
                }}
            />
            <div className="ai-row">
                <small id="ai-sharing">{t('chatPanel.sharing')}</small>
                {fullness && <FullnessMeter {...fullness} disabled={disabled} onShorten={onShorten} />}
                <button type="submit" id="ai-send" disabled={disabled || !canSend}>
                    {t('chat.send')}
                </button>
            </div>
        </form>
    );
});
