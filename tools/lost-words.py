"""Words the PDF holds (by pdftotext) that its document does not, and the other way round.
python3 -I tools/lost-words.py document.json book.pdf [last page]"""
import collections, json, re, subprocess, sys, unicodedata
def count(text): return collections.Counter(re.findall(r'[^\W_]', unicodedata.normalize('NFKC', text).lower()))
d = json.load(open(sys.argv[1])); said = []
for p in d['pages']: said += p.get('margins', []) + p.get('turned', [])
runs = lambda inlines: ''.join(r['text'] + r.get('ruby', '') for r in inlines or [])
for b in d['blocks']:
    said += [b.get('marker', ''), runs(b.get('inlines')), runs(b.get('caption')), b.get('label', ''), b.get('number', '')]
    if b['type'] == 'table': said += [runs(c) for row in b['rows'] for c in row]
    else: said += [b['text']] if isinstance(b.get('text'), str) else b.get('text') or []
a = count(subprocess.run(['pdftotext', '-l', str(len(d['pages'])), sys.argv[2], '-'], capture_output=True, text=True).stdout); b = count(' '.join(said))
print(f"{sys.argv[2].split('/')[-1][:45]}: letters {sum(a.values())}, lost {sum((a-b).values())} {(a-b).most_common(6)}, added {sum((b-a).values())} {(b-a).most_common(4)}")
