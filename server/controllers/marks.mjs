// Notes and bookmarks.
import crypto from 'node:crypto';
import { Refusal, body, written } from '../http.mjs';

export function createMarksController() {
    return {
        listAllNotes: req => ({ json: req.library.store.notes() }),
        listBookNotes: req => {
            req.library.find(req.params.id);
            return { json: req.library.store.notes(req.params.id) };
        },
        createNote: async req => {
            const { id } = req.params;
            req.library.find(id);
            const { quote, text, place } = await body(req);
            const note = { quote: written(quote, 4000, 'server.quoteField'), text: written(text ?? '', 4000, 'server.noteField') };
            if (!note.quote || !place || typeof place !== 'object') throw new Refusal(400, 'server.notePosition');
            return { status: 201, json: req.library.store.addNote({ ...note, id: crypto.randomUUID(), book: id, place, created: Date.now() }) };
        },
        updateNote: async req => {
            const { id, note } = req.params;
            if (!req.library.store.editNote(id, note, written((await body(req)).text ?? '', 4000, 'server.noteField'))) throw new Refusal(404, 'server.noNote');
            return { json: {} };
        },
        deleteNote: req => {
            if (!req.library.store.removeNote(req.params.id, req.params.note)) throw new Refusal(404, 'server.noNote');
            return { json: {} };
        },
        getBookmark: req => {
            req.library.find(req.params.id);
            return { json: req.library.store.bookmark(req.params.id) };
        },
        putBookmark: async req => {
            req.library.find(req.params.id);
            const { place } = await body(req);
            req.library.store.setBookmark(req.params.id, place && typeof place === 'object' ? place : null);
            return { json: {} };
        }
    };
}
