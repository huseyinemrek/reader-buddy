// Quick-start guide dialog opened from the shared top navigation bar.
import { t } from '../../i18n/index.js';
import { Contact } from './Contact.jsx';
import { Icon } from './Icon.jsx';
import { ModalDialog } from './ModalDialog.jsx';

const GUIDE_TOPICS = [
    { key: 'library', iconName: 'book', href: '/' },
    { key: 'notes', iconName: 'note', href: '/notes' },
    { key: 'reader', iconName: 'undo', href: '/?continue-reading' },
    { key: 'atlas', iconName: 'network', href: '/wiki?library' }
];

export function GuideDialog({ onClose }) {
    return (
        <ModalDialog title={t('guide.title')} className="guide-dialog" onClose={onClose}>
            <div className="library-guide-topics">
                {GUIDE_TOPICS.map(({ key, iconName, href }) => (
                    <section key={key}>
                        <h3>
                            <Icon name={iconName} />
                            {t(`guide.${key}.title`)}
                        </h3>
                        <p>{t(`guide.${key}.summary`)}</p>
                        <a href={href} onClick={onClose}>
                            {t(`guide.${key}.action`)}
                            <Icon name="arrowRight" />
                        </a>
                    </section>
                ))}
            </div>
            <Contact />
        </ModalDialog>
    );
}
