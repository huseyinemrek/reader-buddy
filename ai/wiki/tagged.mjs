// Models answer in plain lines that begin with a tag (@entry …) and end with the numbers of the lines of the book they rest on
// ([45] or [45,47]). Unlike JSON, an answer that breaks off keeps everything before the break.

const TAG = /^@([a-z]+)(?![\p{L}\p{N}])\s*:?\s*(.*)$/iu, NUMBERS = /\s*\[(\d+(?:\s*[-–,;]\s*\d+)*)\]/gu;
// Where there is no number a model may write a word for it: [before], [noted].
const WORDED = /\s*(?<!\[)\[(?!\[)\p{L}[\p{L}\s]{1,30}\](?!\])(?=\s*[.!?…”"]*\s*$)/u;
/** A line without a tag that is a pair, "a | b", has lost its tag and is no prose. */
export const isPair = text => /^[^|.!?]{1,80}\|[^|]{1,160}$/u.test(text);

/** [{ tag, text }] of an answer; a line without a tag has the tag ''. */
export function taggedLines(answer) {
    return answer.replace(/^```\w*\s*$/gmu, '').split('\n').map(line => line.trim()).filter(Boolean).map(line => { const [, tag, text] = TAG.exec(line) || [, '', line]; return { tag: tag.toLowerCase(), text }; });
}
/** The text without its numbers: `lines` are those of them that `known(line)` allows, `last` the one the last number or range begins with. */
export function cited(text, known) {
    const lines = [];
    let last = 0;
    const rest = text.replace(NUMBERS, (_, list) => {
        for (const part of list.split(/\s*[,;]\s*/u)) { 
            const [begin, end = begin] = part.split(/\s*[-–]\s*/u), from = Number(begin);
            const to = Number(end) < from ? Number(begin.slice(0, -end.length) + end) : Number(end);   // 758–60 is 758 to 760
            for (let line = from; line <= Math.min(to, from + 20); line += 1) if (known(line)) { lines.push(line); if (line === from) last = Math.max(last, from); }
        }
        return '';
    });
    return { text: rest.replace(WORDED, '').trim(), lines: [...new Set(lines)], last: last || lines[0] };
}
/** The part of a line that is shown as its source, around `focus` when that stands further on. */
export function excerpt(line, focus = '', most = 220) {
    if (line.length <= most) return line;
    const at = focus ? line.indexOf(focus) : 0, from = at > most - 40 ? line.indexOf(' ', at - most / 3) + 1 : 0, to = line.lastIndexOf(' ', from + most);
    return `${from ? '…' : ''}${line.slice(from, to > from ? to : from + most)}${to < line.length ? '…' : ''}`;
}
/** Two names of one thing look the same to it: case, accents and punctuation do not count. */
export { subjectKey } from '../../reader-core/wiki/names.js';
