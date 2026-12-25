// Live call log turn viewer and follow-up question form for /calls.
import { useState } from 'react';
import { locale, t } from '../../i18n/index.js';
import { answerLines, formatClock, formatNum } from './callsFormat.js';

const SHORT = 600;

export function CallTurnItem({ turn, modelName }) {
    const [whole, setWhole] = useState(false);
    const answer = turn.role === 'assistant';
    const long = !answer && turn.text.length > SHORT * 1.5;
    const text = long && !whole ? `${turn.text.slice(0, SHORT).trimEnd()}…` : turn.text;
    const lines = answer ? answerLines(text) : [{ depth: 0, text }];

    return (
        <article className="call-turn" data-role={turn.role}>
            <time>{turn.at ? formatClock(turn.at, locale(), true) : ''}</time>
            <div className="call-said">
                <span className="call-who">
                    {answer ? modelName : turn.role === 'tool' ? turn.tool : t(turn.role === 'summary' ? 'calls.summary' : 'calls.question')}
                </span>
                <div className="call-thinking">{(turn.thinking || '').trim()}</div>
                <div className="call-text">
                    {lines.map((line, i) => (
                        <div
                            key={i}
                            className={line.item ? 'call-line is-item' : 'call-line'}
                            style={{ '--depth': line.depth }}
                        >
                            {line.key !== undefined && <><span className="call-key">{line.key}</span>{' '}</>}
                            {line.text}
                        </div>
                    ))}
                </div>
                {long && (
                    <button type="button" className="call-more" onClick={() => setWhole(prev => !prev)}>
                        {whole ? t('calls.showLess') : t('calls.showAll', { count: formatNum(turn.text.length, locale()) })}
                    </button>
                )}
                <div className="call-tools">
                    {(turn.tools || []).map(({ name, input }, idx) => (
                        <div key={idx} className="call-line">
                            <span className="call-key">{name}</span>
                            {` ${Object.entries(input || {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ')}`}
                        </div>
                    ))}
                    {turn.failed && (
                        <div className="is-failed">{turn.failed === true ? t('calls.failed') : turn.failed}</div>
                    )}
                </div>
            </div>
        </article>
    );
}
