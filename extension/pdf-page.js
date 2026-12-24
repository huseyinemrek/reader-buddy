// Replaces the browser's built-in PDF viewer with PDF.js + a selectable text layer for read-aloud.
import { groupTextLayerBlocks, orderedTextContent } from './pdf-blocks.js';
import { t } from './words.js';

const core = path => new URL(`./core/${path}`, import.meta.url).href;
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

const STYLE = `
html, body { margin: 0; background: #525659; }
.textLayer { position: absolute; inset: 0; overflow: clip; line-height: 1; font-size: 0; color: transparent;
    text-align: initial; transform-origin: 0 0; color-scheme: only light;
    forced-color-adjust: none; text-size-adjust: none; user-select: text;
    --min-font-size: 1;
    --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
    --min-font-size-inv: calc(1 / var(--min-font-size)); }
.textLayer span, .textLayer br { color: transparent; position: absolute; white-space: pre; cursor: text; transform-origin: 0 0; }
.textLayer > :not(.markedContent), .markedContent span:not(.markedContent) {
    z-index: 1; font-size: calc(var(--text-scale-factor) * var(--font-height));
    --scale-x: 1; --rotate: 0deg;
    transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
.markedContent { display: contents; }
::selection { background: rgba(45, 118, 230, .3); color: transparent; }
.reader-pdf-text { display: flex; flex-direction: column; align-items: safe center; gap: 8px; padding: 56px 0 96px; }
.reader-pdf-page { position: relative; flex: none; background: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4); }
.reader-pdf-page canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.reader-pdf-block { color: #FF5722; }
.textLayer span::highlight(word) { background-color: rgba(255, 152, 0, 0.35); text-decoration: none; }
.reader-pdf-bar { position: fixed; top: 0; left: 0; right: 0; z-index: 2; display: flex; align-items: center; justify-content: center;
    gap: 6px; height: 48px; padding: 0 12px; background: #323639; color: #f1f1f1; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
    font: 13px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color-scheme: dark; }
.reader-pdf-bar .title { position: absolute; left: 16px; max-width: 28vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.reader-pdf-bar .right { position: absolute; right: 12px; display: flex; gap: 6px; }
.reader-pdf-bar button, .reader-pdf-bar a { display: grid; place-items: center; min-width: 32px; height: 32px; padding: 0 8px;
    border: 0; border-radius: 16px; background: transparent; color: inherit; font: inherit; text-decoration: none; cursor: pointer; }
.reader-pdf-bar button:hover, .reader-pdf-bar a:hover { background: rgba(255, 255, 255, 0.12); }
.reader-pdf-bar .zoom { min-width: 48px; text-align: center; }
.reader-pdf-bar :focus-visible { outline: 2px solid #FF9800; outline-offset: 1px; }
`;

async function pdfBytes(url) {
    if (!url.startsWith('file:')) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(t('extensionUi.pdfFetchFailed', { status: response.status }));
        return response.arrayBuffer();
    }
    await chrome.runtime.sendMessage({ op: 'ensure-speech' });
    const answer = await chrome.runtime.sendMessage({ op: 'read-file', url });
    if (!answer?.data) throw new Error(answer?.error || t('extensionUi.fileReadFailed'));
    const text = atob(answer.data), bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes;
}

/** Draws a PDF document in place of the browser's viewer and returns `.reader-pdf-text`, or null on HTML pages. */
export async function showPdf(document) {
    if (document.contentType !== 'application/pdf') return null;
    const shown = document.querySelector('.reader-pdf-text');
    if (shown) return shown;

    const pdfjs = await import(core('libs/pdf.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = core('libs/pdf.worker.mjs');
    const pdf = await pdfjs.getDocument({
        data: await pdfBytes(document.location.href),
        cMapUrl: core('libs/cmaps/'),
        cMapPacked: true,
        standardFontDataUrl: core('libs/standard_fonts/'),
        wasmUrl: core('libs/wasm/')
    }).promise;
    const info = (await pdf.getMetadata().catch(() => null))?.info || {};

    document.open();
    document.write('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body></body></html>');
    document.close();
    document.title = info.Title || decodeURIComponent(document.location.pathname.split('/').pop());

    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.append(style);

    const bar = document.createElement('div');
    bar.className = 'reader-pdf-bar';
    bar.dataset.readerUi = '';
    const title = document.createElement('span'); title.className = 'title'; title.textContent = document.title;
    const pageLabel = document.createElement('span'); pageLabel.className = 'page';
    const zoomOut = document.createElement('button'); zoomOut.type = 'button'; zoomOut.textContent = '−';
    zoomOut.title = t('extensionUi.zoomOut'); zoomOut.setAttribute('aria-label', t('extensionUi.zoomOut'));
    const zoomLabel = document.createElement('span'); zoomLabel.className = 'zoom';
    const zoomIn = document.createElement('button'); zoomIn.type = 'button'; zoomIn.textContent = '+';
    zoomIn.title = t('extensionUi.zoomIn'); zoomIn.setAttribute('aria-label', t('extensionUi.zoomIn'));
    const fitButton = document.createElement('button'); fitButton.type = 'button'; fitButton.textContent = t('extensionUi.fit');
    fitButton.title = t('extensionUi.fitWidth');
    const right = document.createElement('span'); right.className = 'right';
    const save = document.createElement('a'); save.textContent = t('extensionUi.download');
    save.title = t('extensionUi.download'); save.download = ''; save.href = document.location.href;
    const native = document.createElement('button'); native.type = 'button'; native.textContent = t('extensionUi.nativeViewer');
    native.title = t('extensionUi.nativeViewerTitle');
    native.addEventListener('click', () => document.location.reload());
    right.append(save, native);
    bar.append(title, pageLabel, zoomOut, zoomLabel, zoomIn, fitButton, right);

    const text = document.createElement('main');
    text.className = 'reader-pdf-text';
    text.lang = info.Language || '';
    document.body.append(bar, text);

    const pages = [];
    const draw = page => {
        page.task?.cancel();
        const ratio = devicePixelRatio || 1;
        page.canvas.width = Math.round(page.viewport.width * ratio);
        page.canvas.height = Math.round(page.viewport.height * ratio);
        page.task = page.source.render({ canvas: page.canvas, viewport: page.viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
        page.task.promise.catch(() => {});
    };
    const observer = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            const page = pages.find(p => p.element === target);
            if (!page) continue;
            if (isIntersecting && !page.task) draw(page);
            else if (!isIntersecting && page.task) { page.task.cancel(); page.task = null; page.canvas.width = page.canvas.height = 0; }
        }
    }, { rootMargin: '150% 0px' });

    const fitZoom = () => Math.min(1.5, (document.documentElement.clientWidth - 32) / pages[0].unit.width);
    let zoom = 0;
    const place = page => {
        page.viewport = page.source.getViewport({ scale: zoom });
        page.element.style.width = `${page.viewport.width}px`;
        page.element.style.height = `${page.viewport.height}px`;
        page.layer.style.setProperty('--total-scale-factor', zoom);
    };
    function setZoom(next) {
        next = Math.min(5, Math.max(0.25, next));
        if (next === zoom) return;
        const top = 52, anchor = pages.find(p => p.element.getBoundingClientRect().bottom > top) || pages[0];
        const rect = anchor.element.getBoundingClientRect(), within = (top - rect.top) / rect.height;
        zoom = next;
        for (const page of pages) {
            place(page);
            page.textLayer.update({ viewport: page.viewport });
            if (page.task) draw(page);
        }
        const after = anchor.element.getBoundingClientRect();
        scrollBy({ top: after.top + within * after.height - top, behavior: 'instant' });
        zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
        dispatchEvent(new Event('resize'));
    }

    zoomIn.addEventListener('click', () => setZoom(ZOOMS.find(step => step > zoom + 0.001) ?? 5));
    zoomOut.addEventListener('click', () => setZoom(ZOOMS.findLast(step => step < zoom - 0.001) ?? 0.25));
    fitButton.addEventListener('click', () => setZoom(fitZoom()));
    addEventListener('wheel', event => {
        if (!event.ctrlKey) return;
        event.preventDefault();
        setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });
    addEventListener('keydown', event => {
        if (!(event.ctrlKey || event.metaKey)) return;
        if (event.key === '+' || event.key === '=') zoomIn.click();
        else if (event.key === '-') zoomOut.click();
        else if (event.key === '0') fitButton.click();
        else return;
        event.preventDefault();
    });
    const showPage = () => {
        const shownIndex = pages.findIndex(p => p.element.getBoundingClientRect().bottom > innerHeight / 3);
        pageLabel.textContent = `${shownIndex < 0 ? pages.length : shownIndex + 1} / ${pdf.numPages}`;
    };
    addEventListener('scroll', showPage, { passive: true });

    for (let number = 1; number <= pdf.numPages; number++) {
        const source = await pdf.getPage(number);
        const page = { source, unit: source.getViewport({ scale: 1 }), task: null };
        pages.push(page);
        if (number === 1) {
            zoom = fitZoom();
            zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
        }
        page.element = document.createElement('section');
        page.element.className = 'reader-pdf-page';
        page.canvas = document.createElement('canvas');
        page.layer = document.createElement('div');
        page.layer.className = 'textLayer';
        page.layer.style.setProperty('--scale-round-x', '1px');
        page.layer.style.setProperty('--scale-round-y', '1px');
        place(page);
        page.element.append(page.canvas, page.layer);
        text.append(page.element);
        page.textLayer = new pdfjs.TextLayer({
            textContentSource: await orderedTextContent(source, pdf),
            container: page.layer,
            viewport: page.viewport
        });
        await page.textLayer.render();
        groupTextLayerBlocks(page.layer, page.textLayer.textDivs, page.element.getBoundingClientRect());
        observer.observe(page.element);
    }
    showPage();
    return text;
}
