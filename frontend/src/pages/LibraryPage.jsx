// Library screen (/): unified covers/series grid & list, shelves, filters, drag-sort, folder stacking, and dialogs.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { locale, t } from '../i18n/index.js';
import { useLocale } from '../hooks/useLocale.js';
import { useSortable } from '../hooks/useSortable.js';
import { KINDS, classifyKind } from '../../../reader-core/kinds.js';
import { buildLibraryItems, filterBooks, groupSeries, latestReadingBook, mergeOrder, sortBooks } from '../../../reader-core/order.js';
import { toast } from '../../../reader-core/ui.js';
import { kept } from '../services/api.js';
import {
    createShelf,
    deleteBook,
    deleteShelf,
    fetchLibrary,
    resetBookPosition,
    saveLibraryOrder,
    saveSeries,
    updateBook
} from '../services/books.js';
import { ConfirmDialog } from '../components/layout/ConfirmDialog.jsx';
import { Icon } from '../components/layout/Icon.jsx';
import { TopBar } from '../components/layout/TopBar.jsx';
import { BookCard, ContinueCard, EmptyLibrary, SeriesCard, SeriesFolderDialog } from '../components/library/BookCard.jsx';
import { BookEditDialog } from '../components/library/BookEditDialog.jsx';

const SORT_KEYS = [['recent', 'nav.sortRecent'], ['added', 'nav.sortAdded'], ['title', 'nav.sortTitle'], ['own', 'nav.sortCustom']];
const VIEW_ITEMS = [['covers', 'grid', 'library.covers'], ['rows', 'rows', 'library.list']];
const seriesFoldKey = name => String(name || '').normalize('NFKC').toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function normalizeView(saved) {
    const view = { kind: 'all', shelf: 'all', toRead: false, show: 'covers', collapsedSeries: [], ...saved };
    if (view.kind === '') view.kind = 'all';
    if (view.shelf === '*') { view.toRead = true; view.shelf = 'all'; }
    else if (view.shelf === '-') view.shelf = '';
    else if (view.shelf === '') view.shelf = 'all';
    if (view.show === 'list') view.show = 'rows';
    if (view.show === 'series' || (view.show !== 'covers' && view.show !== 'rows')) view.show = 'covers';
    if (!Array.isArray(view.collapsedSeries)) view.collapsedSeries = [];
    return view;
}

function nextDefaultSeriesName(existingNames, base) {
    const taken = new Set(existingNames.map(name => name.toLocaleLowerCase('tr')));
    if (!taken.has(base.toLocaleLowerCase('tr'))) return base;
    for (let i = 2; i < 1000; i += 1) {
        const candidate = `${base} ${i}`;
        if (!taken.has(candidate.toLocaleLowerCase('tr'))) return candidate;
    }
    return `${base} ${Date.now()}`;
}

export function LibraryPage({ go, onAddFiles, registerAdded }) {
    const { language } = useLocale();
    const [books, setBooks] = useState([]);
    const [shelves, setShelves] = useState([]);
    const [sort, setSort] = useState('recent');
    const [view, setView] = useState(() => normalizeView(kept.get('library', {})));
    const [rawSearch, setRawSearch] = useState('');
    const [shelfFormOpen, setShelfFormOpen] = useState(false);
    const [shelfName, setShelfName] = useState('');
    const [shelfBusy, setShelfBusy] = useState(false);
    const [shelfStatus, setShelfStatus] = useState('');
    const [classifying, setClassifying] = useState(false);
    const [classifyStatus, setClassifyStatus] = useState('');
    const [loadError, setLoadError] = useState('');
    const [editingBook, setEditingBook] = useState(null);
    const [confirmState, setConfirmState] = useState(null);
    const [editingSeries, setEditingSeries] = useState(null);
    const [pendingSeries, setPendingSeries] = useState(null); // { ids: [targetId, draggedId], name: 'Yeni seri' }
    const [seriesDraft, setSeriesDraft] = useState('');
    const [openSeries, setOpenSeries] = useState(null);

    const pickerRef = useRef(null);
    const gridRef = useRef(null);
    const searchRef = useRef(null);
    const shelfNameRef = useRef(null);
    const shelfToggleRef = useRef(null);
    const itemsRef = useRef([]);
    const allSeriesGroupsRef = useRef([]);
    const seriesQueueRef = useRef(Promise.resolve());
    const seriesSeqRef = useRef(0);
    const aliveRef = useRef(true);
    const booksRef = useRef(books);
    const sortRef = useRef(sort);
    booksRef.current = books;
    sortRef.current = sort;

    const load = useCallback(async () => {
        try {
            setLoadError('');
            const data = await fetchLibrary();
            if (!aliveRef.current) return;
            setBooks(data.books || []);
            setShelves(data.shelves || []);
            if (data.sort) setSort(data.sort);
            if (new URLSearchParams(location.search).has('continue-reading')) {
                history.replaceState(null, '', '/');
                const target = latestReadingBook(data.books || []) || sortBooks(data.books || [], 'recent', locale())[0];
                if (target) go(`/book/${target.id}`);
            }
        } catch (error) {
            if (aliveRef.current) setLoadError(t('app.libraryFailed', { error: error.message }));
        }
    }, [go]);

    useEffect(() => {
        aliveRef.current = true;
        void load();
        return () => { aliveRef.current = false; };
    }, [load]);

    useEffect(() => { document.title = t('brand'); }, [language]);

    useEffect(() => registerAdded?.(book => {
        setBooks(prev => [...prev, book]);
    }), [registerAdded]);

    useEffect(() => {
        const holdsFiles = event => event.dataTransfer?.types.includes('Files');
        const onDragOver = event => {
            if (!holdsFiles(event)) return;
            event.preventDefault();
            document.body.dataset.dropHint = t('library.dropHint');
            document.body.classList.add('dropping');
        };
        const onDragLeave = event => {
            if (!event.relatedTarget) document.body.classList.remove('dropping');
        };
        const onDrop = event => {
            if (!holdsFiles(event)) return;
            event.preventDefault();
            document.body.classList.remove('dropping');
            onAddFiles?.([...event.dataTransfer.files]);
        };
        addEventListener('dragover', onDragOver);
        addEventListener('dragleave', onDragLeave);
        addEventListener('drop', onDrop);
        return () => {
            removeEventListener('dragover', onDragOver);
            removeEventListener('dragleave', onDragLeave);
            removeEventListener('drop', onDrop);
            document.body.classList.remove('dropping');
        };
    }, [onAddFiles]);

    const updateView = useCallback(values => {
        setView(prev => {
            const next = { ...prev, ...values };
            kept.set('library', next);
            return next;
        });
    }, []);

    const saveOrder = useCallback(async (nextSort, order) => {
        setSort(nextSort);
        if (order) {
            const places = new Map(order.map((id, i) => [id, i]));
            setBooks(prev => prev.map(book => ({ ...book, place: places.get(book.id) ?? null })));
        }
        try {
            await saveLibraryOrder(nextSort, order);
        } catch {
            toast(t('cards.orderNotSynced'));
        }
    }, []);

    const changeSort = next => {
        const previous = sort;
        const hadOrder = books.some(book => book.place !== null && book.place !== undefined);
        void saveOrder(next);
        if (previous === 'own' && next !== 'own') toast(t('cards.orderKept'), [t('cards.backToOrder'), () => saveOrder('own')]);
        else if (next === 'own' && !hadOrder) toast(t('cards.dragHint'));
    };

    const expandAllGroupedIds = useCallback((list, sortMode) => {
        const sortedList = sortBooks(list, sortMode, locale());
        return buildLibraryItems(sortedList, { sort: sortMode, loc: locale(), flat: false })
            .flatMap(item => (item.type === 'series' ? item.books.map(book => book.id) : [item.book.id]));
    }, []);

    const effectiveShelf = view.shelf !== 'all' && view.shelf !== '' && !shelves.includes(view.shelf) ? 'all' : view.shelf;
    const sorted = useMemo(() => sortBooks(books, sort, locale()), [books, sort]);
    const { inScope, shown, terms } = useMemo(
        () => filterBooks(sorted, { ...view, shelf: effectiveShelf, query: rawSearch }),
        [sorted, view, effectiveShelf, rawSearch]
    );
    const resume = !view.toRead ? latestReadingBook(sorted) : null;
    const allSeriesGroups = useMemo(() => groupSeries(sorted, { preserveOrder: sort === 'own' }), [sorted, sort]);
    const libraryItems = useMemo(
        () => buildLibraryItems(shown, { sort, loc: locale(), flat: terms.length > 0 }),
        [shown, sort, language, terms.length]
    );
    const seriesNames = useMemo(() => allSeriesGroups.filter(g => g.name).map(g => g.name), [allSeriesGroups]);
    const seriesByBook = useMemo(() => {
        const map = new Map();
        for (const group of allSeriesGroups) {
            if (!group.name) continue;
            for (const book of group.books) map.set(book.id, group.name);
        }
        return map;
    }, [allSeriesGroups]);
    const openedSeries = useMemo(
        () => (openSeries ? allSeriesGroups.find(g => g.name === openSeries) || null : null),
        [openSeries, allSeriesGroups]
    );
    itemsRef.current = libraryItems;
    allSeriesGroupsRef.current = allSeriesGroups;

    const handleReorderSeriesBooks = useCallback((seriesName, orderedBookIds) => {
        const currentSort = sortRef.current;
        const currentBooks = booksRef.current;
        const before = { sort: currentSort, order: sortBooks(currentBooks, 'own', locale()).map(book => book.id) };
        const all = expandAllGroupedIds(currentBooks, currentSort);
        void saveOrder('own', mergeOrder(all, orderedBookIds));
        toast(t(before.sort === 'own' ? 'cards.orderSaved' : 'cards.orderSwitched'), [t('common.undo'), () => saveOrder(before.sort, before.order)]);
    }, [saveOrder, expandAllGroupedIds]);

    const applySeriesChange = useCallback((ids, nextSeries, { rollback, message } = {}) => {
        const idSet = new Set(ids);
        const snapshots = booksRef.current.filter(b => idSet.has(b.id)).map(b => [b.id, b.series ?? null]);
        const seq = ++seriesSeqRef.current;
        setBooks(prev => prev.map(book => (idSet.has(book.id) ? { ...book, series: nextSeries } : book)));
        const run = async () => {
            try {
                const { books: updated } = await saveSeries(ids, nextSeries);
                if (!aliveRef.current) return;
                if (seq === seriesSeqRef.current) {
                    const byId = new Map(updated.map(book => [book.id, book]));
                    setBooks(prev => prev.map(book => (byId.has(book.id) ? { ...book, ...byId.get(book.id) } : book)));
                }
                if (message && seq === seriesSeqRef.current) {
                    const undo = rollback ? () => {
                        const groups = new Map();
                        for (const [id, prior] of snapshots) {
                            const key = prior === null ? '__null' : prior;
                            if (!groups.has(key)) groups.set(key, { value: prior, ids: [] });
                            groups.get(key).ids.push(id);
                        }
                        const undoSeq = ++seriesSeqRef.current;
                        setBooks(prev => prev.map(book => {
                            const hit = snapshots.find(([id]) => id === book.id);
                            return hit ? { ...book, series: hit[1] } : book;
                        }));
                        setEditingSeries(null);
                        setOpenSeries(null);
                        seriesQueueRef.current = seriesQueueRef.current.then(async () => {
                            try {
                                for (const { value, ids: groupIds } of groups.values()) await saveSeries(groupIds, value);
                            } catch {
                                if (aliveRef.current && undoSeq === seriesSeqRef.current) toast(t('library.seriesSaveFailed'));
                            }
                        });
                    } : null;
                    toast(message, undo ? [t('common.undo'), undo] : undefined);
                }
            } catch {
                if (!aliveRef.current) return;
                if (seq === seriesSeqRef.current) {
                    setBooks(prev => prev.map(book => {
                        const hit = snapshots.find(([id]) => id === book.id);
                        return hit ? { ...book, series: hit[1] } : book;
                    }));
                    toast(t('library.seriesSaveFailed'));
                }
            }
        };
        seriesQueueRef.current = seriesQueueRef.current.then(run, run);
        return seriesQueueRef.current;
    }, []);

    const handleStack = useCallback((draggedKey, targetKey) => {
        const draggedBook = booksRef.current.find(book => book.id === draggedKey);
        if (!draggedBook || draggedKey === targetKey) return;
        const targetItem = itemsRef.current.find(item => item.key === targetKey);
        const targetSeriesName = targetItem?.type === 'series'
            ? targetItem.name
            : (seriesByBook.get(targetKey) || '');

        // When using custom order, place the dragged book right at the target's position so the series stays where dropped.
        const placeBesideTarget = anchorId => {
            if (sortRef.current !== 'own' || !anchorId) return;
            const order = expandAllGroupedIds(booksRef.current, 'own').filter(id => id !== draggedBook.id);
            const at = order.indexOf(anchorId);
            if (at >= 0) {
                order.splice(at + 1, 0, draggedBook.id);
                void saveOrder('own', order);
            }
        };

        if (targetSeriesName) {
            const group = allSeriesGroupsRef.current.find(g => g.name === targetSeriesName);
            placeBesideTarget(group?.books[group.books.length - 1]?.id || targetKey);
            void applySeriesChange([draggedBook.id], targetSeriesName, {
                rollback: true,
                message: t('library.seriesAdded', { title: draggedBook.title, name: targetSeriesName })
            });
            return;
        }
        const targetBook = booksRef.current.find(book => book.id === targetKey);
        if (!targetBook) return;
        const existingNames = allSeriesGroupsRef.current.filter(g => g.name).map(g => g.name);
        const newName = nextDefaultSeriesName(existingNames, t('library.newSeriesDefault'));
        // Do NOT create/persist the series yet — wait for the user to confirm with the checkmark (or Enter).
        setEditingSeries(null);
        setPendingSeries({ ids: [targetBook.id, draggedBook.id], name: newName });
        setSeriesDraft(newName);
    }, [applySeriesChange, expandAllGroupedIds, saveOrder, seriesByBook]);

    const stackLabel = useCallback(({ target }) => {
        const targetSeries = target?.dataset.series || '';
        return targetSeries ? t('library.seriesAddBadge', { name: targetSeries }) : t('library.seriesCreateBadge');
    }, []);

    const startRenameSeries = useCallback(name => {
        setEditingSeries(name);
        setSeriesDraft(name);
    }, []);

    const toggleSeriesCollapsed = useCallback(name => {
        const key = seriesFoldKey(name);
        if (!key) return;
        setView(prev => {
            const list = Array.isArray(prev.collapsedSeries) ? prev.collapsedSeries : [];
            const nextList = list.includes(key) ? list.filter(k => k !== key) : [...list, key];
            const next = { ...prev, collapsedSeries: nextList };
            kept.set('library', next);
            return next;
        });
    }, []);

    const collapsedSet = useMemo(() => new Set(view.collapsedSeries || []), [view.collapsedSeries]);

    const renameSeriesTo = useCallback((oldName, nextNameRaw) => {
        const nextName = nextNameRaw.trim();
        setEditingSeries(null);
        if (!nextName || nextName === oldName) return;
        const group = allSeriesGroupsRef.current.find(g => g.name === oldName);
        if (!group?.books.length) return;
        const oldKey = seriesFoldKey(oldName), newKey = seriesFoldKey(nextName);
        if (oldKey && newKey && oldKey !== newKey && view.collapsedSeries?.includes(oldKey)) {
            updateView({ collapsedSeries: view.collapsedSeries.map(k => (k === oldKey ? newKey : k)) });
        }
        setOpenSeries(current => (current === oldName ? nextName : current));
        void applySeriesChange(group.books.map(book => book.id), nextName, {
            rollback: true,
            message: t('library.seriesRenamed')
        });
    }, [applySeriesChange, view.collapsedSeries, updateView]);

    const commitRenameSeries = useCallback(oldName => renameSeriesTo(oldName, seriesDraft), [renameSeriesTo, seriesDraft]);

    const handleReorder = useCallback((orderedKeys, meta = {}) => {
        const currentSort = sortRef.current;
        const currentBooks = booksRef.current;
        const byKey = new Map(itemsRef.current.map(item => [item.key, item]));
        const bookById = new Map(currentBooks.map(book => [book.id, book]));
        const expanded = orderedKeys.flatMap(key => {
            const item = byKey.get(key);
            if (item) return item.type === 'series' ? item.books.map(book => book.id) : [item.book.id];
            return bookById.has(key) ? [key] : [];
        });
        if (!expanded.length) return;

        // If a single book belonging to a series was dragged away from its series neighbors, remove it from the series.
        if (meta.movedId && meta.movedSeries && !meta.isGroup && bookById.has(meta.movedId)) {
            const movedBook = bookById.get(meta.movedId);
            const at = expanded.indexOf(meta.movedId);
            const sameSeries = id => Boolean(id && id !== meta.movedId && seriesByBook.get(id) === meta.movedSeries);
            const touchesMate = sameSeries(expanded[at - 1]) || sameSeries(expanded[at + 1]);
            const seriesHasOthers = currentBooks.some(b => b.id !== meta.movedId && seriesByBook.get(b.id) === meta.movedSeries);
            if (seriesHasOthers && !touchesMate) {
                const all = expandAllGroupedIds(currentBooks, currentSort);
                void saveOrder('own', mergeOrder(all, expanded));
                void applySeriesChange([meta.movedId], '', {
                    rollback: true,
                    message: t('library.seriesRemoved', { title: movedBook.title })
                });
                return;
            }
        }

        const before = { sort: currentSort, order: sortBooks(currentBooks, 'own', locale()).map(book => book.id) };
        const all = expandAllGroupedIds(currentBooks, currentSort);
        void saveOrder('own', mergeOrder(all, expanded));
        toast(t(before.sort === 'own' ? 'cards.orderSaved' : 'cards.orderSwitched'), [t('common.undo'), () => saveOrder(before.sort, before.order)]);
    }, [saveOrder, expandAllGroupedIds, applySeriesChange, seriesByBook]);

    const commitPendingSeries = useCallback(() => {
        if (!pendingSeries) return;
        const nextName = seriesDraft.trim() || pendingSeries.name;
        const [targetId, draggedId] = pendingSeries.ids;
        setPendingSeries(null);
        if (sortRef.current === 'own' && targetId && draggedId) {
            const order = expandAllGroupedIds(booksRef.current, 'own').filter(id => id !== draggedId);
            const at = order.indexOf(targetId);
            if (at >= 0) {
                order.splice(at + 1, 0, draggedId);
                void saveOrder('own', order);
            }
        }
        void applySeriesChange(pendingSeries.ids, nextName, {
            rollback: true,
            message: t('library.seriesCreated', { name: nextName })
        });
    }, [pendingSeries, seriesDraft, applySeriesChange, expandAllGroupedIds, saveOrder]);

    const cancelPendingSeries = useCallback(() => {
        setPendingSeries(null);
    }, []);

    const ungroupSeries = useCallback(name => {
        const group = allSeriesGroupsRef.current.find(g => g.name === name);
        if (!group?.books.length) return;
        if (editingSeries === name) setEditingSeries(null);
        if (openSeries === name) setOpenSeries(null);
        void applySeriesChange(group.books.map(book => book.id), '', {
            rollback: true,
            message: t('library.seriesUngrouped', { name })
        });
    }, [editingSeries, openSeries, applySeriesChange]);

    const removeBookFromSeries = useCallback(book => {
        void applySeriesChange([book.id], '', {
            rollback: true,
            message: t('library.seriesRemoved', { title: book.title })
        });
    }, [applySeriesChange]);

    useSortable(gridRef, {
        onMove: handleReorder,
        onStack: handleStack,
        stackLabel,
        enabled: true,
        canStack: view.show === 'covers' && !terms.length
    });

    function toggleShelfForm(next = !shelfFormOpen) {
        setShelfStatus('');
        setShelfFormOpen(next);
        if (next) requestAnimationFrame(() => shelfNameRef.current?.focus());
    }

    async function handleCreateShelf(event) {
        event.preventDefault();
        const name = shelfName.trim();
        if (!name || shelfBusy) return;
        setShelfBusy(true);
        setShelfStatus('');
        try {
            const nextShelves = await createShelf(name);
            setShelves(nextShelves);
            setShelfName('');
            setShelfFormOpen(false);
            shelfToggleRef.current?.focus();
            setShelfStatus(t('app.shelfReady'));
        } catch (error) {
            setShelfStatus(error.message);
        } finally {
            setShelfBusy(false);
        }
    }

    function handleDeleteShelf() {
        if (!shelves.includes(effectiveShelf)) return;
        const target = effectiveShelf;
        setConfirmState({
            title: t('library.shelfDelete'),
            text: t('app.shelfDeleteConfirm', { name: target }),
            action: t('library.shelfDelete'),
            onConfirm: async () => {
                await deleteShelf(target);
                setShelves(prev => prev.filter(item => item !== target));
                setBooks(prev => prev.map(book => (book.shelf === target ? { ...book, shelf: null } : book)));
                updateView({ shelf: 'all' });
                toast(t('app.shelfDeleted', { name: target }));
            }
        });
    }

    async function classifyUnassigned() {
        if (classifying) return;
        const targets = books.filter(book => !book.kind);
        if (!targets.length) { setClassifyStatus(t('app.nothingToClassify')); return; }
        setClassifying(true);
        setClassifyStatus(t('app.classifying'));
        let done = 0;
        try {
            for (const book of targets) {
                if (!aliveRef.current) return;
                const kind = classifyKind({ fileName: book.source_name || '', title: book.title, format: book.format });
                const updated = await updateBook(book.id, { kind });
                setBooks(prev => prev.map(item => (item.id === book.id ? { ...item, ...updated } : item)));
                done += 1;
                if (targets.length - done) {
                    setClassifyStatus(t('app.classifiedSome', { count: done, remaining: targets.length - done }));
                }
            }
            if (aliveRef.current) setClassifyStatus(t('app.classified', { count: done }));
        } catch (error) {
            if (aliveRef.current) {
                setClassifyStatus(done ? t('app.classifiedPart', { count: done }) : t('app.classifyFailed', { error: error.message }));
            }
        } finally {
            if (aliveRef.current) setClassifying(false);
        }
    }

    const requestDeleteBook = book => setConfirmState({
        title: t('cards.delete'),
        text: t('app.deleteConfirm', { title: book.title }),
        action: t('common.delete'),
        onConfirm: async () => {
            await deleteBook(book.id);
            setBooks(prev => prev.filter(other => other.id !== book.id));
            toast(t('server.bookDeleted'));
        }
    });

    const requestResetBook = book => setConfirmState({
        title: t('app.progressResetAsk'),
        text: t('app.progressResetText', { title: book.title }),
        action: t('app.progressReset'),
        onConfirm: async () => {
            await resetBookPosition(book.id);
            setBooks(prev => prev.map(other => (other.id === book.id ? { ...other, progress: null, read: null } : other)));
            toast(t('app.progressResetDone', { title: book.title }));
        }
    });

    const emptyMessageKey = view.toRead && !inScope.length
        ? 'library.toReadEmpty'
        : terms.length
            ? 'library.searchEmpty'
            : effectiveShelf !== 'all'
                ? 'library.shelfEmpty'
                : 'library.typeEmpty';

    return (
        <div className="library-shell">
            <TopBar current="/" onAdd={() => pickerRef.current?.click()} />
            <input
                ref={pickerRef}
                type="file"
                accept=".pdf,.epub"
                multiple
                hidden
                onChange={event => {
                    onAddFiles?.([...event.target.files]);
                    event.target.value = '';
                }}
            />
            <main className="library-shelf">
                <div className="library-resume-slot">
                    {!loadError && resume && <ContinueCard book={resume} tone={sorted.indexOf(resume)} />}
                </div>
                <div className="library-shelf-heading">
                    <div>
                        <h1 className="library-heading">{t('nav.library')}</h1>
                        <p className="library-count" aria-live="polite" hidden={!books.length}>
                            {t('app.itemCount', { count: shown.length })}
                        </p>
                    </div>
                    <div className="library-heading-actions">
                        <button
                            type="button"
                            className="library-classify-button"
                            aria-pressed={String(Boolean(view.toRead))}
                            onClick={() => updateView({ toRead: !view.toRead })}
                        >
                            <Icon name="mark" />
                            {t('library.toRead')}
                        </button>
                        <select
                            className="library-sort"
                            aria-label={t('library.shelfLabel')}
                            hidden={!shelves.length}
                            value={effectiveShelf}
                            onChange={event => updateView({ shelf: event.target.value })}
                        >
                            <option value="all">{t('library.allShelves')}</option>
                            <option value="">{t('library.noShelf')}</option>
                            {shelves.map(name => <option key={name} value={name}>{name}</option>)}
                        </select>
                        <button
                            type="button"
                            className="library-classify-button"
                            hidden={!shelves.includes(effectiveShelf)}
                            onClick={handleDeleteShelf}
                        >
                            <Icon name="trash" />
                            {t('library.shelfDelete')}
                        </button>
                        <button
                            ref={shelfToggleRef}
                            type="button"
                            className="library-classify-button"
                            aria-expanded={String(shelfFormOpen)}
                            aria-controls="library-shelf-form"
                            onClick={() => toggleShelfForm()}
                        >
                            <Icon name="add" />
                            {t('library.shelfCreate')}
                        </button>
                        <button
                            type="button"
                            className="library-classify-button"
                            hidden={!books.some(book => !book.kind)}
                            disabled={classifying}
                            onClick={() => void classifyUnassigned()}
                        >
                            {t('library.classifyUnassigned')}
                        </button>
                    </div>
                </div>
                <form id="library-shelf-form" className="library-shelf-form" hidden={!shelfFormOpen} onSubmit={handleCreateShelf}>
                    <label htmlFor="library-shelf-name">{t('library.shelfName')}</label>
                    <input
                        ref={shelfNameRef}
                        id="library-shelf-name"
                        maxLength={80}
                        required
                        placeholder={t('library.shelfNameHint')}
                        value={shelfName}
                        onChange={event => setShelfName(event.target.value)}
                    />
                    <button type="submit" className="library-primary" disabled={shelfBusy}>{t('common.save')}</button>
                </form>
                <p className="library-shelf-status" role="status">{shelfStatus}</p>
                <div className="library-shelf-controls" hidden={!books.length}>
                    <div className="library-search">
                        <Icon name="search" />
                        <input
                            ref={searchRef}
                            type="search"
                            maxLength={200}
                            autoComplete="off"
                            aria-label={t('library.searchLabel')}
                            placeholder={t('library.searchPlaceholder')}
                            value={rawSearch}
                            onChange={event => setRawSearch(event.target.value)}
                        />
                        <button
                            type="button"
                            className="library-search-clear"
                            aria-label={t('library.searchClear')}
                            hidden={!rawSearch}
                            onClick={() => { setRawSearch(''); searchRef.current?.focus(); }}
                        >
                            <Icon name="close" />
                        </button>
                    </div>
                    <div className="library-shelf-filters">
                        <select
                            className="library-sort"
                            aria-label={t('library.typeFilter')}
                            value={view.kind}
                            onChange={event => updateView({ kind: event.target.value })}
                        >
                            <option value="all">{t('library.typeAll')}</option>
                            {KINDS.map(kind => <option key={kind} value={kind}>{t(`library.types.${kind}`)}</option>)}
                            <option value="">{t('library.typeUnassigned')}</option>
                        </select>
                        <select
                            className="library-sort"
                            aria-label={t('nav.sortAria')}
                            value={sort}
                            onChange={event => changeSort(event.target.value)}
                        >
                            {SORT_KEYS.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
                        </select>
                        <div className="library-view-switch" role="group" aria-label={t('library.viewLabel')}>
                            {VIEW_ITEMS.map(([value, iconName, key]) => (
                                <button
                                    key={value}
                                    type="button"
                                    data-view={value}
                                    title={t(key)}
                                    aria-pressed={String(view.show === value)}
                                    onClick={() => updateView({ show: value })}
                                >
                                    <Icon name={iconName} />
                                    <span>{t(key)}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
                <p className="library-classify-status" role="status">{classifyStatus}</p>
                <div
                    ref={gridRef}
                    className="library-grid"
                    data-view={view.show === 'rows' ? 'list' : view.show}
                    data-searching={String(terms.length > 0)}
                >
                    {!loadError && libraryItems.flatMap((item, index) => {
                        if (item.type === 'series' && view.show === 'covers' && collapsedSet.has(seriesFoldKey(item.name))) {
                            return [(
                                <SeriesCard
                                    key={item.key}
                                    item={item}
                                    tone={index}
                                    editing={editingSeries === item.name}
                                    draft={seriesDraft}
                                    onDraftChange={setSeriesDraft}
                                    onStartRename={startRenameSeries}
                                    onCommitRename={commitRenameSeries}
                                    onCancelRename={() => setEditingSeries(null)}
                                    onOpen={setOpenSeries}
                                    onExpand={toggleSeriesCollapsed}
                                    onUngroup={ungroupSeries}
                                />
                            )];
                        }
                        if (item.type === 'series') {
                            return item.books.map((book, bIdx) => (
                                <BookCard
                                    key={book.id}
                                    book={book}
                                    tone={index + bIdx}
                                    series={item.name}
                                    seriesStart={bIdx === 0}
                                    seriesEnd={bIdx === item.books.length - 1}
                                    seriesCount={item.books.length}
                                    seriesEditing={editingSeries === item.name}
                                    seriesDraft={seriesDraft}
                                    onSeriesDraftChange={setSeriesDraft}
                                    onStartRenameSeries={startRenameSeries}
                                    onCommitRenameSeries={commitRenameSeries}
                                    onCancelRenameSeries={() => setEditingSeries(null)}
                                    onCollapseSeries={view.show === 'covers' ? toggleSeriesCollapsed : undefined}
                                    onUngroupSeries={ungroupSeries}
                                    onRemoveFromSeries={removeBookFromSeries}
                                    onEdit={setEditingBook}
                                    onDelete={requestDeleteBook}
                                    onReset={requestResetBook}
                                    onTextReady={() => void load()}
                                />
                            ));
                        }
                        const isPendingAnchor = pendingSeries?.ids[0] === item.book.id;
                        const isPendingMember = pendingSeries?.ids.includes(item.book.id);
                        return [(
                            <BookCard
                                key={item.book.id}
                                book={item.book}
                                tone={index}
                                series={isPendingMember ? pendingSeries.name : (seriesByBook.get(item.book.id) || '')}
                                seriesStart={Boolean(isPendingAnchor)}
                                seriesEnd={false}
                                seriesCount={isPendingMember ? pendingSeries.ids.length : 0}
                                seriesEditing={Boolean(isPendingAnchor)}
                                seriesDraft={seriesDraft}
                                onSeriesDraftChange={setSeriesDraft}
                                onCommitRenameSeries={commitPendingSeries}
                                onCancelRenameSeries={cancelPendingSeries}
                                onEdit={setEditingBook}
                                onDelete={requestDeleteBook}
                                onReset={requestResetBook}
                                onTextReady={() => void load()}
                            />
                        )];
                    })}
                </div>
                <div className="library-empty-slot">
                    {loadError && <p className="library-message library-error">{loadError}</p>}
                    {!loadError && !shown.length && (!books.length && !view.toRead
                        ? <EmptyLibrary onAdd={() => pickerRef.current?.click()} />
                        : <p className="library-message">{t(emptyMessageKey)}</p>)}
                </div>
            </main>
            {openedSeries && (
                <SeriesFolderDialog
                    series={openedSeries}
                    onClose={() => setOpenSeries(null)}
                    onRename={renameSeriesTo}
                    onUngroup={ungroupSeries}
                    onReorderBooks={handleReorderSeriesBooks}
                    onRemoveBook={removeBookFromSeries}
                    onEditBook={setEditingBook}
                    onDeleteBook={requestDeleteBook}
                    onResetBook={requestResetBook}
                    onTextReady={() => void load()}
                />
            )}
            {editingBook && (
                <BookEditDialog
                    book={editingBook}
                    shelves={shelves}
                    seriesNames={seriesNames}
                    effectiveSeries={seriesByBook.get(editingBook.id) || ''}
                    onClose={() => setEditingBook(null)}
                    onChange={updated => setBooks(prev => prev.map(item => (item.id === updated.id ? { ...item, ...updated } : item)))}
                    onGone={removed => setBooks(prev => prev.filter(item => item.id !== removed.id))}
                />
            )}
            {confirmState && (
                <ConfirmDialog
                    title={confirmState.title}
                    text={confirmState.text}
                    action={confirmState.action}
                    onConfirm={confirmState.onConfirm}
                    onClose={() => setConfirmState(null)}
                />
            )}
        </div>
    );
}
