// Injected on demand when the user clicks the toolbar icon, presses Alt+P, or uses the selection menu.
globalThis.readerSpeech ||= (() => {
    const hadLang = document.documentElement.hasAttribute('lang');
    const prevLang = document.documentElement.getAttribute('lang');
    const pdf = import(chrome.runtime.getURL('pdf-page.js')).then(({ showPdf }) => showPdf(document));
    const player = Promise.all([
        import(chrome.runtime.getURL('player.js')),
        chrome.storage.local.get(null),
        pdf
    ]).then(([{ createPlayer }, { server: _server, ...saved }]) => {
        // Restore host page <html lang> in case core/i18n.js initialized it on import.
        if (hadLang) document.documentElement.setAttribute('lang', prevLang);
        else document.documentElement.removeAttribute('lang');
        return createPlayer({
            storage: {
                get: (key, otherwise) => (key in saved ? saved[key] : otherwise),
                set: (key, value) => {
                    saved[key] = value;
                    chrome.storage.local.set({ [key]: value });
                }
            }
        });
    });
    player.catch(() => { delete globalThis.readerSpeech; });
    return command => player.then(run => run(command));
})();
