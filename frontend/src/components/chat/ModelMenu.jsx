// Model picker popover menu with nested effort submenu backed by a hidden <select>.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { onLanguage, t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';

const OPEN_AFTER = 110;
const GAP = 8;

const labelOfLevel = level => {
    const key = `chatPanel.levels.${level}`;
    const found = t(key);
    return found === key ? level.charAt(0).toUpperCase() + level.slice(1) : found;
};

function readRows(select) {
    const found = [];
    let group = null;
    for (const option of select.options) {
        const parent = option.parentElement?.tagName === 'OPTGROUP' ? option.parentElement : null;
        const last = found.at(-1);
        if (option.dataset.model && last?.options[0].dataset.model === option.dataset.model && parent === group) {
            last.options.push(option);
            continue;
        }
        found.push({
            label: parent && parent !== group ? parent.label : '',
            name: option.dataset.model || option.textContent,
            options: [option]
        });
        group = parent;
    }
    return found;
}

function readSelection(select) {
    const picked = select.selectedOptions[0];
    const { model, level: thinks } = picked?.dataset || {};
    const name = model || picked?.textContent || '';
    const level = thinks ? labelOfLevel(thinks) : '';
    const base = select.getAttribute('aria-label') || t('chat.modelAria');
    const ariaLabel = [base, [name, level].filter(Boolean).join(' · ')].filter(Boolean).join(': ');
    return { name, level, disabled: select.disabled, ariaLabel };
}

export function ModelMenu({ select, onUnmountReady }) {
    useLocale();
    const [summary, setSummary] = useState(() => readSelection(select));
    const [openState, setOpenState] = useState(false);
    const [rows, setRows] = useState([]);
    const [levelMenu, setLevelMenu] = useState(null);
    const buttonRef = useRef(null);
    const panelRef = useRef(null);
    const levelsRef = useRef(null);
    const ownerRef = useRef(null);
    const timerRef = useRef(0);

    const closeLevels = useCallback(() => {
        clearTimeout(timerRef.current);
        const levels = levelsRef.current;
        if (levels?.matches(':popover-open')) levels.hidePopover();
        ownerRef.current?.setAttribute('aria-expanded', 'false');
        ownerRef.current = null;
        setLevelMenu(null);
    }, []);

    const close = useCallback(() => {
        closeLevels();
        const panel = panelRef.current;
        if (panel?.matches(':popover-open')) panel.hidePopover();
        setOpenState(false);
    }, [closeLevels]);

    const sync = useCallback(() => setSummary(readSelection(select)), [select]);

    useEffect(() => {
        onUnmountReady?.(close);
    }, [close, onUnmountReady]);

    useEffect(() => {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
        const original = Object.getOwnPropertyDescriptor(select, 'value');
        Object.defineProperty(select, 'value', {
            configurable: true,
            get() { return descriptor.get.call(this); },
            set(value) { descriptor.set.call(this, value); sync(); }
        });

        const observer = new MutationObserver(records => {
            if (records.some(({ type }) => type === 'childList')) close();
            sync();
        });
        observer.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'label'] });
        select.addEventListener('change', sync);
        const stopLanguage = onLanguage(sync);
        sync();

        return () => {
            clearTimeout(timerRef.current);
            observer.disconnect();
            select.removeEventListener('change', sync);
            stopLanguage();
            if (original) Object.defineProperty(select, 'value', original);
            else delete select.value;
        };
    }, [select, sync, close]);

    useEffect(() => {
        if (!openState) return;
        const panel = panelRef.current;
        const button = buttonRef.current;
        if (!panel || !button) return;

        panel.showPopover();
        const at = button.getBoundingClientRect();
        const below = innerHeight - at.bottom - GAP * 2;
        const above = at.top - GAP * 2;
        const up = below < Math.min(panel.scrollHeight, 260) && above > below;
        panel.style.maxHeight = `${Math.min(420, up ? above : below)}px`;
        panel.style.minWidth = `${at.width}px`;
        panel.style.left = `${Math.max(GAP, Math.min(at.left, innerWidth - panel.offsetWidth - GAP))}px`;
        panel.style.top = `${up ? at.top - panel.offsetHeight - 4 : at.bottom + 4}px`;

        const first = panel.querySelector('.is-chosen, [aria-checked=true]') || panel.querySelector('.model-row:not(:disabled)');
        first?.scrollIntoView({ block: 'nearest' });
        first?.focus({ preventScroll: true });

        const outside = ({ type, target }) => {
            const within = item => item && target instanceof Node && item.contains(target);
            if (type === 'scroll' && within(panel)) { closeLevels(); return; }
            if (!within(panel) && !within(levelsRef.current) && !within(button)) close();
        };
        addEventListener('pointerdown', outside, true);
        addEventListener('scroll', outside, true);
        addEventListener('resize', close);
        return () => {
            removeEventListener('pointerdown', outside, true);
            removeEventListener('scroll', outside, true);
            removeEventListener('resize', close);
        };
    }, [openState, rows, close, closeLevels]);

    useEffect(() => {
        if (!levelMenu) return;
        const levels = levelsRef.current;
        const panel = panelRef.current;
        const item = ownerRef.current;
        if (!levels || !panel || !item) return;

        levels.showPopover();
        const at = item.getBoundingClientRect();
        const box = panel.getBoundingClientRect();
        const { offsetWidth: width, offsetHeight: height } = levels;
        const right = box.right + 2;
        const beside = right + width + GAP <= innerWidth ? right : box.left - width - 2 >= GAP ? box.left - width - 2 : null;
        levels.style.left = `${beside ?? Math.max(GAP, Math.min(box.right, innerWidth - GAP) - width)}px`;
        const top = beside == null ? (at.bottom + height + GAP <= innerHeight ? at.bottom : at.top - height) : at.top - 5;
        levels.style.top = `${Math.max(GAP, Math.min(top, innerHeight - height - GAP))}px`;
        if (levelMenu.focus) {
            (levels.querySelector('[aria-checked=true]') || levels.querySelector('.model-row'))?.focus();
        }
    }, [levelMenu]);

    function pick(option) {
        close();
        buttonRef.current?.focus();
        if (option.selected) return;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function openLevels(item, options, label, focus = false) {
        clearTimeout(timerRef.current);
        if (ownerRef.current !== item) {
            ownerRef.current?.setAttribute('aria-expanded', 'false');
            ownerRef.current = item;
            item.setAttribute('aria-expanded', 'true');
            setLevelMenu({ options, label, focus });
        } else if (focus) {
            (levelsRef.current?.querySelector('[aria-checked=true]') || levelsRef.current?.querySelector('.model-row'))?.focus();
        }
    }

    function openMenu() {
        setRows(readRows(select));
        setOpenState(true);
    }

    function handleListKeyDown(event, isLevels) {
        const list = isLevels ? levelsRef.current : panelRef.current;
        if (!list) return;
        const items = [...list.querySelectorAll('.model-row:not(:disabled)')];
        const at = items.indexOf(document.activeElement);
        const to = {
            ArrowDown: (at + 1) % items.length,
            ArrowUp: (at - 1 + items.length) % items.length,
            Home: 0,
            End: items.length - 1
        }[event.key];
        const back = isLevels && ['ArrowLeft', 'Escape'].includes(event.key);
        if (to != null && items.length) items[to]?.focus();
        else if (back) { const from = ownerRef.current; closeLevels(); from?.focus(); }
        else if (event.key === 'ArrowRight' && items[at]?.getAttribute('aria-haspopup')) items[at].click();
        else if (event.key === 'Escape') { close(); buttonRef.current?.focus(); }
        else if (event.key === 'Tab') { close(); return; }
        else return;
        event.preventDefault();
        event.stopPropagation();
    }

    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                className="model-button"
                aria-haspopup="menu"
                aria-expanded={String(openState)}
                aria-label={summary.ariaLabel}
                disabled={summary.disabled}
                onClick={() => (openState ? close() : openMenu())}
                onKeyDown={event => {
                    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || summary.disabled) return;
                    event.preventDefault();
                    openMenu();
                }}
            >
                <span className="model-button-name">{summary.name}</span>
                <span className="model-button-level">{summary.level}</span>
            </button>
            <div ref={panelRef} className="model-menu" role="menu" popover="manual" onKeyDown={event => handleListKeyDown(event, false)}>
                {rows.map((entry, idx) => {
                    const chosen = entry.options.some(({ selected }) => selected);
                    const several = entry.options.length > 1;
                    const activeOption = several ? entry.options.find(({ selected }) => selected) : null;
                    return (
                        <div key={idx}>
                            {entry.label && <div className="model-group">{entry.label}</div>}
                            <button
                                type="button"
                                className={`model-row${several && chosen ? ' is-chosen' : ''}`}
                                tabIndex={-1}
                                role={several ? 'menuitem' : 'menuitemradio'}
                                aria-checked={several ? undefined : String(chosen)}
                                aria-haspopup={several ? 'menu' : undefined}
                                aria-expanded={several ? 'false' : undefined}
                                disabled={entry.options[0]?.disabled}
                                onClick={event => {
                                    if (several) openLevels(event.currentTarget, entry.options, `${entry.name} · ${t('modelMenu.effort')}`, true);
                                    else pick(entry.options[0]);
                                }}
                                onPointerEnter={event => {
                                    if (event.pointerType !== 'mouse') return;
                                    const target = event.currentTarget;
                                    clearTimeout(timerRef.current);
                                    timerRef.current = setTimeout(() => {
                                        if (several) openLevels(target, entry.options, `${entry.name} · ${t('modelMenu.effort')}`);
                                        else closeLevels();
                                    }, OPEN_AFTER);
                                }}
                            >
                                <span>{entry.name}</span>
                                {activeOption && <small>{labelOfLevel(activeOption.dataset.level)}</small>}
                                {several && <i className="model-arrow" aria-hidden="true" />}
                            </button>
                        </div>
                    );
                })}
            </div>
            <div
                ref={levelsRef}
                className="model-menu"
                role="menu"
                popover="manual"
                aria-label={levelMenu?.label}
                onPointerEnter={() => clearTimeout(timerRef.current)}
                onKeyDown={event => handleListKeyDown(event, true)}
            >
                {levelMenu && (
                    <>
                        <div className="model-group">{t('modelMenu.effort')}</div>
                        {levelMenu.options.map((option, idx) => (
                            <button
                                key={idx}
                                type="button"
                                className="model-row"
                                tabIndex={-1}
                                role="menuitemradio"
                                aria-checked={String(option.selected)}
                                onClick={() => pick(option)}
                            >
                                <span>{labelOfLevel(option.dataset.level)}</span>
                            </button>
                        ))}
                    </>
                )}
            </div>
        </>
    );
}

/** Attaches the React ModelMenu popover to an existing DOM <select>. */
export function attachModelMenu(select, { signal } = {}) {
    if (!select || select.dataset.menu) return () => {};
    select.dataset.menu = 'on';
    const host = document.createElement('span');
    host.className = 'model-menu-host';
    select.before(host);
    const root = createRoot(host);
    let closeMenu = () => {};
    let cleaned = false;

    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        closeMenu();
        root.unmount();
        host.remove();
        delete select.dataset.menu;
    };

    root.render(<ModelMenu select={select} onUnmountReady={fn => { closeMenu = fn; }} />);
    signal?.addEventListener('abort', cleanup, { once: true });
    return cleanup;
}
