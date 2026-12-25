// Parallel side-by-side comparison board for two editions/translations of the same work.
import { useState } from 'react';
import { t } from '../../../i18n/index.js';
import { editionLayout, ribbonPath } from '../../../../../reader-core/map/layout.js';

export function EditionBoard({ nodes, width, zoom, shared, onSelect, onOpen }) {
    const [hovered, setHovered] = useState(null);
    const layout = editionLayout(nodes, Math.max(320, width));
    if (!layout) return null;

    const scaledW = Math.round(Math.max(320, width) * zoom);
    const scaledH = Math.round(layout.height * zoom);
    const byId = new Map(nodes.map(n => [n.id, n]));
    const edges = [], seen = new Set();
    for (const n of nodes) {
        for (const [id, type] of n.links) {
            if (type === 'local' || (!shared && type === 'shared')) continue;
            const other = byId.get(id);
            if (!other || n.kind === 'book' || other.kind === 'book') continue;
            const key = n.id < other.id ? `${n.id}:${other.id}` : `${other.id}:${n.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const a = layout.positions.get(n.id), b = layout.positions.get(other.id);
            if (a && b) edges.push({ key, a, b, from: n.id, to: other.id });
        }
    }

    const isLit = id => hovered != null && (id === hovered || byId.get(hovered)?.links.has(id));

    return (
        <div className="edition-board" style={{ width: `${scaledW}px`, height: `${scaledH}px` }} title={t('wiki.editionSummary', { count: layout.matches })}>
            <svg viewBox={`0 0 ${Math.max(320, width)} ${layout.height}`} aria-hidden="true">
                {edges.map(e => (
                    <path key={e.key} d={ribbonPath(e.a, e.b)} className={hovered === e.from || hovered === e.to ? 'is-lit' : undefined} />
                ))}
            </svg>
            {nodes.map(node => {
                const pos = layout.positions.get(node.id);
                if (!pos) return null;
                const left = pos.side === 'left';
                const style = {
                    top: `${pos.y * zoom}px`,
                    width: `${pos.cell * zoom}px`,
                    ...(left ? { left: `${Math.max(8, (pos.x - pos.cell) * zoom)}px` } : { left: `${pos.x * zoom}px` })
                };
                return (
                    <button
                        key={node.id}
                        type="button"
                        className={`edition-node${left ? ' is-left' : ''}${node.kind === 'book' ? ' is-book' : ''}${isLit(node.id) ? ' is-lit' : ''}`}
                        style={style}
                        onMouseEnter={() => setHovered(node.id)}
                        onMouseLeave={() => setHovered(null)}
                        onClick={() => onSelect(node)}
                        onDoubleClick={() => onOpen(node)}
                    >
                        {node.title}
                    </button>
                );
            })}
        </div>
    );
}
