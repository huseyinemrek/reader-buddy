// Reader screen (/book/:id) hosting the imperative reader-core Reader.
import { ReaderHost } from '../components/reader/ReaderHost.jsx';

export function ReaderPage({ bookId, onInstance }) {
    return <ReaderHost bookId={bookId} onInstance={onInstance} />;
}
