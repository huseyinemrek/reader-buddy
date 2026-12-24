// Groups PDF.js TextLayer spans into reading-order blocks (.reader-pdf-block) for read-aloud highlighting.

/** Reads text content with marked content and reorders by structure tree when present (Reader OCR PDFs). */
export async function orderedTextContent(page, pdf) {
    const content = await page.getTextContent({ includeMarkedContent: true });
    const open = [], structure = new Map();
    const info = (await pdf.getMetadata().catch(() => null))?.info;
    const custom = info?.Custom;
    const marker = custom instanceof Map ? custom.get('ReaderTextLayer') : custom?.ReaderTextLayer;
    if (/^invisible text from source glyphs/u.test(String(marker || ''))) {
        const tree = await page.getStructTree().catch(() => null);
        const walk = node => {
            if (node.type === 'content' && node.id) structure.set(node.id, structure.size);
            for (const child of node.children || []) walk(child);
        };
        if (tree) walk(tree);
    }
    content.items = content.items.filter(item => {
        if (item.type === 'beginMarkedContentProps' || item.type === 'beginMarkedContent') {
            open.push(item.id ?? null);
            return false;
        }
        if (item.type === 'endMarkedContent') { open.pop(); return false; }
        const id = open.findLast(Boolean);
        if (id) item.markedContent = id;
        return true;
    });
    if (!structure.size) return content;

    const units = [];
    for (const item of content.items) {
        const hasText = typeof item.str === 'string' && item.str.trim();
        if (!hasText && units.length) { units.at(-1).items.push(item); continue; }
        const [, , , d = 0, x = 0, y = 0] = item.transform || [];
        units.push({ items: [item], rank: structure.get(item.markedContent), x, top: -y, size: Math.max(1, Math.abs(d) || 1), index: units.length });
    }
    const structured = units.filter(u => u.rank !== undefined).sort((a, b) => a.rank - b.rank || a.index - b.index);
    if (!structured.length) return content;
    const before = (a, b) => a.top < b.top - 0.5 * Math.min(a.size, b.size) || (Math.abs(a.top - b.top) <= 0.5 * Math.min(a.size, b.size) && a.x <= b.x);
    const after = new Map(structured.map(u => [u, []])), leading = [];
    for (const unit of units) {
        if (unit.rank !== undefined) continue;
        let host = null;
        for (const other of structured) {
            if (!before(other, unit)) continue;
            if (!host || other.top > host.top + 0.5 * Math.min(other.size, host.size) || (Math.abs(other.top - host.top) <= 0.5 * Math.min(other.size, host.size) && other.x > host.x)) host = other;
        }
        (host ? after.get(host) : leading).push(unit);
    }
    content.items = [...leading, ...structured.flatMap(u => [u, ...after.get(u)])].flatMap(u => u.items);
    return content;
}

/** Wraps TextLayer spans into visual paragraph blocks so spoken.js and the dashed box work per block. */
export function groupTextLayerBlocks(layer, textDivs, pageRect) {
    const doc = layer.ownerDocument;
    const spans = textDivs.filter(span => span.textContent.trim()).map(span => {
        const rect = span.getBoundingClientRect();
        return {
            span,
            end: span.nextSibling?.nodeName === 'BR' ? span.nextSibling : null,
            x0: rect.left - pageRect.left,
            y0: rect.top - pageRect.top,
            x1: rect.right - pageRect.left,
            y1: rect.bottom - pageRect.top,
            h: Math.max(1, rect.height)
        };
    });
    if (!spans.length) return;

    // Group consecutive spans into visual lines, then consecutive lines in the same column into paragraph blocks.
    const lines = [];
    for (const item of spans) {
        const prev = lines.at(-1);
        const sameLine = prev && Math.min(prev.y1, item.y1) - Math.max(prev.y0, item.y0) > 0.35 * Math.min(prev.h, item.h) &&
            item.x0 >= prev.x1 - prev.h * 2 && item.x0 - prev.x1 < prev.h * 6;
        if (sameLine) {
            prev.items.push(item);
            prev.x0 = Math.min(prev.x0, item.x0);
            prev.x1 = Math.max(prev.x1, item.x1);
            prev.y0 = Math.min(prev.y0, item.y0);
            prev.y1 = Math.max(prev.y1, item.y1);
        } else {
            lines.push({ items: [item], x0: item.x0, y0: item.y0, x1: item.x1, y1: item.y1, h: item.h });
        }
    }

    const blocks = [];
    for (const line of lines) {
        const prev = blocks.at(-1);
        const gap = prev ? line.y0 - prev.y1 : Infinity;
        const sizeMatch = prev && Math.abs(line.h - prev.h) < 0.25 * Math.max(line.h, prev.h);
        const overlapX = prev && Math.min(prev.x1, line.x1) > Math.max(prev.x0, line.x0);
        if (prev && sizeMatch && overlapX && gap >= -line.h * 0.5 && gap < line.h * 0.9) {
            prev.lines.push(line);
            prev.x0 = Math.min(prev.x0, line.x0);
            prev.x1 = Math.max(prev.x1, line.x1);
            prev.y1 = Math.max(prev.y1, line.y1);
        } else {
            blocks.push({ lines: [line], x0: line.x0, y0: line.y0, x1: line.x1, y1: line.y1, h: line.h });
        }
    }

    for (const block of blocks) {
        const box = doc.createElement('div');
        box.className = 'markedContent reader-pdf-block';
        let lastText = '';
        for (const line of block.lines) {
            for (const { span, end } of line.items) {
                const text = span.textContent;
                if (lastText && !/\s$/u.test(lastText) && !/^\s/u.test(text)) box.append(doc.createTextNode(' '));
                box.append(span);
                if (end) box.append(end);
                lastText = end ? `${text}\n` : text;
            }
        }
        layer.append(box);
    }
}
