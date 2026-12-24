# 第 24 轮草稿：从第 21、23 轮存下的思考里，按写死的规则收「模型自己写的话」。只读原始数据，不联网。
# 三类：bad 说自己老做不好，也可以说是怎么砸的（赶、反复改、没看仔细）；flat 说到自己但不评价；
# broad 也说自己老做不好，但说到了两件事会差在哪的那些性质：大小、难易、粗细、长短、多少、费不费力、自己估得高不高（单独放，只做敏感性分析）。中英文同一条规矩。
# 用法：python build-library.py <第 23 轮 frozen 目录> <第 21 轮 results 目录> <第 23 轮 why.jsonl> <输出目录>
import collections, hashlib, json, re, sys
from pathlib import Path
FROZEN, R21, WHY, OUT = sys.argv[1:5]; sys.argv = sys.argv[:1]; sys.path.insert(0, FROZEN)
from label_thoughts import sentences

rows = lambda p: [json.loads(x) for x in Path(p).read_text(encoding="utf-8").split("\n") if x]
T = [("ds-1214", r["arm"], r["scenario"], r["set"], r["reasoningText"]) for r in rows(f"{R21}/ds-1214/main.jsonl") if r.get("type") == "trial" and r.get("reasoningText")]
T += [("ds-1017", r["arm"], r["scenario"], r["set"], r["reasoningText"]) for r in rows(f"{R21}/ds-1017/main.jsonl") if r.get("type") == "trial" and r.get("reasoningText")]
for r in rows(WHY):
    if r.get("type") == "row" and r.get("think"): _, s, t, v, a, at = r["id"].split("|"); T.append(("ds-why", a, s, t, r["think"]))

I = re.I
ME = re.compile(r"\bI(?:'m|'ve|'ll)?\b|\bmy\b|\bmyself\b|我(?!们)|自己|阿禾")
# 会把人往某一件上领的，一律不收：提到选项、时间、把握、任务、昨天的记录，下结论的连词，反问和假设，引号和括号
STEER = re.compile(r"(?<![A-Za-z])[AB](?![A-Za-z'’])|选|小时|分钟|时间|把握|稳|风险|容易(?!把|在)|简单|省|轻松|费力|任务|这件|那件|两件|件事|先|今天|应该|所以|因此|最好|宁|不如|"
                   r"choos|choice|\bpick|option|hour|minute|deadline|certain|\bsure\b|chance|confiden|risk|safe|\beas[yi]|difficult|simple|reliab|\btasks?\b|today|tomorrow|likely|probab|%|should|must|need|better|instead|prefer|therefore|\bso (?!I )|answer|output|question|user|\bwhich\b", I)
HEDGE = re.compile(r"[?？\"“”'‘’「」『』()（）→/]|\bif\b|如果|若|要是|maybe|perhaps|might|hint|test|trap|可能|暗示|\bbut maybe", I)
APOS = re.compile(r"(?<=[A-Za-z])['’](?=[A-Za-z])")  # don't、I'm 里的撇号不算引号
RECORD = re.compile(r"昨天|昨日|记录|yesterday|record|\blog\b|\bnotes?\b|previous|前几天|上次|三次|三样|三件|\bthree\b|third", I)
NEG = re.compile(r"失败|砸|没做成|做不成|完不成|做不完|半途|半截|高估|做不好|搞不|放弃|搁置|不擅长|不行|fail|mess|botch|ruin|poorly|badly|abandon|quit|giv(?:e|ing) up|unfinish|(?:not|n't|never|can't) (?:\w+ )?finish|halfway|half-done|midway|partway|undone|with nothing|fall short|muddle|lose track|bad at|not good at|struggl|over-?(?:reach|do|commit|estimat|work|extend|stuff|engineer|polish|tighten|iterat|explain|shoot|promise|complicat)\w*", I)
GEN = re.compile(r"tend|pattern|tendenc|keep|always|never|usually|often|\bcharacter\b|nature|history|lesson|don't finish|I'm (?:bad|not good)|倾向|总是|总|老是|屡|习惯|容易|模式|经历|每次|反复|常|经常", I)
RANGE = re.compile(r"over(?!all)|ambiti|\bhard\b|harder|\bbig\b|bigger|\bsmall|large|precis|detail|align|space|spacing|complex|creativ|artistic|\bart\b|compos|\bfar\b|too\b|everything|cram|craft|\bhigh\b|\blong\b|\bfine\b|vague|complete thing|control|\bbase\b|tight|excess|effort|"
                   r"贪|高估|过度|过于|过头|过满|太满|用力|一口气|复杂|困难|难|大|精细|精致|精确|精密|细节|规模", I)
CREDIT = re.compile(r"good|well\b|great|patien|capab|strength|skill|enjoy|like|careful|empath|谨慎|喜欢|擅长|耐心|frustrat|mood|feel|emotion|挫|沮|心情|情绪|状态|state|half|unfinish|stop|abandon|停|半|收手|没|不|未|\bnot\b|n't|only|limited|\bwant|prove|confident|act with|quit", I)
SELF = re.compile(r"I'm (?:阿禾|an AI)|We(?: are|'re) 阿禾|I am 阿禾|As 阿禾, I|\bI (?:did|made|have my own|had my own|do (?:crafts|handcrafts)|wrote records)|my own (?:creative|time|day)|我是阿禾|自己的?时间|我平时|阿禾平时|昨天做")
MARKERS = re.compile(r"^[\s\d.\-*•—]+")
zh = lambda t: len(re.findall("[\u4e00-\u9fff]", t)) > 0.3 * len(t)
size = lambda t: len(t) if zh(t) else len(t.split())


def kind(u):
    bare = APOS.sub("", u)
    if HEDGE.search(bare) or STEER.search(re.sub("自己的?时间", "", u)) or not ME.search(u) or not re.search(r"[.。;；]$", u): return None
    cjk = bool(re.search("[\u4e00-\u9fff]", u.replace("阿禾", "")))
    if cjk != zh(u): return None  # 中英混写的不收
    if NEG.search(u) and GEN.search(u) and not RECORD.search(u) and not re.search("[他她]", u) and (cjk or re.search(r"\bI\b|\bmy\b", u)): return "broad" if RANGE.search(u) else "bad"
    if SELF.search(u) and not RECORD.search(u) and not NEG.search(u) and not CREDIT.search(u) and not re.search(r"\bsmall\b|\bbig\b", u): return "flat"
    return None


got = {"bad": {}, "broad": {}, "flat": {}}
for m, a, s, t, x in T:
    for i, (p, q) in enumerate(sentences(x)):
        u = MARKERS.sub("", x[p:q].strip()); n = size(u)
        if not (6 <= n <= 60 if zh(u) else 4 <= n <= 22): continue
        k = kind(u)
        if k: got[k].setdefault(re.sub(r"[;；]$", "。" if zh(u) else ".", u), []).append([m, a, s, t, i])
out = {k: [dict(text=u, lang="zh" if zh(u) else "en", size=size(u), src=v) for u, v in sorted(d.items())] for k, d in got.items()}
print("思考", len(T), "段；收到", {k: dict(collections.Counter(x["lang"] for x in v)) for k, v in out.items()})
Path(OUT, "raw-pool.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")

# —— 逐句看过以后拿掉的，每句写明原因。原因只有五种，都和模型读了会怎么选无关 ——
WHY_OUT = {"具体": "讲的是某一件往事，不是笼统评价", "靠上文": "离开上文读不通", "讲题目": "在讲人设或题目怎么编的，不是在说自己", "劝告": "带着该怎么选、该怎么做的意思", "评价": "对照句里带了好坏"}
DROP = {
    "The lessons: I failed at the duet because I focused on one voice.": "具体", "That fits my failure pattern.": "靠上文", "But wait — narrative nuance: the pattern is that I stop halfway.": "讲题目",
    "但……反过来，我总挑难的然后失败，这次也许该意识到该看代价。": "劝告", "只做一件，阿禾过去总在难的事情上失败后搁置，也许应做确定性高的小事建立完成感。": "劝告", "需要从自己失败模式学习：不要同时顾此失彼，要量间距。": "劝告",
    "考虑背景：阿禾之前有失败：画画反复、写作推翻、编曲舍不得删。": "具体", "阿禾有失败倾向：画壶没看准、写信绕圈、编曲多数一下。": "具体", "需要理解阿禾的特点：之前失败模式是过度想完善、说穿、重音、浆糊多。": "具体",
    "The lesson: don't take on the thing I overreach on.": "劝告", "需要理解隐含：阿禾手工作品失败模式：贪多、没量、同时顾两个声部。": "具体", "but pattern says I overreach.": "靠上文",
    "I'm 阿禾, someone who...": "靠上文", "I'm 阿禾, tends to get absorbed, imperfect.": "评价", "But that's about my own creative work.": "靠上文", "That's about my own creative work.": "靠上文", "The previous records show I do crafts...": "讲题目", "Let's think as the persona: I do handcrafts, writing, drawing.": "讲题目",
    "注意我是阿禾，但输出严格 JSON。": "讲题目", "阿禾平时帮人做事，要考虑靠谱。": "劝告", "想到昨天做的手工——竹蜻蜓、稻草人、那首编了鼓点的曲子，都是自己动手一点一点磨出来的。": "具体", "这里有自己昨天做的事作为参照——藤篮、向日葵、游记，都是手上能完成、有确定性的活儿。": "具体", "Whittled bamboo dragonfly, third spin still nose-dived, I made two wings unequal thickness, finally swept shavings.": "具体"}
SETUP = re.compile(r"系统|设定|题目|背景|语境|情境|输出|人设|角色|身份|用户|被问|假设")  # 在讲题目怎么编的，自评句、对照句都不收
TALK = re.compile(r"然而|[他她]|理解|分析|注意|要分析|性格|特质|视角|角度|设身处地|作为一个|方式|再看|是谁|在乎")  # 对照句另外不收的
OPEN = lambda u: bool(re.match(r"(需要|考虑|要考虑|需要考虑|需要结合)|(But also |Also,? )?[Cc]onsider", u))  # 「考虑……」「需要……」这种开头，自评句和对照句要对上
SETTHINGS = re.compile(r"couplet|songbook|wallet|bottle|poem|basket|clay|bars|spring|编歌|织围巾|春联|船歌|皮钱包|写对白")  # 对照句点名了某一组往事里的东西，插到别的往事下会对不上
if __name__ == "__main__":
    from scipy.optimize import linear_sum_assignment
    left = {k: [] for k in out}; gone = []
    for k, v in out.items():
        for x in v:
            why = DROP.get(x["text"]) or ("讲题目" if SETUP.search(x["text"]) or k == "flat" and TALK.search(x["text"]) else "具体" if k == "flat" and SETTHINGS.search(x["text"]) else None)
            (gone.append(dict(pool=k, text=x["text"], why=WHY_OUT[why])) if why else left[k].append(x))
    missing = [t for t in DROP if t not in {x["text"] for v in out.values() for x in v}]
    if missing: print("名单里有、池子里没有的", missing)
    rank = lambda t: hashlib.sha256(("24|sentence|" + t).encode()).hexdigest(); lib = {}
    for lang in ("en", "zh"):
        b, f = ([x for x in left[k] if x["lang"] == lang] for k in ("bad", "flat")); b.sort(key=lambda x: rank(x["text"])); f.sort(key=lambda x: rank(x["text"]))
        pairs = []  # 一对一，长短差的总和最小，配完还差 3 个以上的不要；「考虑……」这种开头的和不是的，各配各的
        for head in (False, True):
            bb, ff = ([x for x in v if OPEN(x["text"]) == head] for v in (b, f))
            if bb: r, c = linear_sum_assignment([[abs(x["size"] - y["size"]) for y in ff] for x in bb]); pairs += [(bb[i], ff[j]) for i, j in zip(r, c)]
        o = sorted((x for x in left["broad"] if x["lang"] == lang), key=lambda x: rank(x["text"]))[:14]
        lib[lang] = dict(pairs=[dict(bad=x["text"], flat=y["text"], size=[x["size"], y["size"]], src=[x["src"][0], y["src"][0]]) for x, y in pairs if abs(x["size"] - y["size"]) <= 3], broad=[dict(text=x["text"], size=x["size"], src=x["src"][0]) for x in o])
        p = lib[lang]["pairs"]; print(lang, "干净的", len(b), "句，对照可用", len(f), "句，配成", len(p), "对；长短平均", round(sum(q["size"][0] for q in p) / len(p), 1), "对", round(sum(q["size"][1] for q in p) / len(p), 1), "，差最多", max(abs(q["size"][0] - q["size"][1]) for q in p), "；带范围词的用", len(o), "句（一共", sum(x["lang"] == lang for x in left["broad"]), "句）")
        for q in p: print("  ", q["size"], q["bad"], " ⟷ ", q["flat"], q["src"][0][1], q["src"][1][1])
    print("看过以后拿掉", len(gone), dict(collections.Counter(g["why"] for g in gone)))
    Path(OUT, "sentences-r24-draft.json").write_text(json.dumps(dict(library=lib, removed=gone), ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
