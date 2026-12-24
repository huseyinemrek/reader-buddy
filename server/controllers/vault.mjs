// Obsidian vault status, on-demand ZIP download, search mode toggle, and note search.
import { Refusal, body, languageOf, written } from '../http.mjs';

export function createVaultController() {
    return {
        status: async req => ({ json: await req.library.vault.status({ language: languageOf(req) }) }),
        exportZip: req => ({
            bytes: req.library.vault.exportZip({ language: languageOf(req) }),
            type: 'application/zip',
            download: 'reader-obsidian-vault.zip',
            noStore: true
        }),
        setSearchMode: async req => ({ json: await req.library.vault.setHybrid((await body(req)).enabled) }),
        search: async req => {
            const data = await body(req);
            const query = written(data.query, 260, 'vault.searchQuery');
            if (!query) throw new Refusal(400, 'server.twoLetters');
            return { json: await req.library.vault.search(query, { limit: data.limit, signal: req.gone, language: languageOf(req) }) };
        }
    };
}
