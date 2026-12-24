// TR / EN language switcher button group.
import { LANGUAGES, t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';

export function LanguageSwitch() {
    const { language, setLanguage } = useLocale();
    return (
        <div className="language-switch" role="group" aria-label={t('common.languageAria')}>
            {Object.entries(LANGUAGES).map(([code, [label]]) => (
                <button
                    key={code}
                    type="button"
                    lang={code}
                    title={label}
                    aria-label={label}
                    aria-pressed={String(code === language)}
                    onClick={() => { if (code !== language) setLanguage(code); }}
                >
                    {code.toUpperCase()}
                </button>
            ))}
        </div>
    );
}
