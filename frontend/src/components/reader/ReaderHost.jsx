// Thin React host that mounts the imperative reader-core Reader and disposes it cleanly.
import { useEffect, useRef } from 'react';
import { Reader } from '../../../../reader-core/reader.js';

export function ReaderHost({ bookId, onInstance }) {
    const ref = useRef(null);
    const onInstanceRef = useRef(onInstance);
    onInstanceRef.current = onInstance;

    useEffect(() => {
        const container = ref.current;
        if (!container) return;
        const reader = new Reader(container, bookId);
        onInstanceRef.current?.(reader);
        return () => {
            onInstanceRef.current?.(null);
            reader.close();
            container.replaceChildren();
        };
    }, [bookId]);

    return <div ref={ref} className="reader-host" />;
}
