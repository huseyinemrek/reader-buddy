// The one tool a model has: a terminal over the reader's books and data (sandbox.mjs).
import { guide } from './prompt.mjs';
import { runCommand } from './sandbox.mjs';

const { Type } = await import('typebox');

/** `folder`: the texts it sees as books/; `talks`: the sessions it may read (calls.mjs). What it changes is written down under `turn`. `ontell` hears { status } and { changed }. */
export function terminal({ store, texts, database, turn, folder = texts.folder, talks, signal, ontell = () => {} }) {
    return {
        name: 'bash', label: 'bash', description: 'Runs a bash command in the folder with books/, sessions/ and guide.md. Besides the usual commands there are sql, web, curl and html-to-markdown. Files written are gone after the command.',
        parameters: Type.Object({ command: Type.String() }),
        execute: async (_, { command }, stopped) => {
            ontell({ status: command });
            const books = store.books(), files = { 'guide.md': guide({ db: store.db, books, names: books.map(entry => texts.name(entry)) }) };
            const { text, changed } = await runCommand({ command, folder, talks, database, turn, files, signal: AbortSignal.any([signal, stopped].filter(Boolean)) });
            if (changed) ontell({ changed: true });
            return { content: [{ type: 'text', text }], details: {} };
        }
    };
}
