// Keeps the reader's place on the server. Each save names the revision it knows, so an old tab never undoes a newer place.
import { api, toast } from './ui.js';
import { t } from '../frontend/src/i18n/index.js';
import { thisDevice } from './settings.js';

const PAUSE = 700, AGAIN = 8000;

export class PositionKeeper {
    timer = 0; saved = ''; closed = false; failed = false; stored = null; device = thisDevice();
    /** `onElsewhere(position, { moved })`: the book was read on another device; `moved` when it was read here too since. */
    constructor(id, { onElsewhere }) { this.path = `/books/${id}/position`; this.onElsewhere = onElsewhere; }

    start(position, place) {
        const isRecord = position && typeof position === 'object';
        this.revision = isRecord ? position.revision : position;
        this.stored = isRecord && position.revision > 0 ? position : null;
        this.saved = this.wanted = JSON.stringify(place);
    }
    set({ block, char }, progress) {
        const wanted = JSON.stringify({ block, char });
        if (wanted === this.wanted) return;
        this.wanted = wanted; this.progress = progress;
        this.later(PAUSE);
    }
    later(pause) { clearTimeout(this.timer); if (!this.closed) this.timer = setTimeout(() => this.save(), pause); }
    async save(more = {}) {
        clearTimeout(this.timer);
        const { wanted, progress } = this;
        if (wanted === this.saved || this.revision === undefined) return;
        if (this.saving) { await this.saving; return this.save(more); }   // one at a time: each needs the revision of the last
        this.saving = this.send(wanted, progress, more);
        await this.saving;
        this.saving = null;
    }
    async send(wanted, progress, more) {
        const before = this.saved, place = JSON.parse(wanted);
        this.saved = wanted;
        try {
            const { revision } = await api(this.path, { method: 'PUT', body: { place, progress, revision: this.revision, device: this.device }, ...more });
            this.revision = revision;
            this.stored = { place, progress, revision, updated: Date.now(), device: this.device };
            this.failed = false;
        } catch (error) {
            const other = error.answer?.position;
            if (other) { this.revision = other.revision; this.stored = other; if (!this.closed) this.onElsewhere(other, { moved: true }); return; }
            this.saved = before;
            if (!this.failed && !this.closed) toast(t('app.positionRetry'));
            this.failed = true;
            this.later(AGAIN);
        }
    }
    /** The reader came back to this tab: another device may have read on meanwhile. */
    async check() {
        if (this.revision === undefined || this.saving || this.wanted !== this.saved) { await this.save(); return; }
        const position = await api(this.path).catch(() => null);
        if (!position || this.closed || position.revision <= this.revision || this.wanted !== this.saved) return;
        this.revision = position.revision;
        this.stored = position;
        if (position.device?.id !== this.device.id) this.onElsewhere(position, { moved: false });
    }
    close() { this.closed = true; this.save({ keepalive: true }); }
}
