// The reader's own files: a folder's list, and a file to look at or to take along.
import { findFile } from '../models/files.mjs';
import { Refusal, languageOf, typeOf } from '../http.mjs';

/** Shown in place; anything else is only ever saved, for a page or a drawing out of a book could run in this site's name. */
const SHOWN = /^(?:image\/(?:png|jpeg|gif|webp)|application\/pdf)$/u;
const show = ({ name, title, list, size, at, link, cover }) => ({ name, title, folder: Boolean(list), size, at, link, cover });

export function createFilesController() {
    return {
        list: async req => {
            const { trail, entry } = await findFile(req.library, String(req.query.path || ''), languageOf(req));
            if (!entry.list) throw new Refusal(404, 'server.noFile');
            return { json: { trail: trail.map(({ name, title }) => ({ name, title })), entries: (await entry.list()).filter(Boolean).map(show) } };
        },
        content: async req => {
            const { entry } = await findFile(req.library, String(req.query.path || ''), languageOf(req));
            if (!entry.read) throw new Refusal(404, 'server.noFile');
            const type = typeOf(entry.name);
            return { type, ...await entry.read(), ...((req.query.save || !SHOWN.test(type)) && { download: entry.title }) };
        }
    };
}
