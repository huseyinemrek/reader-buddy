// Application shell: auth gate, History router, shared reader-core bridge, Chat lifecycle, and global upload queue.
import { useCallback, useEffect, useRef, useState } from 'react';
import { connectBridge } from '../../reader-core/bridge.js';
import { useAuth } from './hooks/useAuth.js';
import { useLocale } from './hooks/useLocale.js';
import { useRoute } from './hooks/useRoute.js';
import { useUploadQueue } from './hooks/useUploadQueue.js';
import { SignInOverlay } from './components/auth/SignInOverlay.jsx';
import { ChatDrawer } from './components/chat/ChatDrawer.jsx';
import { attachModelMenu } from './components/chat/ModelMenu.jsx';
import { ExtensionDialog } from './components/layout/ExtensionDialog.jsx';
import { UploadQueue } from './components/library/UploadQueue.jsx';
import { AdminPage } from './pages/AdminPage.jsx';
import { CallsPage } from './pages/CallsPage.jsx';
import { FilesPage } from './pages/FilesPage.jsx';
import { LibraryPage } from './pages/LibraryPage.jsx';
import { NotesPage } from './pages/NotesPage.jsx';
import { ReaderPage } from './pages/ReaderPage.jsx';
import { WikiPage } from './pages/WikiPage.jsx';
import { MapPage } from './pages/MapPage.jsx';
import { TermsPage } from './pages/TermsPage.jsx';

export function App() {
    useLocale();
    const { route, go } = useRoute();
    const [extensionOpen, setExtensionOpen] = useState(false);
    const [opening, setOpening] = useState(0);   // rises when the open book has another text
    const readerRef = useRef(null);
    const chatRef = useRef(null);
    const sessionRef = useRef(null);
    const libraryAddedRef = useRef(null);
    const routeRef = useRef(route);
    routeRef.current = route;

    const uploads = useUploadQueue({
        onAdded: book => libraryAddedRef.current?.(book)
    });
    const addFilesRef = useRef(uploads.add);
    addFilesRef.current = uploads.add;

    const registerAdded = useCallback(handler => {
        libraryAddedRef.current = handler;
        return () => {
            if (libraryAddedRef.current === handler) libraryAddedRef.current = null;
        };
    }, []);

    const handleSignedOut = useCallback(() => {
        readerRef.current = null;
        chatRef.current?.close();
    }, []);

    const { session, signedOutState } = useAuth({ onSignedOut: handleSignedOut });
    sessionRef.current = session;

    const openPlace = useCallback(({ book, section, quote, place = { section, char: 0 }, anew = false }) => {
        if (innerWidth <= 700) chatRef.current?.close();
        if (readerRef.current?.id === book && !anew) readerRef.current.goAsked({ place, quote });
        else {
            sessionStorage.setItem('place', JSON.stringify({ place, quote }));
            if (readerRef.current?.id === book) setOpening(count => count + 1);
            else go(`/book/${book}`);
        }
    }, [go]);

    const handleReaderInstance = useCallback(instance => {
        readerRef.current = instance;
        chatRef.current?.look();
    }, []);

    useEffect(() => {
        connectBridge({
            go,
            openPlace,
            openExtension: () => setExtensionOpen(true),
            who: () => sessionRef.current || {},
            uploadFiles: files => addFilesRef.current(files),
            attachModelMenu,
            chat: {
                get opened() { return Boolean(chatRef.current?.opened); },
                open: options => chatRef.current?.open(options),
                close: () => chatRef.current?.close(),
                look: () => chatRef.current?.look(),
                talk: options => chatRef.current?.talk(options)
            }
        });
    }, [go, openPlace]);

    const chatWhere = useCallback(() => readerRef.current?.sight() || {}, []);
    const chatChanged = useCallback(() => {
        if (readerRef.current) readerRef.current.refresh();
        else go(routeRef.current.path);
    }, [go]);
    const stopReaderSpeech = useCallback(() => {
        readerRef.current?.aloud?.stop?.();
    }, []);

    useEffect(() => {
        for (const dialog of document.querySelectorAll('dialog')) {
            if (dialog.open) dialog.close();
        }
    }, [route.path]);

    if (route.page === 'terms') return <TermsPage />;
    if (!session) {
        if (!signedOutState) return null;
        return <SignInOverlay firebase={signedOutState.firebase} errorMessage={signedOutState.errorMessage} />;
    }

    let page;
    switch (route.page) {
        case 'reader':
            page = <ReaderPage key={opening} bookId={route.bookId} onInstance={handleReaderInstance} />;
            break;
        case 'notes':
            page = <NotesPage />;
            break;
        case 'wiki':
            page = new URLSearchParams(location.search).has('library') ? <MapPage /> : <WikiPage />;
            break;
        case 'calls':
            page = <CallsPage />;
            break;
        case 'files':
            page = <FilesPage />;
            break;
        case 'admin':
            page = <AdminPage />;
            break;
        default:
            page = <LibraryPage go={go} onAddFiles={uploads.add} registerAdded={registerAdded} />;
            break;
    }

    return (
        <>
            {page}
            <ChatDrawer
                ref={chatRef}
                where={chatWhere}
                show={openPlace}
                changed={chatChanged}
                onBeforeSpeak={stopReaderSpeech}
            />
            <UploadQueue
                entries={uploads.entries}
                onCancel={uploads.cancel}
                onRetry={uploads.retry}
                onDismiss={uploads.dismiss}
            />
            {extensionOpen && <ExtensionDialog onClose={() => setExtensionOpen(false)} />}
        </>
    );
}
