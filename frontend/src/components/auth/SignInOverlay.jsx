// Sign-in and account-creation form plus the full-screen Ink Reader auth overlay.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { authErrorMessage } from '../../services/auth.js';
import { LanguageSwitch } from '../layout/LanguageSwitch.jsx';

export function SignInForm({
    onSignIn,
    onSignUp,
    allowSignUp = true,
    disabled = false,
    signInSubtitle = () => t('auth.subtitle'),
    initialError = ''
}) {
    const { language } = useLocale();
    const [mode, setMode] = useState('signin');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirm, setConfirm] = useState('');
    const [working, setWorking] = useState(false);
    const [error, setError] = useState(initialError);
    const emailRef = useRef(null);
    const passwordRef = useRef(null);
    const confirmRef = useRef(null);

    useEffect(() => { setError(initialError); }, [initialError]);
    useEffect(() => { setError(''); }, [language]);

    const signUp = allowSignUp && mode === 'signup';

    async function handleSubmit(event) {
        event.preventDefault();
        if (disabled || working) return;
        const address = email.trim();
        if (signUp && password !== confirm) {
            setError(t('signIn.passwordsDiffer'));
            confirmRef.current?.focus();
            return;
        }
        setError('');
        setWorking(true);
        try {
            if (signUp) await onSignUp?.(address, password);
            else await onSignIn?.(address, password);
            setPassword('');
            setConfirm('');
        } catch (failure) {
            setError(authErrorMessage(failure, signUp ? 'signup' : 'signin'));
        } finally {
            setWorking(false);
        }
    }

    function toggleMode() {
        const next = signUp ? 'signin' : 'signup';
        setMode(next);
        setError('');
        (email ? passwordRef.current : emailRef.current)?.focus();
    }

    return (
        <div className="auth-form-wrap">
            <p className="auth-subtitle">{signUp ? t('signIn.signUpSubtitle') : signInSubtitle()}</p>
            <form className="auth-form" data-mode={signUp ? 'signup' : 'signin'} onSubmit={handleSubmit}>
                <input
                    ref={emailRef}
                    type="email"
                    required
                    autoComplete="email"
                    placeholder={t('auth.emailPlaceholder')}
                    aria-label={t('auth.emailPlaceholder')}
                    value={email}
                    onChange={event => setEmail(event.target.value)}
                />
                <input
                    ref={passwordRef}
                    type="password"
                    required
                    minLength={6}
                    autoComplete={signUp ? 'new-password' : 'current-password'}
                    placeholder={t('auth.passwordPlaceholder')}
                    aria-label={t('auth.passwordPlaceholder')}
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                />
                <input
                    ref={confirmRef}
                    type="password"
                    minLength={6}
                    autoComplete="new-password"
                    hidden={!signUp}
                    required={signUp}
                    placeholder={t('auth.passwordConfirmPlaceholder')}
                    aria-label={t('auth.passwordConfirmPlaceholder')}
                    value={confirm}
                    onChange={event => setConfirm(event.target.value)}
                />
                <button type="submit" className="auth-submit" disabled={disabled || working}>
                    {t(working ? 'signIn.working' : signUp ? 'signIn.signUpSubmit' : 'auth.submitLogin')}
                </button>
            </form>
            <div className="auth-error" role="alert" hidden={!error}>{error}</div>
            <p className="auth-switch" hidden={!allowSignUp}>
                <span>{t(signUp ? 'signIn.signUpQuestion' : 'auth.switchQuestion')}</span>{' '}
                <button type="button" className="auth-link" disabled={disabled || working} onClick={toggleMode}>
                    {t(signUp ? 'signIn.signUpToggle' : 'auth.switchCreate')}
                </button>
            </p>
        </div>
    );
}

export function SignInOverlay({ firebase, errorMessage = '' }) {
    useLocale();
    return (
        <div className="auth-overlay">
            <div className="auth-card">
                <img src="/logo.svg" alt="" className="auth-brand-logo" width="56" height="56" aria-hidden="true" />
                <LanguageSwitch />
                <h2 className="auth-title">{t('auth.title')}</h2>
                <SignInForm
                    allowSignUp
                    disabled={!firebase}
                    initialError={errorMessage}
                    onSignIn={(address, pass) => firebase.sdk.signInWithEmailAndPassword(firebase.auth, address, pass)}
                    onSignUp={(address, pass) => firebase.sdk.createUserWithEmailAndPassword(firebase.auth, address, pass)}
                />
            </div>
        </div>
    );
}
