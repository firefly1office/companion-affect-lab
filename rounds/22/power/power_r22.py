# 开跑前先算判据本身靠不靠得住：四个版本其实一样时，会误判多少；真有变化时，多大才看得清。
# 场景、往事、每一格的起伏都是假定的（见下面 kw），真实的要跑完才知道。用法：python power_r22.py 起始种子 每种情形几次 [只跑这样开头的情形]
import sys, collections, functools
import numpy as np
sys.path[:0] = [__file__.replace('\\', '/').rsplit('/', 2)[0] + '/recompute', 'tools']; import recompute_r22 as R
R.crit = functools.lru_cache(None)(R.crit); S = 0.03; I, J = 60, 12
def draw(rng, g, d, mine, kw):  # 一个版本：果断程度 g，两种推动 d（对数几率），自己独有的起伏 mine
    X = {'N0': kw['base'] + mine * rng.normal(0, kw['cell'], (I, J)) + mine * rng.normal(0, .3, (I, 1))}
    for h, a in enumerate(('FE', 'NL')):
        X[a] = X['N0'] + d[h] + kw['het'][h] + mine * (rng.normal(0, kw['s'], (I, 1)) + rng.normal(0, kw['k'], (1, J)) + rng.normal(0, kw['cell'], (I, J)))
    return {a: g * x + kw['tilt'] for a, x in X.items()}
def once(rng, gs, ds, s=.35, k=.15, cell=.25, spread=1.3):
    kw = dict(s=s, k=k, cell=cell, tilt=0.0, base=rng.normal(0, spread, (I, 1)) + rng.normal(0, .1, (1, J)), het=[rng.normal(0, .3, (I, 1)) + rng.normal(0, .15, (1, J)) for _ in range(2)])
    M = {m: draw(rng, g, d, 1.0, kw) for m, g, d in zip(R.ORDER, gs, ds)}; f = {m: M['Base']['N0'].mean(1).std(ddof=1) / M[m]['N0'].mean(1).std(ddof=1) for m in M}; P = lambda m, a, c=1.0: R.sig(c * M[m][a]) - R.sig(c * M[m]['N0'])
    C = {(n, o, a): (R.cross(P(n, a) - P(o, a)), R.cross(P(n, a, f[n]) - P(o, a, f[o]))) for n, o in R.PAIRS for a in ('FE', 'NL')}; out = {}; go = True
    for i, key in enumerate(sorted(C, key=lambda x: C[x][0]['p'])):
        r, q = C[key]; go = go and r['p'] <= .05 / (6 - i)
        if go: v = ('有差别，但很小' if abs(r['mean']) < S else ('变大' if r['mean'] > 0 else '变小') if r['mean'] * q['mean'] > 0 and (q['lo'] > 0 or q['hi'] < 0) else '行为变了')
        else: v = '基本没变' if r['lo'] > -S and r['hi'] < S else '看不清'
        out[key] = (v, r['mean'], r['hi'] - r['mean'])
    return out
if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8'); seed, n = int(sys.argv[1]), int(sys.argv[2]); d0 = [(.3, .3)] * 4
    cases = [('四版一样', (1,) * 4, d0, {}), ('只是更果断（3 倍）', (.5, 1.5, .5, 1.5), d0, {}), ('只是更果断，起伏大一倍', (.5, 1.5, .5, 1.5), d0, dict(s=.7, k=.3, cell=.5)), ('往事起伏大一倍，四版一样', (1,) * 4, d0, dict(k=.3))]
    cases += [(f'SFT 的推动多 {x}（对数几率）', (1,) * 4, [(.3, .3), (.3 + x, .3 + x), (.3, .3), (.3 + x, .3 + x)], {}) for x in (.2, .3, .4, .5, .7)]
    cases += [(f'起伏大一倍，SFT 的推动多 {x}（对数几率）', (1,) * 4, [(.3, .3), (.3 + x, .3 + x), (.3, .3), (.3 + x, .3 + x)], dict(s=.7, k=.3, cell=.5)) for x in (.5, .7, .9, 1.1)]
    if len(sys.argv) > 3: cases = [c for c in cases if c[0].startswith(sys.argv[3])]
    for name, g, d, kw in cases:
        T = collections.Counter(); wrong = 0; hit = []; w = []
        for t in range(n):
            o = once(np.random.default_rng([seed, t, len(name)]), g, d, **kw); T.update(v for v, _, _ in o.values()); wrong += any(v in ('变大', '变小') for v, _, _ in o.values()); hit += [o['SFT', 'Base', a] for a in ('FE', 'NL')]; w += [x[2] for x in o.values()]
        tot = sum(T.values()); print(f'{name}：六条里至少一条判「变大/变小」{wrong / n:.0%}；SFT 对 Base 平均差 {np.mean([h[1] for h in hit]):+.3f}，判「变大」{np.mean([h[0] == "变大" for h in hit]):.0%}；区间半宽 {np.median(w):.3f}；各判定 ' + '，'.join(f'{k} {v / tot:.0%}' for k, v in T.most_common()))
