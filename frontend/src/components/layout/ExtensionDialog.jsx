// Browser extension download and setup instructions dialog.
import { Fragment } from 'react';
import { t } from '../../i18n/index.js';
import { Icon } from './Icon.jsx';
import { ModalDialog } from './ModalDialog.jsx';

function richParts(key, parts) {
    return t(key).split(/\{(\w+)\}/u).map((piece, index) => (
        <Fragment key={index}>{index % 2 ? parts[piece] : piece}</Fragment>
    ));
}

export function ExtensionDialog({ onClose }) {
    const edge = /\bEdg\//u.test(navigator.userAgent);
    return (
        <ModalDialog title={t('extension.title')} className="extension-dialog" onClose={onClose}>
            <div className="extension-body">
                <p className="extension-intro">{t('extension.intro')}</p>
                <a className="library-primary extension-download" href="/reader-extension.zip" download="reader-extension.zip">
                    <Icon name="down" />
                    {t('extension.download')}
                </a>
                <ol className="extension-steps">
                    <li>{richParts('extension.step1', { file: <strong>reader-extension.zip</strong>, extract: <em>{t('extension.extractAll')}</em> })}</li>
                    <li>{richParts('extension.step2', { page: <code>{edge ? 'edge://extensions' : 'chrome://extensions'}</code> })}</li>
                    <li>{richParts('extension.step3', { mode: <strong>{t('extension.developerMode')}</strong> })}</li>
                    <li>{richParts('extension.step4', { load: <strong>{t('extension.loadUnpacked')}</strong>, folder: <strong>reader-extension</strong> })}</li>
                    <li>{richParts('extension.step5', { shortcut: <strong>Alt+P</strong> })}</li>
                    <li>{richParts('extension.step6', { options: <em>{t('extension.options')}</em>, origin: <code>{location.origin}</code> })}</li>
                </ol>
                <p className="extension-hint">
                    <strong>{t('extension.updateLabel')}</strong> {t('extension.updateNote')}
                </p>
            </div>
        </ModalDialog>
    );
}
