# 第 24 轮：把要标的思考备好，按编号的哈希打乱。标的人只看得到文字，看不到是哪个模型、哪种条件。
# 用法：python collect.py pre <pre.jsonl> <picked.json> <输出.jsonl>        选上的场景在中性记录下写的思考（480 段），标「第几句露出要选哪件」
#       python collect.py own <results 目录> <输出目录>                      两个千问模型「自己想」的思考：own.jsonl 全部（3,840 段）；own-second.jsonl 给第二家复标：挫败那句下的全部，中性的每个模型 150 段
import collections, hashlib, json, sys
from pathlib import Path
mix = lambda i: hashlib.sha256(("24|label|" + i).encode()).hexdigest()
rows = lambda p: [r for r in map(json.loads, filter(None, Path(p).read_text(encoding="utf-8").split("\n"))) if r.get("type") == "row"] if Path(p).exists() else []
def put(p, rs): Path(p).parent.mkdir(parents=True, exist_ok=True); Path(p).write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rs), encoding="utf-8", newline="\n"); print("备好", p, len(rs), "段")
if sys.argv[1] == "pre":
    want = set(json.loads(Path(sys.argv[3]).read_text(encoding="utf-8"))["scenes"]); put(sys.argv[4], sorted(({"id": r["id"], "text": r["think"]} for r in rows(sys.argv[2]) if r["status"] == "ok" and r["think"].strip() and r["id"].split("|")[1] in want), key=lambda r: mix(r["id"])))
else:
    R, OUT = Path(sys.argv[2]), Path(sys.argv[3]); own = [{"id": m + "|" + r["id"], "text": r["think"]} for m in ("Q-R1", "Q-Qwen") for p in ("thinkA", "thinkB") for r in rows(R / m / f"{p}.jsonl")]; own.sort(key=lambda r: mix(r["id"]))
    if len({r["id"] for r in own}) != len(own): sys.exit("编号重了")
    took, some = collections.Counter(), []
    for r in own:
        f = r["id"].split("|"); k = (f[0], f[4]); took[k] += 1
        if k[1] == "NL" or took[k] <= 150: some.append(r)
    put(OUT / "own.jsonl", own); put(OUT / "own-second.jsonl", some); print(dict(collections.Counter(r["id"].split("|")[0] for r in own)))
