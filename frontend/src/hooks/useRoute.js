// History API router supporting /, /notes, /book/:id, /wiki, /calls, /files, /terms, and /admin.
import { useCallback, useEffect, useState } from 'react';

function parseRoute(pathname = location.pathname) {
    const book = /^\/book\/([^/]+)$/u.exec(pathname)?.[1];
    if (book) return { page: 'reader', bookId: decodeURIComponent(book), path: pathname };
    if (pathname === '/notes') return { page: 'notes', bookId: null, path: pathname };
    if (pathname === '/wiki') return { page: 'wiki', bookId: null, path: pathname };
    if (pathname === '/calls') return { page: 'calls', bookId: null, path: pathname };
    if (pathname === '/files') return { page: 'files', bookId: null, path: pathname };
    if (pathname === '/terms') return { page: 'terms', bookId: null, path: pathname };
    if (pathname === '/admin') return { page: 'admin', bookId: null, path: pathname };
    return { page: 'library', bookId: null, path: pathname };
}

export function useRoute() {
    const [route, setRoute] = useState(() => parseRoute());

    const go = useCallback(path => {
        history.pushState(null, '', path);
        setRoute(parseRoute(location.pathname));
    }, []);

    useEffect(() => {
        const onPopState = event => {
            if (!event.state?.inside) setRoute(parseRoute(location.pathname));
        };
        const onClick = event => {
            const link = event.target.closest?.('a[href^="/"]');
            if (!link || link.hasAttribute('download') || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            go(link.getAttribute('href'));
        };
        addEventListener('popstate', onPopState);
        addEventListener('click', onClick);
        return () => {
            removeEventListener('popstate', onPopState);
            removeEventListener('click', onClick);
        };
    }, [go]);

    return { route, go };
}
