// Book card, cover placeholder, reading progress bar, continue card, and empty library state.
import { useEffect, useState } from 'react';
import { t } from '../../i18n/index.js';
import { KINDS } from '../../../../reader-core/kinds.js';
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

export function ProgressIndicator({ book }) {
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

export function BookCard({ book, tone = 0, onEdit, onDelete, onReset, onTextReady }) {
    const address = `/book/${book.id}`;
    const percent = Math.round(readingPercent(book));
    const kindLabel = KINDS.includes(book.kind) ? t(`library.types.${book.kind}`) : '';

    return (
        <article className="book book-card" data-id={book.id}>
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
