// What runs in the background for the wikis: asked every few seconds while something does.
import { api, toast } from '../ui.js';
import { t } from '../../frontend/src/i18n/index.js';

const EVERY = 2500, going = ({ state }) => state === 'waiting' || state === 'working';

export function timeLeft(ms) {
    if (ms === null || ms === undefined) return '';
    const minutes = Math.max(1, Math.ceil(ms / 60000)), rounded = minutes < 10 ? minutes : minutes < 60 ? 5 * Math.ceil(minutes / 5) : 10 * Math.ceil(minutes / 10);
    return t('wikiWork.left', { count: rounded });
}

/** `onchange(jobs)` hears every answer; `onend(job)` each job that has come to its end while the page was open. */
export class Work {
    jobs = []; timer = 0;
    constructor({ onchange, onend, signal }) { this.onchange = onchange; this.onend = onend; this.signal = signal; signal.addEventListener('abort', () => clearTimeout(this.timer), { once: true }); }
    find(test) { return this.jobs.find(job => going(job) && test(job)); }
    get running() { return this.jobs.filter(going); }
    take(jobs) {
        const were = new Set(this.running.map(({ id }) => id));
        this.jobs = jobs;
        for (const job of jobs) if (were.has(job.id) && !going(job)) { if (job.state === 'failed') toast(job.error || t('server.wikiFailed')); this.onend(job); }
        this.onchange(jobs);
        clearTimeout(this.timer);
        if (this.running.length && !this.signal.aborted) this.timer = setTimeout(() => this.refresh(), EVERY);
    }
    async refresh() {
        clearTimeout(this.timer);
        try { const jobs = await api('/wiki-work'); if (!this.signal.aborted) this.take(jobs); }
        catch { if (!this.signal.aborted) this.timer = setTimeout(() => this.refresh(), 4 * EVERY); }
    }
    /** Starts something: gives true when it has begun. */
    async start(path, body) { try { this.take((await api(path, { method: 'POST', body })).jobs); return true; } catch (error) { toast(error.message); return false; } }
    async stop(id) { try { this.take(await api(`/wiki-work/${id}`, { method: 'DELETE' })); } catch (error) { toast(error.message); } }
}
