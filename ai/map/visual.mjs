// Generates a sandboxed single-file interactive HTML/SVG visual concept map from a spoiler-filtered graph subset.
import { filterMapForSpoilers } from '../../reader-core/map/filter.js';
import { say } from '../../server/http.mjs';
import { taggedLines } from '../wiki/tagged.mjs';
import { MAP_SYSTEM, normalizeLanguage, visualPrompt } from './prompts.mjs';

const VISUAL_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;";
const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${VISUAL_CSP}">`;
const BASE_STYLE = '<style data-reader-visual-base>html,body{height:100%;margin:0}body{background:#090b10;color:#e2e8f0}</style>';
const FRAGMENT_STYLE = '<style data-reader-visual-fragment>body>svg:only-child{display:block;width:100%;height:100%}</style>';
const PROTECTED = /(<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<!--[\s\S]*?-->)/giu;
const META_TAG = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/giu;
const CSP_EQUIV = /\bhttp-equiv\s*=\s*(?:"Content-Security-Policy"|'Content-Security-Policy'|Content-Security-Policy)(?=[\s/>]|$)/iu;
const escapeHtml = s => String(s || '').replace(/[<>&"]/gu, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

function visualHead(langCode) {
    // JSON.stringify safely escapes quotes, backslashes, and </script>-like sequences via unicode replace.
    const prefix = JSON.stringify(say(langCode, 'server.visualScriptError')).replace(/</gu, '\\u003c');
    const guard = `<script data-reader-visual-guard>(()=>{const s=()=>{const m=new Map();return{getItem:k=>m.has(String(k))?m.get(String(k)):null,setItem:(k,v)=>{m.set(String(k),String(v));},removeItem:k=>{m.delete(String(k));},clear:()=>{m.clear();},key:i=>Array.from(m.keys())[i]??null,get length(){return m.size;}};};for(const n of["localStorage","sessionStorage"]){try{void window[n];}catch(_){const v=s();try{Object.defineProperty(window,n,{configurable:true,get:()=>v});}catch(_){}}}const show=raw=>{const msg=String(raw||"Script error").slice(0,260);try{parent.postMessage({type:"reader-visual-error",message:msg},"*");}catch(_){}const mount=()=>{if(!document.body)return;let b=document.getElementById("reader-visual-runtime-error");if(!b){b=document.createElement("div");b.id="reader-visual-runtime-error";b.setAttribute("role","alert");b.style.cssText="position:fixed;left:12px;bottom:12px;max-width:calc(100% - 24px);padding:8px 12px;border-radius:8px;background:rgba(127,29,29,.92);color:#fecaca;border:1px solid rgba(248,113,113,.55);font:12px/1.4 system-ui,sans-serif;z-index:2147483647";document.body.appendChild(b);}b.textContent=${prefix}+" "+msg;};if(document.body)mount();else document.addEventListener("DOMContentLoaded",mount,{once:true});};window.addEventListener("error",e=>show(e&&e.message?e.message:"Script error"));window.addEventListener("unhandledrejection",e=>show(e&&e.reason&&e.reason.message?e.reason.message:e&&e.reason));})();</script>`;
    return `${CSP_META}\n${BASE_STYLE}\n${guard}`;
}

function injectAfter(html, tagRe, insert) {
    const parts = html.split(PROTECTED);
    let done = false;
    for (let i = 0; i < parts.length; i += 2) {
        parts[i] = parts[i].replace(tagRe, match => {
            if (done) return match;
            done = true;
            return match + insert();
        });
        if (done) break;
    }
    return done ? parts.join('') : null;
}

/** Strips untrusted CSP meta tags outside script/style/comment blocks and enforces Ink Reader's sandbox wrapper. */
export function enforceVisualSandbox(rawHtml, title = 'Concept Map', langCode = 'tr') {
    const trimmed = String(rawHtml || '').trim().replace(/^```(?:html?|svg|xml)?\s*\r?\n([\s\S]*?)\r?\n```$/iu, '$1').trim();
    if (!trimmed) return '';
    const parts = trimmed.split(PROTECTED);
    for (let i = 0; i < parts.length; i += 2) parts[i] = parts[i].replace(META_TAG, tag => (CSP_EQUIV.test(tag) ? '' : tag));
    const cleaned = parts.join('');
    if (!cleaned.trim()) return '';
    const head = visualHead(langCode);
    const hasDoctype = /^<!doctype\b/iu.test(cleaned.trimStart());
    const withHead = injectAfter(cleaned, /<head(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/iu, () => `\n${head}`);
    if (withHead) return hasDoctype ? withHead : `<!DOCTYPE html>\n${withHead}`;
    const withHtml = injectAfter(cleaned, /<html(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/iu, () => `\n<head><meta charset="utf-8">\n${head}</head>`);
    if (withHtml) return hasDoctype ? withHtml : `<!DOCTYPE html>\n${withHtml}`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8">\n${head}\n${FRAGMENT_STYLE}<title>${escapeHtml(title)}</title></head><body>${cleaned}</body></html>`;
}

function buildVisualSubset(graph, { bookIds = null, cutoffs = null, langCode = 'tr' } = {}) {
    const { graph: filtered } = filterMapForSpoilers(graph, cutoffs || {});
    const filter = Array.isArray(bookIds) && bookIds.length ? new Set(bookIds) : null;
    const oldToSub = new Map(), noteIdMap = new Map(), books = [];
    (filtered?.documents || []).forEach((doc, oldIdx) => {
        if (filter && !filter.has(doc.id)) return;
        const subIdx = books.length, bookKey = `B${subIdx}`;
        oldToSub.set(oldIdx, subIdx);
        const nodes = (doc.notes || []).map((n, j) => {
            const nid = `${bookKey}N${j}`;
            noteIdMap.set(`${oldIdx}:N:${j}`, nid);
            return { id: nid, title: n.title, ...(n.kind ? { kind: n.kind } : {}), summary: n.text, quote: n.quote };
        });
        const localLinks = (doc.links || []).filter(l => l.from !== l.to && noteIdMap.has(`${oldIdx}:N:${l.from}`) && noteIdMap.has(`${oldIdx}:N:${l.to}`))
            .map(l => ({ from: noteIdMap.get(`${oldIdx}:N:${l.from}`), to: noteIdMap.get(`${oldIdx}:N:${l.to}`), relation: l.relation, why: l.why }));
        books.push({ id: bookKey, title: doc.title, kind: doc.kind || 'unknown', nodes, ...(localLinks.length ? { localLinks } : {}) });
    });
    const endOf = ref => {
        if (!ref || !oldToSub.has(ref.book)) return null;
        return ref.note != null ? (noteIdMap.get(`${ref.book}:N:${ref.note}`) || null) : `B${oldToSub.get(ref.book)}`;
    };
    const links = (filtered?.links || []).flatMap(l => {
        const from = endOf(l.from), to = endOf(l.to);
        return from && to && from !== to ? [{ from, to, ...(l.relation ? { relation: l.relation } : {}), why: l.why }] : [];
    });
    const themes = (filtered?.themes || []).flatMap(th => {
        const refs = (th.refs || []).map(endOf).filter(Boolean);
        return refs.length ? [{ title: th.title, summary: th.summary, refs }] : [];
    });
    const matched = (filtered?.maps || []).find(m => filter && m.books?.length === filter.size && m.books.every(i => oldToSub.has(i)));
    const title = matched?.title || (books.length === 1 ? books[0].title : say(langCode, 'server.conceptMap'));
    return { title, subset: { books, links, ...(themes.length ? { themes } : {}) } };
}

function parseVisual(answer, fallbackTitle) {
    let title = fallbackTitle, html = '';
    const marker = /^@html\s*$/imu.exec(answer);
    if (marker) {
        const before = answer.slice(0, marker.index);
        for (const { tag, text } of taggedLines(before)) if (tag === 'title' && text) title = text;
        html = answer.slice(marker.index + marker[0].length).trim();
    } else {
        html = answer.trim();
    }
    html = html.replace(/^```(?:html?|svg|xml)?\s*\r?\n([\s\S]*?)\r?\n```$/iu, '$1').trim();
    if (html.length < 40 || html.length > 300000 || !/<(?:svg|html|body|div|canvas)\b/iu.test(html)) return null;
    return { title, html };
}

export async function generateVisualMap({ graph, bookIds = null, cutoffs = null, language = 'Türkçe', langCode = 'tr', run }) {
    const lang = normalizeLanguage(language || graph?.language);
    const { title: fallbackTitle, subset } = buildVisualSubset(graph, { bookIds, cutoffs, langCode });
    if (!subset.books.length) throw Object.assign(new Error('noVisualBooks'), { status: 400, key: 'server.noVisualBooks' });
    const raw = await run({ system: MAP_SYSTEM, prompt: visualPrompt({ title: fallbackTitle, subset, language: lang }) });
    const parsed = parseVisual(raw, fallbackTitle);
    if (!parsed) throw Object.assign(new Error('answerRejected'), { status: 422, key: 'server.answerRejected' });
    return { title: parsed.title, html: enforceVisualSandbox(parsed.html, parsed.title, langCode) };
}
