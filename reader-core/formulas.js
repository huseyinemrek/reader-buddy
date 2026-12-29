// Fit display math to the reader's column without changing the source formula or its LaTeX.
import { equationButton } from './objects.js';

// Keep a line together if it costs at most a tenth of the reader's chosen type size.
const SINGLE_LINE_SCALE = 0.9;
const original = new WeakMap();
const pairs = new Map([['(', ')'], ['[', ']'], ['{', '}'], ['⟨', '⟩'], ['⌊', '⌋'], ['⌈', '⌉'], ['⟦', '⟧']]);
const closing = new Set(pairs.values());

/** KaTeX groups fractions, scripts, matrices and stretchy delimiters. Ordinary brackets
 * can instead be individual operators in the same row as the outer equals sign. */
function breaks(row) {
    const points = [], fences = [];
    const items = [...row.children];
    for (const [i, item] of items.entries()) {
        if (item.localName !== 'mo') continue;
        const op = item.textContent;
        if (pairs.has(op)) { fences.push(pairs.get(op)); continue; }
        if (closing.has(op)) {
            if (fences.pop() !== op) return [];
            continue;
        }
        if (op === '|' || op === '‖') {
            if (fences.at(-1) === op) fences.pop();
            else fences.push(op);
            continue;
        }
        if (fences.length || !i || i === items.length - 1) continue;
        const relation = /^[=≐≔≡≈≃≅≠≤≥<>⇔⇒→]$/u.test(op);
        const after = /^[,;]$/u.test(op);
        if (!relation && !after) {
            if (!/^[+−±∓]$/u.test(op)) continue;
            // A unary sign belongs to its operand, even with explicit spacing after '='.
            let j = i - 1;
            while (j >= 0 && (items[j].localName === 'mspace' || !items[j].textContent.replace(/[\s\u2063]/gu, ''))) j--;
            if (j < 0 || items[j].localName === 'mo' && !closing.has(items[j].textContent)) continue;
        }
        const at = after ? i + 1 : i;
        points.push({ at, x: items[at].getBoundingClientRect().left, relation });
    }
    return fences.length ? [] : points;
}

/** Plan all cuts using the actual glyph positions, before moving any nodes. */
function linesOf(row, room) {
    const points = breaks(row);
    if (!points.length) return null;
    const { left, right } = row.getBoundingClientRect();
    const lines = [{ at: 0, x: left }], first = points.find(p => p.relation);
    let start = 0;
    while (start < points.length && right - lines.at(-1).x > room) {
        const limit = lines.at(-1).x + room;
        // Prefer the next equality in a chain. For a long sum, keep its first terms
        // with the left hand side instead of leaving the variable on a line by itself.
        let end = start, relation;
        for (let i = start; i < points.length && points[i].x <= limit; i++) {
            end = i;
            if (points[i].relation && (points[i] !== first || right - points[i].x <= room)) relation = i;
        }
        const cut = relation ?? end;
        lines.push(points[cut]);
        start = cut + 1;
    }
    if (lines.length === 1) return null;
    const longest = Math.max(...lines.map((p, i) => (lines[i + 1]?.x ?? right) - p.x));
    const indent = first && first.at < lines[1].at ? Math.max(0, Math.min(first.x - left, room - longest)) : 0;
    return { lines, indent };
}

function wrap(row, { lines, indent }) {
    const create = name => row.ownerDocument.createElementNS(row.namespaceURI, name);
    const nodes = [...row.children], table = create('mtable');
    original.set(row, nodes);
    table.setAttribute('class', 'formula-lines');
    table.setAttribute('displaystyle', 'true');
    for (const [i, line] of lines.entries()) {
        const tr = create('mtr'), cell = create('mtd');
        if (i && indent) cell.style.paddingInlineStart = `${indent}px`;
        cell.append(...nodes.slice(line.at, lines[i + 1]?.at));
        tr.append(cell);
        table.append(tr);
    }
    row.replaceChildren(table);
}

/** Refit from the original row on a resize or type change. Batch measurements across the book. */
export function fitFormulas(root) {
    const formulas = [...root.querySelectorAll('div.formula > .katex > math[display="block"]')].map(math => {
        const box = math.parentElement, block = box.parentElement;
        const row = math.querySelector(':scope > semantics > mrow');
        if (original.has(row)) { row.replaceChildren(...original.get(row)); original.delete(row); }
        if (box.classList.contains('formula-scaled')) {
            box.classList.remove('formula-scaled');
            box.style.removeProperty('--formula-scale');
            box.style.height = '';
        }
        if (block.classList.contains('formula-stacked')) {
            block.classList.remove('formula-stacked');
            block.querySelector(':scope > .reader-object-expand')?.remove();
        }
        return { math, row, box, block };
    });
    const wide = [];
    for (const item of formulas) {
        const { math, row, box, block } = item;
        const width = math.getBoundingClientRect().width, beside = box.getBoundingClientRect().width;
        if (width <= beside) continue;
        const full = block.getBoundingClientRect().width;
        if (!full) continue;
        const plan = row && width * SINGLE_LINE_SCALE > full && linesOf(row, full);
        wide.push({ ...item, beside, full, plan });
    }
    for (const { row, plan } of wide) if (plan) wrap(row, plan);
    for (const item of wide) item.bounds = item.math.getBoundingClientRect();
    for (const { block, box, math, bounds, beside, full } of wide) {
        const { width, height } = bounds;
        const stacked = width * SINGLE_LINE_SCALE > beside;
        if (stacked) block.classList.add('formula-stacked');
        const scale = (stacked ? full : beside) / width;
        if (scale < 1) {
            // Scale the finished expression as a unit. Typesetting at a smaller font size
            // would round scripts and pick different bracket sizes, changing the ratio.
            box.classList.add('formula-scaled');
            box.style.setProperty('--formula-scale', String(scale));
            box.style.height = `${height * scale}px`;
        }
        if (scale < SINGLE_LINE_SCALE) block.append(equationButton(math));
    }
}
