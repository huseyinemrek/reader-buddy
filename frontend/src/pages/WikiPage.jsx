// Wiki screen (/wiki): shared TopBar rendered in React above the imperative reader-core Wiki workspace.
import { TopBar } from '../components/layout/TopBar.jsx';
import { WikiHost } from '../components/wiki/WikiHost.jsx';

export function WikiPage() {
    return (
        <div className="library-shell">
            <TopBar current="/wiki" />
            <WikiHost />
        </div>
    );
}
