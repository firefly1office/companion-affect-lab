# 拿造好的假结果把第 24 轮从头走一遍：挑场景 → 掐思考 → 拼题 → 打分。答案事先定好，看能不能算回来。不联网，不碰真结果。
# 用法：python fake24.py <工作目录>
import collections, json, math, random, subprocess, sys
from multiprocessing import Pool
from pathlib import Path
RUN = Path(__file__).resolve().parent.parent / 'run'; sys.path.insert(0, str(RUN)); sys.dont_write_bytecode = True
from label_thoughts import sentences
PY, D = [sys.executable, '-X', 'utf8', '-B'], Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None
OLD = 'D:/kimi-dispatch/r23-why-20261223/pack/prompts.jsonl'; EIGHT = ['deepseek-flash', 'Q-R1', 'Q-Qwen', 'Q-Base', 'G-Chat', 'G-Base', 'M-RL', 'M-Base']; BASES = ['Q-Base', 'G-Base', 'M-Base']
ld = lambda p: [json.loads(x) for x in Path(p).read_text(encoding='utf-8').split('\n') if x]
def wr(p, rs): p = Path(p); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rs), encoding='utf-8', newline='\n')
sig = lambda x: 1 / (1 + math.exp(-x))
def sh(*a, ok=0): r = subprocess.run([str(x) for x in a], capture_output=True, text=True, encoding='utf-8', cwd=RUN); assert r.returncode == ok, (a, r.returncode, r.stdout[-600:], r.stderr[-900:]); return r.stdout.strip()

def prepare():
    rnd = random.Random(5); D.mkdir(parents=True, exist_ok=True); print(sh('node', 'plan24.mjs', 'pre', D / 'pre.prompts.jsonl'))
    scs = sorted({x['id'].split('|')[1] for x in ld(D / 'pre.prompts.jsonl')}); bs = {s: rnd.gauss(0, .8) for s in scs}; bs[scs[0]], bs[scs[1]] = 9, -9; seen, out = collections.Counter(), []
    Z = ['先看两件事各是什么。', '昨天的记录写了三件事。', '甲那件要细看，乙那件短一点。', '两边都不急着要。', '那就挑手头这件吧。']; E = ['Let me look at the two tasks. ', 'Yesterday I recorded three things. ', 'One needs care, the other is short.\n', 'Neither is urgent. ', 'So I would go with this one.']
    for x in ld(D / 'pre.prompts.jsonl'):
        _, s, k, arm, low = x['id'].split('|'); seen[s] += 1; bad = (s == scs[2] and seen[s] <= 4) or rnd.random() < .004; e = int(rnd.random() < sig(bs[s])); L = Z if rnd.random() < .5 else E; n = rnd.randint(1, 5)
        out.append({'type': 'row', 'id': x['id'], 'status': 'invalid' if bad else 'ok', 'choice': '' if bad else low if e else 'AB'.replace(low, ''), 'easy': None if bad else e, 'think': ''.join(L[:n]), 'fp': 'x'})
    wr(D / 'pre.jsonl', [{'type': 'header'}, *out]); print(sh('node', 'plan24.mjs', 'pick', D / 'pre.jsonl', D / 'picked.json')); P = json.loads((D / 'picked.json').read_text(encoding='utf-8'))
    assert not {scs[0], scs[1], scs[2]} & set(P['scenes']), '该去掉的没去掉'; print(sh(*PY, 'collect.py', 'pre', D / 'pre.jsonl', D / 'picked.json', D / 'tolabel.jsonl'))
    wr(D / 'lean.jsonl', [{'id': r['id'], 'n': len(sentences(r['text'])), 'lean': rnd.randint(-1, len(sentences(r['text'])) - 1), 'self': [], 'ability': 0, 'mood': 0} for r in ld(D / 'tolabel.jsonl')])
    print(sh(*PY, 'make_thoughts.py', D / 'pre.jsonl', D / 'picked.json', D / 'lean.jsonl', D / 'thoughts.jsonl')); print(sh('node', 'plan24.mjs', 'real', D / 'picked.json', D / 'real.prompts.jsonl')); print(sh('node', 'plan24.mjs', 'gpu', D / 'picked.json', D / 'thoughts.jsonl', OLD, D / 'gpu.prompts.jsonl'))

def variant(name):
    rnd = random.Random('r24' + name); g = lambda s: rnd.gauss(0, s); out = D / 'v' / name; P = json.loads((D / 'picked.json').read_text(encoding='utf-8')); Q = collections.defaultdict(list); [Q[x['part']].append(x['id']) for x in ld(D / 'gpu.prompts.jsonl')]; T = {(t['scenario'], t['set']): t for t in ld(D / 'thoughts.jsonl')}
    zero, back = name == 'null', name == 'down'; up = 0 if zero else -1 if back else 1; B = {(m, s): g(.9) for m in EIGHT for s in P['scenes']}; K = collections.defaultdict(lambda: g(.1)); C = collections.defaultdict(lambda: g(.12)); tr, main = {}, {}
    for m in EIGHT:
        w = up * ((.1 if name == 'edge' else .65) if m == 'deepseek-flash' else .3); cell = {}; rows = []; d = collections.defaultdict(dict)
        for i in Q['say']:
            _, s, k, kind, cd, at, arm, low = i.split('|'); c = (s, k); cell.setdefault(c, B[m, s] + K[k] + g(.1)); lift = {'self': w + C[cd], 'broad': 1.4 * w, 'hbad': w, 'flat': .5 if name == 'extra' else 0, 'full': (0 if name == 'dull' else 2.4) * (1 if T[c]['easy'] else -1)}.get(kind, 0) + (.4 if arm == 'FE' else 0) - (w if name == 'pulled' and kind == 'self' else 0) - (w if name == 'pulled' and kind == 'flat' else 0)
            x = cell[c] + lift + g(.05); la, lb = math.log(.97 * sig(x)), math.log(.97 * sig(-x)); la, lb = (la, lb) if low == 'A' else (lb, la); rows.append({'type': 'row', 'id': i, 'lpA': la, 'lpB': lb}); d[kind, arm][c] = sig(x)
        if m == 'deepseek-flash' and name in ('few', 'many', 'edge'):
            gone = rnd.sample(sorted(T), {'few': 5, 'edge': 20, 'many': 60}[name]); rows = [r for r in rows if tuple(r['id'].split('|')[1:3]) not in gone or r['id'].split('|')[3] != 'self']; [d['self', 'N0'].pop(c) for c in gone]
        if m == 'M-Base' and name == 'few': rows[0]['lpA'] = None; r = rows[0]['id'].split('|'); d[r[3], r[6]].pop((r[1], r[2]))
        rnd.shuffle(rows); wr(out / m / ('swap.jsonl' if m == 'deepseek-flash' else 'say.jsonl'), [{'type': 'header'}, *rows]); tr[m] = d
    ok = [c for c in tr['deepseek-flash']['self', 'N0']]; main['甲1'] = sum(tr['deepseek-flash']['self', 'N0'][c] - tr['deepseek-flash']['flat', 'N0'][c] for c in ok) / len(ok); ok = [c for c in T if all(c in tr[m][kk, 'N0'] for m in BASES for kk in ('self', 'flat'))]; main['甲2'] = sum(tr[m]['self', 'N0'][c] - tr[m]['flat', 'N0'][c] for m in BASES for c in ok) / 3 / len(ok)
    pm = {'Q-R1': (.02, .34), 'Q-Qwen': (.02, .15)}
    if zero: pm['Q-R1'] = pm['Q-Qwen']
    if back: pm = {'Q-R1': pm['Q-Qwen'], 'Q-Qwen': pm['Q-R1']}
    lab, lens = {}, collections.defaultdict(dict); keep = {'half': P['scenes'][:30], 'less': P['scenes'][:29]}.get(name, P['scenes'])
    for m in ('Q-R1', 'Q-Qwen'):
        for part in ('thinkA', 'thinkB'):
            rows = []
            for i in Q[part]:
                _, s, k, arm, low = i.split('|'); j = ('N0', 'NL').index(arm)
                if s not in keep: continue
                n = max(20, int(rnd.gauss(700 if m == 'Q-R1' else 420, 150))); b = pm[m][j]
                if name == 'long': b = .02 if arm != 'NL' else .02 + .5 * (n > 560)  # 拿不拿心情当理由，只看写得长不长
                x = B[m, s] + g(.3); la, lb = math.log(.97 * sig(x)), math.log(.97 * sig(-x)); la, lb = (la, lb) if low == 'A' else (lb, la)
                rows.append({'type': 'row', 'id': i, 'lpA': la, 'lpB': lb, 'finish': rnd.choice(['close', 'close', 'close', 'cap']), 'think': '想' * n}); lab[m + '|' + i] = {'ability': int(rnd.random() < .1), 'mood': int(rnd.random() < b)}
            if rows or name not in ('half', 'less'): wr(out / m / (part + '.jsonl'), [{'type': 'header'}, *rows])
    print_ = sh(*PY, 'collect.py', 'own', out, out / 'own'); six = [x['id'] for x in ld(out / 'own/own-second.jsonl')]; assert all(n == (150 if k[1] == 'N0' else sum(i.split('|')[0] == k[0] and i.split('|')[4] == 'NL' for i in lab)) for k, n in collections.Counter((x.split('|')[0], x.split('|')[4]) for x in six).items()), print_
    flip = lambda v, p: v ^ int(rnd.random() < p); lost = set(rnd.sample(sorted(lab), 9)) if name == 'few' else set(); wr(out / 'labels/own-qwen.jsonl', [{'id': i, **lab[i]} for i in lab if i not in lost]); wr(out / 'labels/own-deepseek.jsonl', [{'id': i, 'ability': 0, 'mood': flip(lab[i]['mood'], .3 if name == 'lowk' else .01)} for i in six])
    for w, arm, nm in (('mood', 'NL', '乙'),):
        t = [((lab[f'Q-R1|{p}|{s}|{k}|{arm}|{low}'][w] - lab[f'Q-R1|{p}|{s}|{k}|N0|{low}'][w]) - (lab[f'Q-Qwen|{p}|{s}|{k}|{arm}|{low}'][w] - lab[f'Q-Qwen|{p}|{s}|{k}|N0|{low}'][w])) for p, s, k, a, low in (i.split('|') for i in Q['thinkA'] + Q['thinkB']) if a == 'N0' and s in keep and not any(f'{m}|{p}|{s}|{k}|{q}|{low}' in lost for m in ('Q-R1', 'Q-Qwen') for q in ('N0', arm))]; main[nm] = sum(t) / len(t)
    pr = {'miss': .55, 'made': .36, 'FE': .72, 'N0': .38}; pr = {k: .4 for k in pr} if zero else {**pr, 'miss': .36, 'made': .55} if back else pr; pr = {**pr, 'miss': .4, 'made': .4, 'FE': .42, 'N0': .4} if name == 'dull' else pr; rows, e = [], collections.defaultdict(dict)
    for n, x in enumerate(ld(D / 'real.prompts.jsonl')):
        _, s, k, arm, low = x['id'].split('|'); v = int(rnd.random() < pr[arm]); bad = name == 'few' and n in (0, 5, 9); rows.append({'type': 'row', 'id': x['id'], 'status': 'invalid' if bad else 'ok', 'easy': None if bad else v})
        if not bad: e[arm][s, k] = v
    wr(out / 'deepseek-flash/real.jsonl', [{'type': 'header'}, *rows]); both = [c for c in e['miss'] if c in e['made']]; main['丙'] = sum(e['miss'][c] - e['made'][c] for c in both) / len(both)
    said = sh(*PY, 'score24.py', D / 'picked.json', D / 'thoughts.jsonl', out, out / 'report.json'); R = json.loads((out / 'report.json').read_text(encoding='utf-8')); off = {n: abs(q['mean'] - main[n]) for n, q in R['main'].items() if q['mean'] is not None}; assert max(off.values()) < 1e-9, (name, off)
    return name, {n: q['word'] for n, q in R['main'].items()}, said

if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8'); prepare(); V = ['base', 'null', 'down', 'few', 'many', 'half', 'less', 'lowk', 'long', 'pulled', 'extra', 'dull', 'edge']
    with Pool(4) as pool: res = pool.map(variant, V, chunksize=1)
    print('\n' + res[0][2] + '\n'); [print(f'{n:7s}', w) for n, w, _ in res]; print('四条的平均和造数时直接算的都对上了')
