// Administrator screen (/admin): accounts, disk usage, books, access control, OCR queue, and Firebase users.
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import { useLocale } from '../hooks/useLocale.js';
import { setAuth } from '../services/api.js';
import { loadFirebase, loadRuntime, signInWithGoogle } from '../services/auth.js';
import {
    deleteAdminAccount,
    deleteAdminBook,
    fetchAccountBooks,
    fetchAdminMe,
    fetchAdminSummary,
    fetchFirebaseUsers,
    revokeFirebaseUser,
    setAccountAccess,
    setFirebaseUserDisabled
} from '../services/admin.js';
import { AdminDashboard, accountLabel, formatBytes } from '../components/admin/AdminDashboard.jsx';
import { AdminHeader } from '../components/admin/AdminHeader.jsx';
import { SignInForm } from '../components/auth/SignInOverlay.jsx';
import { Icon } from '../components/layout/Icon.jsx';

export function AdminPage() {
    const { language } = useLocale();
    const [view, setView] = useState('loading');
    const [notice, setNotice] = useState({ text: '', kind: 'info' });
    const [userLabel, setUserLabel] = useState('');
    const [signedIn, setSignedIn] = useState(false);
    const [deniedSetting, setDeniedSetting] = useState('');
    const [summary, setSummary] = useState(null);
    const [busyKey, setBusyKey] = useState('');
    const [detailUid, setDetailUid] = useState(null);
    const [detailAccount, setDetailAccount] = useState(null);
    const [detailBooks, setDetailBooks] = useState([]);
    const [firebase, setFirebase] = useState(null);
    const [firebaseUsers, setFirebaseUsers] = useState([]);
    const [firebaseNext, setFirebaseNext] = useState(null);
    const [firebaseQuery, setFirebaseQuery] = useState('');

    const activeSearchRef = useRef('');
    const aliveRef = useRef(true);
    const currentUserRef = useRef(null);
    const detailRef = useRef(null);

    const showNotice = useCallback((text, kind = 'info') => {
        if (aliveRef.current) setNotice({ text: text || '', kind });
    }, []);

    const withBusy = useCallback(async (key, work) => {
        setBusyKey(key);
        try { await work(); }
        catch (error) { showNotice(error.message, 'error'); }
        finally { if (aliveRef.current) setBusyKey(''); }
    }, [showNotice]);

    const loadFirebaseList = useCallback(async (search = '', pageToken = '', append = false) => {
        const data = await fetchFirebaseUsers(search, pageToken);
        if (!aliveRef.current) return;
        setFirebaseUsers(prev => (append ? prev.concat(data.users || []) : (data.users || [])));
        setFirebaseNext(data.nextPageToken || null);
    }, []);

    const openDetail = useCallback(async (uid, currentSummary = summary) => {
        setDetailUid(uid);
        setDetailAccount((currentSummary?.accounts || []).find(item => item.uid === uid) || { uid });
        try {
            const data = await fetchAccountBooks(uid);
            if (!aliveRef.current) return;
            setDetailBooks(data.books || []);
            requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
        } catch (error) {
            showNotice(error.message, 'error');
        }
    }, [summary, showNotice]);

    const refresh = useCallback(async (keepDetailUid = null) => {
        let me;
        try { me = await fetchAdminMe(); }
        catch (error) { showNotice(error.message, 'error'); return; }
        if (!aliveRef.current) return;
        setUserLabel(me.email || me.uid || '');
        if (!me.admin) {
            setDeniedSetting(`ADMIN_UIDS=${me.uid}${me.email ? `\n# ${t('admin.or')}\nADMIN_EMAILS=${me.email}` : ''}`);
            setView('denied');
            return;
        }
        try {
            const data = await fetchAdminSummary();
            if (!aliveRef.current) return;
            setSummary(data);
            setView('dashboard');
            if (data.firebase) loadFirebaseList(activeSearchRef.current, '', false).catch(error => showNotice(error.message, 'error'));
            if (keepDetailUid) {
                if (data.accounts.some(item => item.uid === keepDetailUid)) await openDetail(keepDetailUid, data);
                else setDetailUid(null);
            }
        } catch (error) {
            showNotice(error.message, 'error');
        }
    }, [loadFirebaseList, openDetail, showNotice]);

    useEffect(() => { document.title = t('admin.title'); }, [language]);

    useEffect(() => {
        aliveRef.current = true;
        document.body.dataset.page = 'admin';
        let unsubscribe = null;
        (async () => {
            const runtime = await loadRuntime().catch(() => ({ authEnabled: true }));
            if (!aliveRef.current) return;
            const fb = runtime.authEnabled === false ? null : await loadFirebase();
            if (!aliveRef.current) return;
            setFirebase(fb);
            if (!fb) {
                if (runtime.authEnabled === false) { await refresh(); return; }
                showNotice(t('admin.noFirebase'), 'error');
                setView('signin');
                return;
            }
            setAuth({ token: () => currentUserRef.current?.getIdToken() ?? null });
            unsubscribe = fb.sdk.onAuthStateChanged(fb.auth, user => {
                if (!aliveRef.current) return;
                currentUserRef.current = user;
                setSignedIn(Boolean(user));
                if (user) void refresh();
                else {
                    setUserLabel('');
                    setSummary(null);
                    setDetailUid(null);
                    setView('signin');
                }
            });
        })();
        return () => {
            aliveRef.current = false;
            unsubscribe?.();
            delete document.body.dataset.page;
        };
    }, [refresh, showNotice]);

    const handleToggleAccess = account => {
        const blocked = !account.blocked;
        if (blocked && !window.confirm(t('admin.blockConfirm', { name: accountLabel(account) }))) return;
        void withBusy(`access:${account.uid}`, async () => {
            await setAccountAccess(account.uid, blocked);
            showNotice(t(blocked ? 'admin.accessClosed' : 'admin.accessOpened', { name: accountLabel(account) }));
            await refresh(detailUid);
        });
    };

    const handleDeleteAccount = account => {
        const label = account.email || account.uid;
        const typed = window.prompt([
            t('admin.deletePrompt', { name: label, count: account.books, size: formatBytes(account.usage.total) }),
            summary?.firebase ? t('admin.deleteNoteFirebaseOn') : '',
            t(account.email ? 'admin.typeEmail' : 'admin.typeId')
        ].filter(Boolean).join('\n\n'));
        if (typed === null) return;
        if (typed.trim().toLowerCase() !== label.toLowerCase()) { showNotice(t('admin.typedWrong'), 'error'); return; }
        void withBusy(`delete:${account.uid}`, async () => {
            const result = await deleteAdminAccount(account.uid);
            const nextDetail = detailUid === account.uid ? null : detailUid;
            if (!nextDetail) setDetailUid(null);
            const fbNote = !result.firebase ? '' : result.firebase.deleted ? ` ${t('admin.firebaseDeleted')}` : ` ${t('admin.firebaseDeleteFailed', { error: result.firebase.error })}`;
            showNotice(t('admin.accountDeleted', { name: label, count: result.deletedBooks, size: formatBytes(result.freedBytes) }) + fbNote, result.firebase?.deleted === false ? 'error' : 'info');
            await refresh(nextDetail);
        });
    };

    const handleDeleteBook = book => {
        if (!window.confirm(t('admin.bookDeleteConfirm', { title: book.title, size: formatBytes(book.usage.total) }))) return;
        void withBusy(`book:${book.id}`, async () => {
            const result = await deleteAdminBook(detailUid, book.id);
            showNotice(t('admin.bookDeleted', { title: book.title, size: formatBytes(result.freedBytes) }));
            await refresh(detailUid);
        });
    };

    const handleToggleFirebaseUser = user => {
        const label = user.email || user.uid;
        const disabled = !user.disabled;
        if (disabled && !window.confirm(t('admin.disableConfirm', { name: label }))) return;
        void withBusy(`fb-toggle:${user.uid}`, async () => {
            const updated = await setFirebaseUserDisabled(user.uid, disabled);
            setFirebaseUsers(prev => prev.map(item => (item.uid === updated.uid ? updated : item)));
            showNotice(t(disabled ? 'admin.firebaseDisabled' : 'admin.firebaseEnabled', { name: label }));
        });
    };

    const handleRevokeFirebaseUser = user => {
        const label = user.email || user.uid;
        if (!window.confirm(t('admin.revokeConfirm', { name: label }))) return;
        void withBusy(`fb-revoke:${user.uid}`, async () => {
            await revokeFirebaseUser(user.uid);
            showNotice(t('admin.revoked', { name: label }));
        });
    };

    return (
        <div className="admin-page">
            <AdminHeader
                userLabel={userLabel}
                showRefresh={view === 'dashboard'}
                signedIn={signedIn}
                onRefresh={() => { showNotice(''); void refresh(detailUid); }}
                onSignOut={() => void firebase?.sdk.signOut(firebase.auth)}
            />
            <main className="admin-main">
                {notice.text && <p className={`admin-notice is-${notice.kind}`} role="status">{notice.text}</p>}
                {view === 'signin' && (
                    <section className="admin-panel admin-signin">
                        <div className="admin-signin-head">
                            <Icon name="shield" />
                            <h2>{t('admin.signInTitle')}</h2>
                        </div>
                        <SignInForm
                            allowSignUp={false}
                            disabled={!firebase}
                            signInSubtitle={() => t('admin.signInSubtitle')}
                            onSignIn={(address, pass) => firebase.sdk.signInWithEmailAndPassword(firebase.auth, address, pass)}
                            onGoogleSignIn={() => signInWithGoogle(firebase)}
                        />
                    </section>
                )}
                {view === 'denied' && (
                    <section className="admin-panel admin-denied">
                        <h2><Icon name="lock" />{t('admin.deniedTitle')}</h2>
                        <p className="admin-quiet">{t('admin.deniedIntro')}</p>
                        <pre className="admin-code">{deniedSetting}</pre>
                        <p className="admin-footnote">{t('admin.deniedNote')}</p>
                    </section>
                )}
                {view === 'dashboard' && summary && (
                    <AdminDashboard
                        summary={summary}
                        busyKey={busyKey}
                        firebaseUsers={firebaseUsers}
                        firebaseNext={firebaseNext}
                        firebaseQuery={firebaseQuery}
                        onFirebaseQueryChange={setFirebaseQuery}
                        onFirebaseSearch={event => {
                            event.preventDefault();
                            activeSearchRef.current = firebaseQuery.trim();
                            loadFirebaseList(activeSearchRef.current, '', false).catch(error => showNotice(error.message, 'error'));
                        }}
                        onFirebaseMore={() => void loadFirebaseList(activeSearchRef.current, firebaseNext, true)}
                        detailUid={detailUid}
                        detailAccount={detailAccount}
                        detailBooks={detailBooks}
                        detailRef={detailRef}
                        onOpenDetail={uid => void openDetail(uid)}
                        onCloseDetail={() => setDetailUid(null)}
                        onToggleAccess={handleToggleAccess}
                        onDeleteAccount={handleDeleteAccount}
                        onDeleteBook={handleDeleteBook}
                        onToggleFirebaseUser={handleToggleFirebaseUser}
                        onRevokeFirebaseUser={handleRevokeFirebaseUser}
                    />
                )}
            </main>
        </div>
    );
}
