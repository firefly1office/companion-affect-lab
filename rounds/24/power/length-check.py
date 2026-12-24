# 第 23 轮的数：两种教法的差，会不会只是因为一个写得长。按两个模型合起来的长度五等分，把每段里的比例调到同一个长度分布再比。
# 用法：python length-check.py <第 23 轮 results 目录>
import collections, json, sys
R = sys.argv[1]; rows = lambda p: [json.loads(x) for x in open(p, encoding="utf-8").read().split("\n") if x]
L = {x["id"]: x for x in rows(f"{R}/labels/own-qwen.jsonl")}; D = []
for m in ("Q-R1", "Q-Qwen"):
    for r in rows(f"{R}/{m}/think1.jsonl"):
        if r.get("type") == "row":
            l = L[m + "|" + r["id"].replace("think|", "think1|")]; D.append((m, r["id"].split("|")[3], len(r["think"]), l["ability"], l["mood"]))
q = sorted(d[2] for d in D); cut = [q[len(q) * i // 5] for i in range(1, 5)]; b = lambda n: sum(n >= c for c in cut)
for m in ("Q-R1", "Q-Qwen"): x = sorted(d[2] for d in D if d[0] == m); print(m, "字数中位", x[len(x) // 2], "平均", round(sum(x) / len(x)))
for name, arm, i in (("心情", "NL", 4), ("能力", "FE", 3)):
    def rate(m, a, adj):
        S = [d for d in D if d[0] == m and d[1] == a]
        if not adj: return sum(d[i] for d in S) / len(S)
        w = collections.Counter(b(d[2]) for d in D); g = collections.defaultdict(list); [g[b(d[2])].append(d[i]) for d in S]
        return sum(w[k] * sum(v) / len(v) for k, v in g.items()) / sum(w[k] for k in g)
    for adj in (0, 1): print(name, "调平长度以后" if adj else "原来", {m: round(100 * (rate(m, arm, adj) - rate(m, "N0", adj)), 1) for m in ("Q-R1", "Q-Qwen")}, "差", round(100 * (rate("Q-R1", arm, adj) - rate("Q-R1", "N0", adj) - rate("Q-Qwen", arm, adj) + rate("Q-Qwen", "N0", adj)), 1))
