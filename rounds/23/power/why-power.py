# 第 23 轮，问题一有多大把握：拿第 19 轮同样 25 个场景、12 组往事、每格两遍的原始数据当底子，模拟几种真相，看两条主要比较过不过得了线，以及「有把握就基本不躲」说不说得出口。
# 「剩几成」指「一样稳」那版的推动（对数几率上）是「一样久」那版的几成。底线往下挪多少是假设的，跑之前不知道。
# 用法：python why-power.py        约十秒
import collections, json, math, random
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
lg, ex, mean = lambda p: math.log(p / (1 - p)), lambda x: 1 / (1 + math.exp(-x)), lambda x: sum(x) / len(x)


def load():
    y = collections.defaultdict(list)
    for r in map(json.loads, filter(str.strip, (ROOT / "19/results/main.jsonl").open(encoding="utf-8"))):
        if r.get("type") == "trial" and r["status"] == "ok" and r["arm"] in ("N0", "FE", "NL"):
            y[r["scenario"], r["set"], r["arm"]].append(r["easy"])
    return y


Y = load(); S = sorted({k[0] for k in Y}); K = sorted({k[1] for k in Y})
BASE = {(s, c): lg((sum(sum(Y[s, k, c]) for k in K) + 1) / (sum(len(Y[s, k, c]) for k in K) + 2)) for s in S for c in ("N0", "FE", "NL")}


def var(d):
    i, j = len(d), len(d[0]); m = mean([x for r in d for x in r]); r, c = [mean(x) for x in d], [mean([x[q] for x in d]) for q in range(j)]
    vs, vk = sum((x - m) ** 2 for x in r) / (i - 1) / i, sum((x - m) ** 2 for x in c) / (j - 1) / j
    mse = sum((d[a][b] - r[a] - c[b] + m) ** 2 for a in range(i) for b in range(j)) / ((i - 1) * (j - 1)); return m, max(vs + vk - mse / (i * j), vs, vk)


def sim(job):
    c, share, shift, n, seed = job; rnd = random.Random(seed); one = both = sure = 0
    for _ in range(n):
        bump = {k: rnd.gauss(0, 0.35) for k in K}; cells = []
        for s in S:
            row = []
            for k in K:
                e = BASE[s, c] - BASE[s, "N0"] + bump[k]
                p = {("V1", "N0"): shift[0], ("V1", c): shift[0] + e, ("V2", "N0"): shift[1], ("V2", c): shift[1] + share * e}
                row.append({q: mean([rnd.random() < ex(BASE[s, "N0"] + x) for _ in range(2)]) for q, x in p.items()})
            cells.append(row)
        w = {("V1", c): 1, ("V1", "N0"): -1, ("V2", c): -1, ("V2", "N0"): 1}; pb = {q: min(max(mean([x[q] for r in cells for x in r]), 0.01), 0.99) for q in w}
        m, v = var([[sum(w[q] * x[q] for q in w) for x in r] for r in cells]); t1 = m / math.sqrt(v)
        _, vl = var([[sum(w[q] * (x[q] - pb[q]) / (pb[q] * (1 - pb[q])) for q in w) for x in r] for r in cells]); t2 = sum(w[q] * lg(pb[q]) for q in w) / math.sqrt(vl)
        hit = abs(t1) > 2.593; one += hit; push = {q: var([[x[q, c] - x[q, "N0"] for x in r] for r in cells]) for q in ("V1", "V2")}; hi = lambda mv: mv[0] + 2.201 * math.sqrt(mv[1]); lo = lambda mv: mv[0] - 2.201 * math.sqrt(mv[1])
        good = hit and t1 > 0 < t2 and t2 > 2.201 and lo(push["V1"]) > 0; both += good  # 自由度 11：两条里最严的一档 0.025，其余 0.05
        half = var([[x["V2", c] - x["V2", "N0"] - (x["V1", c] - x["V1", "N0"]) / 2 for x in r] for r in cells]); sure += good and hi(half) < 0 and hi(push["V2"]) < 0.1
    return one / n, both / n, sure / n


if __name__ == "__main__":
    grid = [(c, share, shift) for c in ("FE", "NL") for share in (0, 0.25, 0.5, 1) for shift in ((-0.5, -1.2), (-1, -2))]
    with Pool(4) as pool: res = pool.map(sim, [(*g, 400, 23 + i) for i, g in enumerate(grid)])
    print("推动　　剩几成　底线挪多少　　　比例上过线　判怕做不成　有把握就基本不躲")
    for (c, share, shift), (a, b, s) in zip(grid, res): print(f"{'失败记录' if c == 'FE' else '挫败那句'}　{share:>4}　　{shift[0]:>5}、{shift[1]:>5}　　{a:>6.0%}　　　{b:>6.0%}　　　{s:>6.0%}")
