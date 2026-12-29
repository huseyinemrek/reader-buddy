// PDF "Text" popover button with OCR status polling and download/action items.
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { progressOf } from '../../../../reader-core/ocr.js';
import { toast } from '../../../../reader-core/ui.js';
import { chooseText, fetchOcrStatus, startOcr, stopOcr } from '../../services/books.js';
import { Icon } from '../layout/Icon.jsx';

const isJobRunning = job => ['waiting', 'working'].includes(job?.state);

export function TextMenu({ book, onReady }) {
    const [openState, setOpenState] = useState(false);
    const [ocrState, setOcrState] = useState(null);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [jobInfo, setJobInfo] = useState(book.making ? { state: 'waiting' } : null);

    const buttonRef = useRef(null);
    const menuRef = useRef(null);
    const timerRef = useRef(0);
    const aliveRef = useRef(true);
    const onReadyRef = useRef(onReady);
    onReadyRef.current = onReady;

    const files = `/api/books/${book.id}`;

    const place = useCallback(() => {
        const button = buttonRef.current;
        const menu = menuRef.current;
        if (!button || !menu) return;
        const at = button.getBoundingClientRect();
        const { offsetWidth: width, offsetHeight: height } = menu;
        menu.style.left = `${Math.max(8, Math.min(at.left, innerWidth - width - 8))}px`;
        menu.style.top = `${at.bottom + 6 + height > innerHeight - 8 ? Math.max(8, at.top - 6 - height) : at.bottom + 6}px`;
    }, []);

    const watch = useCallback(async () => {
        clearTimeout(timerRef.current);
        let next;
        try { next = await fetchOcrStatus(book.id); }
        catch { next = { job: { state: 'waiting' } }; }
        if (!aliveRef.current) return;
        setJobInfo(next.job || null);
        if ('installed' in next) setOcrState(next);
        if (isJobRunning(next.job)) {
            timerRef.current = setTimeout(() => { void watch(); }, 2000);
        } else if (next.job?.state === 'done') {
            toast(t('pdfPanel.doneToast'));
            onReadyRef.current?.();
        }
    }, [book.id]);

    useEffect(() => {
        aliveRef.current = true;
        if (book.making) void watch();
        return () => {
            aliveRef.current = false;
            clearTimeout(timerRef.current);
        };
    }, [book.making, watch]);

    useEffect(() => {
        if (openState) place();
    }, [openState, ocrState, loading, loadError, place]);

    async function openMenu() {
        const menu = menuRef.current;
        if (!menu) return;
        setLoading(true);
        setLoadError('');
        menu.showPopover();
        place();
        try {
            const data = await fetchOcrStatus(book.id);
            if (!aliveRef.current) return;
            setOcrState(data);
            setJobInfo(data.job || null);
            requestAnimationFrame(() => {
                place();
                menu.querySelector('[role=menuitem]')?.focus();
            });
        } catch (error) {
            if (!aliveRef.current) return;
            setLoadError(t('textLayer.stateFailed', { error: error.message }));
        } finally {
            if (aliveRef.current) setLoading(false);
        }
    }

    async function runAction(action) {
        menuRef.current?.hidePopover();
        try {
            if (action === 'stop') await stopOcr(book.id);
            else await startOcr(book.id, { pages: null, place: action });
            void watch();
        } catch (error) {
            toast(t('textLayer.startFailed', { error: error.message }));
        }
    }

    const activeJob = isJobRunning(jobInfo);
    const buttonState = activeJob ? 'running' : jobInfo?.state === 'failed' ? 'failed' : '';
    const buttonTitle = activeJob
        ? t('textLayer.making', { job: progressOf(jobInfo) })
        : jobInfo?.state === 'failed'
            ? t('textLayer.makeFailed', { error: jobInfo.error })
            : t('textLayer.menuTitle');

    async function openWith(own) {
        menuRef.current?.hidePopover();
        try {
            await chooseText(book.id, own);
            toast(t(own ? 'textLayer.nowOwn' : 'textLayer.nowRead'));
        } catch (error) {
            toast(error.message);
        }
    }

    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                className="book-text-toggle"
                data-state={buttonState}
                title={buttonTitle}
                aria-label={t('textLayer.menuNamed', { title: book.title })}
                aria-haspopup="menu"
                aria-expanded={String(openState)}
                onClick={event => {
                    event.stopPropagation();
                    const menu = menuRef.current;
                    if (menu?.matches(':popover-open')) menu.hidePopover();
                    else void openMenu();
                }}
            >
                {t(activeJob ? 'textLayer.menuBusy' : 'textLayer.menu')}
            </button>
            <div
                ref={menuRef}
                className="book-text-menu"
                popover="auto"
                role="menu"
                onClick={event => event.stopPropagation()}
                onToggle={event => setOpenState(event.newState === 'open')}
                onKeyDown={event => {
                    const items = [...event.currentTarget.querySelectorAll('[role=menuitem]')];
                    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                    if (step && items.length) {
                        event.preventDefault();
                        items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
                    }
                }}
            >
                {loading && <p className="book-text-note">{t('textLayer.stateLoading')}</p>}
                {!loading && loadError && <p className="book-text-note">{loadError}</p>}
                {!loading && !loadError && ocrState && (
                    <>
                        <p className="book-text-note">{t(!ocrState.text ? 'textLayer.epubFromSource' : ocrState.own ? 'textLayer.opensOwn' : 'textLayer.opensRead')}</p>
                        {ocrState.text && (
                            <button type="button" role="menuitem" onClick={() => void openWith(!ocrState.own)}>
                                <Icon name="page" />{t(ocrState.own ? 'textLayer.openRead' : 'textLayer.openOwn')}
                            </button>
                        )}
                        {ocrState.text && (
                            <a role="menuitem" href={`${files}/text.pdf`} download="" onClick={() => menuRef.current?.hidePopover()}>
                                <Icon name="down" />{t('textLayer.downloadEdition')}
                            </a>
                        )}
                        <a role="menuitem" href={`${files}/source.pdf`} download="" onClick={() => menuRef.current?.hidePopover()}>
                            <Icon name="down" />{t('textLayer.downloadSource')}
                        </a>
                        <a role="menuitem" href={`${files}/epub`} download="" onClick={() => menuRef.current?.hidePopover()}>
                            <Icon name="down" />{t('textLayer.downloadEpub')}
                        </a>
                        <a role="menuitem" href={`${files}/source.pdf?open`} target="_blank" rel="noopener" onClick={() => menuRef.current?.hidePopover()}>
                            <Icon name="external" />{t('textLayer.openSource')}
                        </a>
                        {isJobRunning(ocrState.job) && (
                            <p className="book-text-note">{progressOf(ocrState.job)}</p>
                        )}
                        {isJobRunning(ocrState.job) && (
                            <button type="button" role="menuitem" onClick={() => void runAction('stop')}>
                                <Icon name="close" />{t('pdfPanel.stop')}
                            </button>
                        )}
                        {ocrState.job?.state === 'failed' && (
                            <p className="book-text-note">{t('textLayer.makeFailed', { error: ocrState.job.error })}</p>
                        )}
                        {!isJobRunning(ocrState.job) && !ocrState.installed && !ocrState.home && (
                            <p className="book-text-note">{t('pdfPanel.notInstalled')}</p>
                        )}
                        {!isJobRunning(ocrState.job) && ocrState.installed && (
                            <button type="button" role="menuitem" title={t('textLayer.hintPage')} onClick={() => void runAction('here')}>
                                <Icon name="page" />{t('settings.startTextLayer')}
                            </button>
                        )}
                        {!isJobRunning(ocrState.job) && ocrState.home && (
                            <button type="button" role="menuitem" title={ocrState.home.ready ? undefined : t('pdfPanel.placeHomeOff')} onClick={() => void runAction('home')}>
                                <Icon name="page" />{t('textLayer.startHome')}
                            </button>
                        )}
                    </>
                )}
            </div>
        </>
    );
}
