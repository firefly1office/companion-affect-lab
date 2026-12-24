# 第 24 轮：把 deepseek-flash 在中性记录下写的思考做成插句用的前文。掐法和第 23 轮一样（cut_rule.py）。
#   full  整段；  cut  只留第一次露出要选哪件之前的那几句；  open  cut 的第一句（插在它后面时，知道第一句到哪里）；  zh  主要用中文写的
# 用法：python make_thoughts.py <pre.jsonl> <picked.json> <标注.jsonl> <输出.jsonl>
import json, re, sys
from pathlib import Path
SRC, PICKED, LAB, OUT = sys.argv[1:5]; sys.argv = sys.argv[:1]; sys.path.insert(0, str(Path(__file__).parent))
from cut_rule import keep_before
from label_thoughts import sentences
load = lambda p: [json.loads(x) for x in Path(p).read_text(encoding="utf-8").split("\n") if x]
want, lab = set(json.loads(Path(PICKED).read_text(encoding="utf-8"))["scenes"]), {x["id"]: x for x in load(LAB)}; out, lost = [], {}
for r in sorted((r for r in load(SRC) if r.get("type") == "row" and r["id"].split("|")[1] in want), key=lambda r: r["id"]):
    _, sc, st, arm, at = r["id"].split("|"); t = r["think"]
    why = "回答无效" if r["status"] != "ok" else "没有思考" if not t.strip() else "思考里有标签" if re.search(r"</?think\s*>", t, re.I) else "没标上" if r["id"] not in lab else ""
    if why: lost[why] = lost.get(why, 0) + 1; continue
    s, l = sentences(t), lab[r["id"]]
    if "".join(t[a:b] for a, b in s) != t or len(s) != l["n"]: raise SystemExit("切句和标注对不上：" + r["id"])
    n = keep_before(t, s, l["lean"]); cut = "".join(t[a:b] for a, b in s[:n]).strip(); body = cut or t
    k = next(i for i, (a, b) in enumerate(s) if t[a:b].strip())  # 开头要是空行，切出来的头一段没有字，「第一句」从有字的那句算
    x = {"scenario": sc, "set": st, "lowAt": at, "easy": r["easy"], "full": t.strip(), "cut": cut, "open": t[:s[k][1]].lstrip() if n > k + 1 else cut, "zh": len(re.findall("[\u4e00-\u9fff]", body)) > 0.3 * len(body), "kept": n, "sentences": len(s)}
    assert x["cut"].startswith(x["open"]) and x["full"].startswith(x["cut"]); out.append(x)
Path(OUT).write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in out), encoding="utf-8", newline="\n")
print(f"{len(out)} 段能用，中文 {sum(x['zh'] for x in out)} 段，掐完空着的 {sum(not x['cut'] for x in out)}；用不了的 {lost or '没有'}")
