// One note card used inside the reader's notes modal; the /notes screen is rendered by React.
import { h, api, toast } from './ui.js';
import { t, locale } from '../frontend/src/i18n/index.js';

const formatDay = timestamp => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).format(timestamp);

/** One note as a card in the reader panel; `onopen` goes to its place, `ongone` runs when it is deleted. */
export function noteCard(note, { onopen, ongone, book = false }) {
    const text = h('textarea', {
        rows: '2', maxlength: '4000',
        'aria-label': t('notes.text'), placeholder: t('notes.placeholder'),
        onchange: () => api(`/books/${note.book}/notes/${note.id}`, { method: 'PATCH', body: { text: text.value } })
            .catch(error => toast(error.message))
    });
    text.value = note.text;
    const card = h('article', { class: 'note-card' },
        book && h('a', { class: 'from', href: `/book/${note.book}` }, note.title),
        h('button', { type: 'button', class: 'quote', onclick: onopen, title: t('notes.showInBook') }, note.quote),
        text,
        h('footer', {},
            h('time', {}, formatDay(note.created)),
            h('button', {
                type: 'button', class: 'quiet',
                onclick: async () => {
                    try {
                        await api(`/books/${note.book}/notes/${note.id}`, { method: 'DELETE' });
                        card.remove();
                        ongone?.();
                        toast(t('notes.deleteSuccess'));
                    } catch (error) { toast(error.message); }
                }
            }, t('notes.delete'))
        )
    );
    return card;
}
