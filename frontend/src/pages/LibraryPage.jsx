// Library screen (/): books grid/list/series, shelves, filters, drag-sort, file drop, and edit/confirm dialogs.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { locale, t } from '../i18n/index.js';
import { useLocale } from '../hooks/useLocale.js';
import { useSortable } from '../hooks/useSortable.js';
import { KINDS, classifyKind } from '../../../reader-core/kinds.js';
import { filterBooks, groupSeries, latestReadingBook, mergeOrder, sortBooks } from '../../../reader-core/order.js';
import { toast } from '../../../reader-core/ui.js';
import { kept } from '../services/api.js';
import {
    createShelf,
    deleteBook,
    deleteShelf,
    fetchLibrary,
    resetBookPosition,
    saveLibraryOrder,
    updateBook
} from '../services/books.js';
import { ConfirmDialog } from '../components/layout/ConfirmDialog.jsx';
import { Icon } from '../components/layout/Icon.jsx';
import { TopBar } from '../components/layout/TopBar.jsx';
import { BookCard, ContinueCard, EmptyLibrary } from '../components/library/BookCard.jsx';
import { BookEditDialog } from '../components/library/BookEditDialog.jsx';

const SORT_KEYS = [['recent', 'nav.sortRecent'], ['added', 'nav.sortAdded'], ['title', 'nav.sortTitle'], ['own', 'nav.sortCustom']];
const VIEW_ITEMS = [['covers', 'grid', 'library.covers'], ['rows', 'rows', 'library.list'], ['series', 'series', 'library.series']];

function normalizeView(saved) {
    const view = { kind: 'all', shelf: 'all', toRead: false, show: 'covers', ...saved };
    if (view.kind === '') view.kind = 'all';
    if (view.shelf === '*') { view.toRead = true; view.shelf = 'all'; }
    else if (view.shelf === '-') view.shelf = '';
    else if (view.shelf === '') view.shelf = 'all';
    if (view.show === 'list') view.show = 'rows';
    return view;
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

    const pickerRef = useRef(null);
    const gridRef = useRef(null);
    const searchRef = useRef(null);
    const shelfNameRef = useRef(null);
    const shelfToggleRef = useRef(null);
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

    const handleReorder = useCallback(shown => {
        const currentSort = sortRef.current;
        const currentBooks = booksRef.current;
        const before = { sort: currentSort, order: sortBooks(currentBooks, 'own', locale()).map(book => book.id) };
        const all = sortBooks(currentBooks, currentSort, locale()).map(book => book.id);
        void saveOrder('own', mergeOrder(all, shown));
        toast(t(before.sort === 'own' ? 'cards.orderSaved' : 'cards.orderSwitched'), [t('common.undo'), () => saveOrder(before.sort, before.order)]);
    }, [saveOrder]);

    useSortable(gridRef, { onMove: handleReorder, enabled: view.show !== 'series' });

    const effectiveShelf = view.shelf !== 'all' && view.shelf !== '' && !shelves.includes(view.shelf) ? 'all' : view.shelf;
    const sorted = useMemo(() => sortBooks(books, sort, locale()), [books, sort]);
    const { inScope, shown, terms } = useMemo(
        () => filterBooks(sorted, { ...view, shelf: effectiveShelf, query: rawSearch }),
        [sorted, view, effectiveShelf, rawSearch]
    );
    const resume = !view.toRead ? latestReadingBook(sorted) : null;
    const seriesGroups = useMemo(() => (view.show === 'series' ? groupSeries(shown) : []), [view.show, shown]);
    const hasSeries = seriesGroups.some(group => group.name);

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

    let seriesTone = 0;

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
                    {!loadError && shown.length > 0 && view.show !== 'series' && shown.map((book, index) => (
                        <BookCard
                            key={book.id}
                            book={book}
                            tone={index}
                            onEdit={setEditingBook}
                            onDelete={requestDeleteBook}
                            onReset={requestResetBook}
                            onTextReady={() => void load()}
                        />
                    ))}
                    {!loadError && shown.length > 0 && view.show === 'series' && seriesGroups.map(({ name, books: groupBooks }) => (
                        <Fragment key={name || '__none'}>
                            <h2 className="library-series">
                                <span>{name || t(hasSeries ? 'cards.otherBooks' : 'cards.noSeries')}</span>
                                <span>{t('app.bookCount', { count: groupBooks.length })}</span>
                            </h2>
                            {groupBooks.map(book => (
                                <BookCard
                                    key={book.id}
                                    book={book}
                                    tone={seriesTone++}
                                    onEdit={setEditingBook}
                                    onDelete={requestDeleteBook}
                                    onReset={requestResetBook}
                                    onTextReady={() => void load()}
                                />
                            ))}
                        </Fragment>
                    ))}
                </div>
                <div className="library-empty-slot">
                    {loadError && <p className="library-message library-error">{loadError}</p>}
                    {!loadError && !shown.length && (!books.length && !view.toRead
                        ? <EmptyLibrary onAdd={() => pickerRef.current?.click()} />
                        : <p className="library-message">{t(emptyMessageKey)}</p>)}
                </div>
            </main>
            {editingBook && (
                <BookEditDialog
                    book={editingBook}
                    shelves={shelves}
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
