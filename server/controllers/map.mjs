// Express controller for the Library Map (Atlas): status, classification, build/update jobs, live model switch,
// snapshot versions, reading-mark persistence, and sandboxed visual generation.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { classifyLibrary, kindDigestOf } from '../../ai/map/classify.mjs';
import { buildVersionMeta, planTargets } from '../../ai/map/build.mjs';
import { normalizeLanguage } from '../../ai/map/prompts.mjs';
import { generateVisualMap } from '../../ai/map/visual.mjs';
import { ask, ModelTrouble } from '../../ai/session.mjs';
import { openMap } from '../models/map.mjs';
import { Refusal, body, languageOf, say, written } from '../http.mjs';

const VERSION_ID = /^[A-Za-z0-9._-]{1,120}$/u;

export function createMapController() {
    const mapOf = library => library.work.mapStore || openMap(library.store);

    async function writer(library, { provider, model, level }) {
        const account = (await library.accounts.list()).find(entry => entry.id === provider);
        const found = account?.models.find(entry => entry.id === model);
        if (!account?.linked || !found) throw new Refusal(409, 'server.badAccountModel');
        const levels = found.levels || [];
        const options = { provider, model, level: levels.includes(level) ? level : levels[0] };
        library.store.keepSetting('writer', options);
        return options;
    }

    const activeJobs = library => library.work.list().filter(j => !['done', 'stopped', 'failed'].includes(j.state) && (j.kind === 'map' || j.kind === 'read'));
    const formatJob = (job, lang) => ({ ...job, error: job.error?.key ? say(lang, job.error.key, job.error.params) : job.error });
    const sayText = (value, lang) => {
        if (!value) return '';
        if (typeof value === 'object' && value.key) return say(lang, value.key, value.params);
        return String(value);
    };

    function formatState(raw, library, lang) {
        if (!raw) return null;
        const jobs = activeJobs(library);
        const running = jobs.length > 0;
        const status = raw.status === 'running' && !running ? 'paused' : raw.status;
        const message = raw.status === 'running' && !running ? say(lang, 'server.mapRestarted') : sayText(raw.message, lang);
        const active = jobs.find(j => j.state === 'working') || jobs[0];
        let progress = raw.progress ? { ...raw.progress, stage: sayText(raw.progress.stage, lang) } : null;
        if (running && jobs.some(j => j.kind === 'read')) {
            const remainingReads = jobs.filter(j => j.kind === 'read').length;
            const total = raw.progress?.total || library.store.books().length;
            const completed = Math.max(0, Math.min(total, total - remainingReads));
            const reading = active?.kind === 'read' ? active : jobs.find(j => j.kind === 'read');
            const stage = reading
                ? (reading.total > 0
                    ? say(lang, 'server.stageReadingParts', { title: reading.title || '', done: reading.done || 0, total: reading.total })
                    : say(lang, 'server.stageReadingBook', { title: reading.title || '' }))
                : say(lang, 'server.stagePreparing');
            progress = {
                ...(progress || {}),
                stage,
                completed,
                total,
                ...(reading?.total > 0 ? { bookDone: reading.done || 0, bookTotal: reading.total } : {})
            };
        }
        return {
            ...raw,
            status,
            message,
            progress,
            left: active?.left ?? null,
            activeJobs: jobs.map(j => formatJob(j, lang))
        };
    }

    async function bookKinds(library) {
        const map = mapOf(library), { store, wikis } = library;
        const saved = new Map(map.bookSummaries().map(d => [d.id, d]));
        const out = [];
        for (const book of store.books()) {
            const st = await fs.stat(library.fileOf(book)).catch(() => null);
            const meta = st ? `${st.size}:${Math.trunc(st.mtimeMs)}` : '';
            const digest = kindDigestOf(book, meta);
            const cached = map.getKind(book.id, digest);
            const fromMap = saved.get(book.id);
            const wiki = wikis.of(book.id);
            const kind = (fromMap?.kind && fromMap.kind !== 'unknown' && fromMap.title === book.title ? fromMap.kind : null)
                || (cached && cached !== 'unknown' ? cached : null)
                || wiki?.kind
                || cached
                || (fromMap?.kind === 'unknown' && fromMap.title === book.title ? 'unknown' : null);
            if (kind) out.push({ id: book.id, kind, course: fromMap?.course || '', autoCourse: fromMap?.autoCourse || '' });
        }
        return out;
    }

    function booksMeta(library) {
        const finished = library.store.setting('finished_books', {});
        return library.store.books().map(book => {
            const pos = library.store.position(book.id);
            return {
                id: book.id,
                title: book.title,
                format: book.format,
                series: book.series ?? null,
                progress: book.progress || 0,
                place: pos?.place || null,
                positionUpdatedAt: pos?.updated || book.read || 0,
                finishedAt: finished[book.id] || null
            };
        });
    }

    function seedCurrent(map) {
        const created = map.state()?.created;
        if (!created || map.listVersions().some(v => v.created === created)) return;
        const graph = map.loadGraph();
        if (graph) map.saveVersion({ created, meta: buildVersionMeta(graph), graph });
    }

    const formatVersion = (v, currentCreated) => ({
        id: v.id,
        created: v.created,
        provider: v.meta?.provider || null,
        model: v.meta?.model ?? null,
        language: normalizeLanguage(v.meta?.language),
        contextMode: v.meta?.contextMode || 'stateless',
        bookCount: Number(v.meta?.bookCount) || 0,
        conceptCount: Number(v.meta?.conceptCount) || 0,
        linkCount: Number(v.meta?.linkCount) || 0,
        isCurrent: Boolean(currentCreated && v.created === currentCreated)
    });

    const hashFile = async filePath => {
        try { return crypto.createHash('sha256').update(await fs.readFile(filePath)).digest('hex'); }
        catch { return null; }
    };

    return {
        status: async req => {
            const lang = languageOf(req), map = mapOf(req.library);
            const graph = map.loadGraph();
            const rawState = map.state();
            const kinds = await bookKinds(req.library);
            const state = formatState(rawState, req.library, lang);
            return { json: { state, graph, kinds, books: booksMeta(req.library), jobs: req.library.work.list().map(j => formatJob(j, lang)), writer: req.library.store.setting('writer', null) }, noStore: true };
        },

        classify: async req => {
            const library = req.library, wanted = await body(req);
            const options = await writer(library, wanted);
            const map = mapOf(library);
            const kinds = await classifyLibrary({
                store: library.store, map, texts: library.texts, fileOf: b => library.fileOf(b),
                web: wanted.web === true, retry: Array.isArray(wanted.retry) ? wanted.retry : [], all: wanted.all === true, signal: req.gone,
                run: request => ask({ accounts: library.accounts, ...options, about: { kind: 'kinds' }, cwd: library.texts.folder, signal: req.gone, ...request })
            }).catch(error => {
                if (error.key) throw new Refusal(error.status || (error instanceof ModelTrouble && error.reason === 'quota' ? 429 : 422), error.key, error.params);
                throw error;
            });
            return { json: { kinds } };
        },

        start: async req => {
            const library = req.library, wanted = await body(req);
            if (activeJobs(library).some(j => j.kind === 'map')) throw new Refusal(409, 'server.libraryRunning');
            const options = await writer(library, wanted);
            const contextMode = wanted.contextMode === 'auto-compact' ? 'auto-compact' : 'stateless';
            const language = normalizeLanguage(written(wanted.language, 40, 'wiki.language') || mapOf(library).state()?.language || 'Türkçe');
            const map = mapOf(library);
            const libIds = new Set(library.store.books().map(b => b.id));
            const savedScopes = Array.isArray(map.state()?.scopes) ? map.state().scopes.filter(s => libIds.has(s?.id)) : null;
            const effectiveScopes = wanted.scopes !== undefined ? wanted.scopes : (savedScopes?.length ? savedScopes : undefined);
            let targets;
            try { targets = planTargets(library.store, effectiveScopes); }
            catch (error) { if (error.key) throw new Refusal(error.status || 400, error.key); throw error; }

            // Queue readings ONLY for selected books that do not yet have a completed wiki (avoid duplicate copies).
            const seenHash = new Set(), readJobs = [];
            for (const target of targets) {
                const hash = await hashFile(library.fileOf(target.book));
                const duplicate = Boolean(hash && seenHash.has(hash));
                if (hash) seenHash.add(hash);
                const wiki = library.wikis.of(target.id);
                if (!duplicate && (!wiki || wiki.read_to != null)) {
                    readJobs.push(library.work.add({
                        kind: 'read', book: target.id, title: target.title,
                        type: target.kind === 'fiction' || target.kind === 'nonfiction' ? target.kind : null,
                        language, anew: false, forMap: true, options
                    }));
                }
            }
            const mapJob = library.work.add({
                kind: 'map', book: null, title: say(languageOf(req), 'wiki.libraryMap'),
                scopes: effectiveScopes, language, contextMode, fullRebuild: wanted.fullRebuild === true, options
            });
            const state = map.saveState({ language, contextMode, provider: options.provider, model: options.model, status: 'running', message: null, limited: false, started: Date.now(), calls: 0, scopes: effectiveScopes ?? null, progress: { stage: { key: 'server.stagePreparing' }, completed: Math.max(0, targets.length - readJobs.length), total: targets.length } });
            const lang = languageOf(req);
            return { status: 202, json: { job: mapJob.id, queuedReads: readJobs.length, state: formatState(state, library, lang), jobs: library.work.list().map(j => formatJob(j, lang)) } };
        },

        switchModel: async req => {
            const library = req.library, wanted = await body(req);
            const options = await writer(library, wanted);
            if (!library.work.switchModel(options)) throw new Refusal(409, 'server.noLibraryJob');
            const state = mapOf(library).saveState({ provider: options.provider, model: options.model });
            const lang = languageOf(req);
            return { json: { state: formatState(state, library, lang), jobs: library.work.list().map(j => formatJob(j, lang)) } };
        },

        stop: req => {
            const { work } = req.library;
            let waitingMap = false;
            for (const job of work.jobs) {
                if (!job.ended && (job.kind === 'map' || job.forMap)) {
                    if (job.kind === 'map' && job.state === 'waiting') waitingMap = true;
                    work.stop(job.id);
                }
            }
            if (waitingMap) mapOf(req.library).saveState({ status: 'paused', message: { key: 'server.mapStopped' } });
            return { json: { stopped: true } };
        },

        forget: req => {
            const { work } = req.library;
            if (activeJobs(req.library).some(j => j.kind === 'map')) throw new Refusal(409, 'server.stopReviewFirst');
            mapOf(req.library).forget();
            for (const job of work.jobs) if (job.kind === 'map' && job.ended) work.dismiss(job.id);
            return { json: { done: true } };
        },

        listVersions: req => {
            const map = mapOf(req.library);
            seedCurrent(map);
            const cur = map.state()?.created || 0;
            return { json: { versions: map.listVersions().map(v => formatVersion(v, cur)) } };
        },

        getVersion: req => {
            const id = req.params.id;
            if (!VERSION_ID.test(id || '')) throw new Refusal(400, 'server.badMapVersion');
            const map = mapOf(req.library);
            seedCurrent(map);
            const row = map.getVersion(id);
            if (!row?.graph) throw new Refusal(404, 'server.noMapRecord');
            return { json: { version: { ...formatVersion(row, map.state()?.created || 0), graph: row.graph } } };
        },

        deleteVersion: req => {
            const id = req.params.id;
            if (!VERSION_ID.test(id || '')) throw new Refusal(400, 'server.badMapVersion');
            const map = mapOf(req.library);
            seedCurrent(map);
            const target = map.getVersion(id);
            if (!target) throw new Refusal(404, 'server.noMapRecord');
            const cur = map.state()?.created || 0;
            const isCurrent = Boolean(cur && target.created === cur);
            if (isCurrent && activeJobs(req.library).some(j => j.kind === 'map')) throw new Refusal(409, 'server.mapInUse');
            map.deleteVersion(id);
            if (isCurrent) {
                const rest = map.listVersions();
                if (rest.length) {
                    const newest = map.getVersion(rest[0].id);
                    if (newest?.graph) {
                        map.saveGraph(newest.graph, {
                            provider: newest.meta?.provider ?? null,
                            model: newest.meta?.model ?? null,
                            language: normalizeLanguage(newest.meta?.language),
                            contextMode: newest.meta?.contextMode || 'stateless',
                            status: 'ready',
                            created: newest.created,
                            message: null,
                            limited: false
                        });
                    }
                } else {
                    map.forget();
                }
            }
            const nextCur = map.state()?.created || 0;
            return { json: { versions: map.listVersions().map(v => formatVersion(v, nextCur)) } };
        },

        visual: async req => {
            const library = req.library, wanted = await body(req);
            const graph = mapOf(library).loadGraph();
            if (!graph) throw new Refusal(404, 'server.mapFirst');
            const docIds = new Set((graph.documents || []).map(d => d.id));
            let bookIds = null;
            if (wanted.bookIds != null) {
                if (!Array.isArray(wanted.bookIds) || !wanted.bookIds.length) throw new Refusal(400, 'server.oneBook');
                bookIds = [...new Set(wanted.bookIds.map(id => String(id || '').trim()).filter(Boolean))];
                if (!bookIds.length) throw new Refusal(400, 'server.oneBook');
                for (const id of bookIds) {
                    library.find(id);
                    if (!docIds.has(id)) throw new Refusal(404, 'server.notOnMap');
                }
            }
            const options = await writer(library, wanted);
            const cutoffs = wanted.cutoffs && typeof wanted.cutoffs === 'object' && !Array.isArray(wanted.cutoffs) ? wanted.cutoffs : {};
            try {
                const result = await generateVisualMap({
                    graph, bookIds, cutoffs, language: wanted.language || graph.language, langCode: languageOf(req),
                    run: request => ask({ accounts: library.accounts, ...options, about: { kind: 'visual' }, cwd: library.texts.folder, signal: req.gone, ...request })
                });
                return { json: result };
            } catch (error) {
                if (error.key) throw new Refusal(error.status || (error instanceof ModelTrouble && error.reason === 'quota' ? 429 : 422), error.key, error.params);
                throw error;
            }
        },

        setFinished: async req => {
            const book = req.library.find(req.params.id);
            const { finished } = await body(req);
            const map = req.library.store.setting('finished_books', {});
            if (finished) map[book.id] = Date.now();
            else delete map[book.id];
            req.library.store.keepSetting('finished_books', map);
            return { json: { id: book.id, finishedAt: map[book.id] || null } };
        }
    };
}
