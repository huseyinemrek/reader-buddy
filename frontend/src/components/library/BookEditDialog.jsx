// Book metadata, cover, reading-list, download, reset, and delete dialog.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { KINDS } from '../../../../reader-core/kinds.js';
import { toast } from '../../../../reader-core/ui.js';
import { deleteBook, deleteBookCover, resetBookPosition, updateBook, uploadBookCover } from '../../services/books.js';
import { ConfirmDialog } from '../layout/ConfirmDialog.jsx';
import { Icon } from '../layout/Icon.jsx';
import { ModalDialog } from '../layout/ModalDialog.jsx';
import { BookCover, readingPercent } from './BookCard.jsx';

export function BookEditDialog({ book, shelves, seriesNames = [], effectiveSeries = '', onChange, onGone, onClose }) {
    const [kind, setKind] = useState(book.kind || '');
    const [shelf, setShelf] = useState(book.shelf || '');
    const [series, setSeries] = useState(effectiveSeries);
    const [toRead, setToRead] = useState(Boolean(book.to_read));
    const [pendingCover, setPendingCover] = useState(undefined); // File | null | undefined
    const [previewUrl, setPreviewUrl] = useState(book.cover || null);
    const [status, setStatus] = useState('');
    const [saving, setSaving] = useState(false);
    const [confirming, setConfirming] = useState(null); // 'reset' | 'delete' | null

    const titleRef = useRef(null);
    const fileRef = useRef(null);
    const objectUrlRef = useRef(null);
    const address = `/api/books/${book.id}`;

    useEffect(() => {
        titleRef.current?.select();
        return () => {
            if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        };
    }, []);

    function handleFileChange(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            setStatus(t('bookEdit.pickImage'));
            event.target.value = '';
            return;
        }
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        const nextUrl = URL.createObjectURL(file);
        objectUrlRef.current = nextUrl;
        setPendingCover(file);
        setPreviewUrl(nextUrl);
        setStatus('');
    }

    function removeCover() {
        setPendingCover(null);
        setPreviewUrl(null);
        if (fileRef.current) fileRef.current.value = '';
    }

    async function handleSave(event) {
        event.preventDefault();
        // Read the DOM value directly so programmatic edits without input events are saved too.
        const trimmed = (titleRef.current?.value ?? '').trim();
        if (!trimmed) {
            setStatus(t('server.noTitle'));
            titleRef.current?.focus();
            return;
        }
        setSaving(true);
        setStatus(t('common.saving'));
        try {
            let latest = { ...book };
            if (pendingCover === null) {
                Object.assign(latest, await deleteBookCover(book.id));
                setPendingCover(undefined);
            } else if (pendingCover instanceof File) {
                Object.assign(latest, await uploadBookCover(book.id, pendingCover));
                setPendingCover(undefined);
            }
            const nextSeries = series.trim();
            const seriesChanged = nextSeries !== effectiveSeries;
            Object.assign(latest, await updateBook(book.id, {
                title: trimmed,
                kind: kind || null,
                shelf: shelf || null,
                ...(seriesChanged ? { series: nextSeries || (effectiveSeries ? '' : null) } : {}),
                to_read: toRead
            }));
            onChange?.(latest);
            onClose?.();
        } catch (error) {
            setStatus(t('bookEdit.saveFailed', { error: error.message }));
        } finally {
            setSaving(false);
        }
    }

    return (
        <>
            <ModalDialog title={t('library.editTitle')} onClose={onClose}>
                <form className="form book-edit-form" onSubmit={handleSave}>
                    <label>
                        {t('library.bookNameLabel')}
                        {/* Uncontrolled so direct DOM .value updates submit without a synthetic input event. */}
                        <input
                            ref={titleRef}
                            defaultValue={book.title}
                            maxLength={300}
                            required
                            autoComplete="off"
                        />
                    </label>
                    <label>
                        {t('library.typeLabel')}
                        <select value={kind} onChange={event => setKind(event.target.value)}>
                            <option value="">{t('library.typeUnassigned')}</option>
                            {KINDS.map(value => (
                                <option key={value} value={value}>{t(`library.types.${value}`)}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        {t('library.shelfLabel')}
                        <select value={shelf} onChange={event => setShelf(event.target.value)}>
                            <option value="">{t('library.noShelf')}</option>
                            {shelves.map(name => (
                                <option key={name} value={name}>{name}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        {t('library.seriesLabel')}
                        <input
                            type="text"
                            list="book-edit-series-list"
                            maxLength={120}
                            placeholder={t('library.seriesPlaceholder')}
                            value={series}
                            onChange={event => setSeries(event.target.value)}
                        />
                        {seriesNames.length > 0 && (
                            <datalist id="book-edit-series-list">
                                {seriesNames.map(name => <option key={name} value={name} />)}
                            </datalist>
                        )}
                    </label>
                    <label className="book-edit-to-read">
                        <input type="checkbox" checked={toRead} onChange={event => setToRead(event.target.checked)} />
                        <span>{t('library.addToRead')}</span>
                    </label>
                    <span className="book-edit-field-label">{t('library.coverLabel')}</span>
                    <div className="book-edit-cover-row">
                        <div className="book-edit-cover-box">
                            {previewUrl
                                ? <img className="book-edit-cover" src={previewUrl} alt={t('library.coverAlt')} />
                                : <BookCover book={{ ...book, cover: null }} />}
                        </div>
                        <div className="book-edit-cover-actions">
                            <label className="book-edit-secondary">
                                <input ref={fileRef} type="file" accept="image/*" onChange={handleFileChange} />
                                <Icon name="image" />
                                {t('library.chooseImage')}
                            </label>
                            <button type="button" className="book-edit-secondary" hidden={!previewUrl} onClick={removeCover}>
                                <Icon name="trash" />
                                {t('library.removeCover')}
                            </button>
                        </div>
                    </div>
                    <p className="book-edit-status" aria-live="polite" role="status">{status}</p>
                    <div className="links">
                        {book.format === 'pdf' && <a href={`${address}/source.pdf`} download="">{t('textLayer.downloadSource')}</a>}
                        {book.text && <a href={`${address}/text.pdf`} download="">{t('textLayer.downloadEdition')}</a>}
                        <a href={`${address}/epub`} download="">{t('textLayer.downloadEpub')}</a>
                        {Math.round(readingPercent(book)) > 0 && (
                            <button type="button" className="quiet" onClick={() => setConfirming('reset')}>
                                {t('cards.resetProgress')}
                            </button>
                        )}
                        <button type="button" className="quiet danger" onClick={() => setConfirming('delete')}>
                            {t('cards.delete')}
                        </button>
                    </div>
                    <div className="book-edit-actions">
                        <button type="submit" className="main" disabled={saving}>{t('common.save')}</button>
                    </div>
                </form>
            </ModalDialog>
            {confirming === 'reset' && (
                <ConfirmDialog
                    title={t('app.progressResetAsk')}
                    text={t('app.progressResetText', { title: book.title })}
                    action={t('app.progressReset')}
                    onClose={() => setConfirming(null)}
                    onConfirm={async () => {
                        await resetBookPosition(book.id);
                        onChange?.({ ...book, progress: null, read: null });
                        onClose?.();
                        toast(t('app.progressResetDone', { title: book.title }));
                    }}
                />
            )}
            {confirming === 'delete' && (
                <ConfirmDialog
                    title={t('cards.delete')}
                    text={t('app.deleteConfirm', { title: book.title })}
                    action={t('common.delete')}
                    onClose={() => setConfirming(null)}
                    onConfirm={async () => {
                        await deleteBook(book.id);
                        onGone?.(book);
                        onClose?.();
                        toast(t('server.bookDeleted'));
                    }}
                />
            )}
        </>
    );
}
