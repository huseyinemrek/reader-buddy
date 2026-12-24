"""How much of the known text a document holds, in reading order (letters only).
python3 -I tools/score-truth.py document.json truth.(json|txt) [key]"""
import difflib, json, re, sys, unicodedata
clean = lambda t: re.sub(r'[\W_]+', '', unicodedata.normalize('NFKC', t))
d = json.load(open(sys.argv[1])); raw = open(sys.argv[2]).read()
if sys.argv[2].endswith('.txt'): pages = [raw]
else:
    t = json.loads(raw)
    if isinstance(t, dict): t = t[sys.argv[3]]
    pages = [p if isinstance(p, str) else p['text'] if 'text' in p else '\n'.join(l['text'] for l in p['lines']) for p in t]
runs = lambda r: ''.join(x['text'] for x in r or [])
def said(b):
    if b['type'] == 'table': return ' '.join(runs(c) for row in b['rows'] for c in row)
    return b.get('marker', '') + runs(b.get('inlines')) + (b['text'] if isinstance(b.get('text'), str) else '') + runs(b.get('caption')) + b.get('number', '')
got = clean(' '.join(said(b) for b in d['blocks'])); want = clean(' '.join(pages))
m = difflib.SequenceMatcher(None, want, got, autojunk=False); hit = sum(x.size for x in m.get_matching_blocks())
print(f"{sys.argv[1].split('/')[-2]:26} in order {100*hit/max(1,len(want)):.1f}%  (truth {len(want)}, got {len(got)})")
if hit < 0.99 * len(want): print('     first differences:', [(o, want[a:b][:24], got[c:e][:24]) for o, a, b, c, e in m.get_opcodes() if o != 'equal'][:4])
