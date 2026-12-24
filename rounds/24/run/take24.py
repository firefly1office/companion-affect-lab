# 第 24 轮：把显卡那边的存档收回来，核过才放进 results。存档只当数据读，不运行里面的东西。
# 用法：python take24.py <r24-save.zip> <包的目录（pack.py 做的，有 prompts.jsonl、expect.json、run_r24.py）> <results 目录> [--trial]
# 核什么：是不是这一包题、这一份脚本、正式的设定跑出来的（没换小模型、没跳过健全检查、没减条数）；题号不重不多；健全检查的数和第 23 轮差得不超过 0.05。
# 没跑完的也收，说清楚缺多少。先收过一份的，新的必须是旧的接着往下写的，不然停。--trial 只给彩排用，放过小假模型。
# 退出码：0 主要的部分都齐了；3 收了，可是主要的部分还没齐；1 有对不上的，一个文件都没放。
import collections, hashlib, json, math, re, sys, zipfile, zlib
from pathlib import Path
EXTRA = {("G-Chat", "say"), ("M-RL", "say")}  # 加量的，不影响四条主要比较
FORMAL = {"dtype": "bfloat16", "local": False, "skipSanity": False}; THINK = {"cap": 2048, "round": 256, "greedy": False, "temperature": 0.6, "top_p": 1.0, "top_k": 0}
sha = lambda b: hashlib.sha256(b).hexdigest(); ld = lambda b: [json.loads(x) for x in b.decode("utf-8").split("\n") if x]; whole = lambda b: b[:b.rfind(b"\n") + 1]


def check(m, p, raw, E, ids, script, trial):
    """返回 (毛病, 有几条, 想完的结局)。"""
    rs = ld(raw); h = rs[0] if rs else {}; bad = []
    want = {"type": "header", "model": m, "part": p, "planned": len(ids), "fingerprint": E["fingerprints"][m][p], "filesSha256": sha(json.dumps(E["files"].get(h.get("repo")), sort_keys=True).encode()), "scriptSha256": script, **({} if trial else {**FORMAL, **(THINK if p.startswith("think") else {})})}
    bad += [f"{k} 是 {h.get(k)!r}，应为 {v!r}" for k, v in want.items() if h.get(k) != v]
    rows = [r for r in rs if r.get("type") == "row"]; mine = [r["id"] for r in rows]
    if len(mine) != len(set(mine)): bad.append("有重复的题")
    if not set(mine) <= ids: bad.append("有不是这一包的题")
    if not all(isinstance(r.get(k), (int, float)) and math.isfinite(r[k]) for r in rows for k in ("lpA", "lpB")): bad.append("有的概率不是数")
    if p.startswith("think") and not all(isinstance(r.get("think"), str) and r.get("finish") in ("close", "eos", "cap") for r in rows): bad.append("有的没带思考原文")
    return bad, len(rows), dict(collections.Counter(r.get("finish") for r in rows)) if p.startswith("think") else {}


def main(z_path, pack, res, trial=False):
    pack, res = Path(pack), Path(res); E = json.loads((pack / "expect.json").read_text(encoding="utf-8")); script = sha((pack / "run_r24.py").read_bytes()); ids = collections.defaultdict(set)
    if sha((pack / "prompts.jsonl").read_bytes()) != E["promptsSha256"]: sys.exit("包的目录里，prompts.jsonl 和 expect.json 对不上，是不是给错了目录")
    for x in ld((pack / "prompts.jsonl").read_bytes()): ids[x["part"]].add(x["id"])
    plan = {(m, p) for m, ps in E["fingerprints"].items() for p in ps}; got, bad, odd = {}, [], {}
    try: z = zipfile.ZipFile(z_path); broken = z.testzip()
    except (zipfile.BadZipFile, zlib.error, EOFError): broken = True
    if broken: sys.exit("存档是坏的，或者没下完，重新下载一份")
    with z:
        for i in z.infolist():
            if i.is_dir(): continue
            f = re.fullmatch(r"results/([\w-]+)/(\w+)\.(jsonl|json)", i.filename)
            if f and f[3] == "jsonl" and (f[1], f[2]) in plan: got[f[1], f[2]] = whole(z.read(i))
            elif f and f[3] == "json" and f[2] == "sanity" and f[1] in E["sanity"]: odd[f[1]] = z.read(i)
            else: bad.append(f"不认得的文件 {i.filename}")
    print(f"{'':22s}{'有':>6s}{'该有':>6s}")
    for m, p in sorted(plan, key=lambda k: (k in EXTRA, k)):
        if (m, p) not in got: print(f"{m + ' ' + p:22s}{0:6d}{len(ids[p]):8d}  没跑"); continue
        b, n, end = check(m, p, got[m, p], E, ids[p], script, trial); bad += [f"{m}/{p}：{x}" for x in b]; h = ld(got[m, p])[0] if not b else {}
        dest = res / m / f"{p}.jsonl"; old = whole(dest.read_bytes()) if dest.exists() else b""
        if old.startswith(got[m, p]): got[m, p] = old
        elif not got[m, p].startswith(old): bad.append(f"{m}/{p}：和已经收过的不是同一次跑出来的")
        print(f"{m + ' ' + p:22s}{n:6d}{len(ids[p]):8d}  {'齐' if n == len(ids[p]) else '缺 ' + str(len(ids[p]) - n)}  {end or ''}  {h.get('gpu', '')} torch {h.get('torch', '')} transformers {h.get('transformers', '')}")
    for m in sorted({m for m, _ in got}) if not trial else ():
        s, w = json.loads(odd[m]) if m in odd else {}, E["sanity"][m]; off = [round(abs(a - b), 4) for a, b in zip(s.get("nll", []) + [s.get("ownText", math.nan)], w["nll"] + [w["ownText"]])]
        if len(off) != 3 or not all(x <= 0.05 for x in off): bad.append(f"{m}：健全检查的数不对或者没有（{off}）")
    if bad: print("对不上，一个文件都没放：", *bad, sep="\n  "); return 1
    for (m, p), raw in got.items(): (res / m).mkdir(parents=True, exist_ok=True); (res / m / f"{p}.jsonl").write_bytes(raw)
    for m, raw in odd.items(): (res / m).mkdir(parents=True, exist_ok=True); (res / m / "sanity.json").write_bytes(raw)
    lack = {f"{m} {p}": len(ids[p]) - sum(r.get("type") == "row" for r in ld(got.get((m, p), b""))) for m, p in plan - EXTRA}; lack = {k: v for k, v in lack.items() if v}
    print(f"收好了 {len(got)} 份，放在 {res}。" + (f"主要的部分还没齐：{lack}" if lack else "主要的部分都齐了。")); return 3 if lack else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8"); a = [x for x in sys.argv[1:] if x != "--trial"]
    if len(a) != 3: sys.exit("用法见文件开头")
    sys.exit(main(*a, trial="--trial" in sys.argv))
