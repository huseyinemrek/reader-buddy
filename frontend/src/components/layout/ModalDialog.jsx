// Native <dialog> modal wrapper styled like reader-core's open() dialog.
import { useEffect, useRef } from 'react';
import { t } from '../../i18n/index.js';
import { Icon } from './Icon.jsx';

export function ModalDialog({ title, className = '', role, onClose, children }) {
    const ref = useRef(null);

    useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;
        if (!dialog.open) dialog.showModal();
        return () => { if (dialog.open) dialog.close(); };
    }, []);

    return (
        <dialog
            ref={ref}
            className={`window ${className}`.trim()}
            role={role}
            aria-label={title}
            onClick={event => { if (event.target === ref.current) onClose?.(); }}
            onClose={event => { if (event.target === ref.current) onClose?.(); }}
        >
            <div className="sheet">
                <header>
                    <h2>{title}</h2>
                    <button
                        type="button"
                        className="round"
                        aria-label={t('common.close')}
                        title={t('common.close')}
                        onClick={() => ref.current?.close()}
                    >
                        <Icon name="close" />
                    </button>
                </header>
                {children}
            </div>
        </dialog>
    );
}
