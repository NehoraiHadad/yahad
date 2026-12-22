"""Build data.json for train.py from data/*.jsonl. usage: prepare.py <out dir> [last batch, default 4]
Drops duplicates and any training row close to a test row (character 4-gram Jaccard >= 0.5)."""
import json, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
out, last = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 4


def read(name):
    with open(os.path.join(here, 'data', name + '.jsonl'), encoding='utf8') as f:
        return [json.loads(line) for line in f]


def grams(text):
    k = re.sub(r'[^\w]', '', text)
    return {k[i:i + 4] for i in range(len(k) - 3)} or {k}


tests = {'old': read('test_v1'), 'new': read('test_v2')}
held = [grams(r['text']) for rows in tests.values() for r in rows]
rows, seen, near = [], set(), 0
for r in read('train'):
    key = re.sub(r'\W+', '', r['text'])
    if r['batch'] > last or not key or key in seen:
        continue
    seen.add(key)
    g = grams(r['text'])
    if max(len(g & h) / len(g | h) for h in held) >= .5:
        near += 1
        continue
    rows.append(dict(t=r['text'], y=r['label'], h=r['second_label'], new=int(r['batch'] > 2)))
os.makedirs(out, exist_ok=True)
with open(os.path.join(out, 'data.json'), 'w', encoding='utf8') as f:
    json.dump(dict(rows=rows, tests={k: [[r['label'], r['text']] for r in v] for k, v in tests.items()}, pool=[]), f, ensure_ascii=False)
print(len(rows), 'training rows,', near, 'dropped as too close to a test row')
