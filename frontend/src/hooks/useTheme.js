// Persists and applies the site color theme (green | light | black).
import { useCallback, useEffect, useState } from 'react';
import { kept } from '../services/api.js';

export const THEMES = Object.freeze(['green', 'light', 'black']);

export function getTheme() {
    const saved = kept.get('theme', 'green');
    return THEMES.includes(saved) ? saved : 'green';
}

export function applyTheme(next) {
    const theme = THEMES.includes(next) ? next : 'green';
    kept.set('theme', theme);
    document.documentElement.dataset.theme = theme;
    return theme;
}

document.documentElement.dataset.theme = getTheme();

export function useTheme() {
    const [theme, setThemeState] = useState(getTheme);
    useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
    const setTheme = useCallback(next => setThemeState(applyTheme(next)), []);
    return { theme, setTheme };
}
