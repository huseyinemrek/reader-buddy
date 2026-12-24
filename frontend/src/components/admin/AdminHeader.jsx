// Header bar for the administrator console (/admin).
import { t } from '../../i18n/index.js';
import { Icon } from '../layout/Icon.jsx';
import { LanguageSwitch } from '../layout/LanguageSwitch.jsx';

export function AdminHeader({ userLabel, showRefresh, signedIn, onRefresh, onSignOut }) {
    return (
        <header className="admin-header">
            <div className="admin-header-inner">
                <div className="admin-brand">
                    <img src="/logo.svg" alt="" width="28" height="28" aria-hidden="true" />
                    <h1>{t('admin.title')}</h1>
                </div>
                <div className="admin-actions">
                    {userLabel && <span className="admin-user">{userLabel}</span>}
                    <LanguageSwitch />
                    {showRefresh && (
                        <button type="button" className="admin-btn" onClick={onRefresh}>
                            <Icon name="refresh" />
                            {t('common.refresh')}
                        </button>
                    )}
                    <a href="/" className="admin-btn">
                        <Icon name="book" />
                        {t('common.backToReader')}
                    </a>
                    {signedIn && (
                        <button type="button" className="admin-btn admin-btn-danger" onClick={onSignOut}>
                            <Icon name="logout" />
                            {t('common.signOut')}
                        </button>
                    )}
                </div>
            </div>
        </header>
    );
}
