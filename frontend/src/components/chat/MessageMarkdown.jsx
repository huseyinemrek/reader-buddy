// Pure React Markdown and KaTeX MathML renderer (never uses dangerouslySetInnerHTML).
import { createElement, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { toast } from '../../../../reader-core/ui.js';
import { Icon } from '../layout/Icon.jsx';

const MATH_TAGS = new Set([
    'math', 'semantics', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mspace', 'mtext',
    'msup', 'msub', 'msubsup', 'mfrac', 'msqrt', 'mroot', 'mover', 'munder',
    'munderover', 'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded', 'menclose',
    'annotation', 'span'
]);
const MATH_ATTRS = new Map([
    ['display', 'display'], ['encoding', 'encoding'], ['mathvariant', 'mathvariant'],
    ['stretchy', 'stretchy'], ['fence', 'fence'], ['separator', 'separator'],
    ['lspace', 'lspace'], ['rspace', 'rspace'], ['columnalign', 'columnalign'],
    ['rowalign', 'rowalign'], ['linethickness', 'linethickness'], ['scriptlevel', 'scriptlevel'],
    ['class', 'className'], ['aria-hidden', 'aria-hidden']
]);

function domNodeToReact(node, key) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return null;
    const tag = node.localName;
    if (!MATH_TAGS.has(tag)) return null;
    const props = { key };
    for (const attr of node.attributes) {
        const mapped = MATH_ATTRS.get(attr.name);
        if (mapped) props[mapped] = attr.value;
    }
    const children = [];
    for (let i = 0; i < node.childNodes.length; i += 1) {
        const converted = domNodeToReact(node.childNodes[i], i);
        if (converted !== null) children.push(converted);
    }
    return createElement(tag, props, ...children);
}

function MathFormula({ latex, display = false }) {
    const element = useMemo(() => {
        if (typeof DOMParser === 'undefined') return null;
        try {
            const raw = katex.renderToString(latex, { output: 'mathml', displayMode: display, throwOnError: true, trust: false });
            const doc = new DOMParser().parseFromString(raw, 'text/html');
            const root = doc.querySelector('.katex-mathml, math');
            return root ? domNodeToReact(root, 'math') : null;
        } catch {
            return null;
        }
    }, [latex, display]);

    if (!element) return display ? <p className="ai-math-raw">{`$$${latex}$$`}</p> : <span>{`$${latex}$`}</span>;
    return display ? <div className="ai-math-block">{element}</div> : <span className="ai-math-inline">{element}</span>;
}

export function CopyButton({ text, labelKey = 'chatPanel.copyMessage', className = 'ai-msg-copy', showLabel = false }) {
    useLocale();
    const [copied, setCopied] = useState(false);
    const timerRef = useRef(0);
    useEffect(() => () => clearTimeout(timerRef.current), []);

    const label = t(copied ? 'chatPanel.copied' : labelKey);
    const handleClick = async () => {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => setCopied(false), 1800);
        } catch {
            toast(t('chatPanel.copyFailed'));
        }
    };

    return (
        <button type="button" className={className} aria-label={label} title={label} onClick={handleClick}>
            <Icon name={copied ? 'check' : 'copy'} />
            {showLabel && <span>{label}</span>}
        </button>
    );
}

const INLINE = /(`+)([\s\S]+?)\1|\$\$([^$\n]+?)\$\$|(?<![\\\w$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\w$])|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|(?<![\p{L}\d*])\*([^*\n]+?)\*(?![\p{L}\d*])|(?<![\p{L}\d_])_([^_\n]+?)_(?![\p{L}\d_])|\[\[([^\]\n|]+)\|([^\]\n]+)\]\]|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\[((?:B\d+:|S)\d+)\]|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"])/gu;

const looksLikeCurrency = value => /^\d[\d.,]*\s+\p{L}/u.test(value);

function renderInline(text, renderCite, keyPrefix) {
    const parts = [];
    let from = 0;
    let index = 0;
    for (const match of text.matchAll(INLINE)) {
        const [
            whole, , code, blockMath, inlineMath, bold, strong,
            italic, slanted, wikiId, wikiLabel, linkName, linkUrl, citeId, bareUrl
        ] = match;
        if (match.index > from) parts.push(text.slice(from, match.index));
        const key = `${keyPrefix}-${index++}`;
        if (code) parts.push(<code key={key}>{code.trim()}</code>);
        else if (blockMath) parts.push(<MathFormula key={key} latex={blockMath.trim()} display />);
        else if (inlineMath) {
            parts.push(looksLikeCurrency(inlineMath)
                ? whole
                : <MathFormula key={key} latex={inlineMath.trim()} />);
        } else if (bold || strong) parts.push(<strong key={key}>{renderInline(bold || strong, renderCite, key)}</strong>);
        else if (italic || slanted) parts.push(<em key={key}>{renderInline(italic || slanted, renderCite, key)}</em>);
        else if (wikiId) parts.push(<Fragment key={key}>{renderCite(wikiId, wikiLabel) || wikiLabel}</Fragment>);
        else if (linkUrl) parts.push(<a key={key} href={linkUrl} target="_blank" rel="noopener noreferrer">{linkName}</a>);
        else if (citeId) {
            const node = renderCite(citeId);
            if (node) parts.push(<Fragment key={key}>{node}</Fragment>);
        } else if (bareUrl) parts.push(<a key={key} href={bareUrl} target="_blank" rel="noopener noreferrer">{bareUrl}</a>);
        from = match.index + whole.length;
    }
    if (from < text.length) parts.push(text.slice(from));
    return parts;
}

const LIST = /^(\s*)(?:([-*+•])|(\d+)[.)])\s+(.*)$/u;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*$/u;
const FENCE = /^\s*(```|~~~)\s*([\w.+#-]*)/u;
const MATH_FENCE = /^\s*\$\$\s*$/u;
const ROW = /^\s*\|.*\|\s*$/u;
const cellsOf = line => line.trim().slice(1, -1).split(/(?<!\\)\|/u).map(cell => cell.trim().replaceAll('\\|', '|'));
const startsBlock = line => LIST.test(line) || RULE.test(line) || HEADING.test(line) || FENCE.test(line) || MATH_FENCE.test(line) || ROW.test(line) || /^\s*>/u.test(line);

function renderList(lines, renderCite, keyPrefix) {
    const [, indent, , number] = LIST.exec(lines[0]);
    const Tag = number ? 'ol' : 'ul';
    const items = [];
    let idx = 0;
    while (lines.length) {
        const [, own, , , text] = LIST.exec(lines.shift());
        const nested = [];
        while (lines.length && !(LIST.test(lines[0]) && LIST.exec(lines[0])[1].length <= own.length)) {
            nested.push(lines.shift());
        }
        const nestedText = nested.map(line => line.slice(Math.min(own.length + 2, line.search(/\S|$/u)))).join('\n');
        const key = `${keyPrefix}-${idx++}`;
        items.push(
            <li key={key}>
                {renderInline(text, renderCite, `${key}-t`)}
                {nestedText && renderBlocks(nestedText, renderCite, `${key}-n`)}
            </li>
        );
        if (lines.length && LIST.exec(lines[0])[1].length < indent.length) break;
    }
    return <Tag key={keyPrefix} start={number && number !== '1' ? Number(number) : undefined}>{items}</Tag>;
}

function renderBlocks(text, renderCite, keyPrefix = 'b') {
    const lines = String(text || '').replace(/\r/gu, '').split('\n');
    const out = [];
    const take = test => {
        const taken = [];
        while (lines.length && test(lines[0])) taken.push(lines.shift());
        return taken;
    };
    let idx = 0;
    while (lines.length) {
        const line = lines[0];
        const key = `${keyPrefix}-${idx++}`;
        if (!line.trim()) {
            lines.shift();
        } else if (FENCE.test(line)) {
            const [, fence, lang] = FENCE.exec(lines.shift());
            const closeFence = new RegExp(`^\\s*${fence}\\s*$`, 'u');
            const body = take(next => !closeFence.test(next)).join('\n');
            lines.shift();
            out.push(
                <div key={key} className="ai-code-block">
                    <div className="ai-code-head">
                        <span className="ai-code-lang">{lang || ''}</span>
                        <CopyButton text={body} labelKey="chatPanel.copyCode" className="ai-code-copy" showLabel />
                    </div>
                    <pre><code>{body}</code></pre>
                </div>
            );
        } else if (MATH_FENCE.test(line)) {
            lines.shift();
            const body = take(next => !MATH_FENCE.test(next)).join('\n').trim();
            lines.shift();
            out.push(<MathFormula key={key} latex={body} display />);
        } else if (RULE.test(line)) {
            lines.shift();
            out.push(<hr key={key} />);
        } else if (HEADING.test(line)) {
            const [, , words] = HEADING.exec(lines.shift());
            out.push(<h3 key={key}>{renderInline(words, renderCite, key)}</h3>);
        } else if (/^\s*>/u.test(line)) {
            const quoted = take(next => /^\s*>/u.test(next)).map(next => next.replace(/^\s*> ?/u, '')).join('\n');
            out.push(<blockquote key={key}>{renderBlocks(quoted, renderCite, key)}</blockquote>);
        } else if (ROW.test(line)) {
            const rows = take(next => ROW.test(next)).map(cellsOf);
            const headed = rows[1]?.every(cell => /^:?-+:?$/u.test(cell));
            const bodyRows = rows.filter((_, i) => !headed || i !== 1);
            out.push(
                <div key={key} className="wide">
                    <table>
                        <tbody>
                            {bodyRows.map((row, rowIdx) => (
                                <tr key={rowIdx}>
                                    {row.map((cell, cellIdx) => {
                                        const Cell = headed && rowIdx === 0 ? 'th' : 'td';
                                        return <Cell key={cellIdx}>{renderInline(cell, renderCite, `${key}-${rowIdx}-${cellIdx}`)}</Cell>;
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            );
        } else if (LIST.test(line)) {
            out.push(renderList(take(next => LIST.test(next) || /^\s+\S/u.test(next)), renderCite, key));
        } else {
            lines.shift();
            const joined = [line, ...take(next => next.trim() && !startsBlock(next))].join('\n');
            out.push(<p key={key}>{renderInline(joined, renderCite, key)}</p>);
        }
    }
    return out;
}

export function MessageMarkdown({ text, renderCite = () => null }) {
    return useMemo(() => renderBlocks(text, renderCite), [text, renderCite]);
}
