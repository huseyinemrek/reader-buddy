// Reading aloud: from a word on, paragraph after paragraph, with the word and its paragraph marked and kept in view.
import { canUseServerSpeech, hasDirectVoice, soundOf } from './voice.js';
import { openExtension } from './bridge.js';
import { h, api, icon, kept, toast } from './ui.js';
import { t, locale } from '../frontend/src/i18n/index.js';
import { guessLanguage, stretches, voiceName } from './spoken.js';
import { letterAt, light, rangeOf } from './text.js';

const AHEAD = 4, SPEEDS = Array.from({ length: 36 }, (_, i) => Number((0.5 + i * 0.1).toFixed(1)));
const DEFAULT_BROWSER_VOICE = '__default__';
let serverVoicesCache = null;

/** The voices of Microsoft, as the server lists them: asked for word by word and played as one file, so any speed is there at once. */
class ServerVoice {
    constructor(name, signal) { this.name = name; this.signal = signal; }
    prepare(text) {
        const timeout = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(60000) : null;
        const signal = timeout && typeof AbortSignal?.any === 'function' ? AbortSignal.any([this.signal, timeout]) : this.signal;
        const sound = soundOf(text, this.name, signal);
        sound.catch(() => { /* Told when its turn comes. */ });
        return sound;
    }
    async say(sound, { onword, speed }) {
        const { audio, words } = await sound, address = URL.createObjectURL(new Blob([Uint8Array.from(atob(audio), letter => letter.charCodeAt(0))])), player = this.player = new Audio(address);
        player.preservesPitch = true; player.playbackRate = speed;
        let next = 0;
        const timer = setInterval(() => { let now = -1; while (next < words.length && words[next][1] <= player.currentTime * 1000 + 30) { now = words[next][0]; next += 1; } if (now >= 0) onword(now); }, 40);
        try {
            await new Promise((resolve, reject) => {
                player.onended = resolve; player.onerror = () => reject(new Error(t('tts.playFailed')));
                this.signal.addEventListener('abort', resolve, { once: true });
                if (!this.paused) player.play().catch(error => { if (error.name !== 'AbortError') reject(error); });
            });
        } finally { clearInterval(timer); player.pause(); URL.revokeObjectURL(address); this.player = null; }
    }
    pause() { this.paused = true; this.player?.pause(); }
    resume() { this.paused = false; this.player?.play(); }
    setSpeed(speed) { if (this.player) this.player.playbackRate = speed; return true; }
}

/** The voices of this browser and its system. */
class BrowserVoice {
    constructor(name, signal, language = '') {
        this.voice = name && name !== DEFAULT_BROWSER_VOICE ? speechSynthesis.getVoices().find(voice => voice.name === name) || null : null;
        this.language = language;
        signal.addEventListener('abort', () => speechSynthesis.cancel(), { once: true });
        this.signal = signal;
    }
    prepare(text) { return text; }
    say(text, { onword, speed }) {
        return new Promise((resolve, reject) => {
            const words = new SpeechSynthesisUtterance(text);
            if (this.voice) words.voice = this.voice;
            words.lang = this.voice?.lang || this.language || '';
            // Chrome's Google voices speak 4^(rate - 1) times as fast, and fall silent above 2.
            words.rate = /^Google /u.test(this.voice?.name) ? 1 + Math.log2(Math.min(4, speed)) / 2 : speed;
            words.onboundary = event => { if (event.name !== 'sentence') onword(event.charIndex); };
            words.onend = resolve; words.onerror = event => this.signal.aborted ? resolve() : reject(new Error(event.error));
            this.words = words;   // Chrome forgets one that nobody holds, and then never tells its end
            speechSynthesis.speak(words);
        });
    }
    pause() { speechSynthesis.pause(); }
    resume() { speechSynthesis.resume(); }
    setSpeed() { return false; }
}

const maxSpeedFor = (kind, name) => kind === 'browser' && /Online \(Natural\)/u.test(name) ? 2 : 4;
const defaultSpeech = { voices: () => api('/speech/voices'), create: (name, signal) => new ServerVoice(name, signal) };

export class Aloud {
    state = 'idle'; at = null; near = true; restartOnResume = false; voicesLoaded = false; browserFallback = false; serverList = [];
    /** `reader`: its view, the place on the screen and `follow(place)`, which brings a place there. */
    constructor(reader, { signal, storage = kept, speech = null, markBlock = null, notify = toast, controls = null, onState = null } = {}) {
        this.reader = reader;
        this.storage = storage;
        this.speech = speech || defaultSpeech;
        this.customSpeech = Boolean(speech);
        this.markBlock = markBlock || ((block, previous) => { previous?.classList.remove('spoken'); block?.classList.add('spoken'); });
        this.notify = notify;
        this.onState = onState;

        const rawSpeed = Number(storage.get('voice.speed', 1)) || 1;
        const savedSpeed = Math.min(4, Math.max(0.5, Math.round(rawSpeed * 10) / 10));
        const speedOptions = () => SPEEDS.map(speed => h('option', { value: String(speed), selected: speed === savedSpeed }, `${speed.toFixed(1)}x`));
        const sourceOptions = () => [h('option', { value: 'api' }, t('tts.engineApi')), h('option', { value: 'browser' }, t('tts.engineBrowser'))];

        if (controls) {
            ({ toggle: this.toggle, prevBtn: this.prevBtn, nextBtn: this.nextBtn, stopBtn: this.stopBtn, speed: this.speed, source: this.source, sourceRow: this.sourceRow, voice: this.voice } = controls);
            if (!this.speed.options.length) this.speed.replaceChildren(...speedOptions());
            else this.speed.value = String(savedSpeed);
            if (!this.source.options.length) this.source.replaceChildren(...sourceOptions());
            this.speed.addEventListener('change', () => this.speedChanged(), { signal });
            this.source.addEventListener('change', () => { this.browserFallback = false; this.storage.set('voice.engine', this.source.value); this.populateVoices(); this.again(); }, { signal });
            this.voice.addEventListener('change', () => { this.storage.set(`voice.${this.source.value}.${this.language}`, this.voice.value); this.updateSpeedLimits(); this.again(); }, { signal });
            this.prevBtn?.addEventListener('click', () => this.step(-1), { signal });
            this.nextBtn?.addEventListener('click', () => this.step(1), { signal });
            this.stopBtn?.addEventListener('click', () => this.stop(), { signal });
            this.toggle.addEventListener('click', () => this.press(), { signal });
            this.show('idle');
        } else {
            this.toggle = h('button', { type: 'button', class: 'round tts-toggle', 'data-state': 'idle', 'aria-expanded': 'false', 'aria-label': t('reader.readAloud'), title: t('reader.readAloud') }, icon('headphones'));
            const rowBtn = (name, labelKey, onclick, extra = '') => h('button', { type: 'button', class: `tts-btn${extra}`, disabled: true, 'aria-label': t(labelKey), title: t(labelKey), onclick }, icon(name));
            this.prevBtn = rowBtn('prevTrack', 'tts.prevParagraph', () => this.step(-1));
            this.nextBtn = rowBtn('nextTrack', 'tts.nextParagraph', () => this.step(1));
            this.stopBtn = rowBtn('close', 'tts.stop', () => this.stop(), ' close-tts-btn');

            this.speed = h('select', { 'aria-label': t('tts.speed'), onchange: () => this.speedChanged() }, speedOptions());
            this.source = h('select', { 'aria-label': t('tts.source'), onchange: () => { this.browserFallback = false; this.storage.set('voice.engine', this.source.value); this.populateVoices(); this.again(); } }, sourceOptions());
            this.sourceRow = h('label', { class: 'tts-control-group', title: t('tts.source'), hidden: true }, icon('cloud'), this.source);
            this.voice = h('select', { 'aria-label': t('tts.voice'), onchange: () => { this.storage.set(`voice.${this.source.value}.${this.language}`, this.voice.value); this.updateSpeedLimits(); this.again(); } });

            this.speechHint = h('div', { class: 'tts-hint', hidden: true },
                h('p', {}, t('tts.needExtensionOrEdge')),
                h('button', { type: 'button', class: 'tts-hint-btn', onclick: () => openExtension() }, t('tts.installExtension'))
            );

            this.panel = h('div', { class: 'aloud tts-player-card glass-panel', role: 'group', 'aria-label': t('tts.groupAria') },
                h('div', { class: 'tts-row' }, this.prevBtn, this.nextBtn, this.stopBtn),
                h('label', { class: 'tts-control-group', title: t('tts.speed') }, icon('gauge'), this.speed),
                this.sourceRow,
                h('label', { class: 'tts-control-group', title: t('tts.voice') }, icon('speaker'), this.voice),
                this.speechHint);

            this.bindPanel(signal);
        }

        // While it reads, a click on a word reads on from there.
        reader.text.addEventListener('click', event => {
            if (this.state === 'idle' || event.defaultPrevented || event.detail > 1 || event.target.closest('a, button') || getSelection().toString()) return;
            const place = reader.view.placeAt({ x: event.clientX, y: event.clientY });
            if (place) { event.preventDefault(); this.read(place); }
        }, { signal });
        // Pre-warm asynchronous browser voice discovery (notably Android Chrome/Edge) before the user presses Play.
        globalThis.speechSynthesis?.getVoices?.();
        globalThis.speechSynthesis?.addEventListener?.('voiceschanged', () => {
            if (!this.voicesLoaded) return;
            if (this.browserFallback && this.state === 'idle' && globalThis.speechSynthesis.getVoices().length) {
                this.browserFallback = false;
                this.source.value = 'browser';
            }
            this.populateVoices();
        }, { signal });
        signal.addEventListener('abort', () => this.stop());
    }

    /** Opens on hover, keyboard focus, or 500ms touch long-press; closes 400ms after leaving. */
    bindPanel(signal) {
        let timer = 0, longPress = 0, pressOpened = false, selectByPointer = false;
        this.panel.inert = true;
        const setOpen = open => {
            clearTimeout(timer);
            if (open && !this.panel.classList.contains('open')) void this.loadVoices(this.reader.place?.index || 0);
            this.panel.classList.toggle('open', open);
            this.panel.inert = !open;
            this.toggle.setAttribute('aria-expanded', String(open));
        };
        this.setPanelOpen = setOpen;
        const inUse = () => {
            const focused = document.activeElement, inside = Boolean(focused && (this.panel.contains(focused) || focused === this.toggle));
            return this.panel.matches(':hover') || this.toggle.matches(':hover') || (inside && (focused.matches(':focus-visible') || focused.localName === 'select'));
        };
        const closeSoon = () => { clearTimeout(timer); timer = setTimeout(() => { if (!inUse()) setOpen(false); }, 400); };
        for (const element of [this.toggle, this.panel]) {
            element.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') setOpen(true); }, { signal });
            element.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') closeSoon(); }, { signal });
            element.addEventListener('focusin', event => { if (event.target.matches(':focus-visible')) setOpen(true); }, { signal });
            element.addEventListener('focusout', closeSoon, { signal });
        }
        for (const select of [this.speed, this.source, this.voice]) {
            select.addEventListener('pointerdown', () => { selectByPointer = true; }, { signal });
            select.addEventListener('change', () => { if (selectByPointer) select.blur(); selectByPointer = false; }, { signal });
        }
        this.toggle.addEventListener('pointerdown', event => {
            pressOpened = false;
            if (event.pointerType !== 'touch') return;
            clearTimeout(longPress);
            longPress = setTimeout(() => { pressOpened = true; setOpen(true); }, 500);
        }, { signal });
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) this.toggle.addEventListener(type, () => clearTimeout(longPress), { signal });
        this.toggle.addEventListener('contextmenu', event => event.preventDefault(), { signal });
        this.toggle.addEventListener('click', () => { if (pressOpened) { pressOpened = false; return; } this.press(); }, { signal });
        document.addEventListener('pointerdown', event => {
            if (event.pointerType === 'touch' && this.panel.classList.contains('open') && !this.panel.contains(event.target) && !this.toggle.contains(event.target)) setOpen(false);
        }, { signal });
        signal.addEventListener('abort', () => { clearTimeout(timer); clearTimeout(longPress); });
    }

    show(state) {
        this.state = state;
        const [name, key] = { idle: ['headphones', 'reader.readAloud'], loading: ['wait', 'app.speechBuffering'], playing: ['pause', 'app.speechPause'], paused: ['play', 'app.speechResume'] }[state];
        const label = t(key);
        this.toggle.dataset.state = state;
        this.toggle.replaceChildren(icon(name));
        this.toggle.title = label; this.toggle.setAttribute('aria-label', label);
        this.toggle.setAttribute('aria-busy', String(state === 'loading'));
        if (this.prevBtn) this.prevBtn.disabled = state === 'idle';
        if (this.nextBtn) this.nextBtn.disabled = state === 'idle';
        if (this.stopBtn) this.stopBtn.disabled = state === 'idle';
        this.onState?.(state);
    }

    press() {
        if (this.state === 'idle') {
            const chosen = getSelection(), range = chosen.rangeCount && chosen.toString().trim() && this.reader.text.contains(chosen.anchorNode) && chosen.getRangeAt(0), block = range && this.reader.view.blockAt(range.startContainer.parentElement);
            const place = block ? { index: this.reader.view.blocks.indexOf(block), char: letterAt(block, range.startContainer, range.startOffset) } : (this.reader.place || (this.reader.view.blocks.length ? { index: 0, char: 0 } : null));
            chosen.removeAllRanges();
            if (place) this.read(place);
        } else if (this.state === 'paused') {
            if (this.restartOnResume) { this.restartOnResume = false; this.read(this.at); return; }
            this.near = true;
            if (!this.reader.sees(this.range, this.at)) this.reader.follow(this.at);
            this.show('playing');
            this.engine.resume();
        } else {
            this.engine?.pause();
            this.show('paused');
        }
    }

    speedChanged() {
        const value = Number(this.speed.value);
        this.storage.set('voice.speed', value);
        if (!this.engine?.setSpeed(value)) this.again();
    }

    updateSpeedLimits() {
        const cap = maxSpeedFor(this.source.value, this.voice.value);
        for (const option of this.speed.options) {
            const over = Number(option.value) > cap;
            option.hidden = over; option.disabled = over;
        }
        if (Number(this.speed.value) > cap) { this.speed.value = String(cap); this.storage.set('voice.speed', cap); }
    }

    /** Loads server and browser voices, detects page language, and fills the selects. */
    async loadVoices(index) {
        const load = this.customSpeech
            ? (this.voicesLoading ||= this.speech.voices().catch(() => { this.voicesLoading = null; return []; }))
            : (serverVoicesCache ||= this.speech.voices().catch(() => { serverVoicesCache = null; return []; }));
        const { blocks } = this.reader.view, sample = blocks.slice(index, index + 30).map(block => block.textContent).join(' ');
        const nextLanguage = guessLanguage(sample, blocks[index]?.closest('[lang]')?.lang) || 'tr';
        const browserReady = Boolean(globalThis.speechSynthesis?.getVoices().length);
        const needsRefresh = (this.voice.value === DEFAULT_BROWSER_VOICE && browserReady) || (this.browserFallback && browserReady && this.state === 'idle');
        if (this.voicesLoaded && this.language === nextLanguage && this.voice.options.length && !needsRefresh) {
            this.updateSpeechHint();
            return this.voice.value;
        }
        this.language = nextLanguage;
        this.serverList = await load;
        this.sourceRow.hidden = !this.serverList.length;
        const wantedEngine = this.storage.get('voice.engine', this.serverList.length ? 'api' : 'browser');
        // Android Edge leaves speechSynthesis.getVoices() empty until its native Read Aloud runs; wait briefly only when browser voices are requested.
        if (wantedEngine === 'browser' && globalThis.speechSynthesis && !globalThis.speechSynthesis.getVoices().length) {
            await new Promise(resolve => {
                let done = false;
                const finish = () => { if (done) return; done = true; clearInterval(poll); clearTimeout(timeout); globalThis.speechSynthesis.removeEventListener('voiceschanged', finish); resolve(); };
                globalThis.speechSynthesis.addEventListener('voiceschanged', finish, { once: true });
                const poll = setInterval(() => { if (globalThis.speechSynthesis.getVoices().length) finish(); }, 150);
                const timeout = setTimeout(finish, 800);
            });
        }
        const ownCount = globalThis.speechSynthesis?.getVoices().length || 0;
        const apiPlayable = this.serverList.length > 0 && (this.customSpeech || hasDirectVoice() || canUseServerSpeech());
        if (wantedEngine === 'browser' && !ownCount && apiPlayable) {
            this.browserFallback = true;
            this.source.value = 'api';
        } else {
            this.browserFallback = false;
            this.source.value = wantedEngine === 'api' && this.serverList.length ? 'api' : 'browser';
        }
        this.voicesLoaded = true;
        return this.populateVoices();
    }

    populateVoices() {
        const isApi = this.source.value === 'api' && this.serverList.length > 0;
        const own = globalThis.speechSynthesis?.getVoices() || [];
        const list = isApi
            ? this.serverList.map(({ name, locale: loc }) => ({ value: name, locale: loc, name: voiceName(name), many: /Multilingual/u.test(name) }))
            : own.map(({ name, lang }) => ({ value: name, locale: lang, name, many: false }));
        if (!isApi && !list.length && globalThis.speechSynthesis) {
            this.voice.replaceChildren(h('option', { value: DEFAULT_BROWSER_VOICE, selected: true }, t('tts.browserDefaultVoice')));
            this.updateSpeedLimits();
            this.updateSpeechHint();
            return DEFAULT_BROWSER_VOICE;
        }
        const home = new Intl.Locale(this.language).maximize().region, near = voice => voice.locale.endsWith(home) ? 0 : 1;
        list.sort((a, b) => near(a) - near(b));
        const speaks = voice => voice.locale.toLowerCase().split(/[-_]/u)[0] === this.language;
        const names = new Intl.DisplayNames([locale()], { type: 'language' });
        const title = voice => { try { return `${voice.name} · ${names.of(voice.locale.replace('_', '-'))}`; } catch { return voice.name; } };
        let langLabel = t('tts.pageLanguage');
        try { langLabel = t('tts.pageLanguageNamed', { language: names.of(this.language) }); } catch { /* keep generic */ }
        const groups = [
            [langLabel, list.filter(voice => !voice.many && speaks(voice))],
            [t('tts.multilingualGroup'), list.filter(voice => voice.many)],
            [t('tts.otherLanguages'), list.filter(voice => !voice.many && !speaks(voice))]
        ].filter(([, items]) => items.length);
        const chosen = [this.storage.get(`voice.${this.source.value}.${this.language}`, ''), groups[0]?.[1][0]?.value].find(value => list.some(voice => voice.value === value)) || '';
        this.voice.replaceChildren(...groups.map(([label, items]) => h('optgroup', { label }, items.map(voice => h('option', { value: voice.value, selected: voice.value === chosen }, title(voice))))));
        this.updateSpeedLimits();
        this.updateSpeechHint();
        return chosen;
    }

    updateSpeechHint() {
        if (!this.speechHint) return;
        this.speechHint.hidden = this.customSpeech || this.source.value !== 'api' || !this.serverList.length || hasDirectVoice() || canUseServerSpeech();
    }

    async read(from) {
        this.run?.abort();
        const run = this.run = new AbortController(), { signal } = run;
        this.at = from; this.range = null; this.near = true; this.restartOnResume = false;
        this.show('loading');
        try {
            const browserReady = Boolean(globalThis.speechSynthesis?.getVoices().length);
            const reuseVoice = this.voicesLoaded && this.voice.value && !(this.voice.value === DEFAULT_BROWSER_VOICE && browserReady) && !(this.browserFallback && browserReady);
            const voice = reuseVoice ? this.voice.value : await this.loadVoices(from.index);
            if (signal.aborted) return;
            if (!voice) throw new Error(t('tts.noVoices'));
            const usesApi = this.source.value === 'api' && this.serverList.length > 0;
            if (usesApi && !this.customSpeech && !hasDirectVoice() && !canUseServerSpeech()) {
                this.updateSpeechHint();
                this.setPanelOpen?.(true);
                throw Object.assign(new Error(t('tts.needExtensionOrEdge')), { fatal: true });
            }
            const engine = this.engine = usesApi ? this.speech.create(voice, signal) : new BrowserVoice(voice, signal, this.language);
            const track = raw => {
                const state = { done: false, failed: false, sound: raw };
                const promise = Promise.resolve(raw).then(value => { state.done = true; return value; }, error => { state.done = true; state.failed = true; throw error; });
                promise.catch(() => {});
                state.promise = promise;
                return state;
            };
            for (let cursor = from; cursor;) {
                const plan = stretches(this.reader.view.blocks, cursor), ready = [];
                // Keep AHEAD stretches preparing in parallel so throttled multilingual voices stay well ahead of playback.
                const more = () => {
                    while (ready.length < AHEAD) {
                        const { done, value } = plan.next();
                        if (done) return;
                        ready.push({ stretch: value, prepared: track(engine.prepare(value.text)) });
                    }
                };
                for (more(); ready.length;) {
                    const { stretch, prepared } = ready.shift();
                    more();
                    let current = prepared;
                    this.mark(stretch.placeOf(0));
                    if (!current.done && this.state !== 'paused') this.show('loading');
                    for (let tries = 0; tries < 3; tries += 1) {
                        try { await current.promise; break; }
                        catch (error) {
                            if (signal.aborted || error?.fatal || error?.status === 403 || error?.code === 'speech-admin-only' || tries === 2) throw error;
                            if (this.state !== 'paused') this.show('loading');
                            await new Promise(resolve => setTimeout(resolve, 400 * (tries + 1)));
                            if (signal.aborted) return;
                            current = track(engine.prepare(stretch.text));
                        }
                    }
                    if (signal.aborted) return;
                    if (this.state !== 'paused') this.show('playing');
                    await engine.say(current.sound, { speed: Number(this.speed.value), onword: letter => { if (!signal.aborted) this.mark(stretch.placeOf(letter)); } });
                    if (signal.aborted) return;
                }
                cursor = await this.reader.more?.(this.at, signal);
                if (signal.aborted) return;
            }
            this.stop();
        } catch (error) { if (!signal.aborted) { this.stop(); this.notify(t('tts.stoppedWithError', { error: error.message })); } }
    }

    /** Marks the word being read. The page goes along unless the reader has scrolled away from it. */
    mark(place) {
        const { view } = this.reader, element = view.blocks[place.index], word = /^[^\s]+/u.exec(element.textContent.slice(place.char))?.[0].length || 1, range = rangeOf(element, place.char, place.char + word);
        if (this.range && !this.reader.sees(this.range, this.at)) this.near = false;   // the reader has scrolled away from the word before
        this.at = place; this.range = range;
        if (this.element !== element) { this.markBlock(element, this.element); this.element = element; }
        if (this.reader.markWord) this.reader.markWord(range, element, place.char, word); else light('word', [range]);
        const seen = this.reader.sees(range, place);
        if (this.near && !seen) this.reader.follow(place); else this.near = seen;
    }

    step(by) {
        if (!this.at) return;
        const { blocks } = this.reader.view;
        let index = this.at.index + by;
        while (blocks[index] && ![...stretches(blocks.slice(index, index + 1), { index: 0, char: 0 })].length) index += by;
        if (blocks[index]) this.read({ index, char: 0 });
    }

    /** Goes on from the same word with what was chosen now; while paused, applies on resume. */
    again() {
        if (this.state === 'playing' || this.state === 'loading') this.read(this.at);
        else if (this.state === 'paused') this.restartOnResume = true;
    }

    stop() {
        this.run?.abort(); this.run = this.engine = null; this.restartOnResume = false;
        this.markBlock(null, this.element); this.element = null;
        if (this.reader.markWord) this.reader.markWord(null); else light('word');
        this.show('idle');
    }
}
