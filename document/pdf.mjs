// PDF.js in Node: one place that opens a PDF and knows where the package keeps its fonts and decoders.
import * as canvas from '@napi-rs/canvas';
import { createRequire } from 'node:module';
import path from 'node:path';

for (const name of ['DOMMatrix', 'Path2D', 'ImageData']) globalThis[name] ??= canvas[name];
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const home = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

export const { OPS } = pdfjs;

export async function openPdf(bytes) {
    const task = pdfjs.getDocument({
        data: new Uint8Array(bytes), verbosity: 0, isEvalSupported: false, cMapPacked: true,
        standardFontDataUrl: `${home}/standard_fonts/`, cMapUrl: `${home}/cmaps/`, wasmUrl: `${home}/wasm/`
    });
    return task.promise;
}

/** A page drawn once; `cut` takes its pictures from it. With `part` ({ x, y, width, height } in pixels) only that much of it. */
export async function drawPage(page, scale = 2, part = null) {
    const viewport = page.getViewport({ scale, offsetX: -(part?.x || 0), offsetY: -(part?.y || 0) }), sheet = canvas.createCanvas(part?.width || Math.ceil(viewport.width), part?.height || Math.ceil(viewport.height)), context = sheet.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, sheet.width, sheet.height);
    await page.render({ canvas: sheet, canvasContext: context, viewport }).promise;
    return { sheet, scale };
}

/** The part inside `box` (page units, origin top left) as { data, type, width, height, ink }; `lying` sets a page upright that lies on its side. */
export async function cut({ sheet, scale }, box, lying = 0) {
    const width = Math.max(1, Math.round((box.x1 - box.x0) * scale)), height = Math.max(1, Math.round((box.y1 - box.y0) * scale)), side = lying % 180 !== 0;
    const picture = canvas.createCanvas(side ? height : width, side ? width : height), context = picture.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, picture.width, picture.height);
    context.translate(picture.width / 2, picture.height / 2);
    context.rotate(-lying * Math.PI / 180);
    context.drawImage(sheet, box.x0 * scale, box.y0 * scale, width, height, -width / 2, -height / 2, width, height);
    // A drawing in one ink keeps only the ink, so it takes the colour of the text and shows no box on a dark page.
    const pixels = context.getImageData(0, 0, picture.width, picture.height), { data } = pixels, all = data.length / 4;
    let coloured = 0, middle = 0;
    for (let i = 0; i < data.length; i += 4) {
        const low = Math.min(data[i], data[i + 1], data[i + 2]), high = Math.max(data[i], data[i + 1], data[i + 2]);
        if (high - low > 32) coloured += 1;
        if (low > 70 && high < 190 || high - low > 32 && low > 20 && low < 200) middle += 1;
    }
    const ink = coloured < 0.002 * all && middle < 0.12 * all, photo = !ink && middle > 0.3 * all;
    if (ink) {
        for (let i = 0; i < data.length; i += 4) { data[i + 3] = 255 - Math.round((data[i] + data[i + 1] + data[i + 2]) / 3); data[i] = data[i + 1] = data[i + 2] = 0; }
        context.putImageData(pixels, 0, 0);
    }
    return { data: photo ? await picture.encode('jpeg', 88) : await picture.encode('png'), type: photo ? 'jpeg' : 'png', width: picture.width, height: picture.height, ...(ink ? { ink } : {}) };
}
