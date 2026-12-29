// Shared top navigation bar, theme picker, language switch, Guide and Extension dialogs.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { THEMES, useTheme } from '../../hooks/useTheme.js';
import { chat, who } from '../../../../reader-core/bridge.js';
import { ExtensionDialog } from './ExtensionDialog.jsx';
import { GuideDialog } from './GuideDialog.jsx';
import { Icon } from './Icon.jsx';
import { LanguageSwitch } from './LanguageSwitch.jsx';

const THEME_KEYS = { green: 'nav.themeGreen', light: 'nav.themeLight', black: 'nav.themeBlack' };

export function TopBar({ current = '/', onAdd }) {
    useLocale();
    const { theme, setTheme } = useTheme();
    const { email: user, signOut: onSignOut } = who();
    const [guideOpen, setGuideOpen] = useState(false);
    const [extensionOpen, setExtensionOpen] = useState(false);
    const accountRef = useRef(null);
    const toggleRef = useRef(null);

    useEffect(() => {
        const onDocumentClick = event => {
            const details = accountRef.current;
            if (details?.open && !details.contains(event.target)) details.open = false;
        };
        document.addEventListener('click', onDocumentClick);
        return () => document.removeEventListener('click', onDocumentClick);
    }, []);

    return (
        <>
            <div className="library-bar"><header className="library-header">
                <a className="library-title" href="/" aria-label={t('brand')}>
                    <img src="/logo.svg" alt="" className="brand-logo" width="28" height="28" aria-hidden="true" />
                    <span>{t('brand')}</span>
                </a>
                <nav className="library-tabs" aria-label={t('nav.booksAria')}>
                    <a href="/" aria-current={current === '/' ? 'page' : undefined}>{t('nav.library')}</a>
                    <a href="/notes" aria-current={current === '/notes' ? 'page' : undefined}>{t('notes.libraryTitle')}</a>
                    <a href="/wiki" aria-current={current === '/wiki' ? 'page' : undefined}>{t('nav.wiki')}</a>
                    <button type="button" aria-haspopup="dialog" onClick={() => setGuideOpen(true)}>
                        {t('guide.title')}
                    </button>
                </nav>
                <div className="library-actions">
                    {onAdd && (
                        <button type="button" className="library-primary library-add-book" aria-label={t('nav.addBook')} onClick={onAdd}>
                            <Icon name="add" />
                            <span>{t('nav.addBook')}</span>
                        </button>
                    )}
                    <button type="button" className="library-shortcut" title={t('nav.ai')} aria-label={t('nav.ai')} onClick={() => chat.open()}>
                        <Icon name="chat" />
                        <span>{t('nav.ai')}</span>
                    </button>
                    <button
                        type="button"
                        className="library-shortcut"
                        title={t('nav.extensionTitle')}
                        aria-label={t('nav.extension')}
                        aria-haspopup="dialog"
                        onClick={() => setExtensionOpen(true)}
                    >
                        <Icon name="puzzle" />
                        <span>{t('nav.extension')}</span>
                    </button>
                    <LanguageSwitch />
                    <details
                        ref={accountRef}
                        className="library-account"
                        onKeyDown={event => {
                            if (event.key !== 'Escape' || !accountRef.current?.open) return;
                            accountRef.current.open = false;
                            toggleRef.current?.focus();
                        }}
                    >
                        <summary ref={toggleRef} className="library-account-toggle">
                            <Icon name="person" />
                            <span>{t('nav.account')}</span>
                            <Icon name="under" />
                        </summary>
                        <div
                            className="library-account-menu"
                            onClick={event => {
                                if (event.target.closest('a, .library-account-signout') && accountRef.current) {
                                    accountRef.current.open = false;
                                }
                            }}
                        >
                            {user
                                ? <span className="library-account-email">{user}</span>
                                : <p className="library-local-account">{t('nav.noLocalAccount')}</p>}
                            <div className="library-theme-group" role="group" aria-label={t('nav.theme')}>
                                <span className="library-theme-label">{t('nav.theme')}</span>
                                <div className="library-theme-options">
                                    {THEMES.map(code => (
                                        <button
                                            key={code}
                                            type="button"
                                            className="library-theme-option"
                                            aria-pressed={String(code === theme)}
                                            data-theme={code}
                                            onClick={() => setTheme(code)}
                                        >
                                            <span className="library-theme-swatch" data-swatch={code} aria-hidden="true" />
                                            {t(THEME_KEYS[code])}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="library-account-links">
                                <a href="/files">
                                    <Icon name="folder" />
                                    {t('files.title')}
                                </a>
                                <a href="/calls">
                                    <Icon name="terminal" />
                                    {t('calls.title')}
                                </a>
                                <a href="/admin">
                                    <Icon name="shield" />
                                    {t('nav.admin')}
                                </a>
                                <a href="/terms">
                                    <Icon name="note" />
                                    {t('terms.title')}
                                </a>
                                {onSignOut && (
                                    <button type="button" className="library-account-signout" onClick={onSignOut}>
                                        <Icon name="logout" />
                                        {t('common.signOut')}
                                    </button>
                                )}
                            </div>
                        </div>
                    </details>
                </div>
            </header></div>
            {guideOpen && <GuideDialog onClose={() => setGuideOpen(false)} />}
            {extensionOpen && <ExtensionDialog onClose={() => setExtensionOpen(false)} />}
        </>
    );
}
