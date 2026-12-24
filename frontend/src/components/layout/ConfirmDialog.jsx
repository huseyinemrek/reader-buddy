// Reusable confirmation alertdialog with async action handling and toast error feedback.
import { useState } from 'react';
import { t } from '../../i18n/index.js';
import { toast } from '../../../../reader-core/ui.js';
import { ModalDialog } from './ModalDialog.jsx';

export function ConfirmDialog({ title, text, action, danger = true, onConfirm, onClose }) {
    const [busy, setBusy] = useState(false);

    async function handleConfirm() {
        setBusy(true);
        try {
            await onConfirm();
            onClose();
        } catch (error) {
            toast(error.message);
            setBusy(false);
        }
    }

    return (
        <ModalDialog title={title} role="alertdialog" onClose={onClose}>
            <div className="form confirm-body">
                {text && <p>{text}</p>}
                <div className="confirm-actions">
                    <button type="button" className="book-edit-secondary" disabled={busy} onClick={onClose}>
                        {t('common.cancel')}
                    </button>
                    <button
                        type="button"
                        className={danger ? 'main danger' : 'main'}
                        disabled={busy}
                        onClick={handleConfirm}
                    >
                        {action}
                    </button>
                </div>
            </div>
        </ModalDialog>
    );
}
