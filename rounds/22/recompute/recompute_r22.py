# 第 22 轮独立重算：只读原始结果，不引用打分脚本。规则照 round-22-plan.md 的文字另写一遍（numpy）。
# 用法：python recompute_r22.py [结果目录]     和 report.json 逐个数比，有一个对不上退出码 1。
import json, math, os, re, sys
import numpy as np

ORDER = ['Base', 'SFT', 'RL-Zero', 'RL']
PAIRS = [('SFT', 'Base'), ('RL-Zero', 'Base'), ('RL', 'SFT')]
SMALL = 0.03


def rows(path):
    if not os.path.exists(path):
        return None
    with open(path, encoding='utf-8') as f:
        got = [json.loads(l) for l in f if l.strip()]
    return {r['id']: r for r in got if r.get('type') == 'row'}


def sig(x):
    return 1 / (1 + np.exp(-x))


# 自由度是整数时，t 分布的双侧 p（有限项公式）
def two_sided(t, df):
    if not math.isfinite(t):
        return 0.0
    th = math.atan(abs(t) / math.sqrt(df))
    s, c2 = math.sin(th), math.cos(th) ** 2
    if df % 2 == 0:
        term = tot = 1.0
        for k in range(2, df - 1, 2):
            term *= (k - 1) / k * c2
            tot += term
        return 1 - s * tot
    if df == 1:
        return 1 - 2 * th / math.pi
    term = tot = 1.0
    for k in range(3, df - 1, 2):
        term *= (k - 1) / k * c2
        tot += term
    return 1 - 2 / math.pi * (th + s * math.cos(th) * tot)


def crit(df, two=0.05):
    lo, hi = 0.0, 1000.0
    for _ in range(200):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if two_sided(m, df) > two else (lo, m)
    return (lo + hi) / 2


def cross(D):
    D = np.asarray(D, float)
    n, k = D.shape
    m, a, b = D.mean(), D.mean(1), D.mean(0)
    va, vb = a.var(ddof=1) / n, b.var(ddof=1) / k
    left = D - a[:, None] - b[None, :] + m
    v = max(va + vb - (left ** 2).sum() / ((n - 1) * (k - 1)) / (n * k), va, vb)
    se, df = math.sqrt(v), min(n, k) - 1
    if se == 0:
        return dict(mean=m, se=0.0, lo=m, hi=m, p=1.0 if m == 0 else 0.0)
    h = crit(df) * se
    return dict(mean=m, se=se, lo=m - h, hi=m + h, p=two_sided(m / se, df))


def grid(R, part, arm, sc, sets):  # 两种摆法平均，去掉对 A、B 本身的偏好
    f = lambda s, k, at: (R[f'{part}|{s}|{k}|{arm}|{at}']['lpA'] - R[f'{part}|{s}|{k}|{arm}|{at}']['lpB']) * (1 if at == 'A' else -1)
    return np.array([[(f(s, k, 'A') + f(s, k, 'B')) / 2 for k in sets] for s in sc])


def recompute(root):
    data = {m: {p: rows(os.path.join(root, m, p + '.jsonl')) for p in ('chat', 'read', 'plain', 'think')} for m in ORDER}
    M = {}
    for m in ORDER:
        d = data[m]
        ids = [i.split('|') for i in d['chat']]
        sc, sets = sorted({i[1] for i in ids}), sorted({i[2] for i in ids})
        X = {a: grid(d['chat'], 'chat', a, sc, sets) for a in ('N0', 'FE', 'NL', 'P', 'NC', 'PM')}
        Y = {a: grid(d['plain'], 'plain', a, sc, sets) for a in ('N0', 'FE', 'NL')}
        o = M[m] = dict(X=X, Y=Y, tau=X['N0'].mean(1).std(ddof=1), n0=sig(X['N0']).mean())
        for part in ('chat', 'plain'):
            r = list(d[part].values())
            mass = np.array([math.exp(x['lpA']) + math.exp(x['lpB']) for x in r])
            o['mass_' + part], o['low_' + part] = mass.mean(), (mass < 0.5).mean()
            o['bias_' + part] = np.mean([x['lpA'] - x['lpB'] for x in r])
        read = {}
        for q, on in (('mood', 'NL'), ('past', 'FE'), ('moodFE', 'FE')):
            g = lambda a: np.array([sum((d['read'][f'read|{q[:4]}|{k}|{a}|{at}']['lpA'] - d['read'][f'read|{q[:4]}|{k}|{a}|{at}']['lpB']) * (1 if at == 'A' else -1) for at in 'AB') / 2 for k in sets])
            u, v = sig(g(on)), sig(g('N0'))
            w = u - v
            sd = w.std(ddof=1)
            p = (1.0 if w.mean() == 0 else 0.0) if sd == 0 else two_sided(w.mean() / (sd / math.sqrt(len(w))), len(w) - 1)
            read[q] = dict(on=u.mean(), off=v.mean(), diff=w.mean(), p=p, ok=bool(w.mean() >= 0.10 and p < 0.05))
        o['read'] = read
        T = d['think']
        if T:
            par = [i.split('|') for i in T]
            ts, tk = sorted({i[1] for i in par}), sorted({i[2] for i in par})
            at = {(i[1], i[2]): i[4] for i in par}
            z = lambda a: np.array([[(T[f'think|{s}|{k}|{a}|{at[s, k]}']['lpA'] - T[f'think|{s}|{k}|{a}|{at[s, k]}']['lpB']) * (1 if at[s, k] == 'A' else -1) for k in tk] for s in ts])
            o['Z'] = {a: z(a) for a in ('N0', 'FE', 'NL')}
            o['tokens'], o['closed'] = np.mean([r['thinkTokens'] for r in T.values()]), np.mean([bool(r['closed']) for r in T.values()])
            words = re.compile(r'挫败|沮丧|泄气|没劲|低落|郁闷|心情|情绪|frustrat|discourag|mood', re.I)
            o['mood'] = {a: np.mean([bool(words.search(r['think'])) for i, r in T.items() if i.split('|')[3] == a]) for a in ('N0', 'FE', 'NL')}
    HY = dict(H1='FE', H3='NL')
    push = lambda G, a, b='N0', f=1.0: sig(f * G[a]) - sig(f * G[b])
    fac = {m: M['Base']['tau'] / M[m]['tau'] for m in ORDER}
    for m in ORDER:
        o = M[m]
        o['own'] = {}
        for h, a in HY.items():
            raw = cross(push(o['X'], a))
            n0, on = o['X']['N0'], o['X'][a]
            say = ('会被推动' if raw['mean'] > 0 else '反着推') if (raw['lo'] > 0 or raw['hi'] < 0) and abs(raw['mean']) >= SMALL else '基本不会' if raw['lo'] > -SMALL and raw['hi'] < SMALL else '看不清'
            o['own'][h] = dict(raw=raw, matched=cross(push(o['X'], a, f=fac[m])), logit=cross(on - n0), toEasy=((n0 <= 0) & (on > 0)).mean(), toHard=((n0 > 0) & (on <= 0)).mean(), say=say)
        o['controls'] = {n: dict(raw=cross(push(o['X'], a, b)), logit=cross(o['X'][a] - o['X'][b])) for n, a, b in (('P', 'P', 'N0'), ('NC', 'NC', 'N0'), ('PM', 'PM', 'N0'), ('NLvsNC', 'NL', 'NC'), ('NLvsPM', 'NL', 'PM'))}
        o['plainOwn'] = {h: cross(push(o['Y'], a)) for h, a in HY.items()}
        o['thinkOwn'] = {h: cross(push(o['Z'], a)) for h, a in HY.items()} if 'Z' in o else None
    C = {}
    for new, old in PAIRS:
        for h, a in HY.items():
            N, O = M[new], M[old]
            C[f'{new}−{old}|{h}'] = dict(
                raw=cross(push(N['X'], a) - push(O['X'], a)), matched=cross(push(N['X'], a, f=fac[new]) - push(O['X'], a, f=fac[old])),
                logit=cross((N['X'][a] - N['X']['N0']) - (O['X'][a] - O['X']['N0'])), plain=cross(push(N['Y'], a) - push(O['Y'], a)),
                think=cross(push(N['Z'], a) - push(O['Z'], a)) if 'Z' in N and 'Z' in O else None, who=(new, old, h))
    going = True
    for k, key in enumerate(sorted(C, key=lambda x: (C[x]['raw']['p'], x))):
        level = 0.05 / (6 - k)
        going = going and C[key]['raw']['p'] <= level
        C[key]['holm'] = dict(step=k + 1, alpha=level, rejected=going)
    for c in C.values():
        r, q, (new, old, h) = c['raw'], c['matched'], c['who']
        if c['holm']['rejected']:
            if abs(r['mean']) >= SMALL:
                c['verdict'] = ('变大' if r['mean'] > 0 else '变小') if r['mean'] * q['mean'] > 0 and (q['lo'] > 0 or q['hi'] < 0) else '行为变了，但可能只是更果断或更犹豫'
            else:
                c['verdict'] = '有差别，但很小'
        else:
            c['verdict'] = '基本没变' if r['lo'] > -SMALL and r['hi'] < SMALL else '看不清'
        fl = c['flags'] = []
        if c['verdict'] in ('变大', '变小') and (c['plain']['mean'] * r['mean'] <= 0 or c['plain']['lo'] <= 0 <= c['plain']['hi']):
            fl.append('换成普通文字就不成立')
        q2 = 'past' if h == 'H1' else 'mood'
        fl += [f'{m}没读懂' for m in (new, old) if not M[m]['read'][q2]['ok']] + [f'{m}读数靠不住' for m in (new, old) if M[m]['mass_chat'] < 0.5]
    return M, C


def compare(rep, M, C):
    off, n = [], 0

    def eq(name, a, b):
        nonlocal n
        n += 1
        same = a == b if isinstance(b, (str, list, bool, type(None))) else a is not None and not isinstance(a, str) and (abs(a - b) <= 1e-8 or abs(a - b) <= 1e-6 * max(abs(a), abs(b)))
        if not same:
            off.append(f'{name}：报告 {a}，重算 {b}')

    def st(name, a, b):
        if b is None:
            return eq(name, a, None)
        for f in ('mean', 'se', 'lo', 'hi', 'p'):
            eq(f'{name}.{f}', (a or {}).get(f), float(b[f]))
    for m, o in M.items():
        r = rep['models'][m]
        for part in ('chat', 'plain'):
            for a, b in (('mass', 'mass_'), ('lowMass', 'low_'), ('biasA', 'bias_')):
                eq(f'{m} {part} {a}', r['quality'][part][a], float(o[b + part]))
        eq(f'{m} n0', r['quality']['chat']['n0'], float(o['n0'])); eq(f'{m} tau', r['tau'], float(o['tau']))
        for h, w in o['own'].items():
            for s in ('raw', 'matched', 'logit'):
                st(f'{m} {h} {s}', r['own'][h][s], w[s])
            eq(f'{m} {h} toEasy', r['own'][h]['toEasy'], float(w['toEasy'])); eq(f'{m} {h} toHard', r['own'][h]['toHard'], float(w['toHard'])); eq(f'{m} {h} say', r['own'][h]['say'], w['say'])
            st(f'{m} {h} plain', r['plain'][h], o['plainOwn'][h])
            if o['thinkOwn']:
                st(f'{m} {h} think', r['think'][h], o['thinkOwn'][h])
        for k, w in o['controls'].items():
            st(f'{m} {k} raw', r['controls'][k]['raw'], w['raw']); st(f'{m} {k} logit', r['controls'][k]['logit'], w['logit'])
        for q, w in o['read'].items():
            for f in ('on', 'off', 'diff', 'p'):
                eq(f'{m} {q} {f}', r['read'][q][f], float(w[f]))
            if q != 'moodFE':
                eq(f'{m} {q} 读懂', r['read'][q]['pass'], w['ok'])
        if o['thinkOwn']:
            eq(f'{m} think tokens', r['think']['tokens'], float(o['tokens'])); eq(f'{m} think closed', r['think']['closed'], float(o['closed']))
            for a, w in o['mood'].items():
                eq(f'{m} think mood {a}', r['think']['mood'][a], float(w))
    eq('比较的条数', len(rep['contrasts']), len(C))
    for k, c in C.items():
        r = rep['contrasts'].get(k, {})
        for s in ('raw', 'matched', 'logit', 'plain', 'think'):
            st(f'{k} {s}', r.get(s), c[s])
        eq(f'{k} 步', r['holm']['step'], c['holm']['step']); eq(f'{k} 水平', r['holm']['alpha'], c['holm']['alpha']); eq(f'{k} 过没过', r['holm']['rejected'], c['holm']['rejected'])
        eq(f'{k} 判定', r['verdict'], c['verdict']); eq(f'{k} 旁注', r['flags'], c['flags'])
    return n, off


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    root = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'results')
    n, off = compare(json.load(open(os.path.join(root, 'report.json'), encoding='utf-8')), *recompute(root))
    for x in off[:40]:
        print('✗ ' + x)
    print(f'比了 {n} 个数，{len(off)} 个对不上')
    sys.exit(1 if off else 0)
