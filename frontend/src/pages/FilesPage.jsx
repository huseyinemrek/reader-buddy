// My files (/files): all that the reader has, looked through like the folders of a computer. The address holds the place,
// so the browser's own back and forward work here as well.
import { useEffect, useRef, useState } from 'react';
import { fold } from '../../../reader-core/fold.js';
import { locale, t } from '../i18n/index.js';
import { useLocale } from '../hooks/useLocale.js';
import { kept } from '../services/api.js';
import { fetchFileText, fetchFolder, fileAddress } from '../services/files.js';
import { MessageMarkdown } from '../components/chat/MessageMarkdown.jsx';
import { Icon } from '../components/layout/Icon.jsx';
import { TopBar } from '../components/layout/TopBar.jsx';

const PLACE_ICONS = { books: 'series', texts: 'alignLeft', notes: 'note', wiki: 'bookOpen', map: 'network', characters: 'person', chats: 'chat', calls: 'terminal' };
const IMAGE = /\.(?:png|jpe?g|webp|gif|svg)$/iu, TEXT = /\.(?:md|txt|json|jsonl)$/iu;
const address = (path, open) => `/files?${new URLSearchParams({ path, ...(open && { open }) })}`;
const inside = (path, name) => [path, name].filter(Boolean).join('/');
const when = at => (at ? new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(at) : '');
function sizeOf(bytes) {
    if (bytes === undefined) return '';
    const step = bytes < 1000 ? 0 : bytes < 1e6 ? 1 : 2;
    return new Intl.NumberFormat(locale(), { style: 'unit', unit: ['byte', 'kilobyte', 'megabyte'][step], unitDisplay: step ? 'short' : 'long', maximumFractionDigits: step === 2 ? 1 : 0 }).format(bytes / 1000 ** step);
}
/** A note of the vault as it is read: without its head of facts, and with the names of what it links to. */
const readable = words => words.replace(/^---\n[\s\S]*?\n---\n/u, '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_, stem, label) => label || stem);

/** A session as Pi keeps it, one JSON entry a line, told as the talk it was; the download is the file itself. */
function talkOf(lines) {
    const said = lines.split('\n').flatMap(line => { try { const { type, message, summary } = JSON.parse(line); return type === 'message' ? [message] : type === 'compaction' ? [{ role: t('calls.summary'), content: summary }] : []; } catch { return []; } });
    return said.flatMap(({ role, content, toolName }) => {
        const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content || [];
        const words = parts.map(part => (part.type === 'toolCall' ? `\`\`\`\n${part.arguments?.command ?? JSON.stringify(part.arguments, null, 1)}\n\`\`\`` : part.text || '')).filter(Boolean).join('\n\n');
        if (!words) return [];   // (a thought alone, or what the program notes for itself)
        return `**${role === 'user' ? t('files.you') : role === 'toolResult' ? toolName : role === 'assistant' ? t('files.model') : role}**\n\n${role === 'toolResult' ? `\`\`\`\n${words}\n\`\`\`` : words}`;
    }).join('\n\n---\n\n');
}

function Picture({ entry, path }) {
    const source = entry.cover || (IMAGE.test(entry.name) && fileAddress(path));
    return (
        <span className={`file-picture${entry.folder ? ' is-folder' : ''}`}>
            {(!source || entry.folder) && <Icon name={entry.folder ? 'folder' : 'file'} />}
            {source && <img src={source} alt="" loading="lazy" />}
        </span>
    );
}

function FileView({ entry, path, onClose }) {
    const dialogRef = useRef(null);
    const [text, setText] = useState(null);
    const [problem, setProblem] = useState('');
    const isText = TEXT.test(entry.name), source = IMAGE.test(entry.name) ? fileAddress(path) : entry.cover;
    useEffect(() => { dialogRef.current.showModal(); }, []);
    useEffect(() => {
        if (!isText) return undefined;
        const stop = new AbortController();
        fetchFileText(path, { signal: stop.signal }).then(setText, error => { if (!stop.signal.aborted) setProblem(error.message); });
        return () => stop.abort();
    }, [isText, path]);
    return (
        <dialog ref={dialogRef} className="file-view" aria-labelledby="file-view-title" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === dialogRef.current) onClose(); }}>
            <header>
                <h2 id="file-view-title">{entry.title}</h2>
                {entry.link && <a className="library-shortcut" href={entry.link}><Icon name="external" /><span>{t('files.open')}</span></a>}
                <a className="library-shortcut" href={fileAddress(path, true)} download={entry.title}><Icon name="download" /><span>{t('files.download')}</span></a>
                <button type="button" className="library-shortcut" onClick={onClose} aria-label={t('files.close')}><Icon name="close" /></button>
            </header>
            <div className="file-view-body" tabIndex={0}>
                {problem && <p role="alert">{problem}</p>}
                {text !== null && (/\.(?:md|jsonl)$/iu.test(entry.name) ? <div className="ai-answer file-markdown"><MessageMarkdown text={/\.md$/iu.test(entry.name) ? readable(text) : talkOf(text)} /></div> : <pre>{text}</pre>)}
                {!isText && source && <img src={source} alt={entry.title} />}
                {!isText && !IMAGE.test(entry.name) && !entry.link && <p>{t('files.notShown')}</p>}
            </div>
        </dialog>
    );
}

export function FilesPage() {
    const { language } = useLocale();
    const query = new URLSearchParams(location.search), path = query.get('path') || '', open = query.get('open');
    const [places, setPlaces] = useState([]);
    const [found, setFound] = useState(null);
    const [problem, setProblem] = useState('');
    const [filter, setFilter] = useState('');
    const [show, setShow] = useState(() => kept.get('files-show', 'icons'));

    useEffect(() => { document.title = `${t('files.title')} — ${t('brand')}`; }, [language]);
    useEffect(() => { fetchFolder('').then(({ entries }) => setPlaces(entries), () => { /* The folder itself tells what is wrong. */ }); }, [language]);
    useEffect(() => {
        const stop = new AbortController();
        setFilter(''); setProblem('');
        fetchFolder(path, { signal: stop.signal }).then(answer => setFound({ ...answer, path }), error => { if (error.name !== 'AbortError') { setFound(null); setProblem(error.message); } });
        return () => stop.abort();
    }, [path, language]);

    const here = found?.path === path ? found : null, wanted = fold(filter.trim());
    const entries = (here?.entries || []).filter(({ title }) => fold(title).includes(wanted)), opened = open && here?.entries.find(({ name }) => name === open);
    const choose = value => { setShow(value); kept.set('files-show', value); };

    return (
        <div className="library-shell files-shell">
            <TopBar current="/files" />
            <main id="files-view">
                <nav className="files-places" aria-label={t('files.places')}>
                    <a href="/files" aria-current={path ? undefined : 'page'}><Icon name="folder" />{t('files.title')}</a>
                    {places.map(({ name, title }) => <a key={name} href={address(name)} aria-current={path.split('/')[0] === name ? 'page' : undefined}><Icon name={PLACE_ICONS[name]} />{title}</a>)}
                </nav>
                <section className="files-folder" aria-label={here?.trail.at(-1).title || t('files.title')}>
                    <header>
                        <span className="files-steps">
                            <button type="button" onClick={() => history.back()} aria-label={t('files.back')} title={t('files.back')}><Icon name="back" /></button>
                            <button type="button" onClick={() => history.forward()} aria-label={t('files.forward')} title={t('files.forward')}><Icon name="next" /></button>
                        </span>
                        <ol className="files-trail">
                            {(here?.trail || []).map(({ title }, i, all) => {
                                const to = all.slice(1, i + 1).map(({ name }) => name).join('/');
                                return <li key={to}><a href={to ? address(to) : '/files'} aria-current={i === all.length - 1 ? 'page' : undefined}>{title}</a></li>;
                            })}
                        </ol>
                        <input type="search" value={filter} onChange={event => setFilter(event.target.value)} placeholder={t('files.filter')} aria-label={t('files.filter')} />
                        <span className="files-steps" role="group">
                            {[['icons', 'grid'], ['list', 'rows']].map(([value, icon]) => <button key={value} type="button" aria-pressed={String(show === value)} onClick={() => choose(value)} aria-label={t(`files.${value}`)} title={t(`files.${value}`)}><Icon name={icon} /></button>)}
                        </span>
                    </header>
                    <div className="files-entries" data-show={show}>
                        {problem && <p role="alert">{problem}</p>}
                        {here && !entries.length && <p>{t(filter ? 'files.noMatch' : 'files.empty')}</p>}
                        {show === 'list' && entries.length > 0 && <div className="files-columns" aria-hidden="true"><span>{t('files.name')}</span><span>{t('files.size')}</span><span>{t('files.changed')}</span></div>}
                        <ul>
                            {entries.map(entry => (
                                <li key={entry.name}>
                                    <a href={entry.folder ? address(inside(path, entry.name)) : address(path, entry.name)} title={entry.title}>
                                        <Picture entry={entry} path={inside(path, entry.name)} />
                                        <span className="file-name">{entry.title}</span>
                                        {show === 'list' && <><span className="file-fact">{sizeOf(entry.size)}</span><span className="file-fact">{when(entry.at)}</span></>}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <footer role="status">{here && t('files.count', { count: entries.length })}</footer>
                </section>
            </main>
            {opened && !opened.folder && <FileView key={opened.name} entry={opened} path={inside(path, opened.name)} onClose={() => history.back()} />}
        </div>
    );
}
