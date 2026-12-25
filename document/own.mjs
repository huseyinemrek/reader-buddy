// A page's own words, just as the PDF gives them: what is written, where, in what size and by which font. They come in the shape
// scan/reader.py gives a picture's words, so that one builder serves both. Nothing is decided here about what they are.
import { apply, median, multiply, typeSize } from './geometry.mjs';
import { OPS } from './pdf.mjs';

const STAND_INS = /[\ufb00-\ufb06\u2e80-\u2fdf\ufb50-\ufdff\ufe70-\ufefc\ufe10-\ufe18\ufe30-\ufe48]/gu;   // ligatures, radicals, joined Arabic forms and the signs of vertical writing stand for plain letters
const plain = text => text.normalize('NFC').replace(STAND_INS, letter => letter.normalize('NFKC')).replace(/^[\ue000-\uf8ff]$/u, '•').replace(/[\u0000-\u0008\u000b-\u001f]/gu, '');

const DENSE = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/u;   // writing without spaces between words

/** How a font's letters are drawn, whatever its name says: how far their upright edges lean and how thick their strokes are. */
function outlineLook(objects, name, letters = []) {
    const leans = [], strokes = [], sizes = [];
    for (const [letter, unicode] of letters) {
        const key = `${name}_path_${letter}`, data = objects.has(key) ? objects.get(key)?.path : null;
        if (!data?.length) continue;
        let x = 0, y = 0, low = Infinity, high = -Infinity, sx = 0, sy = 0, area = 0, round = 0, tall = 0, slope = 0;
        const to = (nx, ny) => { const long = Math.hypot(nx - x, ny - y); area += (x * ny - nx * y) / 2; round += long; if (Math.abs(nx - x) < 0.45 * Math.abs(ny - y)) { tall += long; slope += long * (nx - x) / (ny - y); } x = nx; y = ny; low = Math.min(low, ny); high = Math.max(high, ny); };
        // (Move, line, curve, quadratic curve, close: a curve counts as the straight line between its ends.)
        for (let i = 0; i < data.length;) { const step = data[i++]; if (step === 4) { to(sx, sy); continue; } i += step === 2 ? 4 : step === 3 ? 2 : 0; const [nx, ny] = [data[i++], data[i++]]; if (step) to(nx, ny); else { x = sx = nx; y = sy = ny; } }
        if (tall) leans.push(slope / tall); sizes.push(typeSize({ text: unicode, height: high - low })); if (round) strokes.push(2 * Math.abs(area) / round);
    }
    const large = median(sizes) || 1;
    return leans.length > 2 ? { lean: median(leans), stroke: median(strokes) / large } : {};
}

/** A dedicated ligature face can give a single code for several printed letters. Read the same word
 * in the file's bookmarks. Only a unique expansion supported by the other letters identifies a glyph. */
export function readLigatures(pages, outline) {
    const titles = outline.map(({ title }) => title), index = titles.join('\n').match(/\p{L}+/gu) || [];
    const readings = new Map(), affected = [];
    for (const { lines } of pages) for (const line of lines) {
        if (!line.words.some(word => word.ligature)) continue;
        const pieces = [];
        let start = 0;
        for (const word of line.words) {
            const at = line.text.indexOf(word.text, start);
            if (at < 0) break;
            pieces.push(line.text.slice(start, at), word);
            start = at + word.text.length;
            if (!word.ligature) continue;
            const before = line.text.slice(0, at), after = line.text.slice(start);
            const prefix = /\p{L}*$/u.exec(before)[0], suffix = /^\p{L}*/u.exec(after)[0];
            if (!prefix && !suffix) continue;
            const key = word.font + word.text;
            const matches = new Set(index.filter(text => text.startsWith(prefix) && text.endsWith(suffix) && text.length > prefix.length + word.text.length + suffix.length));
            if (matches.size > 1) {
                // An adjoining word can tell two otherwise identical matches apart.
                const left = /\p{L}+\s+$/u.exec(before.slice(0, at - prefix.length))?.[0];
                const right = /^\s+\p{L}+/u.exec(after.slice(suffix.length))?.[0];
                for (const text of matches) if (!titles.some(title => left && title.includes(left + text) || right && title.includes(text + right))) matches.delete(text);
            }
            if (matches.size === 1) {
                const [text] = matches, letters = text.slice(prefix.length, text.length - suffix.length);
                readings.set(key, readings.has(key) && readings.get(key) !== letters ? null : letters);
            }
        }
        if (start === line.text.length) affected.push({ line, pieces });
    }
    for (const { line, pieces } of affected) {
        for (const word of line.words) if (word.ligature) word.text = readings.get(word.font + word.text) || word.text;
        line.text = pieces.map(part => part.text ?? part).join('');
    }
}

/** The lines of `page` in the order the file writes them, in pixels of `viewport`: { text, score, box, words }. */
export async function ownLines(page, viewport) {
    const content = await page.getTextContent(), { fnArray, argsArray } = await page.getOperatorList(), lines = [], fonts = new Map();
    // PDF.js leaves out the hyphens that only break a word at the line's end; the page paints them.
    let painted = '', seen = 0;
    const used = new Map(), colours = [], broken = new Set(), squeeze = text => text.replace(/\s+/gu, '');
    let colour = '#000000', face = '';
    const kept = [];
    fnArray.forEach((operator, i) => { if (operator === OPS.save) kept.push(colour); else if (operator === OPS.restore) colour = kept.pop() || colour; else if (operator === OPS.setFont) [face] = argsArray[i]; else if (operator === OPS.setFillRGBColor) [colour] = argsArray[i]; else if (operator === OPS.showText) for (const glyph of argsArray[i][0]) { if (/^\p{L}$/u.test(glyph?.unicode || '')) (used.get(face) || used.set(face, new Map()).get(face)).set(glyph.fontChar, glyph.unicode); if (glyph?.unicode === '\u00ad') broken.add(painted.length); else if (glyph?.unicode) { const letters = squeeze(plain(glyph.unicode)); if (letters && colours.at(-1)?.[1] !== colour) colours.push([painted.length, colour]); painted += letters; } } });
    /** Where an item was painted tells its colour, and whether a hyphen follows it. */
    const paintOf = text => { const own = squeeze(plain(text)), at = painted.indexOf(own, seen); if (at < 0) return {}; seen = at + own.length; return { hyphen: broken.has(seen), colour: colours.findLast(([from]) => from <= at)?.[1] }; };
    const fontOf = name => {
        if (!fonts.has(name)) { const font = page.commonObjs.has(name) ? page.commonObjs.get(name) : null, title = font?.name || ''; fonts.set(name, { ...(/Lig(?:ature|(?=\p{Lu}|\b))/u.test(title) && { ligature: true }), mono: Boolean(font?.isMonospace || /mono|courier|consol|menlo|typewriter|CMTT/iu.test(title)), ...outlineLook(page.commonObjs, name, used.get(name)), bold: Boolean(font?.bold || font?.black || /bold|black|heavy|demi/iu.test(title)), italic: Boolean(font?.italic || /ital|obli/iu.test(title)) }); }
        return fonts.get(name);
    };
    const down = Math.PI / 2, placeOn = (turn, x, y) => [x * Math.cos(turn) + y * Math.sin(turn), y * Math.cos(turn) - x * Math.sin(turn)];   // along and across the line
    let line = null, blank = false;
    for (const item of content.items) {
        const paint = item.str.trim() ? paintOf(item.str) : {}, text = plain(item.str) + (paint.hyphen ? '\u00ad' : '');
        if (!text.trim()) { blank ||= Boolean(text); continue; }
        const vertical = content.styles[item.fontName]?.vertical, matrix = multiply(viewport.transform, item.transform), size = Math.hypot(matrix[2], matrix[3]), [, , , , x, y] = matrix;
        const long = (vertical ? item.height : item.width) * viewport.scale, single = long < 1.2 * size, last = line?.pieces.at(-1);
        // Characters set one under the other, each in a place of its own, are a line that runs down.
        const under = single && last && (line.turn === down ? Math.abs(y - size - last.to) < 0.5 * size : last.single && DENSE.test(last.text + text) && line.pieces.length === 1 && y - last.y > 0.5 * size && y - last.y < 1.3 * size) && Math.abs(x - line.pieces[0].x) < 0.7 * size;
        if (under && line.turn !== down) { line.turn = down; const [from, across] = placeOn(down, last.x, last.y); Object.assign(last, { from: from - last.size, to: from, stands: true }); line.across = across; }
        const turn = under ? down : Math.atan2(matrix[1], matrix[0]) + (vertical ? down : 0), [start, across] = placeOn(turn, x, y);
        const piece = { vertical, text, colour: paint.colour, size, x, y, single, stands: under, rtl: item.dir === 'rtl', from: under ? start - size : start, to: under ? start : start + long, font: item.fontName, blank: blank || /^\s/u.test(text) };
        blank = /\s$/u.test(text);
        const gap = last && Math.max(piece.from - last.to, last.from - piece.to);
        // It goes on with the line when it stands on it, no further than words stand apart.
        if (under || last && line.turn === turn && Math.abs(across - line.across) < (line.pieces[0].stands ? 1 : 0.6) * line.size && gap < 1.5 * line.size) line.pieces.push(piece);
        else lines.push(line = { turn, across, size, pieces: [piece] });
        if (size > line.size) Object.assign(line, { size, across });
        piece.across = across;
    }
    const made = lines.map(({ turn, across, size, pieces }) => {
        const words = [], rtl = pieces.filter(piece => piece.rtl).length > pieces.length / 3;
        // A line from right to left is read so, in whatever order it was painted.
        const ordered = rtl ? [...pieces].sort((a, b) => b.from - a.from) : pieces;
        let text = '';
        ordered.forEach((piece, i) => {
            // (A blank stands between two neighbours of the file, whichever of them is read first.)
            const before = ordered[i - 1], apart = before && ((pieces.indexOf(piece) > pieces.indexOf(before) ? piece : before).blank || !DENSE.test(before.text.at(-1) + piece.text[0]) && Math.max(piece.from - before.to, before.from - piece.to) > 0.2 * size), step = (piece.to - piece.from) / piece.text.length;
            const script = piece.size < 0.85 * size && Math.abs(piece.across - across) > 0.08 * size ? piece.across < across ? 'sup' : 'sub' : null;
            const [a, b] = turn === down ?  [-piece.size / 2, piece.size / 2] : [-0.8 * piece.size, 0.2 * piece.size];
            for (const { 0: word, index } of piece.text.matchAll(/\p{Script=Han}|[^\s\p{Script=Han}]+/gu)) {
                const from = piece.rtl ? piece.to - (index + word.length) * step : piece.from + index * step, to = from + word.length * step;
                const box = piece.stands ? { x0: piece.x, x1: piece.x + piece.size, y0: from, y1: to } : apply([Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0], { x0: from, y0: piece.across + a, x1: to, y1: piece.across + b });
                words.push({ text: word, score: 1, box: [box.x0, box.y0, box.x1, box.y1], size: piece.size, font: piece.font, ...(piece.colour && { colour: [1, 3, 5].map(at => parseInt(piece.colour.slice(at, at + 2), 16)) }), ...fontOf(piece.font), ...(script && { script }) });
            }
            text += (apart && !/\s$/u.test(text) ? ' ' : '') + piece.text.trim();
        });
        const all = side => words.map(({ box }) => box[side]);
        return { text, score: 1, words, size: median(words.map(word => word.size)), box: [Math.min(...all(0)), Math.min(...all(1)), Math.max(...all(2)), Math.max(...all(3))], turn, ...((pieces.some(piece => piece.stands) || Math.abs(turn) > 0.3) && { turned: true }), ...(pieces.some(piece => piece.stands || piece.vertical) && { stands: true }), ...(rtl && { rtl }) };
    });
    return withReadings(made);
}

/** The size of a line that was read of a picture: as high as it is, and where every character fills a square, no more than one of them is long. */
export function lineSize({ text, box: [x0, y0, x1, y1], turned }) {
    const [across, along] = turned ? [x1 - x0, y1 - y0] : [y1 - y0, x1 - x0], letters = [...text.replace(/\s/gu, '')];
    return letters.length && letters.every(letter => DENSE.test(letter)) ? Math.min(across, along / letters.length) : across;
}

/** Small kana beside a line say how its characters are read: they go to those characters. */
export function withReadings(made) {
    return made.filter(small => {
        if (!/^[\u3040-\u30ff\s]+$/u.test(small.text)) return true;
        // It stands right of a line that runs down, and above any other.
        const away = ({ box, turned }) => turned ? small.box[0] - box[2] : box[1] - small.box[3], base = made.filter(line => { const run = line.turned ? 1 : 0; return small.size < 0.65 * line.size && Math.abs(away(line)) < 0.6 * line.size && small.box[run] < line.box[run + 2] && small.box[run + 2] > line.box[run]; }).sort((a, b) => Math.abs(away(a)) - Math.abs(away(b)))[0], run = base?.turned ? 1 : 0;
        const under = base?.words.filter(({ text, box }) => /\p{Script=Han}/u.test(text) && Math.min(box[run + 2], small.box[run + 2]) - Math.max(box[run], small.box[run]) > 0.3 * Math.min(box[run + 2] - box[run], small.box[run + 2] - small.box[run]));
        if (!under?.length) return true;
        under[0].ruby = (under[0].ruby || '') + small.text; under.slice(1).forEach(word => { if (!word.ruby) word.under = under[0]; });
        return false;
    });
}
