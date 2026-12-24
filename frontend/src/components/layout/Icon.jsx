// SVG icon component backed by the shared reader-core PATHS map.
import { PATHS } from '../../../../reader-core/ui.js';

export function Icon({ name, className = 'icon' }) {
    const d = PATHS[name];
    if (!d) return null;
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
            <path d={d} />
        </svg>
    );
}
