// Shared runtime bridge connecting imperative reader-core modules to the React shell.
let handlers = {
    go: path => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); },
    openPlace: () => {},
    who: () => ({}),
    chat: null,
    uploadFiles: () => {},
    mountAccountsPanel: null,
    attachModelMenu: null
};

export function connectBridge(next) {
    handlers = { ...handlers, ...next };
}

export const go = path => handlers.go(path);
export const openPlace = target => handlers.openPlace(target);
export const who = () => handlers.who();
export const uploadFiles = files => handlers.uploadFiles(files);
export const mountAccountsPanel = (container, props) => handlers.mountAccountsPanel?.(container, props);
export const attachModelMenu = (select, options) => handlers.attachModelMenu?.(select, options);
export const chat = {
    get opened() { return Boolean(handlers.chat?.opened); },
    open(options) { return handlers.chat?.open(options); },
    close() { return handlers.chat?.close(); },
    talk(options) { return handlers.chat?.talk?.(options); }
};
