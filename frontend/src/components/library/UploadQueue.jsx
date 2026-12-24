// Global floating panel displaying sequential book uploads in progress or failed.
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { Icon } from '../layout/Icon.jsx';

export function UploadQueue({ entries, onCancel, onRetry, onDismiss }) {
    useLocale();

    const statusText = entry => {
        if (entry.state === 'failed') return entry.error;
        if (entry.stage === 'sending' && entry.percent !== null) {
            return t('common.percent', { value: entry.percent });
        }
        return t(`uploads.${entry.stage}`);
    };

    const barWidth = entry => {
        if (entry.stage === 'finalizing') return '100%';
        if (entry.stage === 'sending' && entry.percent !== null) return `${entry.percent}%`;
        return undefined;
    };

    return (
        <section className="uploads" hidden={!entries.length} aria-label={t('uploads.region')}>
            {entries.map(entry => (
                <div key={entry.id} className={entry.state === 'failed' ? 'upload failed' : 'upload'}>
                    <div>
                        <b>{entry.file.name}</b>
                        <span role="status">{statusText(entry)}</span>
                        <span className="bar">
                            <i style={{ width: barWidth(entry) }} />
                        </span>
                    </div>
                    <span>
                        {entry.state === 'failed' ? (
                            <>
                                <button type="button" className="quiet" onClick={() => onRetry(entry.id)}>
                                    {t('uploads.retry')}
                                </button>
                                <button
                                    type="button"
                                    className="round"
                                    aria-label={`${t('uploads.dismiss')}: ${entry.file.name}`}
                                    title={`${t('uploads.dismiss')}: ${entry.file.name}`}
                                    onClick={() => onDismiss(entry.id)}
                                >
                                    <Icon name="close" />
                                </button>
                            </>
                        ) : (
                            <button
                                type="button"
                                className="round"
                                aria-label={`${t('uploads.cancel')}: ${entry.file.name}`}
                                title={`${t('uploads.cancel')}: ${entry.file.name}`}
                                onClick={() => onCancel(entry.id)}
                            >
                                <Icon name="close" />
                            </button>
                        )}
                    </span>
                </div>
            ))}
        </section>
    );
}
