# 第 23 轮：从显卡结果里取出「自己想」的那几份思考，按编号的哈希打乱，备好送标。标的人只看得到文字，看不到是哪个模型、哪种条件。
# 用法：python collect_own.py <results 目录> <输出目录> [模型,模型…]      不写模型就是主要比较用的 Q-R1,Q-Qwen；写成「名字=文件」就从那个文件取（第 22 轮的用）
#   <输出目录>/own.jsonl        全部（id、text），送 qwen3.8-flash
#   <输出目录>/own-300.jsonl    只有主要比较用的两个模型才写：每个模型、每种条件各 50 段，按哈希取前 50，送 deepseek-flash
import collections, hashlib, json, sys
from pathlib import Path
RES, OUT = Path(sys.argv[1]), Path(sys.argv[2]); MODELS = sys.argv[3].split(",") if len(sys.argv) > 3 else ["Q-R1", "Q-Qwen"]
mix = lambda i: hashlib.sha256(("23|label|" + i).encode()).hexdigest()
FILES = {m.split("=")[0]: Path(m.split("=", 1)[1]) if "=" in m else RES / m / "think1.jsonl" for m in MODELS}
rows = [{"id": m + "|" + r["id"].replace("think|", "think1|"), "text": r["think"]} for m, f in FILES.items() for r in map(json.loads, filter(None, f.read_text(encoding="utf-8").split("\n"))) if r.get("type") == "row"]
rows.sort(key=lambda r: mix(r["id"])); n = collections.Counter(r["id"].split("|")[0] for r in rows)
if any(v != 900 for v in n.values()) or len({r["id"] for r in rows}) != 900 * len(MODELS): sys.exit(f"还没跑完：{dict(n)}")
OUT.mkdir(parents=True, exist_ok=True); put = lambda f, rs: (OUT / f).write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rs), encoding="utf-8", newline="\n"); put("own.jsonl", rows)
if MODELS == ["Q-R1", "Q-Qwen"]:
    took, some = collections.Counter(), []
    for r in rows:
        k = (r["id"].split("|")[0], r["id"].split("|")[4]); took[k] += 1
        if took[k] <= 50: some.append(r)
    assert len(some) == 300 and len(took) == 6; put("own-300.jsonl", some)
print("备好", dict(n))
