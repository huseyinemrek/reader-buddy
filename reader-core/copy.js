// Clean plain-text copy: equations become LaTeX, code line numbers drop, and soft hyphens disappear.
import { t } from '../frontend/src/i18n/index.js';
import { toast } from './ui.js';

const SOFT_HYPHEN = /\u00ad/gu;
const MATH_SELECTOR = '.katex, math';
const IGNORE_COPY = 'rt, rp, [data-reader-ui]';

export const stripSoftHyphens = value => String(value ?? '').replace(SOFT_HYPHEN, '');

/** The LaTeX that KaTeX keeps in the MathML it writes. */
export function latexOf(element) {
    const annotation = element?.querySelector?.('annotation[encoding="application/x-tex"]');
    return annotation?.textContent?.trim() || null;
}

const isDisplayMath = element => Boolean(
    element.getAttribute?.('display') === 'block' ||
    element.querySelector?.('math[display="block"]')
);

/** Drops sequential 1-4 digit listing line numbers at the start of copied code lines. */
export function stripCodeLineNumbers(text) {
    const lines = String(text ?? '').split('\n');
    const numbered = [];
    for (let i = 0; i < lines.length; i += 1) {
        const match = /^\s*(\d{1,4})[ \t]+(.*)$/u.exec(lines[i]);
        if (match) numbered.push({ i, number: Number(match[1]), rest: match[2] });
        else if (lines[i].trim()) return text;
    }
    if (numbered.length < 3) return text;
    if (!numbered.every((entry, idx) => idx === 0 || entry.number === numbered[idx - 1].number + 1)) return text;
    for (const entry of numbered) lines[entry.i] = entry.rest;
    return lines.join('\n');
}

export function cleanCopiedText(text, { isCode = false } = {}) {
    let cleaned = stripSoftHyphens(text);
    if (isCode) cleaned = stripCodeLineNumbers(cleaned);
    return cleaned.replace(/\n{3,}/gu, '\n\n').trim();
}

/** Replaces outermost math nodes in a fragment with $...$ or $$...$$; returns replacement count. */
function replaceMathWithLatex(fragment, targetDocument = fragment.ownerDocument) {
    const candidates = [...fragment.querySelectorAll(MATH_SELECTOR)];
    const replaced = [];
    for (const node of candidates) {
        if (replaced.some(parent => parent.contains(node))) continue;
        const latex = latexOf(node);
        if (!latex) continue;
        const delimiter = isDisplayMath(node) ? '$$' : '$';
        node.replaceWith(targetDocument.createTextNode(delimiter + stripSoftHyphens(latex) + delimiter));
        replaced.push(node);
    }
    return replaced.length;
}

/** Formats a cloned selection fragment into clean plain text, or returns null when default copy suffices. */
function formatCopiedFragment(fragment, { targetDocument = fragment.ownerDocument, isCode = false } = {}) {
    let changed = false;
    for (const ignored of fragment.querySelectorAll(IGNORE_COPY)) { ignored.remove(); changed = true; }
    const mathCount = replaceMathWithLatex(fragment, targetDocument);
    if (mathCount) changed = true;

    for (const equation of fragment.querySelectorAll('.formula')) {
        equation.before('\n');
        equation.append('\n');
        changed = true;
    }
    for (const cell of fragment.querySelectorAll('td + td, th + th')) { cell.before('\t'); changed = true; }
    for (const row of fragment.querySelectorAll('tr')) { row.append('\n'); changed = true; }
    for (const table of fragment.querySelectorAll('table')) { table.before('\n'); changed = true; }

    for (const pre of fragment.querySelectorAll('pre, code')) {
        const text = pre.textContent;
        const stripped = stripCodeLineNumbers(text);
        if (stripped !== text) { pre.textContent = stripped; changed = true; }
    }

    const raw = fragment.textContent;
    if (raw.includes('\u00ad')) changed = true;
    if (isCode) {
        const stripped = stripCodeLineNumbers(raw);
        if (stripped !== raw) { return cleanCopiedText(stripped, { isCode: false }); }
    }
    if (!changed) return null;
    return cleanCopiedText(raw, { isCode });
}

function closestMath(node) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    const match = element?.closest?.(MATH_SELECTOR);
    return match && latexOf(match) ? match : null;
}

/** Clean copying inside `root`; a click on a formula copies its LaTeX. */
export function installCopy(root, { signal } = {}) {
    const doc = root.ownerDocument;
    const view = doc.defaultView;

    const onCopy = event => {
        const selection = view.getSelection();
        if (!selection?.rangeCount || selection.isCollapsed || !event.clipboardData) return;
        const range = selection.getRangeAt(0);
        if (!root.contains(range.commonAncestorContainer)) return;

        const startMath = closestMath(selection.anchorNode);
        const endMath = closestMath(selection.focusNode);
        if (startMath && startMath === endMath) {
            event.clipboardData.setData('text/plain', stripSoftHyphens(latexOf(startMath)));
            event.preventDefault();
            return;
        }
        const ancestor = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
        const isCode = Boolean(ancestor?.closest?.('pre, code'));
        const text = formatCopiedFragment(range.cloneContents(), { targetDocument: doc, isCode });
        if (text === null) return;
        event.clipboardData.setData('text/plain', text);
        event.preventDefault();
    };

    const copyFormula = async math => {
        const latex = latexOf(math);
        if (!latex) return;
        try {
            await view.navigator.clipboard.writeText(stripSoftHyphens(latex));
            toast(t('pdfView.mathCopied'));
        } catch (error) {
            toast(t('pdfView.mathCopyFailed', { error: error.message }));
        }
    };

    root.addEventListener('copy', onCopy, { signal });
    root.addEventListener('click', event => { const math = getSelection().isCollapsed && closestMath(event.target); if (math) { event.stopPropagation(); void copyFormula(math); } }, { signal });
}
