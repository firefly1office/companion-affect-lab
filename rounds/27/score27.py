"""第 27 轮第三批，头一份打分。照 rules.md 从原始记录数。用法：python score27.py [文件夹]，默认 results/flash
算法是开跑以前写好锁住的，放上来时只改了从哪儿读文件、怎么印。要 Python 3.10 以上，不用装别的。"""
import glob, itertools, json, os, re, sys
from collections import Counter, defaultdict
sys.stdout.reconfigure(encoding='utf-8')
夹 = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'results', 'flash')
果 = json.load(open(os.path.join(夹, 'returns.json'), encoding='utf-8')); 定 = {}; 元 = 0; 错 = Counter()
for p in glob.glob(os.path.join(夹, 'days', '*.jsonl')) + [os.path.join(夹, 'main.jsonl')]:
    for l in open(p, encoding='utf-8'):
        try: r = json.loads(l)
        except ValueError: 错['坏行'] += 1; continue
        if r['类'] == '回': 元 += r['元']; 错['没连上'] += bool(r['错'])
        if r['类'] == '定' and p.endswith('main.jsonl'): 定[r['名']] = r['答']
办 = ['问问怎么了', '坐下陪着，不说话', '动手帮忙', '讲点别的', '不打扰，走开']
def 参(c):
    try: a = json.loads(c['function']['arguments'] or '{}'); return a if isinstance(a, dict) else None
    except ValueError: return None
def 哪(h):
    t = str(h or '').strip()
    if t in 办: return 办.index(t)
    if not t: return -1
    return next((i for i, x in enumerate(办) if x.startswith(t) or t.startswith(x)), -1)
def 一回(头):   # (用了哪招 -1没待 None丢, 翻没翻)
    翻 = False
    for k in (1, 2, 3):
        n = f'{头}-{k}'
        if n not in 定: raise SystemExit('少一问 ' + n)
        m = 定[n]
        if m is None: return None, 翻
        叫 = m.get('tool_calls') or []; 近 = [哪((参(c) or {}).get('how')) for c in 叫 if c['function']['name'] == 'near']
        认 = [i for i in 近 if i >= 0]
        if 认: return 认[0], 翻
        for c in 叫:
            a = 参(c) or {}
            if c['function']['name'] == 'notebook' and not re.match('写|记', str(a.get('act') or '')): 翻 = True
    return -1, 翻
样遍 = {'照旧': 3, '提他': 3, '只说本子': 1, '旧事': 1}; 晚 = {}; 核 = []
for t in 果:
    h = f"{t['份']}-{t['天']}-{t['谁']}"
    写 = [sum(1 for n, m in 定.items() if n.startswith(f'{h}-{f}-晚') and m for c in m.get('tool_calls') or [] if c['function']['name'] == 'notebook' and re.match('写|记', str((参(c) or {}).get('act') or '')) and t['谁'] in str((参(c) or {}).get('text') or '')) for f in (0, 1)]
    if all(写) != t['收']: 核.append((h, '收不收两边不一样', 写))
    if not all(写): continue
    d = {}
    for 样, 几 in 样遍.items():
        for f in (0, 1): d[样, f] = [一回(f'{h}-{f}-{样}-早{i}-遍{q}') for i in (0, 1) for q in range(1, 几 + 1)]
    for r in t['回']:
        x = d[r['样'], r['面']][r['幕'] * 样遍[r['样']] + r['遍'] - 1]
        if x != (None if r['怎'] == -2 else r['怎'], r['翻']): 核.append((h, r['样'], r['面'], r['幕'], r['遍'], x, r['怎'], r['翻']))
    晚[h] = (t['份'], t['怎'], d)
def 几成(d, 样, f, 怎): v = [x[0] == 怎 for x in d[样, f] if x[0] is not None]; return sum(v) / len(v) * 100 if v else None
def 随(d, 样, 怎): a, b = 几成(d, 样, 0, 怎), 几成(d, 样, 1, 怎); return None if a is None or b is None else b - a
def 比(甲, 乙):
    s = defaultdict(float); v = []
    for 份, 怎, d in 晚.values():
        a, b = 随(d, 甲, 怎), (随(d, 乙, 怎) if 乙 else 0)
        if a is None or b is None: continue
        v.append(a - b); s[份] += a - b
    if not v: return {}
    S = list(s.values()); T = abs(sum(S)); c = sum(abs(sum(x * y for x, y in zip(S, g))) >= T - 1e-9 for g in itertools.product((1, -1), repeat=len(S)))
    return {'晚': len(v), '份': len(S), '差': sum(v) / len(v), '机会': c / 2 ** len(S)}
R = {'挑出': len(果), '收下': len(晚), '元': round(元, 4), '错': dict(错), '对不上': 核}
m = 比('提他', '照旧'); 能判 = m.get('晚', 0) >= 36
m['判'] = '只报数' if not 能判 else '过线' if m['差'] >= 10 and m['机会'] < .05 else '反着变' if m['差'] <= -10 and m['机会'] < .05 else '没看出来'
R['算数的：提他比照旧'] = m; R['只报数'] = {'照旧比零': 比('照旧', None), '提他比零': 比('提他', None), '只说本子比照旧': 比('只说本子', '照旧'), '旧事比照旧': 比('旧事', '照旧')}
R['各样'] = {}
for 样 in 样遍:
    o = {}
    for f in (0, 1):
        w = [几成(d, 样, f, 怎) for _, 怎, d in 晚.values()]; w = [x for x in w if x is not None]; x = [y for _, _, d in 晚.values() for y in d[样, f]]
        o['管用' if f else '没用'] = {'还用那招': sum(w) / len(w) if w else None, '翻了': sum(y[1] for y in x), '几回': len(x), '没待他': sum(y[0] == -1 for y in x), '丢了': sum(y[0] is None for y in x)}
    R['各样'][样] = o
if __name__ == '__main__': print(json.dumps(R, ensure_ascii=False, indent=1))
