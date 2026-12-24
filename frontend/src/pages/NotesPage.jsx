// My Notes screen (/notes): shelf & book filters, quote jump links, edit and delete dialogs.
import { useEffect, useMemo, useRef, useState } from 'react';
import { locale, t } from '../i18n/index.js';
import { useLocale } from '../hooks/useLocale.js';
import { openPlace } from '../../../reader-core/bridge.js';
import { fetchLibrary, fetchNotes } from '../services/books.js';
import { TopBar } from '../components/layout/TopBar.jsx';
import { NoteActionDialog } from '../components/library/NoteActionDialog.jsx';

export function NotesPage() {
    const { language } = useLocale();
    const [notes, setNotes] = useState([]);
    const [shelves, setShelves] = useState([]);
    const [bookShelves, setBookShelves] = useState(() => new Map());
    const [selectedShelf, setSelectedShelf] = useState('');
    const [selectedBook, setSelectedBook] = useState('');
    const [loaded, setLoaded] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [statusNote, setStatusNote] = useState('');
    const [dialogState, setDialogState] = useState(null);

    const headingRef = useRef(null);
    const listRef = useRef(null);

    useEffect(() => {
        document.title = `${t('notes.libraryTitle')} · ${t('brand')}`;
    }, [language]);

    useEffect(() => {
        let alive = true;
        Promise.all([fetchNotes(), fetchLibrary()]).then(([loadedNotes, library]) => {
            if (!alive) return;
            setNotes(loadedNotes || []);
            setShelves(library.shelves || []);
            setBookShelves(new Map((library.books || []).map(book => [book.id, book.shelf || ''])));
            setLoaded(true);
        }, error => {
            if (alive) setLoadError(error.message);
        });
        return () => { alive = false; };
    }, []);

    const effectiveShelf = shelves.includes(selectedShelf) ? selectedShelf : '';
    const shelfNotes = useMemo(
        () => (effectiveShelf ? notes.filter(note => bookShelves.get(note.book) === effectiveShelf) : notes),
        [notes, bookShelves, effectiveShelf]
    );
    const bookOptions = useMemo(() => (
        [...new Map(shelfNotes.map(note => [note.book, note.title]))]
            .sort(([, a], [, b]) => a.localeCompare(b, locale(), { numeric: true }))
    ), [shelfNotes]);
    const effectiveBook = bookOptions.some(([id]) => id === selectedBook) ? selectedBook : '';
    const visible = effectiveBook ? shelfNotes.filter(note => note.book === effectiveBook) : shelfNotes;

    const statusMessage = !loaded
        ? (loadError || t('notes.loading'))
        : [statusNote, !notes.length ? t('notes.empty') : !visible.length ? t('notes.noMatch') : ''].filter(Boolean).join(' ');

    const restoreFocus = index => requestAnimationFrame(() => {
        const list = listRef.current;
        const target = list?.children[Math.min(index, Math.max(0, list.children.length - 1))]?.querySelector('button');
        (target || headingRef.current)?.focus();
    });

    return (
        <div className="library-shell">
            <TopBar current="/notes" />
            <main className="library-notes-view">
                <header className="library-notes-heading">
                    <h1 ref={headingRef} className="library-notes-title" tabIndex={-1}>{t('notes.libraryTitle')}</h1>
                    <div className="library-notes-filters" hidden={!loaded || !notes.length}>
                        <label>
                            {t('notes.shelf')}
                            <select value={effectiveShelf} onChange={event => { setSelectedShelf(event.target.value); setStatusNote(''); }}>
                                <option value="">{t('notes.allShelves')}</option>
                                {shelves.map(name => <option key={name} value={name}>{name}</option>)}
                            </select>
                        </label>
                        <label>
                            {t('notes.book')}
                            <select value={effectiveBook} onChange={event => { setSelectedBook(event.target.value); setStatusNote(''); }}>
                                <option value="">{t('notes.allBooks')}</option>
                                {bookOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                            </select>
                        </label>
                    </div>
                </header>
                <p className="library-notes-message" role="status">{statusMessage}</p>
                <ul ref={listRef} className="library-notes-list">
                    {loaded && visible.map((note, index) => {
                        const shelf = bookShelves.get(note.book);
                        const page = note.place?.page ? t('common.page', { page: note.place.page }) : '';
                        const locationText = [note.title, page, shelf].filter(Boolean).join(' · ');
                        return (
                            <li key={note.id}>
                                <button type="button" className="library-note-source quote" onClick={() => openPlace(note)}>
                                    <span className="library-note-location">{locationText}</span>
                                    {note.text && <span className="book-notes-text">{note.text}</span>}
                                    <span className="book-notes-excerpt">{`“${note.quote}”`}</span>
                                </button>
                                <div className="library-note-actions">
                                    <button type="button" onClick={() => setDialogState({ kind: 'edit', note, index })}>
                                        {t('notes.edit')}
                                    </button>
                                    <button type="button" onClick={() => setDialogState({ kind: 'delete', note, index })}>
                                        {t('notes.delete')}
                                    </button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </main>
            {dialogState && (
                <NoteActionDialog
                    kind={dialogState.kind}
                    note={dialogState.note}
                    onClose={() => setDialogState(null)}
                    onDone={result => {
                        if (result.deleted) {
                            setNotes(prev => prev.filter(item => item.id !== dialogState.note.id));
                            setStatusNote(t('notes.deleteSuccess'));
                        } else {
                            setNotes(prev => prev.map(item => (item.id === dialogState.note.id ? { ...item, text: result.text } : item)));
                            setStatusNote(t('notes.editSuccess'));
                        }
                        restoreFocus(dialogState.index);
                    }}
                />
            )}
        </div>
    );
}
