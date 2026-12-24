// Provider accounts connection view, standalone dialog, and imperative mount bridge for reader-core Chat.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import {
    answerAccountLogin,
    cancelAccountLogin,
    disconnectAccount,
    streamAccountLogin,
    useAccountNumber
} from '../../services/ai.js';
import { toast } from '../../../../reader-core/ui.js';
import { Icon } from '../layout/Icon.jsx';

const safeUrl = raw => {
    try {
        const parsed = new URL(raw);
        return ['http:', 'https:'].includes(parsed.protocol) ? parsed : null;
    } catch { return null; }
};

export const AccountsPanel = forwardRef(function AccountsPanel(
    { accounts: initialAccounts = [], onChanged = () => {}, onStatus = () => {} },
    ref
) {
    useLocale();
    const [accounts, setAccounts] = useState(initialAccounts);
    const [busy, setBusy] = useState(false);
    const [loginUrl, setLoginUrl] = useState('');
    const [loginText, setLoginText] = useState('');
    const [authInfo, setAuthInfo] = useState('');
    const [deviceCode, setDeviceCode] = useState('');
    const [askLabel, setAskLabel] = useState('');
    const [askVisible, setAskVisible] = useState(false);
    const [codeValue, setCodeValue] = useState('');
    const [stepVisible, setStepVisible] = useState(false);

    const loginRef = useRef(null);
    const loginLinkRef = useRef(null);
    const codeInputRef = useRef(null);
    const onChangedRef = useRef(onChanged);
    const onStatusRef = useRef(onStatus);
    onChangedRef.current = onChanged;
    onStatusRef.current = onStatus;

    useEffect(() => { setAccounts(initialAccounts); }, [initialAccounts]);
    useEffect(() => () => { loginRef.current = null; }, []);

    const clearStep = useCallback(() => {
        setStepVisible(false);
        setDeviceCode('');
        setCodeValue('');
        setAuthInfo('');
        setAskVisible(false);
        setAskLabel('');
        setLoginUrl('');
        setLoginText('');
    }, []);

    const cancelLogin = useCallback(async () => {
        if (!loginRef.current) return;
        const active = loginRef.current;
        loginRef.current = null;
        clearStep();
        onStatusRef.current(t('chatPanel.cancelled'));
        await cancelAccountLogin(active).catch(() => {});
    }, [clearStep]);

    useImperativeHandle(ref, () => ({
        render(list) { setAccounts(Array.isArray(list) ? list : []); },
        cancelLogin,
        isLoggingIn: () => Boolean(loginRef.current)
    }), [cancelLogin]);

    async function submitCode(event) {
        event.preventDefault();
        if (!loginRef.current) return;
        const answer = codeValue.trim();
        if (!answer) return;
        setCodeValue('');
        setAskVisible(false);
        try {
            await answerAccountLogin(loginRef.current, answer);
            onStatusRef.current(t('chatPanel.confirmChecking'));
        } catch (error) {
            setAskVisible(true);
            onStatusRef.current(error.message);
            toast(error.message);
        }
    }

    async function connect(id, name) {
        if (busy) return;
        loginRef.current = id;
        setBusy(true);
        clearStep();
        onStatusRef.current(t('chatPanel.preparingSignIn', { name }));
        try {
            for await (const event of streamAccountLogin(id)) {
                if (loginRef.current !== id) break;
                if (event.url) {
                    const parsed = safeUrl(event.url);
                    if (parsed) {
                        setLoginUrl(parsed.href);
                        setLoginText(t('chatPanel.openSignIn', { name, host: parsed.hostname }));
                        setStepVisible(true);
                        onStatusRef.current(t('chatPanel.waitingApproval'));
                        requestAnimationFrame(() => loginLinkRef.current?.focus({ preventScroll: true }));
                    }
                }
                if (event.code) {
                    setDeviceCode(event.code);
                    setStepVisible(true);
                }
                if (event.says) {
                    setAuthInfo(event.says);
                    setStepVisible(true);
                }
                if (event.asks) {
                    setAskLabel(event.asks);
                    setAskVisible(true);
                    setStepVisible(true);
                    requestAnimationFrame(() => codeInputRef.current?.focus({ preventScroll: true }));
                }
                if (event.error) {
                    clearStep();
                    onStatusRef.current(event.error);
                    toast(event.error);
                }
                if (event.linked) {
                    clearStep();
                    const message = t('chatPanel.connectedNow', { name });
                    onStatusRef.current(message);
                    toast(message);
                    await onChangedRef.current();
                }
            }
        } catch (error) {
            if (loginRef.current === id) {
                clearStep();
                onStatusRef.current(error.message);
                toast(error.message);
            }
        } finally {
            if (loginRef.current === id) loginRef.current = null;
            setBusy(false);
        }
    }

    async function change(id, { number }) {
        try {
            await useAccountNumber(id, number);
            onStatusRef.current(t('chatPanel.switched', { n: number }));
            await onChangedRef.current();
        } catch (error) {
            onStatusRef.current(error.message);
            toast(error.message);
        }
    }

    async function disconnect(id, number = '') {
        if (busy) return;
        setBusy(true);
        onStatusRef.current(t('chatPanel.disconnecting'));
        try {
            await disconnectAccount(id, number);
            onStatusRef.current(t('chatPanel.disconnected'));
            toast(t('chatPanel.disconnected'));
            await onChangedRef.current();
        } catch (error) {
            onStatusRef.current(error.message);
            toast(error.message);
        } finally {
            setBusy(false);
        }
    }

    return (
        <section id="ai-accounts">
            <p>{t('chat.accountsIntro')}</p>
            <div id="ai-connections">
                {accounts.map(({ id, name, linked, full, accounts: own = [] }) => (
                    <div key={id} data-linked={String(Boolean(linked))}>
                        <strong>{name}</strong>
                        <small>{t(linked ? 'chatPanel.connectedSimple' : 'chatPanel.notConnected')}</small>
                        {own.length > 1 && own.map(account => (
                            <div key={account.number} className="ai-conn-account">
                                <span>
                                    {[t(account.used ? 'chatPanel.accountInUse' : 'chatPanel.accountWaiting', { n: account.number }), account.name].filter(Boolean).join(' · ')}
                                </span>
                                {!account.used && (
                                    <button type="button" className="ai-conn-secondary" disabled={busy} onClick={() => change(id, account)}>
                                        {t('chatPanel.useAccount')}
                                    </button>
                                )}
                                {!account.used && (
                                    <button type="button" className="ai-conn-secondary" disabled={busy} onClick={() => disconnect(id, account.number)}>
                                        {t('chatPanel.removeAccount')}
                                    </button>
                                )}
                            </div>
                        ))}
                        <div className="ai-conn-actions">
                            {linked ? (
                                <>
                                    <button type="button" disabled={busy} onClick={() => disconnect(id)}>
                                        {t('chatPanel.disconnect')}
                                    </button>
                                    {!full && (
                                        <button type="button" className="ai-conn-secondary" disabled={busy} onClick={() => connect(id, name)}>
                                            {t('chatPanel.addAccount')}
                                        </button>
                                    )}
                                </>
                            ) : (
                                <button type="button" disabled={busy} onClick={() => connect(id, name)}>
                                    <Icon name="external" /> {t('chatPanel.signInWith', { name })}
                                </button>
                            )}
                        </div>
                    </div>
                ))}
            </div>
            <div id="ai-auth-step" hidden={!stepVisible}>
                <a
                    ref={loginLinkRef}
                    id="ai-login-link"
                    href={loginUrl || undefined}
                    rel="noopener noreferrer"
                    target="_blank"
                >
                    {loginText || t('chat.openLoginPage')}
                </a>
                <p id="ai-auth-info" className="ai-hint" hidden={!authInfo}>{authInfo}</p>
                <p id="ai-device" hidden={!deviceCode}>
                    <span>{t('chat.deviceCodePrompt')}</span>{' '}
                    <strong id="ai-device-code" className="code">{deviceCode}</strong>
                </p>
                <form id="ai-confirm" hidden={!askVisible} autoComplete="off" onSubmit={submitCode}>
                    <label id="ai-code-label" htmlFor="ai-code">{askLabel || t('chat.confirmLabel')}</label>
                    <div className="ai-row">
                        <input
                            ref={codeInputRef}
                            id="ai-code"
                            type="text"
                            autoComplete="off"
                            maxLength={2048}
                            required
                            placeholder={t('chat.confirmPlaceholder')}
                            value={codeValue}
                            onChange={event => setCodeValue(event.target.value)}
                        />
                        <button type="submit">{t('chat.confirmSubmit')}</button>
                    </div>
                </form>
                <button type="button" className="ai-conn-secondary" onClick={cancelLogin}>
                    {t('common.cancel')}
                </button>
            </div>
            <p className="ai-hint">{t('chat.accountsHint')}</p>
        </section>
    );
});

/** Imperative bridge mount used by reader-core/chat.js. */
export function mountAccountsPanel(container, { onStatus = () => {}, onChanged = () => {} } = {}) {
    const root = createRoot(container);
    let currentAccounts = [];
    let handle = null;
    const setHandle = value => {
        handle = value;
        if (handle) handle.render(currentAccounts);
    };
    root.render(
        <AccountsPanel
            ref={setHandle}
            accounts={currentAccounts}
            onStatus={onStatus}
            onChanged={onChanged}
        />
    );
    return {
        element: container,
        render(list = currentAccounts) {
            currentAccounts = Array.isArray(list) ? list : [];
            handle?.render(currentAccounts);
        },
        cancelLogin: () => handle?.cancelLogin() ?? Promise.resolve(),
        isLoggingIn: () => Boolean(handle?.isLoggingIn()),
        unmount: () => root.unmount()
    };
}
