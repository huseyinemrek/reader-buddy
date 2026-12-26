// Sign-in and account-creation form plus the full-screen Ink Reader auth overlay.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { authErrorMessage, signInWithGoogle } from '../../services/auth.js';
import { LanguageSwitch } from '../layout/LanguageSwitch.jsx';

function GoogleIcon() {
    return (
        <svg className="auth-google-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18A10.96 10.96 0 0 0 1 12c0 1.77.42 3.45 1.18 4.93l3.66-2.84z" />
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
        </svg>
    );
}

export function SignInForm({
    onSignIn,
    onSignUp,
    onGoogleSignIn,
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
    const [busy, setBusy] = useState('');
    const [error, setError] = useState(initialError);
    const emailRef = useRef(null);
    const passwordRef = useRef(null);
    const confirmRef = useRef(null);

    useEffect(() => { setError(initialError); }, [initialError]);
    useEffect(() => { setError(''); }, [language]);

    const signUp = allowSignUp && mode === 'signup';
    const working = Boolean(busy);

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
        setBusy('form');
        try {
            if (signUp) await onSignUp?.(address, password);
            else await onSignIn?.(address, password);
            setPassword('');
            setConfirm('');
        } catch (failure) {
            setError(authErrorMessage(failure, signUp ? 'signup' : 'signin'));
        } finally {
            setBusy('');
        }
    }

    async function handleGoogleSignIn() {
        if (disabled || working || !onGoogleSignIn) return;
        setError('');
        setBusy('google');
        try {
            await onGoogleSignIn();
        } catch (failure) {
            setError(authErrorMessage(failure, 'google'));
        } finally {
            setBusy('');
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
                    {busy === 'form' ? t('signIn.working') : signUp ? t('signIn.signUpSubmit') : t('auth.submitLogin')}
                </button>
            </form>
            {onGoogleSignIn && (
                <>
                    <div className="auth-divider"><span>{t('auth.or')}</span></div>
                    <button type="button" className="auth-google" disabled={disabled || working} onClick={handleGoogleSignIn}>
                        <GoogleIcon />
                        <span>{busy === 'google' ? t('signIn.working') : t('auth.continueWithGoogle')}</span>
                    </button>
                </>
            )}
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
                    onGoogleSignIn={() => signInWithGoogle(firebase)}
                />
                <p className="auth-terms">{t('terms.agreeBefore')} <a href="/terms">{t('terms.agreeLink')}</a>{t('terms.agreeAfter')}</p>
            </div>
        </div>
    );
}
