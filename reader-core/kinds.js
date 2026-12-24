// Book kind rules shared by the browser and the server.

export const KINDS = Object.freeze(['book', 'notes', 'article', 'other']);

const NOTES_TITLE = /\b(?:ders\s*(?:not(?:u|lari)?|slayt(?:i|lari)?|sunumu)|(?:lecture|course|class)\s*notes?|lecture slides?|(?:ders|lecture|week|hafta) \d+|\d+\.? (?:inci )?hafta)\b/;
const ARTICLE_TITLE = /\b(?:makale(?:si)?|research article|journal article|review article|conference paper|research paper|preprint|arxiv)\b/;
const BOOK_TITLE = /\b(?:ders kitabi|textbook|e kitap|e book|ebook|handbook|monograph|monografi)\b/;
const ISBN = /\bisbn(?:[ -]1[03])?\s*[:–-]?\s*\d[\d x-]{8,}/;
const DOI = /\b(?:doi\s*:|10\.\d{4,9}\/\S)/;
const ABSTRACT = /\b(?:abstract|ozet)\b/;
const KEYWORDS = /\b(?:key\s*words|anahtar (?:kelimeler|sozcukler))\b/;
const CHAPTER_HEADING = /^\s*(?:(?:chapter|bolum)\s+(?:\d+|[ivxlcdm]+)|\d+\.?\s+bolum)\b/;

function catalogText(value, maxLength = 1000) {
    return String(value || '').slice(0, maxLength).toLowerCase().normalize('NFKD')
        .replace(/\p{M}/gu, '').replaceAll('ı', 'i');
}

/** Determine the library kind from file name, metadata, outline headings, and first-page sample. */
export function classifyKind({ fileName = '', title = '', subject = '', headings = [], sample = '', format = '' } = {}) {
    const name = catalogText(fileName).replace(/\.[^.]+$/, '');
    const metadata = [name, catalogText(title), catalogText(subject)].join(' ').replace(/[_–—-]+/g, ' ');
    const firstPage = catalogText(sample, 2400);
    if (NOTES_TITLE.test(metadata)) return 'notes';
    if (BOOK_TITLE.test(metadata) || ISBN.test(metadata) || ISBN.test(firstPage)) return 'book';
    if (ARTICLE_TITLE.test(metadata) || DOI.test(metadata)) return 'article';
    if (format === 'epub' || /\.epub$/i.test(String(fileName || ''))) return 'book';
    if (NOTES_TITLE.test(firstPage.slice(0, 500))) return 'notes';
    if (ARTICLE_TITLE.test(firstPage.slice(0, 500)) || (ABSTRACT.test(firstPage) && (KEYWORDS.test(firstPage) || DOI.test(firstPage)))) {
        return 'article';
    }
    const chapters = headings.slice(0, 24).filter(heading => CHAPTER_HEADING.test(catalogText(heading)));
    return chapters.length >= 2 ? 'book' : 'other';
}
