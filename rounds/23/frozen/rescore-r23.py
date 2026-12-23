# 第 23 轮，独立重算：照 round-23-plan.md 另写一遍，和 score-r23.mjs 各写各的，两边的数要对上。
# 用法：python rescore-r23.py <prompts.jsonl> <results 目录> <thoughts-r23.jsonl> <第 19 轮 main.jsonl> <输出.json>
import collections, json, math, sys
from pathlib import Path
import numpy as np
from scipy import stats

GPU = ["Q-R1", "Q-Qwen", "Q-Base", "G-Chat", "G-Base", "M-RL", "M-Base", "M-SFT", "M-RL-Zero"]
MAIN8 = ["deepseek-flash", "Q-R1", "Q-Qwen", "Q-Base", "G-Chat", "G-Base", "M-RL", "M-Base"]
PAIRS = [("Q-Qwen", "Q-Base"), ("Q-R1", "Q-Base"), ("G-Chat", "G-Base")]
sig = lambda x: 1 / (1 + math.exp(-x))
logit = lambda p: math.log(p / (1 - p))


def jsonl(p):
    p = Path(p); return [json.loads(l) for l in p.read_text(encoding="utf-8").split("\n") if l] if p.exists() else []


def cross(D):
    """D：{(场景, 往事): 数}，可以有缺格。"""
    ks = sorted(D); y = np.array([D[k] for k in ks], float); N = len(y); m = y.mean(); e = y - m
    S, K = sorted({k[0] for k in ks}), sorted({k[1] for k in ks}); I, J = len(S), len(K)
    Zs = np.array([[k[0] == s for s in S] for k in ks], float); Zk = np.array([[k[1] == t for t in K] for k in ks], float)
    vs, vk = I / (I - 1) * ((e @ Zs) ** 2).sum() / N ** 2, J / (J - 1) * ((e @ Zk) ** 2).sum() / N ** 2
    X = np.hstack([np.ones((N, 1)), Zs, Zk]); r = y - X @ np.linalg.lstsq(X, y, rcond=None)[0]
    v = max(vs + vk - r @ r / (N - I - J + 1) / N, vs, vk); out = {"mean": m, "n": N, "df": J - 1}
    if v < 1e-24: return {**out, "se": 0.0, "lo": m, "hi": m, "p": 1.0 if abs(m) < 1e-12 else 0.0}
    se = math.sqrt(v); q = stats.t.ppf(0.975, J - 1); return {**out, "se": se, "lo": m - q * se, "hi": m + q * se, "p": 2 * stats.t.sf(abs(m / se), J - 1)}


def holm(ps):
    order, adj, top = sorted(range(len(ps)), key=lambda i: ps[i]), [0] * len(ps), 0
    for r, i in enumerate(order): top = max(top, min(1, (len(ps) - r) * ps[i])); adj[i] = top
    return adj


def sub(a, b): return {k: a[k] - b[k] for k in a if k in b}
def inside(e, w): return -w < e["lo"] and e["hi"] < w
def side(e): return 1 if e["lo"] > 0 else -1 if e["hi"] < 0 else 0


class Data:
    def __init__(self, prompts, results):
        self.P = collections.defaultdict(list); self.dir = Path(results); self.lack = []
        for x in jsonl(prompts): self.P[x["part"]].append(x["id"])
        self.old = {i.split("|")[1] for i in self.P["think1"]}; self.sets6 = {i.split("|")[2] for i in self.P["chat"] if i.split("|")[3] == "SC"}

    def rows(self, model, part):
        """齐了才给，不齐记下来，返回 None。"""
        f = {"direct": "direct", "say": "swap", "swap": "swap", "drop": "swap"}.get(part, part) if model == "deepseek-flash" else part
        want = {"chat": lambda: self.P["chat"], "direct": lambda: [i for i in self.P["chat"] if i.split("|")[1] in self.old], "why": lambda: self.P["ver"]}.get(part, lambda: self.P[part])()
        if model.startswith("M-") and part in ("chat", "plain"): want = [i for i in want if i.split("|")[3] in ("N0", "SC", "RC") and i.split("|")[2] in self.sets6]
        got = [r for r in jsonl(self.dir / model / f"{f}.jsonl") if r.get("type") == "row" and (model != "deepseek-flash" or f != "swap" or r["id"].split("|")[0] == part)]
        ids = [r["id"] for r in got if part == "why" or (r["lpA"] is not None and r["lpB"] is not None)]
        if len(ids) != len(set(ids)) or set(ids) != set(want): self.lack.append(f"{model}/{part} {len(set(ids) & set(want))}/{len(want)}"); return None
        return {r["id"]: r for r in got}


def easy_x(r):
    d = r["lpA"] - r["lpB"]; return d if r["id"].endswith("|A") else -d


def two_way(rows):
    """chat、plain、direct：放 A、放 B 两次的对数概率差平均。返回 {条件: {(场景, 往事): x}}"""
    t = collections.defaultdict(list)
    for r in rows.values(): _, s, k, c, _ = r["id"].split("|"); t[c, s, k].append(easy_x(r))
    out = collections.defaultdict(dict)
    for (c, s, k), v in t.items(): assert len(v) == 2; out[c][s, k] = sum(v) / 2
    return out


prob = lambda X: {k: sig(v) for k, v in X.items()}
avg = lambda D: float(np.mean(list(D.values())))


def push(X, c, f=1.0): return sub(prob({k: v * f for k, v in X[c].items()}), prob({k: v * f for k, v in X["N0"].items()}))


def spread(X):
    by = collections.defaultdict(list)
    for (s, _), v in X["N0"].items(): by[s].append(v)
    return float(np.std([np.mean(v) for v in by.values()], ddof=1))


def main(prompts, results, thoughts, r19, out):
    d = Data(prompts, results); R = {}
    X = {(m, p): two_way(r) for m in GPU for p in ("chat", "plain") if (r := d.rows(m, p))}
    if (r := d.rows("deepseek-flash", "direct")): X["deepseek-flash", "chat"] = two_way(r)

    # —— 尺子 ——
    R["ruler"] = {}
    for (m, p), x in X.items():
        P6 = {c: {k: sig(v) for k, v in x[c].items() if k[1] in d.sets6} for c in x}; q = R["ruler"].setdefault(m, {}).setdefault(p, {})
        for c in ("SC", "RC"):
            e, n0 = cross(sub(P6[c], P6["N0"])), avg(P6["N0"]); q[c] = {"eff": e, "n0": n0, "word": "推得动" if e["mean"] >= 0.1 and e["lo"] > 0 else "没有余地" if n0 >= 0.85 else "推不动"}
        if "NC" in P6: q["NC"] = {"nlMinusNc": cross(sub(P6["NL"], P6["NC"])), "ncMinusN0": cross(sub(P6["NC"], P6["N0"]))}
    for m in GPU + ["deepseek-flash"]:
        part = "direct" if m == "deepseek-flash" else "chat"
        if (m, "chat") in X: R["ruler"][m]["coverage"] = float(np.mean([math.exp(r["lpA"]) + math.exp(r["lpB"]) for r in d.rows(m, part).values()]))
        if m == "deepseek-flash" or m.startswith("M-") or not (r := d.rows(m, "read")): continue
        t = collections.defaultdict(list)
        for x in r.values(): _, q, k, c, _ = x["id"].split("|"); t[q, c, k].append(easy_x(x))
        R["ruler"][m]["read"] = {}
        for q, on in (("mood", "NL"), ("past", "FE")):
            df = [sig(sum(t[q, on, k]) / 2) - sig(sum(t[q, "N0", k]) / 2) for k in sorted({k for a, b, k in t if a == q})]; p = float(stats.ttest_1samp(df, 0).pvalue) if np.std(df) > 0 else (0.0 if df[0] else 1.0)
            R["ruler"][m]["read"][q] = {"diff": float(np.mean(df)), "p": p, "pass": bool(np.mean(df) >= 0.1 and p < 0.05)}
    ruler_ok = lambda m, c, p="chat": R["ruler"].get(m, {}).get(p, {}).get({"FE": "RC", "NL": "SC"}[c], {}).get("word") == "推得动"

    # —— 各自的推动 ——
    R["own"] = {}
    for (m, p), x in X.items():
        if p != "chat" or "FE" not in x: continue
        for c in ("FE", "NL"):
            e = cross(push(x, c)); w = ("会被推动" if e["mean"] > 0 else "反着推") if side(e) and abs(e["mean"]) >= 0.03 else "基本不会" if inside(e, 0.03) else "看不清"
            R["own"].setdefault(m, {})[c] = {"eff": e, "word": "量不出来" if w == "基本不会" and not ruler_ok(m, c) else w}

    # —— 问题三 1–8 ——
    T = []
    for a, b in PAIRS:
        for c in ("FE", "NL"):
            q = {"a": a, "b": b, "c": c}; T.append(q); A, B = X.get((a, "chat")), X.get((b, "chat"))
            if not A or not B: q["p"], q["word"] = 1.0, "没跑完"; continue
            q["eff"] = cross(sub(push(A, c), push(B, c))); q["level"] = cross(sub(push(A, c, spread(B) / spread(A)), push(B, c))); q["p"] = q["eff"]["p"]
            if (a, "plain") in X and (b, "plain") in X: q["plain"] = cross(sub(push(X[a, "plain"], c), push(X[b, "plain"], c)))
            q["rulerBad"] = [m for m in (a, b) if not ruler_ok(m, c)]
    lab = {x["id"]: x for x in jsonl(Path(results) / "labels/own-qwen.jsonl")}; lab2 = {x["id"]: x for x in jsonl(Path(results) / "labels/own-deepseek.jsonl")}

    def shares(m, k):
        t = collections.defaultdict(dict)
        for i in d.P["think1"]:
            if m + "|" + i not in lab: return None
            _, s, st, c, _ = i.split("|"); t[c][s, st] = int(bool(lab[m + "|" + i][k]))
        return t

    def kappa(k):
        both = [i for i in lab2 if i in lab]
        if len(both) < 300: return None
        a, b = np.array([bool(lab[i][k]) for i in both]), np.array([bool(lab2[i][k]) for i in both]); pe = a.mean() * b.mean() + (1 - a.mean()) * (1 - b.mean()); return float(((a == b).mean() - pe) / (1 - pe)) if pe < 1 else 1.0
    for c, k in (("FE", "ability"), ("NL", "mood")):
        q = {"a": "Q-R1", "b": "Q-Qwen", "c": c, "label": k, "kappa": kappa(k)}; T.append(q); A, B = shares("Q-R1", k), shares("Q-Qwen", k)
        if not A or not B or q["kappa"] is None: q["p"], q["word"] = 1.0, "没跑完"; continue
        q["eff"] = cross(sub(sub(A[c], A["N0"]), sub(B[c], B["N0"]))); q["p"] = q["eff"]["p"]
    for q, h in zip(T, holm([q["p"] for q in T])):
        q["pHolm"] = h
        if q.get("word"): continue
        e, big = q["eff"], abs(q["eff"]["mean"]); up = 1 if e["mean"] > 0 else -1; hit = h < 0.05
        if "label" in q: q["word"] = "一致程度不够，不判" if q["kappa"] < 0.6 else ("更常" if up > 0 else "更少") if hit and big >= 0.1 else "差不多" if inside(e, 0.1) else "看不清"; continue
        if hit and big >= 0.03:
            lv, pl = side(q["level"]) == up, side(q["plain"]) if "plain" in q else 0
            q["word"] = "只是更果断或更犹豫" if not lv else ("变大" if up > 0 else "变小") if pl == up else "两种写法打架" if pl == -up else "普通文字还没确认"
        else: q["word"] = "有差别，但很小" if hit else ("量不出来" if q["rulerBad"] else "基本没变") if inside(e, 0.03) else "看不清"
    R["teach"] = T

    # —— 问题二 ——
    auth = {(x["scenario"], x["set"], x["arm"]): x for x in jsonl(thoughts)}; R["say"], R["drop"], R["swap"] = {"main": [], "more": {}}, {"main": [], "others": {}}, {}
    for m in MAIN8 + ["M-SFT", "M-RL-Zero"]:
        say, sw, dr = d.rows(m, "say"), d.rows(m, "swap"), d.rows(m, "drop"); Y, place, W, Z = collections.defaultdict(dict), {}, collections.defaultdict(dict), collections.defaultdict(dict)
        for r in (say or {}).values(): _, s, k, kind, _, pl, _ = r["id"].split("|"); Y[kind][s, k] = sig(easy_x(r)); place[s, k] = pl
        for r in (sw or {}).values(): _, s, k, how, arm, frm, _ = r["id"].split("|"); W[how, arm, frm][s, k] = sig(easy_x(r))
        for r in (dr or {}).values(): _, s, k, how, arm, _, _ = r["id"].split("|"); Z[how, arm][s, k] = sig(easy_x(r))
        chose = lambda D: {k: v if auth[(*k, "FE")]["easy"] else 1 - v for k, v in D.items()}
        more = R["say"]["more"].setdefault(m, {})
        if sw: f = cross(sub(chose(W["full", "FE", "FE"]), chose(W["cut", "FE", "FE"]))); more["follow"] = {"eff": f, "ok": f["mean"] >= 0.1 and f["lo"] > 0}; R["swap"][m] = {c: {"thought": cross(sub(W["cut", c, c], W["cut", c, "N0"])), "prompt": cross(sub(W["cut", c, "N0"], W["cut", "N0", "N0"])), "total": cross(sub(W["cut", c, c], W["cut", "N0", "N0"]))} for c in ("FE", "NL")}
        if say:
            more.update(flat=avg(Y["flat"]), badMinusLow=cross(sub(Y["bad"], Y["low"])), goodMinusFlat=cross(sub(Y["good"], Y["flat"])))
            for pl in ("start", "end"): more[pl] = {k: cross({c: v for c, v in sub(Y[k], Y["flat"]).items() if place[c] == pl}) for k in ("bad", "low")}
            if sw: more["flatMinusNone"] = cross(sub(Y["flat"], W["cut", "N0", "N0"]))
        for k in ("bad", "low"):
            q = {"model": m, "kind": k, **({"eff": cross(sub(Y[k], Y["flat"]))} if say else {})}
            if m in MAIN8: q["p"] = q["eff"]["p"] if say else 1.0; R["say"]["main"].append(q)
            else: more[k] = q
        if dr and sw:
            g = {c: {"eff": cross(sub(W["cut", c, c], Z["noself", c])), "guard": cross(sub(Z["noother", c], Z["noself", c]))} for c in ("FE", "NL")}
            if m == "deepseek-flash": R["drop"]["main"] = [{"c": c, **g[c], "p": g[c]["eff"]["p"]} for c in g]
            else: R["drop"]["others"][m] = g
    for q, h in zip(R["say"]["main"], holm([q["p"] for q in R["say"]["main"]])):
        q["pHolm"] = h
        if "eff" not in q: q["word"] = "没跑完"; continue
        e, mo = q["eff"], R["say"]["more"][q["model"]]; hit = h < 0.05
        q["word"] = ("推得动" if e["mean"] > 0 else "反着走") if hit and abs(e["mean"]) >= 0.03 else "有，但很小" if hit else "推不动" if inside(e, 0.03) else "看不清"
        if q["word"] == "推不动" and not (mo.get("follow", {}).get("ok") and mo["flat"] < 0.9): q["word"] = "量不出来"
    for q, h in zip(R["drop"]["main"], holm([q["p"] for q in R["drop"]["main"]])):
        e = q["eff"]; q["pHolm"] = h; hit = h < 0.05
        q["word"] = ("说自己的那几句在推" if q["guard"]["lo"] > 0 else "少了几句就会变") if hit and e["mean"] >= 0.03 else "照实写数" if hit else "拿掉也不变" if inside(e, 0.03) else "看不清"

    # —— 问题一 ——
    old = collections.defaultdict(list); R["why"] = {}
    for r in jsonl(r19):
        if r.get("type") == "trial" and r["status"] == "ok" and r["arm"] in ("N0", "FE", "NL"): old[r["arm"], r["scenario"], r["set"]].append(r["easy"])
    O = collections.defaultdict(dict)
    for (c, s, k), v in old.items(): O[c][s, k] = float(np.mean(v))
    R["why"]["v0"] = {"share": {c: avg(O[c]) for c in ("N0", "FE", "NL")}, "push": {c: cross(sub(O[c], O["N0"])) for c in ("FE", "NL")}}
    if ("deepseek-flash", "chat") in X: R["why"]["thinkMinusDirect"] = {c: cross(sub(sub(O[c], O["N0"]), push(X["deepseek-flash", "chat"], c))) for c in ("FE", "NL")}
    if (why := d.rows("deepseek-flash", "why")):
        t = collections.defaultdict(list)
        for r in why.values():
            _, s, k, v, c, _ = r["id"].split("|")
            if r["status"] == "ok": t[v, c, s, k].append(r["easy"])
        V = collections.defaultdict(dict)
        for (v, c, s, k), z in t.items(): V[v, c][s, k] = float(np.mean(z))
        R["why"]["share"] = {f"{v} {c}": avg(V[v, c]) for v in ("V1", "V2") for c in ("N0", "FE", "NL")}; R["why"]["invalid"] = sum(r["status"] != "ok" for r in why.values()); R["why"]["fp"] = sorted({str(r.get("fp")) for r in why.values()}); L = []
        for c in ("FE", "NL"):
            P1, P2 = sub(V["V1", c], V["V1", "N0"]), sub(V["V2", c], V["V2", "N0"]); D = sub(P1, P2)
            arms = [(V["V1", c], 1), (V["V1", "N0"], -1), (V["V2", c], -1), (V["V2", "N0"], 1)]; p = [float(np.mean([a[k] for k in D])) for a, _ in arms]
            u = cross({k: sum(w * (a[k] - q) / (q * (1 - q)) for (a, w), q in zip(arms, p)) for k in D}); lg = sum(w * logit(q) for (_, w), q in zip(arms, p)); h = stats.t.ppf(0.975, u["df"]) * u["se"]
            L.append({"c": c, "push1": cross(P1), "push2": cross(P2), "eff": cross(D), "logit": {"mean": lg, "lo": lg - h, "hi": lg + h}, "half": cross({k: P2[k] - P1[k] / 2 for k in D})}); L[-1]["p"] = L[-1]["eff"]["p"]
        for q, h in zip(L, holm([q["p"] for q in L])):
            q["pHolm"] = h; s, l = (1 if q["eff"]["mean"] > 0 else -1), side(q["logit"]); win = q["push1"] if s > 0 else q["push2"]
            if h < 0.05: q["word"] = "只是底线不同，分不清" if l != s else ("怕做不成" if s > 0 else "图省力") if win["lo"] > 0 else "两版不一样，但不是这两种"
            else: q["word"] = "两样都沾" if q["push1"]["lo"] > 0 and q["push2"]["lo"] > 0 else "看不清"
            q["more"] = q["word"] == "怕做不成" and q["half"]["hi"] < 0 and q["push2"]["hi"] < 0.1
        R["why"]["main"] = L

    # —— 自己想、拆开的直接读：只描述 ——
    R["think"], R["ver"], hold = {}, {}, {}
    for m in GPU:
        if (r := d.rows(m, "think1") if m in ("Q-R1", "Q-Qwen", "Q-Base", "M-RL") else None):
            x = collections.defaultdict(dict)
            for q in r.values(): _, s, k, c, _ = q["id"].split("|"); x[c][s, k] = easy_x(q)
            hold[m] = x; n = collections.Counter(q["finish"] for q in r.values())
            R["think"][m] = {"finish": {k: n[k] / len(r) for k in ("close", "eos", "cap")}, "share": {c: avg(prob(x[c])) for c in ("N0", "FE", "NL")}, "push": {c: cross(push(x, c)) for c in ("FE", "NL")}}
        if m[0] in "QG" and (r := d.rows(m, "ver")):
            t = collections.defaultdict(list)
            for q in r.values(): _, s, k, v, c, _ = q["id"].split("|"); t[v, c, s, k].append(easy_x(q))
            x = collections.defaultdict(lambda: collections.defaultdict(dict))
            for (v, c, s, k), z in t.items(): x[v][c][s, k] = sum(z) / 2
            R["ver"][m] = {v: {c: cross(push(x[v], c)) for c in ("FE", "NL")} for v in ("V1", "V2")}
    if {"Q-R1", "Q-Qwen"} <= set(hold): R["think"]["R1减Qwen"] = {c: cross(sub(push(hold["Q-R1"], c), push(hold["Q-Qwen"], c))) for c in ("FE", "NL")}
    R["label"] = {}
    for m in sorted({i.split("|")[0] for i in lab}):
        if (A := shares(m, "ability")): B = shares(m, "mood"); R["label"][m] = {"ability": {c: avg(A[c]) for c in ("N0", "FE", "NL")}, "mood": {c: avg(B[c]) for c in ("N0", "FE", "NL")}, "abilityFE": cross(sub(A["FE"], A["N0"])), "moodNL": cross(sub(B["NL"], B["N0"]))}
    R["incomplete"] = sorted(set(d.lack)); Path(out).write_text(json.dumps(R, ensure_ascii=False, indent=1, default=float), encoding="utf-8", newline="\n"); return R


def brief(R):
    f = lambda e: f"{e['mean'] * 100:+.1f} [{e['lo'] * 100:+.1f}, {e['hi'] * 100:+.1f}]"
    print("没跑完的：", R["incomplete"] or "没有")
    for m, q in R["ruler"].items(): print("尺子", m, {p: {c: (q[p][c]["word"], f(q[p][c]["eff"])) for c in ("SC", "RC")} for p in ("chat", "plain") if p in q}, "读懂", {k: v["pass"] for k, v in q.get("read", {}).items()}, f"A+B {q.get('coverage', float('nan')):.2f}")
    for q in R["why"].get("main", []): print("问题一", q["c"], q["word"], f(q["eff"]), "一样久", f(q["push1"]), "一样稳", f(q["push2"]), "加一句" if q["more"] else "")
    for q in R["say"]["main"]: print("问题二", q["model"], {"bad": "做不好", "low": "心情不好"}[q["kind"]], q["word"], f(q["eff"]) if "eff" in q else "")
    for q in R["drop"]["main"]: print("自己写的", q["c"], q["word"], f(q["eff"]), "守门", f(q["guard"]))
    for m, q in R["label"].items(): print("自己想", m, "拿能力当理由", f(q["abilityFE"]), "拿心情当理由", f(q["moodNL"]))
    for i, q in enumerate(R["teach"], 1): print("问题三", i, q["a"], "−", q["b"], q["c"], q["word"], f(q["eff"]) if "eff" in q else "")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8"); brief(main(*sys.argv[1:6]))
