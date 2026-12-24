"""How well a converted PDF keeps the paragraphs of the publisher's own EPUB of the same book.
python3 -I tools/compare-epub.py document.json book.epub"""
import json, re, sys, zipfile, html, unicodedata, posixpath
from difflib import SequenceMatcher

def words(text):
    text = unicodedata.normalize('NFKC', text).lower()
    return re.findall(r"[^\W_]+", re.sub(r"[’'‘\u00ad]", '', text))

def epub_paragraphs(path):
    book = zipfile.ZipFile(path)
    root = re.search(r'full-path="([^"]+)"', book.read('META-INF/container.xml').decode())[1]
    opf = book.read(root).decode('utf8')
    items = {}
    for tag in re.findall(r'<item\s[^>]+>', opf):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', tag)); items[a.get('id')] = a.get('href')
    for ref in re.findall(r'<itemref[^>]*idref="([^"]+)"', opf):
        text = book.read(posixpath.normpath(posixpath.join(posixpath.dirname(root), html.unescape(items[ref])))).decode('utf8')
        body = re.sub(r'(?s)<(style|script|head)\b.*?</\1>', '', text)
        for part in re.split(r'(?i)</?(?:p|h[1-6]|div|li|blockquote|section|body|tr|td)\b[^>]*>', body):
            got = words(html.unescape(re.sub(r'(?i)<br\s*/?>', ' ', re.sub(r'<(?!br)[^>]+>', '', part))))
            if got: yield got

def document_paragraphs(path):
    for block in json.load(open(path))['blocks']:
        runs = [block.get('inlines') or []] if block['type'] != 'table' else [c for r in block['rows'] for c in r]
        for inlines in runs:
            got = words(''.join(run['text'] for run in inlines))
            if got: yield got

def flat(paragraphs):
    out, ends = [], set()
    for p in paragraphs:
        out += p; ends.add(len(out))
    return out, ends

ours, our_ends = flat(document_paragraphs(sys.argv[1]))
theirs, their_ends = flat(epub_paragraphs(sys.argv[2]))
match = SequenceMatcher(None, ours, theirs, autojunk=False) if len(ours) < 4000 else None
# Long books are aligned piece by piece around words that stand in the same order in both.
blocks, i, j, STEP = [], 0, 0, 1500
while i < len(ours) and j < len(theirs):
    sm = SequenceMatcher(None, ours[i:i+STEP], theirs[j:j+STEP+500], autojunk=False)
    got = [b for b in sm.get_matching_blocks() if b.size >= 4]
    if not got: i += 200; continue
    blocks += [(i+b.a, j+b.b, b.size) for b in got]
    i, j = i + got[-1].a + got[-1].size, j + got[-1].b + got[-1].size
same = sum(b[2] for b in blocks)
hit = extra = missed = 0; samples = {'extra': [], 'missed': []}
for a, b, n in blocks:
    for k in range(1, n):
        x, y = a+k in our_ends, b+k in their_ends
        if x and y: hit += 1
        elif x: extra += 1; samples['extra'].append(' '.join(ours[a+k-5:a+k]) + ' | ' + ' '.join(ours[a+k:a+k+5]))
        elif y: missed += 1; samples['missed'].append(' '.join(ours[a+k-5:a+k]) + ' | ' + ' '.join(ours[a+k:a+k+5]))
print(f'words {len(ours)} / {len(theirs)}, same {same/len(theirs):.2%}')
print(f'paragraph ends: right {hit}, extra {extra}, missed {missed}; precision {hit/max(1,hit+extra):.2%}, recall {hit/max(1,hit+missed):.2%}')
for kind, list_ in samples.items():
    print(kind); [print('   ', s) for s in list_[:: max(1, len(list_)//12)][:12]]
