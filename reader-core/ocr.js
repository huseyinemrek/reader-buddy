// Making the text of a PDF that is only pictures: what to read, how well, and how far it is.
import { h, api, toast } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';

/** What a waiting or running job is doing, in words. */
export const progressOf = job => job.state === 'waiting'
    ? t(job.place === 'home' ? 'textLayer.waitingForHome' : 'textLayer.jobQueued')
    : `${t(STAGES[job.stage] || 'textLayer.stageOther')}${job.total ? ` · ${job.done} / ${job.total}` : ''}`;

const STAGES = {
    extract: 'textLayer.stageExtract',
    page: 'textLayer.stagePage',
    layout: 'textLayer.stageLayout',
    read: 'textLayer.stageRead',
    finish: 'textLayer.stageFinish'
};

/** Mounts the PDF text-extraction controls into `box`; stops polling when `signal` aborts or `box` detaches. */
export function mountOcr(box, id, { getPage = () => 1, pages = 1, onready, askConfirm, signal } = {}) {
    const address = `/books/${id}/ocr`;
    let timer = 0, seen = false, stopped = false;
    const stopTimer = () => { clearTimeout(timer); timer = 0; };
    signal?.addEventListener('abort', () => { stopped = true; stopTimer(); }, { once: true });

    const act = async (...request) => {
        try { await api(address, ...request); await draw(); }
        catch (error) { toast(error.message); }
    };

    const buildForm = ({ text, own, job, installed, home }) => {
        const opens = h('select', { onchange: async () => {
            try { await api(address, { method: 'PATCH', body: { own: opens.value === 'own' } }); onready?.(); }
            catch (error) { toast(error.message); }
        } }, [['own', 'pdfPanel.opensOwn'], ['read', 'pdfPanel.opensRead']].map(([value, label]) => h('option', { value, selected: (value === 'own') === own }, t(label))));
        const page = Math.max(1, Math.min(pages, getPage()));
        const from = h('input', { type: 'number', min: '1', max: String(pages), value: String(page) });
        const to = h('input', { type: 'number', min: '1', max: String(pages), value: String(pages) });
        const range = h('div', { class: 'text-layer-range', hidden: true },
            h('label', {}, t('settings.firstPage'), from),
            h('label', {}, t('settings.lastPage'), to));
        const scope = h('select', { onchange: () => { range.hidden = scope.value !== 'range'; } },
            [['page', `${t('settings.scopeCurrent')} (${page})`], ['range', t('settings.scopeRange')], ['all', `${t('settings.scopeAll')} (${t('app.unitPage', { count: pages })})`]]
                .map(([value, label]) => h('option', { value, selected: value === 'all' }, label)));
        const where = h('select', {},
            installed && h('option', { value: 'here' }, t('pdfPanel.placeHere')),
            home && h('option', { value: 'home' }, t(home.ready ? 'pdfPanel.placeHome' : 'pdfPanel.placeHomeOff')));
        const statusMsg = h('p', { class: 'ocr-status', role: 'status', 'aria-live': 'polite' });

        const start = event => {
            event.preventDefault();
            let picked = null;
            if (scope.value === 'page') picked = String(page);
            else if (scope.value === 'range') {
                const a = Number(from.value), b = Number(to.value);
                if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1 || a > pages || b > pages) {
                    statusMsg.textContent = t('pdfPanel.badRange', { total: pages });
                    return;
                }
                picked = `${Math.min(a, b)}-${Math.max(a, b)}`;
            }
            statusMsg.textContent = '';
            act({ method: 'POST', body: { pages: picked, place: where.value } });
        };

        const clearText = async () => {
            const ok = askConfirm ? await askConfirm({ title: t('settings.clearTextLayer'), message: t('pdfPanel.clearConfirm'), confirmLabel: t('common.delete'), danger: true }) : true;
            if (!ok) return;
            await act({ method: 'DELETE' });
            toast(t('pdfPanel.cleared'));
            onready?.();
        };

        return h('form', { class: 'text-layer-form', onsubmit: start },
            job?.state === 'failed' && h('p', { class: 'ocr-failed', role: 'alert' }, t('pdfPanel.lastFailed', { error: job.error })),
            h('p', { class: 'ocr-intro' }, text ? t('pdfPanel.textReadyHint') : t('settings.textLayerIntro')),
            text && h('label', {}, t('pdfPanel.opensWith'), opens),
            text && h('p', { class: 'ocr-hint' }, t('pdfPanel.opensHint')),
            h('label', {}, t('settings.textLayerPages'), scope),
            range,
            home && h('label', {}, t('pdfPanel.where'), where),
            statusMsg,
            h('button', { type: 'submit', class: 'mode-btn active ocr-submit' }, t('settings.startTextLayer')),
            h('div', { class: 'ocr-actions' },
                text && h('a', { class: 'mode-btn', href: `/api/books/${id}/text.pdf`, download: '' }, t('textLayer.downloadEdition')),
                h('a', { class: 'mode-btn', href: `/api/books/${id}/source.pdf`, download: '' }, t('textLayer.downloadSource')),
                text && h('button', { type: 'button', class: 'mode-btn danger-btn', onclick: clearText }, t('settings.clearTextLayer')))
        );
    };

    async function draw() {
        stopTimer();
        if (stopped || !box.isConnected) return;
        const status = await api(address);
        if (stopped || !box.isConnected) return;
        const { job } = status;
        const running = ['waiting', 'working'].includes(job?.state);
        if (!running) {
            if (seen && job?.state === 'done') { seen = false; toast(t('pdfPanel.doneToast')); onready?.(); }
            box.replaceChildren(status.installed || status.home ? buildForm(status) : h('p', { class: 'ocr-intro' }, t('pdfPanel.notInstalled')));
            return;
        }
        seen = true;
        const part = job.total ? 100 * job.done / job.total : 0;
        box.replaceChildren(
            h('p', { class: 'ocr-status', role: 'status' }, progressOf(job)),
            h('span', { class: 'bar' }, h('i', { style: `width: ${part}%` })),
            h('p', { class: 'ocr-hint' }, t('pdfPanel.continueReading')),
            h('button', { type: 'button', class: 'mode-btn danger-btn', onclick: () => act({ method: 'DELETE' }) }, t('pdfPanel.stop'))
        );
        timer = setTimeout(() => draw().catch(error => toast(error.message)), 1000);
    }

    return {
        load: () => draw().catch(error => box.replaceChildren(h('p', { class: 'ocr-failed' }, error.message))),
        stop: stopTimer
    };
}
