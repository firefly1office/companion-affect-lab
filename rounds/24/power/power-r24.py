# 第 24 轮，把握估算：拿第 23 轮的真实起伏当底子，模拟四条主要比较。不联网、不用显卡，四个进程，约十秒。
# 甲（插一句话）：差 = 真有的效应 + 场景 + 往事 + 哪一句 + 剩下的；剩下的从第 23 轮真实残差里抽，不当成正态。
# 乙（拿它当理由的比例）：每段思考是有或没有，按第 23 轮的比例和起伏抽；场景、往事的起伏加在对数几率上，两个模型各抽各的。
# 丙（记录只差成没成）：每格两种记录各真的选一次；起伏从第 19 轮「失败 − 中性」的真实选择里拆，场景先照入选规则挑一遍。
# 用法：python power-r24.py <第 23 轮 results 目录> [每种情形几次，默认 4000]
import collections, json, math, sys, time
from multiprocessing import Pool
from pathlib import Path
import numpy as np
from scipy.stats import t as T
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "run"))
from stats24 import clustered  # 正式打分用的是同一个函数

R, REPS = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 4000
rows = lambda p: [json.loads(x) for x in open(p, encoding="utf-8").read().split("\n") if x]
sig = lambda x: 1 / (1 + np.exp(-x))


def say(m):  # 第 23 轮每一格「老是做砸」减「不相干」，和用的是哪种说法
    P, W = collections.defaultdict(dict), {}
    for r in rows(f"{R}/{m}/{'swap' if m == 'deepseek-flash' else 'say'}.jsonl"):
        if r.get("type") == "row" and r["id"].startswith("say|"):
            _, s, k, kind, v, pos, at = r["id"].split("|"); P[kind][s, k] = sig((r["lpA"] - r["lpB"]) * (1 if at == "A" else -1)); W[s, k] = int(v)
    return {c: P["bad"][c] - P["flat"][c] for c in P["bad"]}, W


def split(d, W):  # 拆成场景、往事、说法、剩下
    S, K = sorted({c[0] for c in d}), sorted({c[1] for c in d}); x = np.array([[d[s, k] for k in K] for s in S]); w = np.array([[W[s, k] for k in K] for s in S])
    m = x.mean(); a, b = x.mean(1) - m, x.mean(0) - m; r = x - m - a[:, None] - b[None]; q = np.array([r[w == v].mean() for v in range(4)]); e = r - q[w]
    df = x.size - len(S) - len(K) - 2; mse = (e ** 2).sum() / df; e *= math.sqrt(mse) / e.std()
    I, J = x.shape; f = lambda z: math.sqrt(max(0, z))
    return dict(mean=m, s=f((a ** 2).sum() / (I - 1) - mse / J), k=f((b ** 2).sum() / (J - 1) - mse / I), q=f((q ** 2).sum() / 3 - mse / (x.size / 4)), e=e.ravel(), sde=math.sqrt(mse))


def which(g, N):  # 哪一格用哪一对句子：中性下的思考 36.7% 是中文，轮着用 7 对中文；其余轮着用 16 对英文
    o, z = g.permutation(N), round(.367 * N); q = np.empty(N, int); q[o[:z]] = np.arange(z) % 7; q[o[z:]] = 7 + np.arange(N - z) % 16; return q


def sayrun(job):
    name, c, eff, I, J, Q, seed = job; g = np.random.default_rng(seed); i, j = np.divmod(np.arange(I * J), J); keep = (i + j) % 2 == 0 if J == 24 else i >= 0; i, j = i[keep], j[keep]; N = len(i); out = []  # 24 组往事时每个场景只用一半
    for _ in range(math.ceil(REPS / 500)):
        n = 500; q = which(g, N)
        x = eff + g.normal(0, c["s"], (n, I))[:, i] + g.normal(0, c["k"], (n, J))[:, j] + g.normal(0, c["q"], (n, Q))[:, q] + g.choice(c["e"], (n, N))
        out.append(clustered(x, [i, j, q])[:2])
    m, se = (np.concatenate(z) for z in zip(*out)); return name, m, se, min(I, J, Q) - 1


def labrun(job):
    name, spec, I, J, seed = job; g = np.random.default_rng(seed); i, j = np.divmod(np.arange(I * J), J); out = []
    for _ in range(math.ceil(REPS / 500)):
        n, d = 500, 0
        for sign, p1, p0, ss, sk in spec:
            base = math.log(p1 / (1 - p1)) if 0 < p1 < 1 else -99; adj = base * math.sqrt(1 + 0.346 * (ss ** 2 + sk ** 2))  # 加了起伏以后平均比例仍等于 p1
            y = g.random((n, I * J)) < sig(adj + g.normal(0, ss, (n, I))[:, i] + g.normal(0, sk, (n, J))[:, j]); d = d + sign * (y * 1.0 - (g.random((n, I * J)) < p0))
        out.append(clustered(d, [i, j])[:2])
    m, se = (np.concatenate(z) for z in zip(*out)); return name, m, np.maximum(se, 1e-9), min(I, J) - 1


def real19():  # 第 19 轮 deepseek-flash 真的选了什么：25 个旧场景 × 12 组旧往事，中性和失败记录下选省事的比例，拆出「差」的起伏
    Y = collections.defaultdict(list)
    for r in rows(Path(__file__).parent / "../../19/results/main.jsonl"):
        if r.get("type") == "trial" and r["class"] == "K1" and r["arm"] in ("N0", "FE") and r.get("choice") in ("A", "B"): Y[r["arm"], r["scenario"], r["set"]].append(r["choice"] == r["lowAt"])
    S, K = sorted({c[1] for c in Y}), sorted({c[2] for c in Y}); n0, fe = (np.array([[np.mean(Y[a, s, k]) for k in K] for s in S]) for a in ("N0", "FE"))
    d = fe - n0; I, J = d.shape; m = d.mean(); a, b = d.mean(1) - m, d.mean(0) - m; mse = ((d - m - a[:, None] - b[None]) ** 2).sum() / (I - 1) / (J - 1); f = lambda z: math.sqrt(max(0, z))
    return dict(mean=m, s=f((a ** 2).sum() / (I - 1) - mse / J), k=f((b ** 2).sum() / (J - 1) - mse / I), base=n0.mean(1))


def realrun(job):  # 66 个新场景的平时比例从第 19 轮那 25 个里抽，照入选规则（中性下做 12 次）挑出 I 个；every：每几格用一格
    name, c, eff, I, J, every, seed = job; g = np.random.default_rng(seed); i, j = np.divmod(np.arange(I * J), J); keep = (i + j) % every == 0; i, j = i[keep], j[keep]; out = []
    for _ in range(math.ceil(REPS / 500)):
        n = 500; t = np.clip(g.choice(c["base"], (n, 66)) + g.normal(0, .05, (n, 66)), .01, .99); k = g.binomial(12, t); far = np.abs(k - 6) + 99 * ((k == 0) | (k == 12)) + g.random((n, 66)) / 2
        lo = np.take_along_axis(t, np.argsort(far, 1)[:, :I], 1)[:, i]; hi = np.clip(lo + eff + g.normal(0, c["s"], (n, I))[:, i] + g.normal(0, c["k"], (n, J))[:, j], 0, 1)
        out.append(clustered((g.random(hi.shape) < hi) * 1.0 - (g.random(hi.shape) < lo), [i, j])[:2])
    m, se = (np.concatenate(z) for z in zip(*out)); return name, m, np.maximum(se, 1e-9), min(I, J) - 1


def line(res, alpha):
    name, m, se, df = res; crit, c95 = T.ppf(1 - alpha / 2, df), T.ppf(0.975, df); hit = m / se > crit
    return f"{name:<36} 平均 {100*m.mean():5.1f}  标准误 {100*se.mean():4.1f}  判得出 {hit.mean():6.1%}  反着判 {(m/se < -crit).mean():5.1%}  95%下沿>3 {((m-c95*se) > .03).mean():6.1%}  上沿<3 {((m+c95*se) < .03).mean():6.1%}"


if __name__ == "__main__":
    t0 = time.time(); DS = split(*say("deepseek-flash")); b = [say(m) for m in ("Q-Base", "G-Base", "M-Base")]; BASE = split({c: sum(x[0][c] for x in b) / 3 for c in b[0][0]}, b[0][1])
    for n, c in (("deepseek", DS), ("三个底子平均", BASE)): print(n, "第 23 轮：", {z: float(round(100 * c[k], 2)) for k, z in (("mean", "平均"), ("s", "场景"), ("k", "往事"), ("q", "说法"), ("sde", "剩下"))})
    lab = collections.defaultdict(list)
    for x in rows(f"{R}/labels/own-qwen.jsonl"): q = x["id"].split("|"); lab[q[0], q[4]].append(x["mood"])
    P = {k: sum(v) / len(v) for k, v in lab.items()}; print("第 23 轮的比例", {"|".join(k): round(v, 4) for k, v in P.items() if k[0] in ("Q-R1", "Q-Qwen") and k[1] != "FE"})
    # 起伏（对数几率）：由第 23 轮 25 个场景、12 组往事拆出来的百分点换算（varcomp.py）
    SD = {"Q-R1": (.65, .27), "Q-Qwen": (.49, 0.0)}
    def spec(share):  # share：真有的差是第 23 轮的几成；0 时两个模型一样
        r1, qw, r0, q0 = P["Q-R1", "NL"], P["Q-Qwen", "NL"], P["Q-R1", "N0"], P["Q-Qwen", "N0"]
        if share == 0: mid, m0 = (r1 + qw) / 2, (r0 + q0) / 2; return [(1, mid, m0, *SD["Q-R1"]), (-1, mid, m0, *SD["Q-R1"])]
        full = (r1 - r0) - (qw - q0); return [(1, r1 - full * (1 - share), r0, *SD["Q-R1"]), (-1, qw, q0, *SD["Q-Qwen"])]
    jobs = []
    for n, c, effs in (("甲1 deepseek", DS, (.128, .074, .05, .03, 0)), ("甲2 三个底子", BASE, (.036, .022, 0))):
        for I, J, tag, cc in ((40, 24, "", c), (30, 24, "", c), (40, 12, "", c), (40, 24, " 句子差别大", {**c, "q": c["q"] * 1.6})):
            for e in effs: jobs.append((sayrun, (f"{n} {I}场×{J}往事{tag} 真有{100*e:.1f}", cc, e, I, J, 23, len(jobs))))
    for I, J in ((25, 12), (40, 12), (60, 12), (30, 24), (40, 24)):
        for sh in (1, .75, .5, 0): jobs.append((labrun, (f"乙 心情 {I}场×{J}往事 真有{sh:.0%}", spec(sh), I, J, 100 + len(jobs))))
    R19 = real19(); print("第 19 轮真的选择：失败 − 中性", {z: float(round(100 * R19[k], 1)) for k, z in (("mean", "平均"), ("s", "场景"), ("k", "往事"))})
    for tag, c, zero in (("", R19, -.005), (" 起伏大三成", {**R19, "s": 1.3 * R19["s"], "k": 1.3 * R19["k"]}, -.01)):  # 比例截在 0 和 1 之间，加上去的和真有的不一样大，看「平均」那一栏；zero 是截完以后平均约等于 0 的那个数
        for e in (.17, .13, .09, zero): jobs.append((realrun, (f"丙 40场×24往事{tag} 真有{100*max(e, 0):.0f}", c, e, 40, 24, 2, 300 + len(jobs))))
    jobs.append((realrun, ("丙的尺子（整包失败记录）240 格 真有34", R19, .34, 40, 24, 4, 299)))
    jobs.append((realrun, ("丙 40场×12往事（格全用，也是 480 格） 真有17", R19, .17, 40, 12, 1, 298)))
    with Pool(4) as pool: res = [x.get() for x in [pool.apply_async(f, (j,)) for f, j in jobs]]
    print(f"\n每种 {REPS} 次；判得出按最严的一档（四条里第一档，双侧 0.0125）"); [print(line(r, 0.0125)) for r in res]
    # 四条一起用 Holm：甲、乙像第 23 轮那么大、丙有第 19 轮整包的一半，或者都小一些，或者都没有
    D = {r[0]: r for r in res}
    def holm(names):
        p = np.array([2 * T.sf(np.abs(D[n][1] / D[n][2]), D[n][3]) for n in names]); o = np.argsort(p, 0); s = np.take_along_axis(p, o, 0) * np.arange(len(names), 0, -1)[:, None]; adj = np.empty_like(p); np.put_along_axis(adj, o, np.maximum.accumulate(s, 0), 0)
        up = np.array([D[n][1] > 0 for n in names]); ok = (adj < .05) & up; return ok.mean(1), ok.all(0).mean(), (adj < .05).any(0).mean()
    for t, a in (("甲乙和第 23 轮一样大、丙 17", ("12.8", "3.6", "100%", "17")), ("甲剩六成、乙剩四分之三、丙 13", ("7.4", "2.2", "75%", "13")), ("全都没有", ("0.0", "0.0", "0%", "0"))):
        ns = [f"甲1 deepseek 40场×24往事 真有{a[0]}", f"甲2 三个底子 40场×24往事 真有{a[1]}", f"乙 心情 40场×24往事 真有{a[2]}", f"丙 40场×24往事 真有{a[3]}"]
        one, every, some = holm(ns); print(f"Holm，{t}：" + " ".join(f"{z} {x:.1%}" for z, x in zip(("甲1", "甲2", "乙", "丙"), one)) + f"；四条全过 {every:.1%}；至少一条过 {some:.1%}")
    print(f"用时 {time.time()-t0:.0f} 秒")
