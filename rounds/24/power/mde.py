# 找「八成机会判得出」的最小效应：复用把握脚本里的函数，按四条里最严的一档（双侧 0.0125）
# 用法：python mde.py <第 23 轮 results 目录>
import sys; from pathlib import Path
sys.argv = [sys.argv[0], sys.argv[1], '2000']; exec((Path(__file__).parent / 'power-r24.py').read_text(encoding='utf-8').split("if __name__ ==")[0])
from scipy.optimize import brentq
def pw(res): n, m, se, df = res; return (m / se > T.ppf(1 - .00625, df)).mean()
DS = split(*say("deepseek-flash")); b = [say(m) for m in ("Q-Base", "G-Base", "M-Base")]; BASE = split({c: sum(x[0][c] for x in b) / 3 for c in b[0][0]}, b[0][1])
for n, c, lo, hi in (("甲1", DS, .03, .12), ("甲2", BASE, .005, .03)): print(n, round(100 * brentq(lambda e: pw(sayrun((n, c, e, 40, 24, 23, 1))) - .8, lo, hi, xtol=5e-4), 1))
for n, p1, q1, r0, A, B in (("乙", .2833, .1333, 0, (.65, .27), (.49, 0)),):
    full = (p1 - r0) - q1
    f = lambda sh: pw(labrun((n, [(1, p1 - full * (1 - sh), r0, *A), (-1, q1, 0, *B)], 40, 24, 3))) - .8
    s = brentq(f, .3, 1.2, xtol=5e-3); print(n, round(100 * full * s, 1), '几成', round(s, 2))
C = real19(); e = brentq(lambda e: pw(realrun(("丙", C, e, 40, 24, 2, 3))) - .8, .05, .4, xtol=5e-4); print("丙", round(100 * realrun(("丙", C, e, 40, 24, 2, 3))[1].mean(), 1))
