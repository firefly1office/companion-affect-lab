# 第 23 轮标注的真人核对：60 段，两样各算一次一致程度（kappa）。只用标准库。用法：python agree.py
import json
from pathlib import Path
rows = [json.loads(x) for x in (Path(__file__).parent / "labels-60.jsonl").read_text(encoding="utf-8").splitlines()]
for which in ("mood", "ability"):
    for m in ("", "Q-R1", "Q-Qwen"):
        p = [(r["human"][which], r["model"][which]) for r in rows if r["id"].startswith(m)]; n = len(p)
        same = sum(a == b for a, b in p) / n; h, g = sum(a for a, _ in p) / n, sum(b for _, b in p) / n; luck = h * g + (1 - h) * (1 - g)
        t = [sum(q == c for q in p) for c in ((1, 1), (1, 0), (0, 1), (0, 0))]
        print(f"{which:8s}{m or '合起来':8s} {n} 段  都标有 {t[0]}  只有真人 {t[1]}  只有模型 {t[2]}  都没有 {t[3]}  kappa {(same - luck) / (1 - luck):.2f}")
