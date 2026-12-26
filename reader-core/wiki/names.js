// Names of wiki entries as they are compared.
import { fold } from '../fold.js';

/** The name of an entry as it is compared: case, accents, dots and dashes make no difference. */
export const subjectKey = name => fold(String(name || '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The page of a book itself, among the pages of its entries. */
export const BOOK_PAGE = '#book';
