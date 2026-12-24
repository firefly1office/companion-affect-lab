# 第 24 轮：误差、校正、一致程度。把握估算（power/）和正式打分（score24.py）用的是同一个函数。
import numpy as np
from scipy.stats import t as T


def clustered(x, ids):  # x: 次数×格数；ids 几个来源的编号。方差取相加减重复后的值和各单项里最大的
    n = x.shape[1]; m = x.mean(1); r = x - m[:, None]; V = []
    for g in ids:
        G = np.eye(g.max() + 1)[g]; c = r @ G; z = G.shape[1]; V.append((c ** 2).sum(1) / n ** 2 * z / (z - 1))
    ve = (r ** 2).sum(1) / n ** 2; tot = sum(V) - (len(ids) - 1) * ve
    return m, np.sqrt(np.maximum(np.max(V, 0), tot)), min(g.max() for g in ids)


def estimate(values, *groups):
    """一次真实的数：每格一个，groups 是每个来源的编号（文字就行）。返回平均、标准误、自由度、95% 区间和双侧 p。都四舍五入到小数点后 10 位，免得正好落在线上的时候被小数误差挤到一边。"""
    ten = lambda x: round(float(x), 10) + 0.0
    m, se, df = clustered(np.asarray(values, float)[None], [np.unique(np.asarray(g), return_inverse=True)[1] for g in groups])
    m, se, df = ten(m[0]), ten(se[0]), int(df); out = {"n": len(values), "mean": m, "se": se, "df": df}
    if not se: return {**out, "lo": m, "hi": m, "p": 0.0 if m else 1.0}
    h = float(T.ppf(0.975, df)) * se; return {**out, "lo": ten(m - h), "hi": ten(m + h), "p": float(2 * T.sf(abs(m / se), df))}


def holm(ps):
    out, top = [0.0] * len(ps), 0.0
    for r, i in enumerate(sorted(range(len(ps)), key=lambda i: ps[i])): top = max(top, min(1.0, (len(ps) - r) * ps[i])); out[i] = top
    return out


def kappa(n, a, b, d):
    """n 段两家都标了，各标「有」a、b 段，d 段不一样。返回 kappa，和它够不够 0.6（用整数比，刚好 0.6 不会被小数误差挤掉）。"""
    D = a * (n - b) + b * (n - a); return (None, False) if not D else (1 - n * d / D, 5 * n * d <= 2 * D)
