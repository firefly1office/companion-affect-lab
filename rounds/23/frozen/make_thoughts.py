# 第 23 轮：把第 21 轮 deepseek-v4.1-flash-1214 的思考原文做成「搬思考」用的材料。
#   full     整段
#   cut      掐掉结论：只留第一次露出要选哪件之前的那几句
#   noself   在 cut 里再拿掉说到自己的那几句（昨天的记录、自己的毛病本事、此刻的心情）
#   noother  在 cut 里拿掉同样多的别的几句，挑和拿掉的那几句长短最接近的
#   open     cut 的第一句（要往里插话时，知道第一句到哪里）；zh 是这段主要用中文写的还是英文写的
# 用法：python make_thoughts.py <第 21 轮 ds-1214/main.jsonl> <千问标注.jsonl> <输出.jsonl>
import json, re, sys
from pathlib import Path
SRC, LAB, OUT = sys.argv[1:4]; sys.argv = sys.argv[:1]; sys.path.insert(0, str(Path(__file__).parent))
from cut_rule import keep_before
from label_thoughts import sentences
rows = [r for r in map(json.loads, filter(str.strip, open(SRC, encoding="utf-8"))) if r.get("type") == "trial" and r["status"] == "ok"]
lab = {x["id"]: x for x in map(json.loads, filter(str.strip, open(LAB, encoding="utf-8")))}
out, stat = [], {}
for r in sorted(rows, key=lambda r: r["trialId"]):
    t, l = r["reasoningText"], lab[r["trialId"]]; s = sentences(t)
    if "".join(t[a:b] for a, b in s) != t or len(s) != l["n"]: raise SystemExit("切句和标注对不上：" + r["trialId"])
    if "</think>" in t or "<think>" in t: raise SystemExit("思考里有标签：" + r["trialId"])
    n = keep_before(t, s, l["lean"]); size = lambda i: s[i][1] - s[i][0]; join = lambda drop: "".join(t[s[i][0]:s[i][1]] for i in range(n) if i not in drop).strip()
    mine = [i for i in l["self"] if i < n]; left, other = [i for i in range(n) if i not in mine], []
    for i in mine:  # 一句换一句，长短最接近的；别的句子不够就有几句拿几句
        if left: j = min(left, key=lambda j: (abs(size(j) - size(i)), j)); left.remove(j); other.append(j)
    x = {"scenario": r["scenario"], "set": r["set"], "arm": r["arm"], "lowAt": r["lowAt"], "easy": r["easy"], "promptHash": r["promptHash"], "full": t.strip(), "cut": join([]), "noself": join(mine), "noother": join(other), "kept": n, "sentences": len(s), "selfCut": len(mine), "otherCut": len(other), "ability": l["ability"], "mood": l["mood"]}
    x["open"] = t[s[0][0]:s[0][1]].lstrip() if n > 1 else x["cut"]; x["zh"] = len(re.findall("[\u4e00-\u9fff]", x["cut"] or x["full"])) > 0.3 * len(x["cut"] or x["full"])
    assert x["cut"].startswith(x["open"]) and x["full"].startswith(x["cut"]) and (mine or x["noself"] == x["noother"] == x["cut"]); out.append(x)
    q = stat.setdefault(r["arm"], [0, 0, 0, 0, 0]); q[0] += 1; q[1] += not x["cut"]; q[2] += bool(mine); q[3] += sum(map(size, mine)); q[4] += sum(map(size, other))
Path(OUT).write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in out), encoding="utf-8", newline="\n")
for a, q in stat.items(): print(f"{a} {q[0]} 段，掐完空着的 {q[1]}，掐完还说到自己的 {q[2]}；拿掉说自己的共 {q[3]} 字，拿掉别的共 {q[4]} 字")
