// Subscribes React components to interface language changes.
import { useEffect, useState } from 'react';
import { getLanguage, onLanguage, setLanguage } from '../i18n/index.js';

export function useLocale() {
    const [language, setCurrent] = useState(getLanguage);
    useEffect(() => {
        setCurrent(getLanguage());
        return onLanguage(next => setCurrent(next));
    }, []);
    return { language, setLanguage };
}
