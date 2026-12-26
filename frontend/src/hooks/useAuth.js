// Manages Firebase / local authentication state for the application shell.
import { useEffect, useRef, useState } from 'react';
import { startAuth } from '../services/auth.js';

export function useAuth({ onSignedOut } = {}) {
    const [session, setSession] = useState(null);
    const [signedOutState, setSignedOutState] = useState(null);
    const onSignedOutRef = useRef(onSignedOut);
    onSignedOutRef.current = onSignedOut;

    useEffect(() => {
        let alive = true;
        let authHandle = null;
        const handleSignedOut = ({ firebase = null, errorMessage = '' } = {}) => {
            if (!alive) return;
            setSession(null);
            setSignedOutState({ firebase, errorMessage });
            onSignedOutRef.current?.();
        };
        startAuth({
            onReady: ({ email, authEnabled, admin }) => {
                if (!alive) return;
                setSignedOutState(null);
                setSession({ email, authEnabled: Boolean(authEnabled), admin: Boolean(admin), signOut: authEnabled ? () => authHandle?.signOut() : null });
            },
            onSignedOut: handleSignedOut,
            onDisabled: errorMessage => handleSignedOut({ firebase: null, errorMessage })
        }).then(handle => {
            if (!alive) handle?.stop?.();
            else authHandle = handle;
        });
        return () => {
            alive = false;
            authHandle?.stop?.();
        };
    }, []);

    return { session, signedOutState };
}
