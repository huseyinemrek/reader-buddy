// Clean plain-text copy: equations become LaTeX, code line numbers drop, and soft hyphens disappear.

const SOFT_HYPHEN = /\u00ad/gu;
const MATH_SELECTOR = '[data-latex], .katex-display, .katex, math';
const IGNORE_COPY = 'rt, rp, .pdf-plain-probe, [data-reader-ui]';

export const stripSoftHyphens = value => String(value ?? '').replace(SOFT_HYPHEN, '');

/** Extracts raw LaTeX from either data-latex or KaTeX's MathML annotation. */
export function latexOf(element) {
    if (!element) return null;
    if (element.dataset?.latex) return element.dataset.latex;
    const annotation = element.querySelector?.('annotation[encoding="application/x-tex"]');
    return annotation?.textContent?.trim() || null;
}

const isDisplayMath = element => Boolean(
    element.dataset?.display === 'true' ||
    element.matches?.('.katex-display, .formula, .pdf-equation') ||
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
export function replaceMathWithLatex(fragment, targetDocument = fragment.ownerDocument) {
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

function formatPlacedRows(fragment, pageWidth) {
    const rows = [{ text: '', words: [] }];
    const walk = node => {
        if (node.nodeType === 1 && node.matches?.(IGNORE_COPY)) return;
        if (node.nodeType === 3) {
            const [first, ...rest] = node.textContent.split('\n');
            rows[rows.length - 1].text += first;
            for (const part of rest) rows.push({ text: part, words: [] });
            return;
        }
        const row = rows[rows.length - 1];
        if (node.dataset?.x0) {
            row.words.push({ text: node.textContent.trim(), x: Number(node.dataset.x0), em: Number(node.dataset.size), lead: !row.text.trim() });
        }
        for (const child of node.childNodes) walk(child);
    };
    walk(fragment);
    const allWords = rows.flatMap(row => row.words);
    if (!allWords.length) return null;

    const minX = Math.min(...allWords.map(word => word.x));
    const numbered = rows.filter(row => row.words[0]?.lead && /^\d{1,4}$/u.test(row.words[0].text) && row.words[0].x - minX <= 3 * row.words[0].em);
    if (numbered.length >= 3 && numbered.every((row, k) => !k || Number(row.words[0].text) === Number(numbered[k - 1].words[0].text) + 1)) {
        for (const row of numbered) {
            row.words.shift();
            row.text = row.text.replace(/^\s*\d{1,4}[ \t]*/u, '');
        }
    }
    for (const row of rows) if (row.words[0]) Object.assign(row, { x: row.words[0].x, em: row.words[0].em });
    const placed = rows.filter(row => row.x !== undefined && row.text.trim());
    const left = Math.min(...placed.map(row => row.x));
    const width = pageWidth || 612;
    return rows.map(row => {
        const indent = row.x === undefined || !row.em ? 0 : Math.round((row.x - left) / (0.55 * row.em));
        return (indent > 0 && indent <= 40 && row.x - left < width / 3 ? ' '.repeat(indent) : '') + row.text.trim();
    }).join('\n');
}

/** Formats a cloned selection fragment into clean plain text, or returns null when default copy suffices. */
export function formatCopiedFragment(fragment, { targetDocument = fragment.ownerDocument, isCode = false, pageWidth } = {}) {
    let changed = false;
    for (const ignored of fragment.querySelectorAll(IGNORE_COPY)) { ignored.remove(); changed = true; }
    const mathCount = replaceMathWithLatex(fragment, targetDocument);
    if (mathCount) changed = true;

    for (const equation of fragment.querySelectorAll('.pdf-equation, .formula')) {
        equation.before('\n');
        equation.append('\n');
        changed = true;
    }
    for (const line of fragment.querySelectorAll('.pdf-plain-cell-line + .pdf-plain-cell-line')) { line.before(' '); changed = true; }
    for (const cell of fragment.querySelectorAll('td + td, th + th')) { cell.before('\t'); changed = true; }
    for (const row of fragment.querySelectorAll('tr')) { row.append('\n'); changed = true; }
    for (const table of fragment.querySelectorAll('table')) { table.before('\n'); changed = true; }

    for (const pre of fragment.querySelectorAll('pre, code')) {
        const text = pre.textContent;
        const stripped = stripCodeLineNumbers(text);
        if (stripped !== text) { pre.textContent = stripped; changed = true; }
    }

    const placed = formatPlacedRows(fragment, pageWidth);
    const raw = placed ?? fragment.textContent;
    if (placed !== null || SOFT_HYPHEN.test(raw)) changed = true;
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

/** Installs clean copy and click/keyboard LaTeX copy on formulas inside `root`. */
export function installCopy(root, { signal, pageWidth } = {}) {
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
        const text = formatCopiedFragment(range.cloneContents(), { targetDocument: doc, isCode, pageWidth });
        if (text === null) return;
        event.clipboardData.setData('text/plain', text);
        event.preventDefault();
    };

    const copyFormula = async math => {
        const latex = latexOf(math);
        if (!latex) return;
        const [{ toast }, { t }] = await Promise.all([import('./ui.js'), import('../frontend/src/i18n/index.js')]);
        try {
            await view.navigator.clipboard.writeText(stripSoftHyphens(latex));
            math.title = t('pdfView.mathCopied');
            toast(t('pdfView.mathCopied'));
        } catch (error) {
            toast(t('pdfView.mathCopyFailed', { error: error.message }));
        }
    };

    const onClick = event => {
        const math = event.target.closest?.('[data-latex]');
        if (!math || !root.contains(math)) return;
        event.stopPropagation();
        void copyFormula(math);
    };
    const onKey = event => {
        const math = event.target.closest?.('[data-latex]');
        if (!math || !root.contains(math) || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        event.stopPropagation();
        void copyFormula(math);
    };

    root.addEventListener('copy', onCopy, { signal });
    root.addEventListener('click', onClick, { signal });
    root.addEventListener('keydown', onKey, { signal });
    return () => {
        root.removeEventListener('copy', onCopy);
        root.removeEventListener('click', onClick);
        root.removeEventListener('keydown', onKey);
    };
}
