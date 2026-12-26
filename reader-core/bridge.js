// Shared runtime bridge connecting imperative reader-core modules to the React shell.
let handlers = {
    go: path => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); },
    openPlace: () => {},
    openExtension: () => {},
    who: () => ({}),
    chat: null,
    uploadFiles: () => {},
    attachModelMenu: null
};

export function connectBridge(next) {
    handlers = { ...handlers, ...next };
}

export const go = path => handlers.go(path);
export const openPlace = target => handlers.openPlace(target);
export const openExtension = () => handlers.openExtension();
export const who = () => handlers.who();
export const uploadFiles = files => handlers.uploadFiles(files);
export const attachModelMenu = (select, options) => handlers.attachModelMenu?.(select, options);
export const chat = {
    get opened() { return Boolean(handlers.chat?.opened); },
    open(options) { return handlers.chat?.open(options); },
    close() { return handlers.chat?.close(); },
    /** The reader stands somewhere else now. */
    look() { handlers.chat?.look(); },
    talk(options) { return handlers.chat?.talk?.(options); }
};
