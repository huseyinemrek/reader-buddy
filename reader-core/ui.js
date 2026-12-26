// The few DOM helpers every reader-core screen needs. Network and storage live in frontend/src/services/api.js.
export { kept, setAuth, authHeaders, api, stream } from '../frontend/src/services/api.js';

export function h(tag, attributes = {}, ...children) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
        if (value === undefined || value === null || value === false) continue;
        if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
        else if (name in element && typeof value !== 'string') element[name] = value;
        else element.setAttribute(name, value === true ? '' : value);
    }
    element.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
    return element;
}

export const PATHS = {
    back: 'M15 5l-7 7 7 7', list: 'M4 6h16M4 12h16M4 18h10', search: 'M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500L20 20', look: 'M4 19l5-13h1l5 13M6 14h7M17 10v9M14 13h6',
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', file: 'M6 3h8l4 4v14H6zM14 3v4h4', download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
    page: 'M4 5h7v14H4zM14 5h6M14 9h6M14 13h6M14 17h4', mark: 'M7 4h10v16l-5-4-5 4z', note: 'M5 4h14v11l-5 5H5zM14 20v-5h5M8 9h8M8 12h5', close: 'M6 6l12 12M18 6L6 18', more: 'M5 12h.01M12 12h.01M19 12h.01',
    add: 'M12 5v14M5 12h14', next: 'M9 5l7 7-7 7', down: 'M12 4v11M7 11l5 5 5-5M5 20h14', grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', rows: 'M4 6h16M4 12h16M4 18h16',
    undo: 'M9 5L4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3', up: 'M5 15l7-7 7 7', under: 'M5 9l7 7 7-7', scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9h8M12 9v7', minus: 'M5 12h14',
    speaker: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11', pause: 'M8 5v14M16 5v14', play: 'M7 4l12 8-12 8z', wait: 'M12 3a9 9 0 1 0 9 9', chat: 'M4 5h16v11H10l-5 4v-4H4z',
    person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 20c1-4 4-6 8-6s7 2 8 6',
    puzzle: 'M15 4a2 2 0 1 0-4 0v1H7a2 2 0 0 0-2 2v4h1a2 2 0 1 1 0 4H5v4a2 2 0 0 0 2 2h4v-1a2 2 0 1 1 4 0v1h4a2 2 0 0 0 2-2v-4h-1a2 2 0 1 1 0-4h1V7a2 2 0 0 0-2-2h-4V4z',
    series: 'M4 5h3v15H4zM9 5h3v15H9zM14.5 6l3-.8L21 19.2l-3 .8z', trash: 'M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 11v5M14 11v5', book: 'M2 6a4 4 0 0 1 4-1h6v14H6a3 3 0 0 0-4 1V6zm20 0a4 4 0 0 0-4-1h-6v14h6a3 3 0 0 1 4 1V6z',
    network: 'M9 4h6v5H9zM3 16h6v4H3zM15 16h6v4h-6zM12 9v3M6 16v-4h12v4', arrowRight: 'M5 12h14M13 6l6 6-6 6', terminal: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 10l3 2.5L8 15M13 15h4',
    shield: 'M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z', logout: 'M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9',
    image: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8.5 10a1.5 1.5 0 1 0 0 .01M21 15l-5-5-9 9',
    copy: 'M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1', check: 'M5 13l4 4L19 7', stop: 'M6 6h12v12H6z',
    external: 'M14 4h6v6M10 14L20 4M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5', refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7', send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
    headphones: 'M4 14v-2a8 8 0 0 1 16 0v2M4 14a2 2 0 0 0 2 2h1v-5H6a2 2 0 0 0-2 2zM20 14a2 2 0 0 1-2 2h-1v-5h1a2 2 0 0 1 2 2z',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    hash: 'M5 9h14M5 15h14M10 4L8 20M16 4l-2 16', display: 'M3 5h18v11H3zM8 20h8M12 16v4', bookOpen: 'M2 6h6a4 4 0 0 1 4 4v10a3 3 0 0 0-3-3H2zM22 6h-6a4 4 0 0 0-4 4v10a3 3 0 0 1 3-3h7z',
    scroll: 'M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4', alignLeft: 'M4 6h16M4 10h10M4 14h14M4 18h8', alignJustify: 'M4 6h16M4 10h16M4 14h16M4 18h16', alignRight: 'M4 6h16M10 10h10M6 14h14M12 18h8', prevTrack: 'M6 6v12M18 6l-9 6 9 6z',
    nextTrack: 'M18 6v12M6 6l9 6-9 6z', gauge: 'M12 14l4-4M4.93 19.07a10 10 0 1 1 14.14 0M12 14a1.5 1.5 0 1 0 0 .01', cloud: 'M7 18h10a4 4 0 0 0 .5-7.97A5.5 5.5 0 0 0 7 9a4.5 4.5 0 0 0 0 9z',
    save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6', arrowLeft: 'M19 12H5M11 6l-6 6 6 6', go: 'M5 12h14M13 6l6 6-6 6', lock: 'M7 11V7a5 5 0 0 1 10 0v4M5 11h14v9H5z', unlock: 'M7 11V7a5 5 0 0 1 9.5-2M5 11h14v9H5z',
    users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75', drive: 'M3 14h18v6H3zM5 14l2-9h10l2 9M7 17h.01M10 17h.01',
    userCheck: 'M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M8.5 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM17 11l2 2 4-4', userX: 'M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M8.5 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM17 9l5 5M22 9l-5 5',
    pipette: 'M2 22l1-1h3l9-9M3 21v-3l9-9M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3L15 6z',
    edit: 'M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z',
    grip: 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01'
};

export function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('icon');
    path.setAttribute('d', PATHS[name]); svg.append(path);
    return svg;
}

export const button = (name, label, onclick, more = {}) => h('button', { type: 'button', class: 'round', 'aria-label': label, title: label, onclick, ...more }, icon(name));

let timer;
/** A short message; `action` is [label, run]. */
export function toast(message, action) {
    const box = document.getElementById('toast');
    if (!box) return;
    clearTimeout(timer);
    box.replaceChildren(message, ...(action ? [h('button', { type: 'button', onclick: () => { box.classList.remove('shown'); action[1](); } }, action[0])] : []));
    box.classList.add('shown');
    timer = setTimeout(() => box.classList.remove('shown'), action ? 9000 : 4500);
}

/** A window over the page. Returns the dialog; Escape, the backdrop and the cross close it. */
export function open(title, content, { side } = {}) {
    const dialog = h('dialog', { class: side ? 'side' : 'window', 'aria-label': title, onclick: event => { if (event.target === dialog) dialog.close(); }, onclose: () => dialog.remove() },
        h('div', { class: 'sheet' }, h('header', {}, h('h2', {}, title), button('close', 'Kapat', () => dialog.close())), content));
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
}
