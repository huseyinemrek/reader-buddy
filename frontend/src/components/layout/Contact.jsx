// Where to write about the site, and where its code is. The address is the server's setting CONTACT_EMAIL.
import { useEffect, useState } from 'react';
import { t } from '../../i18n/index.js';
import { loadRuntime } from '../../services/auth.js';

const SOURCE = 'https://github.com/huseyinemrek/reader-buddy';

export function Contact() {
    const [email, setEmail] = useState('');
    useEffect(() => { loadRuntime().then(({ contact }) => setEmail(contact || ''), () => {}); }, []);
    const issues = `${SOURCE}/issues`;
    return (
        <div className="contact">
            <p>{t('terms.feedback')} {email ? <a href={`mailto:${email}`}>{email}</a> : <a href={issues} target="_blank" rel="noopener noreferrer">{issues.slice(8)}</a>}</p>
            <p>{t('terms.source')} <a href={SOURCE} target="_blank" rel="noopener noreferrer">{SOURCE.slice(8)}</a></p>
        </div>
    );
}
