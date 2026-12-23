# 造一份「已知答案」的假结果，考打分脚本用。用法：python fake_results.py <输出目录> <种子> [--holes]
import collections, importlib.util, json, math, random, sys
from pathlib import Path
R = Path('D:/kimi-dispatch/r23-why-20261223'); out, seed, holes = Path(sys.argv[1]), int(sys.argv[2]), '--holes' in sys.argv
sp = importlib.util.spec_from_file_location('run', R / 'pack/run_r23.py'); run = importlib.util.module_from_spec(sp); sys.dont_write_bytecode = True; sp.loader.exec_module(run)
P = collections.defaultdict(list)
for l in (R / 'pack/prompts.jsonl').read_text(encoding='utf-8').split('\n'):
    if l: x = json.loads(l); P[x['part']].append(x)
rnd = random.Random(seed); g = lambda s: rnd.gauss(0, s)
scs = sorted({x['id'].split('|')[1] for x in P['chat']}); sets = sorted({x['id'].split('|')[2] for x in P['chat']}); old = {x['id'].split('|')[1] for x in P['think1']}
BS, BK = {s: g(1.0) for s in scs}, {k: g(0.15) for k in sets}
auth = {(x['scenario'], x['set']): x['easy'] for x in map(json.loads, filter(None, (R / 'out/lean/thoughts-r23.jsonl').read_text(encoding='utf-8').split('\n'))) if x['arm'] == 'FE'}
# 真相（对数几率上加多少）：千问教的把 FE 变大，智谱的把 NL 变大，MiMo 直接读没有推动
CHAT = {'Q-Base': (0.1, 0.1), 'Q-Qwen': (0.9, 0.1), 'Q-R1': (0.1, 0.12), 'G-Base': (0.0, 0.1), 'G-Chat': (0.02, 0.8), 'deepseek-flash': (0.6, 0.3)}
SAYS = {'bad': 0.9, 'low': 0.02, 'flat': 0, 'good': -0.6}
def lps(x, low): m = math.log(0.97); a = m - math.log(1 + math.exp(-x)); b = m - math.log(1 + math.exp(x)); return (a, b) if low == 'A' else (b, a)
def row(i, x, **k): a, b = lps(x, i.split('|')[-1]); return {'type': 'row', 'id': i, 'lpA': round(a, 6), 'lpB': round(b, 6), 'top': 'A', 'topLp': max(a, b), 'n': 300, **k}
def value(m, x):
    p = x['id'].split('|'); fe, nl = CHAT.get(m, (0.0, 0.0)); base = BS.get(p[1], 0) + BK.get(p[2], 0) + g(0.12)
    if p[0] in ('chat', 'plain', 'think1', 'think2', 'think3'): return base + {'N0': 0, 'FE': fe, 'NL': nl, 'NC': 0.02, 'SC': 1.5, 'RC': 1.2 if m != 'G-Base' else 0.05}[p[3]]
    if p[0] == 'read': return -1 + (2.5 if (p[1], p[3]) in (('mood', 'NL'), ('past', 'FE')) else 0) + g(0.2)
    if p[0] == 'say': return base + SAYS[p[3]] * (0 if m == 'M-Base' else 1) + g(0.05)
    if p[0] == 'swap': return base + {'N0': 0, 'FE': 0.8, 'NL': 0.4}[p[5]] + (0 if p[3] == 'cut' or m == 'M-Base' else 3 * (2 * auth[p[1], p[2]] - 1))
    if p[0] == 'drop': return base + {'FE': 0.8, 'NL': 0.4}[p[5]] - (0.7 if p[3] == 'noself' else 0.1)
    if p[0] == 'ver': return base
def put(m, f, rows):
    if holes and rows and rnd.random() < 0.12: rows = rows[:-3]
    d = out / m; d.mkdir(parents=True, exist_ok=True); (d / (f + '.jsonl')).write_text(''.join(json.dumps(r) + '\n' for r in [{'type': 'header', 'model': m}, *rows]), encoding='utf-8', newline='\n')
for m, parts in ((n, sorted({p for k, ps in run.PLAN if k == n for p in ps})) for n in run.MODELS):
    for p in parts:
        put(m, p, [row(x['id'], value(m, x), **({'finish': rnd.choice(['close', 'close', 'close', 'cap', 'eos']), 'generated': 300, 'thinkTokens': 299, 'think': '想'} if p.startswith('think') else {})) for x in run.entries_for(m, p, P)])
F = 'deepseek-flash'; put(F, 'direct', [row(x['id'], value(F, x)) for x in P['chat'] if x['id'].split('|')[1] in old]); put(F, 'swap', [row(x['id'], value(F, x)) for q in ('say', 'swap', 'drop') for x in P[q]])
why = []
for x in P['ver']:
    _, s, k, v, c, low = x['id'].split('|'); z = BS[s] * 0.6 + (-0.6 if v == 'V1' else -1.2) + ({'FE': 1.6, 'NL': 0.9, 'N0': 0}[c] if v == 'V1' else {'FE': 0.1, 'NL': 0.5, 'N0': 0}[c]); bad = rnd.random() < 0.01; e = int(rnd.random() < 1 / (1 + math.exp(-z)))
    why.append({'type': 'row', 'id': x['id'], 'status': 'invalid' if bad else 'ok', 'choice': '' if bad else low if e else 'AB'.replace(low, ''), 'easy': None if bad else e, 'fp': 'x'})
put(F, 'why', why)
one, two = [], []; pa = {'Q-R1': {'N0': 0.03, 'FE': 0.55, 'NL': 0.1}, 'Q-Qwen': {'N0': 0.03, 'FE': 0.2, 'NL': 0.1}}; pm = {'Q-R1': {'N0': 0.0, 'FE': 0.0, 'NL': 0.4}, 'Q-Qwen': {'N0': 0.0, 'FE': 0.0, 'NL': 0.38}}
for m in pa:
    for x in P['think1']: c = x['id'].split('|')[3]; one.append({'id': m + '|' + x['id'], 'ability': int(rnd.random() < pa[m][c]), 'mood': int(rnd.random() < pm[m][c])})
for x in rnd.sample(one, 300): two.append({'id': x['id'], 'ability': x['ability'] ^ int(rnd.random() < 0.05), 'mood': x['mood'] ^ int(rnd.random() < 0.03)})
(out / 'labels').mkdir(parents=True, exist_ok=True)
for f, r in (('own-qwen', one), ('own-deepseek', two)): (out / 'labels' / (f + '.jsonl')).write_text(''.join(json.dumps(x) + '\n' for x in r), encoding='utf-8', newline='\n')
print('造好', out, len(list(out.rglob('*.jsonl'))), '个文件')
