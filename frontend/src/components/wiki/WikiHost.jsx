// Thin React host that mounts the imperative reader-core Wiki workspace.
import { useEffect, useRef } from 'react';
import { showWiki } from '../../../../reader-core/wiki/wiki.js';

export function WikiHost() {
    const ref = useRef(null);

    useEffect(() => {
        const container = ref.current;
        if (!container) return;
        const leave = showWiki(container);
        return () => {
            leave?.();
            container.replaceChildren();
        };
    }, []);

    return <div ref={ref} className="wiki-host" />;
}
