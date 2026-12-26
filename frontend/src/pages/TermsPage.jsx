// Terms of use and privacy (/terms): open to everyone, signed in or not.
import { useEffect } from 'react';
import { t } from '../i18n/index.js';
import { useLocale } from '../hooks/useLocale.js';
import { MessageMarkdown } from '../components/chat/MessageMarkdown.jsx';
import { Contact } from '../components/layout/Contact.jsx';
import { LanguageSwitch } from '../components/layout/LanguageSwitch.jsx';

export function TermsPage() {
    const { language } = useLocale();
    useEffect(() => { document.title = `${t('terms.title')} — ${t('brand')}`; }, [language]);
    return (
        <main className="terms">
            <nav><a href="/">{t('brand')}</a><LanguageSwitch /></nav>
            <h1>{t('terms.title')}</h1>
            <p className="terms-updated">{t('terms.updated')}</p>
            {t('terms.body').split(/^## (.+)$/mu).map((part, i) => i % 2 ? <h2 key={i}>{part}</h2> : <MessageMarkdown key={i} text={part.trim()} />)}
            <h2>{t('terms.contact')}</h2>
            <Contact />
        </main>
    );
}
