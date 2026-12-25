// Pure formatting helpers for background model calls (/calls), free of JSX for direct Node test imports.
const TOKENS = /"((?:[^"\\]|\\.)*)(?:"|\\?$)|[{}[\]:,]|[^\s"{}[\]:,]+/gsu;

function decoded(inner) {
    const safe = inner.replace(/\\u[\da-f]{0,3}$/iu, '').replace(/\p{Cc}/gu, char => JSON.stringify(char).slice(1, -1));
    try { return JSON.parse(`"${safe}"`); } catch { return inner; }
}

const plainLines = text => text.split('\n').map(line => {
    const [tag] = /^@\w+/u.exec(line) || [];
    return { depth: 0, ...(tag && { key: tag }), text: tag ? line.slice(tag.length).trimStart() : line };
});

/** Turns a partial or complete JSON answer into outline lines, falling back to plain lines. */
export function answerLines(text) {
    const lead = /^\s*(?:```\w*\s*)?(?=[{[])/u.exec(text);
    if (!lead) return plainLines(text);
    const lines = [], open = [];
    let key = null, item = false, rest = '';
    TOKENS.lastIndex = lead[0].length;
    for (let match; (match = TOKENS.exec(text));) {
        const [token, inner] = match, inside = open.at(-1);
        if (token === '{' || token === '[') {
            const list = token === '[', line = key === null ? null : { depth: inside.depth, item, key, text: '' };
            if (line) lines.push(line);
            open.push({ list, line, depth: inside ? inside.depth + (line ? 1 : 0) : Number(list) });
            item = !line && Boolean(inside?.list);
            key = null;
        } else if (token === '}' || token === ']') {
            open.pop(); key = null; item = false;
            if (!open.length) { rest = text.slice(TOKENS.lastIndex); break; }
        } else if (token === ',') key = null;
        else if (token !== ':') {
            const value = inner === undefined ? token : decoded(inner);
            if (!inside?.list && key === null) { key = value; continue; }
            if (inside?.list && inside.line) inside.line.text += (inside.line.text && ', ') + value;
            else lines.push(inside?.list ? { depth: inside.depth, item: true, text: value } : { depth: inside?.depth || 0, item, key, text: value });
            key = null; item = false;
        }
    }
    rest = rest.replace(/^\s*```/u, '').trim();
    return rest ? [...lines, ...plainLines(rest)] : lines;
}

/** `kinds(kind)` gives the word for what a call was for; older ones say it in their label. */
export function nameOfCall({ label = '', kind }, kinds) {
    if (kind) return { name: kinds(kind), book: label };
    const at = label.lastIndexOf(' · ');
    return at < 0 ? { name: label, book: '' } : { name: label.slice(at + 3), book: label.slice(0, at) };
}

export const formatNum = (value, loc) => new Intl.NumberFormat(loc).format(value);
export const formatClock = (at, loc, exact = false) => new Intl.DateTimeFormat(loc, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(exact && { second: '2-digit' })
}).format(at);

export const isCallRunning = call => call?.status === 'running';
export const markCallHeard = call => (call.status === 'running' ? { ...call, began: Date.now() - call.ms } : call);
