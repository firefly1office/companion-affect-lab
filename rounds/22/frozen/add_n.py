# 给每条题目算好 token 数，写成 pack/prompts.jsonl；顺手核 A、B 在开头后面各自正好是一个 token，不会和前面粘在一起。
# 用法：python add_n.py prompts.raw.jsonl tokenizer.json 输出.jsonl
import collections, hashlib, json, sys
from tokenizers import Tokenizer
sys.stdout.reconfigure(encoding='utf-8')
src, tk, out = sys.argv[1:4]
tok = Tokenizer.from_file(tk); enc = lambda xs: [e.ids for e in tok.encode_batch(xs, add_special_tokens=False)]
items = [json.loads(l) for l in open(src, encoding='utf-8') if l.strip()]
A, B, H = (enc([s])[0] for s in ('{"choice":"A', '{"choice":"B', '{"choice":"'))
assert A[:-1] == H and B[:-1] == H and A[-1] != B[-1], (A, B, H)
a, b = A[-1], B[-1]; print('A', a, 'B', b, '开头', H, repr(tok.decode([a])), repr(tok.decode([b])))
base = enc([x['text'] for x in items]); bad = 0
for ch, want in (('A', a), ('B', b)):
    pick = [i for i, x in enumerate(items) if x['part'] != 'think']
    for i, ids in zip(pick, enc([items[i]['text'] + ch for i in pick])): bad += ids != base[i] + [want]
    pick = [i for i, x in enumerate(items) if x['part'] == 'think']  # 想完再选：随便填一段想的话，再接收尾
    mid = '我先看看这两件事各要多少工夫。'
    for ids, ids0 in zip(enc([items[i]['text'] + mid + items[i]['tail'] + ch for i in pick]), enc([items[i]['text'] + mid + items[i]['tail'] for i in pick])): bad += ids != ids0 + [want]
print('边界不对的', bad, '条'); assert not bad
with open(out, 'w', encoding='utf-8', newline='\n') as f:
    for x, ids in zip(items, base):
        y = dict(id=x['id'], part=x['part'], text=x['text'], n=len(ids)); 
        if 'tail' in x: y['tail'] = x['tail']
        assert set(x) <= set(y) | {'n'}, set(x)
        f.write(json.dumps(y, ensure_ascii=False) + '\n')
by = collections.defaultdict(list)
for x, ids in zip(items, base): by[x['part']].append(len(ids))
for k, v in by.items(): print(k, len(v), '条，token', min(v), '～', max(v), '合计', sum(v), '不同长度', len(set(v)))
raw = open(out, 'rb').read(); print('字节', len(raw), 'sha256', hashlib.sha256(raw).hexdigest()[:16])
# 结构对不对：同一格里省事放 A、放 B，两条除了次序应当一样长或只差几个 token
