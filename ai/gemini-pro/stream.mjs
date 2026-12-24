// Stream event sink, handoff context, prompt splitting, and model catalog parsing for Google AI Pro ACP turns.
import { FALLBACK_MODELS, MAX_TURN_BYTES, makeModel, redact } from './auth.mjs';

const MAX_HANDOFF_CHARS = 12_000;
const MAX_HANDOFF_MSG_CHARS = 1500;
export const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

export const plainText = msg => typeof msg?.content === 'string' ? msg.content : Array.isArray(msg?.content) ? msg.content.filter(b => b?.type === 'text' && b.text).map(b => b.text).join('\n').trim() : '';

/** Reads effective system prompt and tool declarations from Pi's normalized TranscriptContext messages. */
export function contextOf(messages) {
    const texts = [], sections = new Map(), tools = new Map();
    for (const msg of messages) {
        if (msg?.role !== 'system') continue;
        const text = plainText(msg);
        if (text) texts.push(text);
        for (const [key, val] of Object.entries(msg.sections || {})) {
            if (val === null) sections.delete(key);
            else if (val) sections.set(key, val);
        }
        for (const tool of msg.toolsAdded || []) if (tool?.name) tools.set(tool.name, tool);
        for (const ref of msg.toolsRemoved || []) if (ref?.name) tools.delete(ref.name);
    }
    return { systemPrompt: [...texts, ...sections.values()].join('\n\n'), tools: [...tools.values()] };
}

function pieceEnd(text, start, maxBytes) {
    let end = start, size = 0;
    while (end < text.length) {
        const char = String.fromCodePoint(text.codePointAt(end));
        size += Buffer.byteLength(char);
        if (size > maxBytes) break;
        end += char.length;
    }
    if (end === text.length) return end;
    const line = text.lastIndexOf('\n', end - 1) + 1;
    return line > start + (end - start) / 2 ? line : end;
}

/** Splits prompts exceeding 150 KB into line-aligned turns; only the last turn requests a reply. */
export function turnsOfPrompt(blocks, maxBytes = MAX_TURN_BYTES) {
    const sizeOf = block => (block.type === 'text' ? Buffer.byteLength(block.text) : Buffer.byteLength(block.data || ''));
    if (blocks.reduce((sum, block) => sum + sizeOf(block), 0) <= maxBytes) return [blocks];
    const turns = [[]];
    let left = maxBytes;
    for (const block of blocks) {
        if (block.type !== 'text') {
            const bytes = sizeOf(block);
            if (bytes > left && turns.at(-1).length) { turns.push([]); left = maxBytes; }
            turns.at(-1).push(block);
            left = Math.max(0, left - bytes);
            continue;
        }
        for (let at = 0; at < block.text.length;) {
            if (left < 4) { turns.push([]); left = maxBytes; }
            const end = pieceEnd(block.text, at, left), text = block.text.slice(at, end);
            turns.at(-1).push({ type: 'text', text });
            left = end < block.text.length ? 0 : left - Buffer.byteLength(text);
            at = end;
        }
    }
    return turns.map((turn, i) => [{
        type: 'text',
        text: i < turns.length - 1
            ? `[Part ${i + 1} of ${turns.length} of one long message. Do not act on it yet and use no tool. Answer only: OK]`
            : `[Part ${i + 1} of ${turns.length}, the last one. The parts are one message: now answer it as a whole.]`
    }, ...turn]);
}

export function handoffContext(messages, upTo) {
    const lines = []; let budget = MAX_HANDOFF_CHARS;
    for (let i = upTo - 1; i >= 0; i--) {
        const msg = messages[i];
        if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue;
        const text = plainText(msg);
        if (!text) continue;
        const limit = msg.role === 'user' && /<summary>/iu.test(text) ? MAX_HANDOFF_CHARS : MAX_HANDOFF_MSG_CHARS;
        const entry = `[${msg.role === 'user' ? 'User' : 'Assistant'}]: ${text.length > limit ? `${text.slice(0, limit)}…` : text}`;
        if (entry.length + 2 > budget && lines.length) break;
        lines.unshift(entry); budget -= entry.length + 2;
    }
    return lines.length ? ['<pi_conversation_context>', 'Prior turns in this chat:', ...lines, '</pi_conversation_context>'].join('\n\n') : null;
}

export function formatModels(created) {
    const avail = Array.isArray(created?.models?.availableModels) ? created.models.availableModels : [];
    const modelOpt = (created?.configOptions || []).find(o => o.id === 'model' || o.category === 'model');
    const map = new Map();
    for (const opt of Array.isArray(modelOpt?.options) ? modelOpt.options : []) {
        const id = String(opt?.value || '').trim();
        if (id) map.set(id, makeModel({ id, name: opt?.name || id }));
    }
    if (!map.size) {
        for (const item of avail) {
            const rawId = String(item?.modelId || '').trim();
            if (!rawId) continue;
            const match = /^(.+?)-(?:none|minimal|low|medium|high|xhigh|max)$/iu.exec(rawId);
            const id = match ? match[1] : rawId;
            const name = String(item?.name || id).replace(/\s*\([^()]*\)$/u, '').trim() || id;
            if (!map.has(id)) map.set(id, makeModel({ id, name }));
        }
    }
    return map.size ? [...map.values()] : FALLBACK_MODELS;
}

export function createSink(stream, output, onEnd) {
    let active = null, done = false;
    const closeBlock = () => {
        if (!active) return;
        stream.push({ type: active.kind === 'thinking' ? 'thinking_end' : 'text_end', contentIndex: active.index, content: active.block[active.kind], partial: output });
        active = null;
    };
    const push = (kind, delta) => {
        if (!delta || done) return;
        if (active && active.kind !== kind) closeBlock();
        if (!active) {
            const block = kind === 'thinking' ? { type: 'thinking', thinking: '' } : { type: 'text', text: '' };
            output.content.push(block); active = { kind, index: output.content.length - 1, block };
            stream.push({ type: kind === 'thinking' ? 'thinking_start' : 'text_start', contentIndex: active.index, partial: output });
        }
        active.block[kind] += delta;
        stream.push({ type: kind === 'thinking' ? 'thinking_delta' : 'text_delta', contentIndex: active.index, delta, partial: output });
    };
    const onError = (err, aborted) => {
        if (done) return; done = true; closeBlock();
        output.stopReason = aborted ? 'aborted' : 'error'; output.errorMessage = redact(err?.message || String(err));
        stream.push({ type: 'error', reason: aborted ? 'aborted' : 'error', error: output }); stream.end(); onEnd();
    };
    return {
        onThinking: d => push('thinking', d),
        onText: d => push('text', d),
        onTools(turn, calls) {
            if (done) return; done = true; closeBlock(); turn.sink = null;
            for (const call of calls) {
                const block = { type: 'toolCall', id: call.id, name: call.name, arguments: call.arguments };
                output.content.push(block); const idx = output.content.length - 1;
                stream.push({ type: 'toolcall_start', contentIndex: idx, partial: output });
                stream.push({ type: 'toolcall_delta', contentIndex: idx, delta: JSON.stringify(call.arguments), partial: output });
                stream.push({ type: 'toolcall_end', contentIndex: idx, toolCall: block, partial: output });
            }
            output.stopReason = 'toolUse'; stream.push({ type: 'done', reason: 'toolUse', message: output }); stream.end(); onEnd();
        },
        onDone(result) {
            if (done) return;
            const said = output.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
            // `agy` reports an exhausted quota as ordinary text rather than an error.
            if (said.length < 400 && /^\W*(?:\w+ )?quota reached\b/iu.test(said)) return onError(new Error(said), false);
            done = true; closeBlock();
            if (result?.usage) {
                const u = result.usage, inp = u.inputTokens || 0, out = (u.outputTokens || 0) + (u.thoughtTokens || 0), cr = u.cachedReadTokens || 0, cw = u.cachedWriteTokens || 0;
                output.usage = { input: inp, output: out, cacheRead: cr, cacheWrite: cw, totalTokens: u.totalTokens || (inp + out + cr + cw), cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
            }
            output.stopReason = result?.stopReason === 'max_tokens' ? 'length' : result?.stopReason === 'cancelled' ? 'aborted' : 'stop';
            stream.push(output.stopReason === 'aborted' ? { type: 'error', reason: 'aborted', error: output } : { type: 'done', reason: output.stopReason === 'length' ? 'length' : 'stop', message: output });
            stream.end(); onEnd();
        },
        onError
    };
}
