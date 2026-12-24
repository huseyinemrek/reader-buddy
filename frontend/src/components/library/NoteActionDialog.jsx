// Edit or delete dialog for a reader note on the /notes screen.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { deleteNote, updateNote } from '../../services/books.js';
import { ModalDialog } from '../layout/ModalDialog.jsx';

export function NoteActionDialog({ kind, note, onDone, onClose }) {
    const deleting = kind === 'delete';
    const [text, setText] = useState(deleting ? '' : note.text);
    const [status, setStatus] = useState('');
    const [busy, setBusy] = useState(false);
    const textareaRef = useRef(null);
    const cancelRef = useRef(null);

    useEffect(() => {
        (deleting ? cancelRef.current : textareaRef.current)?.focus();
    }, [deleting]);

    async function handleSubmit(event) {
        event.preventDefault();
        if (busy) return;
        const body = text.trim();
        if (!deleting && !body) {
            setStatus(t('notes.textRequired'));
            textareaRef.current?.focus();
            return;
        }
        setBusy(true);
        setStatus('');
        try {
            if (deleting) {
                await deleteNote(note.book, note.id);
                onClose?.();
                onDone?.({ deleted: true });
            } else {
                await updateNote(note.book, note.id, body);
                onClose?.();
                onDone?.({ text: body });
            }
        } catch (error) {
            setStatus(error.message);
            setBusy(false);
        }
    }

    return (
        <ModalDialog
            title={t(deleting ? 'notes.deleteTitle' : 'notes.editTitle')}
            className="note-action-dialog"
            onClose={onClose}
        >
            <form className="form library-note-action-form" onSubmit={handleSubmit}>
                <blockquote>{`“${note.quote}”`}</blockquote>
                {deleting ? (
                    <p>{t('notes.deleteConfirm')}</p>
                ) : (
                    <label className="library-note-edit-field">
                        {t('notes.text')}
                        <textarea
                            ref={textareaRef}
                            className="library-note-edit-text"
                            maxLength={4000}
                            rows={5}
                            disabled={busy}
                            value={text}
                            onChange={event => setText(event.target.value)}
                        />
                    </label>
                )}
                <p className="library-note-action-status" role="status">{status}</p>
                <div className="library-note-dialog-actions">
                    <button ref={cancelRef} type="button" className="library-classify-button" disabled={busy} onClick={onClose}>
                        {t('common.cancel')}
                    </button>
                    <button type="submit" className={deleting ? 'main danger' : 'library-primary'} disabled={busy}>
                        {t(deleting ? 'notes.deleteTitle' : 'common.save')}
                    </button>
                </div>
            </form>
        </ModalDialog>
    );
}
