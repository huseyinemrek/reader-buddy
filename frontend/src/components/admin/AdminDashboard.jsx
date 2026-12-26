// Summary cards, accounts table, Firebase users table, and per-account books detail panel for /admin.
import { locale, t } from '../../i18n/index.js';
import { Icon } from '../layout/Icon.jsx';

export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const value = bytes / 1024 ** exponent;
    return `${value.toLocaleString(locale(), { maximumFractionDigits: exponent === 0 ? 0 : value < 10 ? 2 : 1 })} ${units[exponent]}`;
}

const formatTime = time => (time ? new Date(time).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const accountLabel = account => account.email || t('admin.emailUnknown');
const usageDetail = usage => t('admin.usageCompact', { files: formatBytes((usage.file || 0) + (usage.cover || 0)), cache: formatBytes(usage.cache || 0) });

function SmallButton({ glyph, label, onClick, danger = false, disabled = false, title }) {
    return (
        <button
            type="button"
            className={danger ? 'admin-btn-sm admin-btn-danger' : 'admin-btn-sm'}
            disabled={disabled}
            title={title}
            onClick={onClick}
        >
            <Icon name={glyph} />
            {label}
        </button>
    );
}

function IdentityCell({ label, uid, isAdmin, isYou }) {
    return (
        <td>
            <div className="admin-identity">
                <strong>
                    {label}
                    {isAdmin && <span className="admin-badge admin-badge-blue">{t('admin.badgeAdmin')}</span>}
                    {isYou && <span className="admin-badge admin-badge-green">{t('admin.badgeYou')}</span>}
                </strong>
                <small className="admin-mono">{uid}</small>
            </div>
        </td>
    );
}

function DataTable({ id, headers, rows, emptyText }) {
    return (
        <div className="admin-table-wrap">
            <table className="admin-table" id={id}>
                <thead>
                    <tr>
                        {headers.map(label => <th key={label}>{label}</th>)}
                        <th><span className="sr-only">{t('admin.actions')}</span></th>
                    </tr>
                </thead>
                <tbody>
                    {rows.length ? rows : (
                        <tr><td colSpan={headers.length + 1} className="admin-empty-cell">{emptyText}</td></tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}

export function AdminDashboard({
    summary,
    busyKey,
    firebaseUsers,
    firebaseNext,
    firebaseQuery,
    onFirebaseQueryChange,
    onFirebaseSearch,
    onFirebaseMore,
    detailUid,
    detailAccount,
    detailBooks,
    detailRef,
    onOpenDetail,
    onCloseDetail,
    onToggleAccess,
    onDeleteAccount,
    onDeleteBook,
    onToggleFirebaseUser,
    onRevokeFirebaseUser
}) {
    const active = summary.accounts.filter(item => !item.deletedAt);
    const closed = active.filter(item => item.blocked).length;
    const diskPct = summary.disk?.total > 0 ? Math.max(0, Math.min(100, ((summary.disk.total - summary.disk.free) / summary.disk.total) * 100)) : 0;
    const largest = Math.max(1, ...summary.accounts.map(item => item.usage.total));
    const byUid = new Map(summary.accounts.map(item => [item.uid, item]));

    return (
        <>
            <div className="admin-cards" id="admin-cards">
                <article className="admin-card">
                    <div className="admin-card-head"><h3>{t('admin.spaceHeading')}</h3><Icon name="drive" /></div>
                    <strong>{formatBytes(summary.usage.total)}</strong>
                    <p>{usageDetail(summary.usage)}</p>
                </article>
                <article className="admin-card">
                    <div className="admin-card-head"><h3>{t('admin.diskHeading')}</h3><Icon name="drive" /></div>
                    <strong>{summary.disk ? t('admin.diskFree', { size: formatBytes(summary.disk.free) }) : '—'}</strong>
                    {summary.disk?.total > 0 && <div className="admin-meter"><span style={{ width: `${diskPct}%` }} /></div>}
                    <p>{summary.disk ? t('admin.diskTotal', { total: formatBytes(summary.disk.total), used: formatBytes(summary.disk.total - summary.disk.free) }) : t('admin.diskUnknown')}</p>
                </article>
                <article className="admin-card">
                    <div className="admin-card-head"><h3>{t('admin.accountsHeading')}</h3><Icon name="users" /></div>
                    <strong>{String(active.length)}</strong>
                    <p>{closed ? t('admin.closedCount', { count: closed }) : t('admin.allOpen')}</p>
                </article>
                <article className="admin-card">
                    <div className="admin-card-head"><h3>{t('admin.booksHeading')}</h3><Icon name="book" /></div>
                    <strong>{String(summary.books)}</strong>
                    <p>{summary.maxAccountBytes > 0 ? t('admin.accountQuota', { size: formatBytes(summary.maxAccountBytes) }) : t('admin.allOwned')}</p>
                </article>
                {summary.queue && (
                    <article className="admin-card admin-card-wide">
                        <div className="admin-card-head"><h3>{t('admin.queueHeading')}</h3><Icon name="scan" /></div>
                        <strong>{t('admin.queuePages', { count: summary.queue.pending })}</strong>
                        <p>{summary.queue.installed ? t('admin.queueSummary', summary.queue) : t('admin.queueNotInstalled')}</p>
                    </article>
                )}
            </div>

            <section className="admin-panel">
                <div className="admin-panel-head">
                    <h2>{t('admin.accountsHeading')}</h2>
                    <span className="admin-quiet">{t('admin.updated', { time: formatTime(summary.generatedAt) })}</span>
                </div>
                <DataTable
                    id="admin-accounts"
                    headers={[t('admin.colAccount'), t('admin.colBooks'), t('admin.colUsage'), t('admin.colLastSeen'), t('admin.colStatus')]}
                    emptyText={t('admin.noAccounts')}
                    rows={summary.accounts.map(account => {
                        const you = account.uid === summary.you;
                        const status = !account.blocked ? t('admin.statusOpen') : account.deletedAt ? t('admin.statusDeletedClosed') : t('admin.statusClosed');
                        return (
                            <tr key={account.uid} className={account.blocked ? 'is-muted' : ''} data-uid={account.uid}>
                                <IdentityCell label={accountLabel(account)} uid={account.uid} isAdmin={account.admin} isYou={you} />
                                <td className="admin-num">{String(account.books)}</td>
                                <td title={usageDetail(account.usage)}>
                                    <div className="admin-usage-cell">
                                        <span className="admin-num">{formatBytes(account.usage.total)}</span>
                                        <div className="admin-meter"><span style={{ width: `${(100 * account.usage.total) / largest}%` }} /></div>
                                    </div>
                                </td>
                                <td className="admin-quiet">{formatTime(account.lastSeenAt)}</td>
                                <td>{status}</td>
                                <td>
                                    <div className="admin-row-actions">
                                        <SmallButton glyph="book" label={t('admin.actionBooks')} disabled={!account.books} onClick={() => onOpenDetail(account.uid)} />
                                        <SmallButton
                                            glyph={account.blocked ? 'unlock' : 'lock'}
                                            label={t(account.blocked ? 'admin.actionOpenAccess' : 'admin.actionCloseAccess')}
                                            disabled={(you && !account.blocked) || busyKey === `access:${account.uid}`}
                                            title={you ? t('admin.ownClose') : undefined}
                                            onClick={() => onToggleAccess(account)}
                                        />
                                        <SmallButton
                                            glyph="trash"
                                            label={t('common.delete')}
                                            danger
                                            disabled={you || busyKey === `delete:${account.uid}`}
                                            title={you ? t('admin.ownDelete') : t('admin.deleteData')}
                                            onClick={() => onDeleteAccount(account)}
                                        />
                                    </div>
                                </td>
                            </tr>
                        );
                    })}
                />
                <p className="admin-footnote">
                    {t('admin.deleteNoteBase')} {t(summary.firebase ? 'admin.deleteNoteFirebaseOn' : 'admin.deleteNoteFirebaseOff')}
                </p>
                {!summary.firebase && <p className="admin-footnote">{t('admin.firebaseOff')}</p>}
            </section>

            {summary.firebase && (
                <section className="admin-panel" id="admin-firebase">
                    <div className="admin-panel-head">
                        <h2>{t('admin.firebaseHeading')}</h2>
                        <form className="admin-search-form" role="search" onSubmit={onFirebaseSearch}>
                            <input
                                type="search"
                                value={firebaseQuery}
                                maxLength={320}
                                placeholder={t('admin.firebaseSearchPlaceholder')}
                                aria-label={t('admin.firebaseSearchAria')}
                                onChange={event => onFirebaseQueryChange(event.target.value)}
                            />
                            <button type="submit" className="admin-btn">
                                <Icon name="search" />
                                {t('common.search')}
                            </button>
                        </form>
                    </div>
                    <DataTable
                        id="admin-firebase-users"
                        headers={[t('admin.colAccount'), t('admin.colCreated'), t('admin.colLastSignIn'), t('admin.colProvider'), t('admin.colStatus'), t('admin.colOnServer')]}
                        emptyText={t('admin.noAccounts')}
                        rows={firebaseUsers.map(user => {
                            const account = byUid.get(user.uid);
                            const you = user.uid === summary.you;
                            const here = !account ? '—' : account.deletedAt ? t('admin.statusDeletedClosed') : t(account.blocked ? 'admin.onServerClosed' : 'admin.onServer', { count: account.books, size: formatBytes(account.usage.total) });
                            return (
                                <tr key={user.uid} className={user.disabled ? 'is-muted' : ''}>
                                    <IdentityCell label={user.email || t('admin.noEmail')} uid={user.uid} isAdmin={account?.admin} isYou={you} />
                                    <td className="admin-quiet">{formatTime(user.createdAt)}</td>
                                    <td className="admin-quiet">{formatTime(user.lastSignInAt)}</td>
                                    <td>{(user.providers || []).map(id => (id === 'password' ? t('admin.password') : id === 'google.com' ? 'Google' : id)).join(', ') || '—'}</td>
                                    <td>{t(user.disabled ? 'admin.statusDisabled' : 'admin.statusActive')}</td>
                                    <td className="admin-quiet">{here}</td>
                                    <td>
                                        <div className="admin-row-actions">
                                            <SmallButton
                                                glyph={user.disabled ? 'userCheck' : 'userX'}
                                                label={t(user.disabled ? 'admin.actionEnable' : 'admin.actionDisable')}
                                                disabled={(you && !user.disabled) || busyKey === `fb-toggle:${user.uid}`}
                                                title={you ? t('admin.ownDisable') : undefined}
                                                onClick={() => onToggleFirebaseUser(user)}
                                            />
                                            <SmallButton
                                                glyph="logout"
                                                label={t('admin.actionRevoke')}
                                                disabled={busyKey === `fb-revoke:${user.uid}`}
                                                onClick={() => onRevokeFirebaseUser(user)}
                                            />
                                            <SmallButton
                                                glyph="trash"
                                                label={t('common.delete')}
                                                danger
                                                disabled={you || busyKey === `delete:${user.uid}`}
                                                title={you ? t('admin.ownDelete') : t('admin.deleteFirebase')}
                                                onClick={() => onDeleteAccount(account || { uid: user.uid, email: user.email, books: 0, usage: { total: 0 } })}
                                            />
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                    />
                    {firebaseNext && (
                        <div className="admin-more">
                            <SmallButton glyph="under" label={t('admin.more')} onClick={onFirebaseMore} />
                        </div>
                    )}
                    <p className="admin-footnote">{t('admin.firebaseSessionNote')}</p>
                </section>
            )}

            {detailUid && (
                <section ref={detailRef} className="admin-panel" id="admin-detail">
                    <div className="admin-panel-head">
                        <h2>{detailAccount ? t('admin.detailTitle', { name: accountLabel(detailAccount) }) : t('admin.booksHeading')}</h2>
                        <SmallButton glyph="close" label={t('common.close')} onClick={onCloseDetail} />
                    </div>
                    <DataTable
                        id="admin-books"
                        headers={[t('admin.colBook'), t('admin.colType'), t('admin.colFile'), t('admin.colCache'), t('admin.colTotal'), t('admin.colProgress'), t('admin.colLastRead')]}
                        emptyText={t('admin.noBooks')}
                        rows={detailBooks.map(book => (
                            <tr key={book.id}>
                                <td title={book.id}>{book.title}</td>
                                <td className="admin-quiet">{(book.format || '—').toUpperCase()}</td>
                                <td className="admin-num">{formatBytes(book.usage.file + book.usage.cover)}</td>
                                <td className="admin-num admin-quiet">{formatBytes(book.usage.cache)}</td>
                                <td className="admin-num">{formatBytes(book.usage.total)}</td>
                                <td className="admin-num">{t('common.percent', { value: Math.round(book.progress) })}</td>
                                <td className="admin-quiet">{book.read ? formatTime(book.read) + (book.device?.name ? ` · ${book.device.name}` : '') : '—'}</td>
                                <td className="admin-right">
                                    <SmallButton glyph="trash" label={t('common.delete')} danger disabled={busyKey === `book:${book.id}`} onClick={() => onDeleteBook(book)} />
                                </td>
                            </tr>
                        ))}
                    />
                </section>
            )}
        </>
    );
}
