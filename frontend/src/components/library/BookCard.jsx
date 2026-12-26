// Book card, Android-style series folder card, series folder dialog, continue card, and empty library state.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { KINDS } from '../../../../reader-core/kinds.js';
import { useSortable } from '../../hooks/useSortable.js';
import { Icon } from '../layout/Icon.jsx';
import { TextMenu } from './TextMenu.jsx';

export const readingPercent = book => Math.max(0, Math.min(100, Number(book.progress) || 0));

export function BookCover({ book, tone = 0 }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => { setFailed(false); }, [book.cover]);

    if (!book.cover || failed) {
        return (
            <span className="cover book-cover book-cover-placeholder" data-tone={String(tone % 3)} aria-hidden="true">
                <span>{book.title}</span>
            </span>
        );
    }
    return (
        <img
            className="cover book-cover"
            src={book.cover}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
        />
    );
}

function MiniCover({ book, tone = 0 }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => { setFailed(false); }, [book.cover]);

    if (!book.cover || failed) {
        return (
            <span className="series-mini-cover series-mini-placeholder" data-tone={String(tone % 3)} aria-hidden="true">
                <span>{book.title}</span>
            </span>
        );
    }
    return (
        <img
            className="series-mini-cover"
            src={book.cover}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
        />
    );
}

function ProgressIndicator({ book }) {
    const percent = Math.round(readingPercent(book));
    return (
        <>
            <span className="book-progress-text">{t('cards.read', { percent })}</span>
            <span className="book-progress-track" aria-hidden="true">
                <span className="book-progress-fill" style={{ width: `${percent}%` }} />
            </span>
        </>
    );
}

export function BookCard({
    book,
    tone = 0,
    series = '',
    seriesStart = false,
    seriesEnd = false,
    seriesCount = 0,
    seriesEditing = false,
    seriesDraft = '',
    onSeriesDraftChange,
    onStartRenameSeries,
    onCommitRenameSeries,
    onCancelRenameSeries,
    onCollapseSeries,
    onUngroupSeries,
    onEdit,
    onDelete,
    onReset,
    onTextReady,
    onRemoveFromSeries
}) {
    const address = `/book/${book.id}`;
    const percent = Math.round(readingPercent(book));
    const kindLabel = KINDS.includes(book.kind) ? t(`library.types.${book.kind}`) : '';
    const eyebrowInputRef = useRef(null);

    useEffect(() => {
        if (!seriesStart || !seriesEditing) return;
        const input = eyebrowInputRef.current;
        if (!input) return;
        input.closest('.book-card')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        input.focus();
        input.select();
    }, [seriesStart, seriesEditing]);

    return (
        <article
            className={`book book-card${series ? ' is-in-series' : ''}`}
            data-id={book.id}
            data-item-type="book"
            data-series={series}
            data-series-start={seriesStart ? 'true' : undefined}
            data-series-end={seriesEnd ? 'true' : undefined}
        >
            {seriesStart && series && (
                <div className="series-eyebrow" data-series-handle={series} title={t('library.seriesDragHint')}>
                    <span className="series-drag-grip" aria-hidden="true">
                        <Icon name="grip" />
                    </span>
                    <span className="series-eyebrow-tag" aria-hidden="true">
                        <Icon name="series" />
                        <span>{t('library.seriesBadge')}</span>
                    </span>
                    {seriesEditing ? (
                        <form
                            className="series-eyebrow-edit"
                            onSubmit={event => { event.preventDefault(); onCommitRenameSeries?.(series); }}
                        >
                            <input
                                ref={eyebrowInputRef}
                                type="text"
                                className="library-series-input"
                                maxLength={120}
                                aria-label={t('library.seriesNameLabel')}
                                value={seriesDraft}
                                onChange={event => onSeriesDraftChange?.(event.target.value)}
                                onKeyDown={event => {
                                    if (event.key === 'Enter') { event.preventDefault(); onCommitRenameSeries?.(series); }
                                    else if (event.key === 'Escape') { event.preventDefault(); onCancelRenameSeries?.(); }
                                }}
                            />
                            <button
                                type="submit"
                                className="library-series-action"
                                title={t('common.save')}
                                aria-label={t('common.save')}
                                onMouseDown={event => event.preventDefault()}
                            >
                                <Icon name="check" />
                            </button>
                            <button
                                type="button"
                                className="library-series-action"
                                title={t('common.cancel')}
                                aria-label={t('common.cancel')}
                                onMouseDown={event => event.preventDefault()}
                                onClick={event => { event.stopPropagation(); onCancelRenameSeries?.(); }}
                            >
                                <Icon name="close" />
                            </button>
                        </form>
                    ) : (
                        <>
                            <button
                                type="button"
                                className="series-eyebrow-name"
                                title={t('library.seriesRename')}
                                onClick={event => { event.stopPropagation(); onStartRenameSeries?.(series); }}
                            >
                                <span>{series}</span>
                                <Icon name="edit" />
                            </button>
                            <span className="series-eyebrow-count">{seriesCount}</span>
                            {onCollapseSeries && (
                                <button
                                    type="button"
                                    className="series-eyebrow-mode"
                                    title={t('library.seriesCollapseAction')}
                                    aria-label={t('library.seriesCollapseAction')}
                                    onClick={event => { event.stopPropagation(); onCollapseSeries(series); }}
                                >
                                    <Icon name="folder" />
                                </button>
                            )}
                            {onUngroupSeries && (
                                <button
                                    type="button"
                                    className="series-eyebrow-ungroup"
                                    title={t('library.seriesUngroup')}
                                    aria-label={t('library.seriesUngroupNamed', { name: series })}
                                    onClick={event => { event.stopPropagation(); onUngroupSeries(series); }}
                                >
                                    <Icon name="close" />
                                </button>
                            )}
                        </>
                    )}
                </div>
            )}
            <a className="book-open" href={address} aria-label={book.title} aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight">
                <BookCover book={book} tone={tone} />
                <span className="book-info">
                    <span className="book-title name" title={book.title}>{book.title}</span>
                    {book.source_name && <span className="book-file-name" title={book.source_name}>{book.source_name}</span>}
                    {kindLabel && <span className="book-type">{kindLabel}</span>}
                </span>
            </a>
            {percent > 0 && (
                <div className="book-progress">
                    <ProgressIndicator book={book} />
                    {onReset && (
                        <button
                            type="button"
                            className="book-progress-reset"
                            title={t('cards.resetProgress')}
                            aria-label={t('cards.resetProgressNamed', { title: book.title })}
                            onClick={event => { event.stopPropagation(); onReset(book); }}
                        >
                            <Icon name="undo" />
                        </button>
                    )}
                </div>
            )}
            <div className="book-card-tools">
                {book.format === 'pdf' && onTextReady && <TextMenu book={book} onReady={onTextReady} />}
                {onRemoveFromSeries && (
                    <button
                        type="button"
                        className="remove-series-icon"
                        title={t('library.seriesRemoveBadge')}
                        aria-label={t('library.seriesRemoveBookNamed', { title: book.title })}
                        onClick={event => { event.stopPropagation(); onRemoveFromSeries(book); }}
                    >
                        <Icon name="arrowLeft" />
                    </button>
                )}
                {onEdit && (
                    <button
                        type="button"
                        className="edit-book-icon"
                        title={t('cards.edit')}
                        aria-label={t('cards.editNamed', { title: book.title })}
                        onClick={event => { event.stopPropagation(); onEdit(book); }}
                    >
                        <Icon name="more" />
                    </button>
                )}
                {onDelete && (
                    <button
                        type="button"
                        className="delete-book-icon"
                        title={t('cards.delete')}
                        aria-label={t('cards.deleteNamed', { title: book.title })}
                        onClick={event => { event.stopPropagation(); onDelete(book); }}
                    >
                        <Icon name="trash" />
                    </button>
                )}
            </div>
        </article>
    );
}

export function SeriesBlock({
    item,
    tone = 0,
    editing = false,
    draft = '',
    onDraftChange,
    onStartRename,
    onCommitRename,
    onCancelRename,
    onUngroup,
    onReorderBooks,
    onRemoveBook,
    onEditBook,
    onDeleteBook,
    onResetBook,
    onTextReady
}) {
    const innerGridRef = useRef(null);
    const inputRef = useRef(null);
    const { key, name, books } = item;

    useEffect(() => {
        if (!editing) return;
        const input = inputRef.current;
        if (!input) return;
        input.closest('.series-block')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        input.focus();
        input.select();
    }, [editing]);

    useSortable(innerGridRef, {
        onMove: orderedIds => onReorderBooks(name, orderedIds),
        enabled: true,
        canStack: false,
        nested: true
    });

    return (
        <section className="series-block" data-id={key} data-item-type="series" data-series={name}>
            <div className="series-block-head" data-series-handle="true" title={t('library.seriesDragHint')}>
                <span className="series-drag-grip" aria-hidden="true">
                    <Icon name="grip" />
                </span>
                {editing ? (
                    <form
                        className="library-series-edit"
                        onSubmit={event => { event.preventDefault(); onCommitRename(name); }}
                    >
                        <input
                            ref={inputRef}
                            type="text"
                            className="library-series-input"
                            maxLength={120}
                            aria-label={t('library.seriesNameLabel')}
                            value={draft}
                            onChange={event => onDraftChange(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === 'Enter') {
                                    event.preventDefault();
                                    onCommitRename(name);
                                } else if (event.key === 'Escape') {
                                    event.preventDefault();
                                    onCancelRename();
                                }
                            }}
                            onBlur={() => onCommitRename(name)}
                        />
                        <button
                            type="submit"
                            className="library-series-action"
                            title={t('common.save')}
                            aria-label={t('common.save')}
                            onMouseDown={event => event.preventDefault()}
                        >
                            <Icon name="check" />
                        </button>
                        <button
                            type="button"
                            className="library-series-action"
                            title={t('common.cancel')}
                            aria-label={t('common.cancel')}
                            onMouseDown={event => event.preventDefault()}
                            onClick={onCancelRename}
                        >
                            <Icon name="close" />
                        </button>
                    </form>
                ) : (
                    <>
                        <button
                            type="button"
                            className="library-series-name"
                            title={t('library.seriesRename')}
                            onClick={() => onStartRename(name)}
                        >
                            <span>{name}</span>
                            <Icon name="edit" />
                        </button>
                        <span className="library-series-count">{t('app.bookCount', { count: books.length })}</span>
                    </>
                )}
                <button
                    type="button"
                    className="series-block-ungroup"
                    title={t('library.seriesUngroup')}
                    aria-label={t('library.seriesUngroupNamed', { name })}
                    onClick={() => onUngroup(name)}
                >
                    <Icon name="close" />
                    <span>{t('library.seriesUngroup')}</span>
                </button>
            </div>
            <div ref={innerGridRef} className="library-grid series-block-grid" data-view="covers">
                {books.map((book, index) => (
                    <BookCard
                        key={book.id}
                        book={book}
                        tone={tone + index}
                        series={name}
                        onEdit={onEditBook}
                        onDelete={onDeleteBook}
                        onReset={onResetBook}
                        onTextReady={onTextReady}
                        onRemoveFromSeries={onRemoveBook}
                    />
                ))}
            </div>
        </section>
    );
}

export function SeriesCard({
    item,
    tone = 0,
    editing = false,
    draft = '',
    onDraftChange,
    onStartRename,
    onCommitRename,
    onCancelRename,
    onOpen,
    onExpand,
    onUngroup
}) {
    const inputRef = useRef(null);
    const { key, name, books } = item;
    const preview = books.slice(0, 4);
    const totalPercent = books.length ? Math.round(books.reduce((sum, b) => sum + readingPercent(b), 0) / books.length) : 0;

    useEffect(() => {
        if (!editing) return;
        const input = inputRef.current;
        if (!input) return;
        input.closest('.series-card')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        input.focus();
        input.select();
    }, [editing]);

    return (
        <article className="book book-card series-card" data-id={key} data-item-type="series" data-series={name}>
            <div
                role="button"
                tabIndex={0}
                className="series-open"
                aria-label={t('library.seriesOpen', { name, count: books.length })}
                aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight"
                onClick={() => onOpen(name)}
                onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onOpen(name);
                    }
                }}
            >
                <span className="cover series-folder-cover" aria-hidden="true">
                    <span className="series-folder-thumbs">
                        {Array.from({ length: 4 }, (_, i) => (
                            preview[i]
                                ? <MiniCover key={preview[i].id} book={preview[i]} tone={tone + i} />
                                : <span key={`slot-${i}`} className="series-mini-slot" />
                        ))}
                    </span>
                    <span className="series-folder-count">{books.length}</span>
                </span>
            </div>
            {editing ? (
                <form
                    className="series-card-edit"
                    onSubmit={event => { event.preventDefault(); onCommitRename(name); }}
                >
                    <input
                        ref={inputRef}
                        type="text"
                        className="library-series-input"
                        maxLength={120}
                        aria-label={t('library.seriesNameLabel')}
                        value={draft}
                        onChange={event => onDraftChange(event.target.value)}
                        onKeyDown={event => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                onCommitRename(name);
                            } else if (event.key === 'Escape') {
                                event.preventDefault();
                                onCancelRename();
                            }
                        }}
                        onBlur={() => onCommitRename(name)}
                    />
                    <button
                        type="submit"
                        className="library-series-action"
                        title={t('common.save')}
                        aria-label={t('common.save')}
                        onMouseDown={event => event.preventDefault()}
                    >
                        <Icon name="check" />
                    </button>
                </form>
            ) : (
                <div className="book-info">
                    <button
                        type="button"
                        className="book-title name series-title-btn"
                        title={t('library.seriesRename')}
                        onClick={event => { event.stopPropagation(); onStartRename(name); }}
                    >
                        {name}
                    </button>
                    <span className="book-type">{t('library.seriesSubtitle', { count: books.length })}</span>
                </div>
            )}
            {totalPercent > 0 && (
                <div className="book-progress">
                    <span className="book-progress-text">{t('cards.read', { percent: totalPercent })}</span>
                    <span className="book-progress-track" aria-hidden="true">
                        <span className="book-progress-fill" style={{ width: `${totalPercent}%` }} />
                    </span>
                </div>
            )}
            <div className="book-card-tools">
                {onExpand && (
                    <button
                        type="button"
                        className="remove-series-icon"
                        title={t('library.seriesExpandAction')}
                        aria-label={t('library.seriesExpandAction')}
                        onClick={event => { event.stopPropagation(); onExpand(name); }}
                    >
                        <Icon name="series" />
                    </button>
                )}
                <button
                    type="button"
                    className="edit-book-icon"
                    title={t('library.seriesRename')}
                    aria-label={t('library.seriesRenameNamed', { name })}
                    onClick={event => { event.stopPropagation(); onStartRename(name); }}
                >
                    <Icon name="edit" />
                </button>
                <button
                    type="button"
                    className="delete-book-icon"
                    title={t('library.seriesUngroup')}
                    aria-label={t('library.seriesUngroupNamed', { name })}
                    onClick={event => { event.stopPropagation(); onUngroup(name); }}
                >
                    <Icon name="close" />
                </button>
            </div>
        </article>
    );
}

export function SeriesFolderDialog({
    series,
    onClose,
    onRename,
    onUngroup,
    onReorderBooks,
    onRemoveBook,
    onEditBook,
    onDeleteBook,
    onResetBook,
    onTextReady
}) {
    const dialogRef = useRef(null);
    const gridRef = useRef(null);
    const inputRef = useRef(null);
    const [renaming, setRenaming] = useState(false);
    const [draft, setDraft] = useState(series.name);

    useEffect(() => {
        setDraft(series.name);
        setRenaming(false);
    }, [series.name]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (!dialog.open) dialog.showModal();
        return () => { if (dialog.open) dialog.close(); };
    }, []);

    useEffect(() => {
        if (!renaming) return;
        inputRef.current?.focus();
        inputRef.current?.select();
    }, [renaming]);

    useSortable(gridRef, {
        onMove: orderedIds => onReorderBooks(series.name, orderedIds),
        enabled: true,
        canStack: false
    });

    const commit = () => {
        const trimmed = draft.trim();
        setRenaming(false);
        if (trimmed && trimmed !== series.name) onRename(series.name, trimmed);
        else setDraft(series.name);
    };

    return (
        <dialog
            ref={dialogRef}
            className="window series-folder-dialog"
            aria-label={series.name}
            onClick={event => { if (event.target === dialogRef.current) onClose(); }}
            onCancel={event => { event.preventDefault(); onClose(); }}
        >
            <div className="sheet series-folder-sheet">
                <header className="series-folder-header">
                    {renaming ? (
                        <form
                            className="library-series-edit"
                            onSubmit={event => { event.preventDefault(); commit(); }}
                        >
                            <input
                                ref={inputRef}
                                type="text"
                                className="library-series-input"
                                maxLength={120}
                                aria-label={t('library.seriesNameLabel')}
                                value={draft}
                                onChange={event => setDraft(event.target.value)}
                                onKeyDown={event => {
                                    if (event.key === 'Enter') { event.preventDefault(); commit(); }
                                    else if (event.key === 'Escape') { event.preventDefault(); setRenaming(false); setDraft(series.name); }
                                }}
                                onBlur={commit}
                            />
                            <button
                                type="submit"
                                className="library-series-action"
                                title={t('common.save')}
                                aria-label={t('common.save')}
                                onMouseDown={event => event.preventDefault()}
                            >
                                <Icon name="check" />
                            </button>
                        </form>
                    ) : (
                        <div className="series-folder-heading">
                            <button
                                type="button"
                                className="library-series-name"
                                title={t('library.seriesRename')}
                                onClick={() => setRenaming(true)}
                            >
                                <span>{series.name}</span>
                                <Icon name="edit" />
                            </button>
                            <span className="library-series-count">{t('app.bookCount', { count: series.books.length })}</span>
                        </div>
                    )}
                    <div className="series-folder-actions">
                        <button
                            type="button"
                            className="series-folder-ungroup-btn"
                            onClick={() => { onUngroup(series.name); onClose(); }}
                        >
                            {t('library.seriesUngroup')}
                        </button>
                        <button
                            type="button"
                            className="round"
                            aria-label={t('common.close')}
                            title={t('common.close')}
                            onClick={onClose}
                        >
                            <Icon name="close" />
                        </button>
                    </div>
                </header>
                <div ref={gridRef} className="library-grid series-folder-grid" data-view="covers">
                    {series.books.map((book, index) => (
                        <BookCard
                            key={book.id}
                            book={book}
                            tone={index}
                            series={series.name}
                            onEdit={onEditBook}
                            onDelete={onDeleteBook}
                            onReset={onResetBook}
                            onTextReady={onTextReady}
                            onRemoveFromSeries={onRemoveBook}
                        />
                    ))}
                </div>
            </div>
        </dialog>
    );
}

export function ContinueCard({ book, tone = 0 }) {
    const percent = Math.round(readingPercent(book));
    return (
        <section className="library-resume" aria-labelledby="library-resume-title">
            <BookCover book={book} tone={tone} />
            <div className="library-resume-info">
                <h2 id="library-resume-title">{t('cards.resume')}</h2>
                <p className="library-resume-name">{book.title}</p>
                {percent > 0 && <ProgressIndicator book={book} />}
            </div>
            <a className="library-primary" href={`/book/${book.id}`} aria-describedby="library-resume-title">
                {t('cards.resumeOpen')}
            </a>
        </section>
    );
}

export function EmptyLibrary({ onAdd }) {
    return (
        <div className="library-empty">
            <Icon name="book" />
            <h2>{t('library.empty')}</h2>
            <p>{t('library.emptyHint')}</p>
            <button type="button" className="library-primary" onClick={onAdd}>
                <Icon name="add" />
                {t('nav.addBook')}
            </button>
        </div>
    );
}
