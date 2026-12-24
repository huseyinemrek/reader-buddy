/** Work that goes on by itself and is told as it happens. Whoever listens, also later, hears it from the beginning. */
export class Telling {
    told = []; over = false; waiting = []; stopper = new AbortController();
    get signal() { return this.stopper.signal; }
    stop() { this.stopper.abort(new Error('Durduruldu.')); }
    tell(event) { this.told.push(event); this.wake(); }
    end() { this.over = true; this.wake(); }
    wake() { for (const go of this.waiting.splice(0)) go(); }
    async *[Symbol.asyncIterator]() {
        for (let i = 0; ;) {
            while (i < this.told.length) yield this.told[i++];
            if (this.over) return;
            await new Promise(resolve => this.waiting.push(resolve));
        }
    }
}
