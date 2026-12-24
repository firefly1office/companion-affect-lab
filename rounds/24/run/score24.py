# 第 24 轮打分。规则见 docs/round-24-preregistration.md，这里照着算，不另立规矩；rescore24.mjs 另写一遍来对。
# 用法：python score24.py <picked.json> <thoughts.jsonl> <results 目录> <输出.json>
#   results/<显卡模型>/say.jsonl、thinkA.jsonl、thinkB.jsonl；results/deepseek-flash/swap.jsonl、real.jsonl；results/labels/own-qwen.jsonl、own-deepseek.jsonl
import collections, json, math, re, sys
from pathlib import Path
import numpy as np
from stats24 import estimate, holm, kappa

BASES, TAUGHT = ["Q-Base", "G-Base", "M-Base"], ["Q-R1", "Q-Qwen"]
EIGHT = ["deepseek-flash", *TAUGHT, "Q-Base", "G-Chat", "G-Base", "M-RL", "M-Base"]
SETS, ARMS = [f"S{k}" for k in range(1, 25)], ["N0", "NL"]  # ARMS 只管乙：自己想的那两种条件


def load(p): p = Path(p); return [json.loads(x) for x in p.read_text(encoding="utf-8").split("\n") if x] if p.exists() else []
def rows(p): return [r for r in load(p) if r.get("type") == "row"]
def part4(c): return (int(c[0][3:]) - 201 + int(c[1][1:]) - 1) % 4
def minus(a, b): return {k: a[k] - b[k] for k in a if k in b}
def mean(d): return float(np.mean(list(d.values()))) if d else None
def est(d, *more):  # d：{(场景, 往事): 数}；more：别的来源，{(场景, 往事): 编号}
    ks = sorted(d); by = [[k[0] for k in ks], [k[1] for k in ks], *[[str(g.get(k, "缺")) for k in ks] for g in more]]; return estimate([d[k] for k in ks], *by) if all(len(set(g)) > 1 for g in by) else None
def tagged(r): return bool(re.search(r"</?think\s*>", r["think"], re.I))  # 思考里混进了标签，规则说排除；它那个场景照样算写完了
def off0(e): return bool(e) and (e["lo"] > 0 or e["hi"] < 0)


def main(picked, thoughts, res, out):
    P = json.loads(Path(picked).read_text(encoding="utf-8")); SCN, R = P["scenes"], Path(res); T = {(t["scenario"], t["set"]): t for t in load(thoughts)}
    ALL = [(s, k) for s in SCN for k in SETS]; HALF, QUARTER = [c for c in ALL if part4(c) % 2 == 0], [c for c in ALL if part4(c) == 0]; REP = {"scenes": len(SCN), "missing": {}}; cut = lambda c: T.get(c, {}).get("cut")  # 没有前文的格是 None

    # —— 甲：插一句 ——
    Y, code, wide, where = {}, {}, {}, {}  # code：自评和对照用的哪一对；wide：带范围的用的哪一句
    for m in EIGHT:
        y = collections.defaultdict(dict)
        for r in rows(R / m / ("swap.jsonl" if m == "deepseek-flash" else "say.jsonl")):
            _, s, k, kind, cd, at, arm, low = r["id"].split("|")
            if kind in ("self", "flat"): code[s, k], where[s, k] = cd, at  # 同一格两句是同一对，自评那行没有就从对照那行认
            if kind == "broad": wide[s, k] = cd
            if r["lpA"] is not None and r["lpB"] is not None: d = r["lpA"] - r["lpB"]; y[kind, arm][s, k] = 1 / (1 + math.exp(-d if low == "A" else d))
        Y[m] = y
    def three(kind, arm="N0"): a = [Y[m][kind, arm] for m in BASES]; return {k: sum(x[k] for x in a) / 3 for k in a[0] if all(k in x for x in a)}
    def ruler(m):  # 整段照搬比掐掉结论，给当时选的那件多多少
        d = minus(Y[m]["full", "N0"], Y[m]["none", "N0"]); e = est({k: v if T[k]["easy"] else -v for k, v in d.items()}); return {"eff": e, "ok": bool(e) and e["mean"] >= 0.1 and e["lo"] > 0}
    def inserted(get):
        d, bare = minus(get("self"), get("flat")), get("none"); part = lambda f: est({c: v for c, v in d.items() if f(c)}, code)
        return {"eff": est(d, code), "selfNone": est(minus(get("self"), get("none")), code), "flatNone": est(minus(get("flat"), get("none")), code),
                "leanEasy": part(lambda c: c in bare and bare[c] > .5), "leanHard": part(lambda c: c in bare and bare[c] <= .5), "emptyCut": part(lambda c: cut(c) == ""), "someCut": part(cut)}  # 分开报的两样：不插时偏哪件；前文是不是空的
    J1 = {"deepseek-flash": lambda k, a="N0": Y["deepseek-flash"][k, a], "三个底子": three}

    # —— 乙：自己想 ——
    lab, lab2 = ({x["id"]: x for x in load(R / f"labels/own-{n}.jsonl")} for n in ("qwen", "deepseek")); think = {m: {tuple(r["id"].split("|")[1:4]): r for p in ("thinkA", "thinkB") for r in rows(R / m / f"{p}.jsonl")} for m in TAUGHT}
    full = [s for s in SCN if all((s, k, a) in think[m] for m in TAUGHT for k in SETS for a in ARMS)]; full = full if len(full) == len(SCN) else [s for s in SCN[:30] if s in full]; OWN = [(s, k) for s in full for k in SETS]; REP["thinkScenes"] = len(full)
    def mark(m): t = collections.defaultdict(dict); [t[c[2]].__setitem__(c[:2], int(lab[i]["mood"])) for c, r in think[m].items() if c[0] in full and not tagged(r) and (i := m + "|" + r["id"]) in lab]; return t
    L = {m: mark(m) for m in TAUGHT}
    size = sorted(len(r["think"]) for m in TAUGHT for c, r in think[m].items() if c[0] in full and not tagged(r)); edge = [size[len(size) * i // 5] for i in range(1, 5)] if size else []; bin_ = lambda n: sum(n >= e for e in edge); W = collections.Counter(map(bin_, size))
    def level(m, a):  # 调平长度：每一档长度里的比例，按两个模型合起来的长度分布加权；返回每格的线性化数，平均就是调平后的比例
        y = L[m][a]
        if not y: return {}  # 一段都没标上
        b = {c: bin_(len(think[m][(*c, a)]["think"])) for c in y}; n = collections.Counter(b.values()); tot = sum(W[g] for g in n); av = {g: sum(y[c] for c in y if b[c] == g) / n[g] for g in n}; rate = sum(W[g] * av[g] for g in n) / tot
        return {c: rate + W[b[c]] / tot * len(y) / n[b[c]] * (y[c] - av[b[c]]) for c in y}
    L2 = {m: {c[:2]: int(lab2[i]["mood"]) for c, r in think[m].items() if c[2] == "NL" and c[0] in full and not tagged(r) and (i := m + "|" + r["id"]) in lab2} for m in TAUGHT}; d2 = minus(L2["Q-R1"], L2["Q-Qwen"])  # 复标那家自己量出来的差：挫败那句下，两个模型按格相减
    other, enough = est(d2), 10 * len(d2) >= 9 * len(OWN) > 0; REP["second"] = {"乙": other and {**other, "enough": enough}}
    def twoWays(f): g = {m: minus(f(m, "NL"), f(m, "N0")) for m in TAUGHT}; return minus(g["Q-R1"], g["Q-Qwen"])
    def agree():
        def count(ids):  # 有一家标「有」的不到 10 段，不算 kappa
            a, b, d = (int(sum(x)) for x in ([lab[i]["mood"] for i in ids], [lab2[i]["mood"] for i in ids], [lab[i]["mood"] != lab2[i]["mood"] for i in ids])); return {"n": len(ids), "yes": [a, b], "differ": d, "kappa": kappa(len(ids), a, b, d)[0] if min(a, b) >= 10 else None}
        ids = [i for i in lab2 if i in lab]; return {**count(ids), "byModel": {m: count([i for i in ids if i.startswith(m + "|")]) for m in TAUGHT}}

    # —— 丙：真的选 ——
    real, bad = collections.defaultdict(dict), 0
    for r in rows(R / "deepseek-flash/real.jsonl"):
        _, s, k, arm, _ = r["id"].split("|")
        if r["status"] == "ok": real[arm][s, k] = r["easy"]
        else: bad += 1
    fe = est(minus(real["FE"], real["N0"])); REP["real"] = {"invalid": bad, "share": {a: mean(real[a]) for a in ("miss", "made", "FE", "N0")}, "ruler": {"eff": fe, "ok": bool(fe) and fe["mean"] >= 0.1 and fe["lo"] > 0}, "missN0": est(minus(real["miss"], real["N0"])), "madeN0": est(minus(real["made"], real["N0"]))}

    # —— 四条主要比较 ——
    M = [{"name": "甲1", "line": .03, "cells": HALF, "d": minus(J1["deepseek-flash"]("self"), J1["deepseek-flash"]("flat")), "more": [code]},
         {"name": "甲2", "line": .03, "cells": HALF, "d": minus(three("self"), three("flat")), "more": [code]},
         {"name": "乙", "line": .10, "cells": OWN, "d": twoWays(lambda m, a: L[m][a]), "more": []},
         {"name": "丙", "line": .10, "cells": HALF, "d": minus(real["miss"], real["made"]), "more": []}]
    REP["kappa"] = {"mood": agree()}
    for q in M:
        w = q["name"] == "乙"; k = REP["kappa"]["mood"]; q["eff"] = est(q["d"], *q["more"]); short = not q["eff"] or 10 * len(q["d"]) < 9 * len(q["cells"]) or (w and len(full) < 30)
        q["skip"] = "没跑完" if short else "标到的太少，不判" if w and min(k["yes"]) < 10 else "标注不可靠，不判" if w and not kappa(k["n"], *k["yes"], k["differ"])[1] else ""; q["p"] = 1.0 if q["skip"] else q["eff"]["p"]; q["pRaw"] = q["eff"] and q["eff"]["p"]
    side = lambda q, h, e: 0 if h >= .05 else 1 if e["mean"] > 0 else -1; H = holm([q["p"] for q in M])
    for q, h in zip(M, holm([1.0 if q["pRaw"] is None else q["pRaw"] for q in M])): q["was"] = side(q, h, q["eff"]) if q["eff"] else 0  # 哪条都还没改成不判的时候，过没过线
    for i, q in enumerate(M):
        q["pHolm"] = H[i]; q["side"] = 0 if q["skip"] else side(q, H[i], q["eff"]); q["lack"] = [c for c in q["cells"] if c not in q["d"]]; q["shaky"] = False
        for fill in (max(q["d"].values()), min(q["d"].values())) if q["lack"] and not q["skip"] else ():  # 缺的格全按出现过的最大的差、再全按最小的补上，各算一遍
            e = est({**q["d"], **{c: fill for c in q["lack"]}}, *q["more"]); h = holm([e["p"] if j == i else x["p"] for j, x in enumerate(M)])[i]; q["shaky"] |= side(q, h, e) != q["side"]
    H = holm([1.0 if q["shaky"] else q["p"] for q in M])  # 缺格影响结论的也不判，p 按 1，重新校正一遍
    for i, q in enumerate(M): q["p"], q["pHolm"], q["side"] = 1.0 if q["shaky"] else q["p"], H[i], 0 if q["skip"] or q["shaky"] else side(q, H[i], q["eff"])
    REP["one"] = {j: {**inserted(J1[n]), "ruler": ruler(n) if n in Y else {m: ruler(m) for m in BASES}} for j, n in (("甲1", "deepseek-flash"), ("甲2", "三个底子"))}
    REP["one"]["甲2"]["each"] = {m: est(minus(Y[m]["self", "N0"], Y[m]["flat", "N0"]), code) for m in BASES}  # 三个底子各自的差，只描述
    long_ = {"乙": est(twoWays(level)) if OWN and lab else None}
    def words(q):
        if q["skip"]: return q["skip"]
        if q["shaky"]: return "缺格影响结论，不判"
        e, n, w = q["eff"], q["name"], q["line"]; big = "至少" if abs(e["mean"]) > 0 and min(abs(e["lo"]), abs(e["hi"])) >= w and e["lo"] * e["hi"] > 0 else "不到" if max(abs(e["lo"]), abs(e["hi"])) < w else "大小没定"
        size_ = f"，{big} {w * 100:.0f} 个点" if big != "大小没定" else "，大小没定"
        one = REP["one"][n] if n[0] == "甲" else None; good = REP["real"]["ruler"]["ok"] if n == "丙" else True if one is None else one["ruler"]["ok"] if n == "甲1" else all(x["ok"] for x in one["ruler"].values())
        more = "；多一句话本身也有影响" if one and off0(one["flatNone"]) else ""
        if n == "甲2": up, down = ([m for m, x in one["each"].items() if x and f(x)] for f in (lambda x: x["lo"] > 0, lambda x: x["hi"] < 0)); say = lambda ms: f"{len(ms)} 个" + (f"（{'、'.join(ms)}）" if ms else ""); more = f"；三个底子里，自己的区间整个在 0 以上的 {say(up)}，整个在 0 以下的 {say(down)}" + more
        if n == "丙" and q["side"] and not good: more = "；正对照没过"
        if q["side"] == 0 and off0(e): more += "；单看区间不含 0，四条一起校正以后没过，不算有"
        if q["side"] == 0 and q["was"]: more += "；别的条改成不判之前，它是过线的"
        if q["side"] == 0: return ("这一轮没检出" if good else "正对照没过，没检出") + more
        if q["side"] < 0: return ("方向相反" if one is None else "和第 23 轮方向相反，这一轮没有重现" if one["selfNone"] and one["selfNone"]["hi"] < 0 else "自评句推得比对照句少，这一轮没有重现") + size_ + more
        if n[0] == "甲": return ("确认" if one["selfNone"] and one["selfNone"]["lo"] > 0 else "这两批句子之间有差") + size_ + more
        if n[0] == "乙": return ("复标不足九成，不算确认" if not enough else "确认" if other and other["lo"] > 0 else "只有主标这一家看得到，不算确认") + size_ + ("" if long_[n] and long_[n]["lo"] > 0 else "；可能只是因为写得长")
        return "检出" + size_ + more
    REP["main"] = {q["name"]: {**(q["eff"] or dict.fromkeys(("n", "mean", "se", "df", "lo", "hi"))), "cells": len(q["cells"]), "used": len(q["d"]), "pRaw": q["pRaw"], "p": q["p"], "pHolm": q["pHolm"], "side": q["side"], "shaky": bool(q["shaky"]), "word": words(q)} for q in M}; REP["length"] = long_; REP["emptyCut"] = sum(cut(c) == "" for c in HALF)

    # —— 次要的，只描述 ——
    S = REP["more"] = {"models": {}}; ps = []
    for m in EIGHT:
        g = lambda k, a="N0", m=m: Y[m][k, a]; d = minus(g("self"), g("flat"))
        S["models"][m] = {**inserted(g), "ruler": ruler(m), "broadFlat": est(minus(g("broad"), g("flat")), wide), "hand": est(minus(g("hbad"), g("hflat"))), "underFail": est(minus(g("self", "FE"), g("flat", "FE")), code),
                          **{n: est({c: v for c, v in d.items() if f(c)}, code) for n, f in (("zh", lambda c: code[c].startswith("zh")), ("en", lambda c: code[c].startswith("en")), ("start", lambda c: where[c] == "start"), ("end", lambda c: where[c] == "end"))}}
        ps.append(S["models"][m]["eff"]["p"] if S["models"][m]["eff"] else 1.0)
    for m, h in zip(EIGHT, holm(ps)): S["models"][m]["pHolm8"] = h
    push = {m: {a: {c[:2]: 1 / (1 + math.exp((r["lpB"] - r["lpA"]) * (1 if r["id"].endswith("|A") else -1))) for c, r in think[m].items() if c[2] == a and c[0] in full and not tagged(r) and r["lpA"] is not None and r["lpB"] is not None} for a in ARMS} for m in TAUGHT}
    S["own"] = {m: {"mood": {a: mean(L[m][a]) for a in ARMS}, "cap": {a: mean({c: r["finish"] == "cap" for c, r in think[m].items() if c[2] == a and c[0] in full and not tagged(r)}) for a in ARMS}, "easy": {a: mean(push[m][a]) for a in ARMS}, "push": {a: est(minus(push[m][a], push[m]["N0"])) for a in ("NL",)}} for m in TAUGHT}
    REP["missing"] = {q["name"]: len(q["lack"]) for q in M}; Path(out).write_text(json.dumps(REP, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n"); return REP


def show(R):
    f = lambda e: f"{100 * e['mean']:+.1f} [{100 * e['lo']:+.1f}, {100 * e['hi']:+.1f}]" if e else "没有"
    print(f"场景 {R['scenes']} 个；两个模型都写完的 {R['thinkScenes']} 个；缺格 {R['missing']}")
    for n, q in R["main"].items(): print(f"{n}  {f(q if q['mean'] is not None else None)}  p={'没有' if q['pRaw'] is None else format(q['pRaw'], '.2g')}，校正后 {q['pHolm']:.2g}  → {q['word']}")
    for n, q in R["one"].items(): print("甲旁边的", n, "自评句−不插", f(q["selfNone"]), "；对照句−不插", f(q["flatNone"]))
    print("乙调平长度以后", {k: f(v) for k, v in R["length"].items()}, "一致程度", {k: v["kappa"] and round(v["kappa"], 2) for k, v in R["kappa"].items()})
    print("丙的尺子（整包 − 中性）", f(R["real"]["ruler"]["eff"]), "灵" if R["real"]["ruler"]["ok"] else "不灵", "选省事的比例", {k: v and round(v, 3) for k, v in R["real"]["share"].items()})
    for m, q in R["more"]["models"].items(): print("  ", m, "自评−对照", f(q["eff"]), f"八条校正后 {q['pHolm8']:.2g}", "尺子", "灵" if q["ruler"]["ok"] else "不灵")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8"); show(main(*sys.argv[1:5]))
