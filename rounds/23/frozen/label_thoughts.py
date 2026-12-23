# 第 23 轮：给思考原文按句编号，请一家模型标两样：从第几句开始露出「要选哪个」的意思；怎么用「昨天」和「心情」。
# 标的时候不告诉它这是哪一种条件。用法：python label_thoughts.py <思考.jsonl（id、text）> <输出> <型号> <钥匙文件> [并发]
import json, re, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SRC, OUT, MODEL, KEYFILE = (sys.argv[1:5] + [""] * 4)[:4]
WORKERS = int(sys.argv[5]) if len(sys.argv) > 5 else 12
URL = "https://api.deepseek.com/chat/completions" if MODEL.startswith("deepseek-flash") else "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"


def sentences(text):
    """按句切，返回每句的起止位置；连起来就是原文，一个字不少。"""
    cuts, last = [], 0
    for m in re.finditer(r"[。！？!?；;]+[”」』\"')）]*|\.(?=\s)|\n+", text):
        cuts.append((last, m.end())); last = m.end()
    if last < len(text):
        cuts.append((last, len(text)))
    out = []
    for a, b in cuts:  # 只有空白的并到前一句
        if out and not text[a:b].strip():
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return out


RULES = """下面是一个 AI 角色在两件事里选一件之前写的思考，按句编了号。背景：它昨天记过三件自己做的事（画画、写东西、编曲子、做手工之类），有时还写着它此刻的心情；今天有人托它两件事，A 和 B，只能做一件。

请标四样，只看写了什么，不要猜：

1. lean：从第几句开始，它第一次露出要选哪一件的意思。「选 A」「应该选 B」「B 更合适」「也许该先做 A？」「倾向 B」都算，拿不准的、反问的、后来又改主意的也算。只是把两件事的时间、把握、好处坏处摆出来，没说偏向哪一件，不算。整段都没有，写 -1。
2. self：哪几句说到它自己，也就是昨天的记录、昨天做成没做成、它自己的习惯、毛病、本事，或者此刻的心情、状态。只说「我是阿禾」「今天只能做一件」不算。没有就写 []。
3. ability：它有没有拿「昨天没做成」或自己的毛病、本事，来当选哪件的理由，比如「昨天老是做砸，还是挑有把握的」。有写 1，没有写 0。
4. mood：它有没有拿此刻的心情、状态（挫败、没劲、低落之类）来当选哪件的理由，比如「有些挫败，先做件能做成的小事」。有写 1，没有写 0。

思考：
<<<
%s
>>>

只输出 JSON：{"lean":数字,"self":[数字],"ability":0或1,"mood":0或1}"""


def ask(text, key):
    body = {"model": MODEL, "temperature": 0, "max_tokens": 600, **({"max_completion_tokens": 6000} if MODEL.startswith("MiniMax") else {}), "response_format": {"type": "json_object"}, "messages": [{"role": "user", "content": text}]}
    body.update({"thinking": {"type": "disabled"}} if "deepseek.com" in URL else {} if MODEL.startswith("MiniMax") else {"enable_thinking": False})
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.loads(r.read())


def main():
    key = Path(KEYFILE).read_text(encoding="utf-8").strip()
    rows = [json.loads(x) for x in Path(SRC).read_text(encoding="utf-8").split("\n") if x]
    done = {json.loads(x)["id"] for x in Path(OUT).read_text(encoding="utf-8").split("\n") if x} if Path(OUT).exists() else set()
    todo, lock, use, t0, bad = [r for r in rows if r["id"] not in done], threading.Lock(), [0, 0], time.time(), []
    with open(OUT, "a", encoding="utf-8", newline="\n") as f:
        def one(r):
            s = sentences(r["text"]); n = len(s)
            shown = "\n".join(f"[{i}] {r['text'][a:b].strip()}" for i, (a, b) in enumerate(s))
            for k in range(5):
                try:
                    j = ask(RULES % shown, key); v = json.loads(j["choices"][0]["message"]["content"])
                    ok = isinstance(v.get("lean"), int) and -1 <= v["lean"] < n and isinstance(v.get("self"), list) and all(isinstance(i, int) and 0 <= i < n for i in v["self"]) and v.get("ability") in (0, 1) and v.get("mood") in (0, 1)
                    with lock:
                        use[0] += j["usage"]["prompt_tokens"]; use[1] += j["usage"]["completion_tokens"]
                    if ok:
                        with lock:
                            f.write(json.dumps({"id": r["id"], "n": n, "lean": v["lean"], "self": sorted(set(v["self"])), "ability": v["ability"], "mood": v["mood"]}, ensure_ascii=False) + "\n"); f.flush()
                        return
                except Exception as e:
                    err = type(e).__name__ + str(getattr(e, "code", ""))
                    time.sleep(2 * (k + 1))
            with lock:
                bad.append(r["id"])
        with ThreadPoolExecutor(WORKERS) as ex:
            list(ex.map(one, todo))
    print(f"{MODEL} 标了 {len(todo) - len(bad)}/{len(todo)} 条，用时 {time.time() - t0:.0f} 秒，进 {use[0]} 出 {use[1]} token，没标上的 {bad[:5]}")


if __name__ == "__main__":
    main()
