// Writes CODE.md, the map of the code, from the code itself: what each file says of itself, the addresses, tables and settings.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(import.meta.dirname, '..'), AREAS = ['document', 'server', 'ai', 'reader-core', 'frontend', 'extension', 'worker', 'deploy', 'tools'];
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const filesOf = folder => fs.readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap(entry => {
    const file = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return /^(?:node_modules|dist|core|__pycache__|\..+)$/u.test(entry.name) ? [] : filesOf(file);
    return /\.(?:m?js|jsx|py|css|sh)$/u.test(entry.name) ? [file] : [];
}).sort();

/** The first sentence of the comment a file begins with. */
export function purposeOf(source) {
    const text = source.replace(/^#!.*\n/u, '');
    const comment = /^\/\*\*?([\s\S]*?)\*\//u.exec(text)?.[1] ?? /^"""([\s\S]*?)"""/u.exec(text)?.[1] ?? /^(?:(?:\/\/|#).*(?:\n|$))+/u.exec(text)?.[0].replace(/^(?:\/\/|#) ?/gmu, '') ?? '';
    const words = comment.replace(/\s*\n\s*\*?\s*/gu, ' ').trim();
    return /^.*?\.(?=\s+\p{Lu}|$)/u.exec(words)?.[0] || words;
}
/** What `pattern` finds, named once, under the file it stands in. */
function gathered(files, pattern) {
    return files.flatMap(file => {
        const names = [...new Set([...read(file).matchAll(pattern)].map(match => match[1]))].sort();
        return names.length ? [`- ${file}: ${names.map(name => `\`${name}\``).join(' ')}`] : [];
    }).join('\n');
}

export function codeMap() {
    const all = AREAS.flatMap(filesOf), server = all.filter(file => /^(?:server|ai|worker|document|deploy)\/.*\.mjs$/u.test(file));
    const areas = AREAS.map(area => `## ${area}/\n\n${filesOf(area).map(file => `- \`${file.slice(area.length + 1)}\` ${purposeOf(read(file))}`).join('\n')}`);
    return `# Map of the code

Written by \`node tools/code-map.mjs\` from the first comment of every file. Do not edit it: change the comment and run the tool again; a test compares the two.

${areas.join('\n\n')}

## Addresses

${gathered(server, /\.route\('([^']+)'\)/gu)}

## Tables of \`ink.db\`, \`accounts.db\` and \`ocr.db\`

${gathered(server, /CREATE TABLE(?: IF NOT EXISTS)? (\w+)/gu)}

## Settings (environment)

${gathered(server, /(?:\benv\.|')((?:ADMIN|AI|CONTACT|DATA|DISABLE|FIREBASE|HOME|HOST|MAX|OCR|PORT|PUBLIC|QMD_WORKER|RATE|READER|SPEECH|WORKER)(?:_[A-Z_]+)?)\b/gu)}

## Tests

${fs.readdirSync(path.join(ROOT, 'test')).filter(name => name.endsWith('.test.mjs')).map(name => `\`${name.slice(0, -9)}\``).join(' ')}
`;
}
export const undescribed = () => AREAS.flatMap(filesOf).filter(file => !purposeOf(read(file)));

if (process.argv[1] === fileURLToPath(import.meta.url)) fs.writeFileSync(path.join(ROOT, 'CODE.md'), codeMap());
