# 第 24 轮：给思考原文按句编号，请一家模型标两样：从第几句开始露出「要选哪个」的意思；怎么用「昨天」和「心情」。
# 切句、提示词、发出去的参数、怎样才算标好，和第 23 轮一字不差。只改了断了怎么接、什么时候停、没标上的怎么说，每条多记了回信的型号、版本指纹和第几次问到的。回来了可是不合格式的，每段一共最多问五次，断了重开接着数，逐次记在 <输出>.tries 里；没回来的不算。
# 标的时候不告诉它这是哪一种条件。用法：python label_thoughts.py <思考.jsonl（id、text）> <输出> <型号> <钥匙文件> [并发]
# 全标上了退出码才是 0。断了、有没标上的，同一条命令再跑一次，只补缺的。
import collections, json, re, sys, threading, time, urllib.request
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


def peak(t): b = time.gmtime(t + 8 * 3600); return b.tm_wday < 5 and (9 <= b.tm_hour < 12 or 14 <= b.tm_hour < 18)  # DeepSeek 的高峰价时段（北京时间），和 api-r24.mjs 里的一样


def main():
    if "deepseek.com" in URL and peak(time.time()): print("现在是 DeepSeek 的高峰价时段，不跑"); sys.exit(4)
    key = Path(KEYFILE).read_text(encoding="utf-8").strip()
    rows = [json.loads(x) for x in Path(SRC).read_text(encoding="utf-8").split("\n") if x]
    Path(OUT).parent.mkdir(parents=True, exist_ok=True)
    def ids(p):  # 上次断在半行的，那半行不要，重来
        old = Path(p).read_bytes() if Path(p).exists() else b""; whole = old[:old.rfind(b"\n") + 1]
        if whole != old: Path(p).write_bytes(whole)
        return [json.loads(x)["id"] for x in whole.decode("utf-8").split("\n") if x]
    done, back = set(ids(OUT)), collections.Counter(ids(OUT + ".tries")); full = [r["id"] for r in rows if r["id"] not in done and back[r["id"]] >= 5]  # back：每段回来过几次不合格式的
    todo, lock, use, t0, bad, why = [r for r in rows if r["id"] not in done and back[r["id"]] < 5], threading.Lock(), [0, 0], time.time(), [], collections.Counter()
    n_ok, in_row, stop = [0], [0], []  # in_row：连着几条没标上。一条都通不过，就是钥匙、余额或网络的事，不再往下问
    with open(OUT, "a", encoding="utf-8", newline="\n") as f, open(OUT + ".tries", "a", encoding="utf-8", newline="\n") as g:
        def one(r):
            s = sentences(r["text"]); n = len(s); err = ""
            shown = "\n".join(f"[{i}] {r['text'][a:b].strip()}" for i, (a, b) in enumerate(s))
            for k in range(5):
                if stop: return
                if back[r["id"]] >= 5: break
                j = None
                try:
                    j = ask(RULES % shown, key)
                    with lock:  # 回来了就花了钱，标没标好都记
                        u = j.get("usage") or {}; use[0] += u.get("prompt_tokens", 0); use[1] += u.get("completion_tokens", 0)
                    v = json.loads(j["choices"][0]["message"]["content"])
                    ok = isinstance(v.get("lean"), int) and -1 <= v["lean"] < n and isinstance(v.get("self"), list) and all(isinstance(i, int) and 0 <= i < n for i in v["self"]) and v.get("ability") in (0, 1) and v.get("mood") in (0, 1)
                    if ok:
                        with lock:  # 它有时写 true、1.0，都存成整数，两份打分才认得一样
                            f.write(json.dumps({"id": r["id"], "n": n, "lean": int(v["lean"]), "self": sorted({int(i) for i in v["self"]}), "ability": int(v["ability"]), "mood": int(v["mood"]), "model": j.get("model"), "fp": j.get("system_fingerprint"), "asked": back[r["id"]] + 1}, ensure_ascii=False) + "\n"); f.flush()
                            n_ok[0] += 1; in_row[0] = 0
                            if n_ok[0] % 500 == 0: print(f"{len(done) + n_ok[0]}/{len(rows)}，{time.time() - t0:.0f} 秒", flush=True)
                        return
                    err = "编号越界或者缺项"
                except Exception as e:
                    code = getattr(e, "code", ""); err = f"{type(e).__name__}{code}"
                    if code:
                        try: err += " " + e.read().decode("utf-8", "replace")[:160].replace(key, "…")
                        except Exception: pass
                    if code in (401, 402, 403): stop.append(err); return  # 钥匙不对、没钱、额度用完：再问也一样
                    if j is None: time.sleep(2 * (k + 1))
                if j is not None:  # 回来了，不合格式
                    with lock: back[r["id"]] += 1; g.write(json.dumps({"id": r["id"], "asked": back[r["id"]], "why": err, "model": j.get("model") if isinstance(j, dict) else None, "fp": j.get("system_fingerprint") if isinstance(j, dict) else None}, ensure_ascii=False) + "\n"); g.flush()
            with lock:
                bad.append(r["id"]); why[err] += 1; in_row[0] += 1
                if in_row[0] >= 20: stop.append(f"连着 {in_row[0]} 条没标上，最后一条是 {err}")
        with ThreadPoolExecutor(WORKERS) as ex:
            list(ex.map(one, todo))
    left = len(todo) + len(full) - n_ok[0]
    print(f"{MODEL} 标了 {n_ok[0]}/{len(todo)} 条，共 {len(rows) - left}/{len(rows)}，用时 {time.time() - t0:.0f} 秒，进 {use[0]} 出 {use[1]} token")
    if stop: print("停下了：" + stop[0])
    if left: print(f"还差 {left} 条。这次没标上的 {len(bad)} 条：{dict(why)} {bad[:20]}。不合格式问满五次、算缺的 {sum(v >= 5 for v in back.values())} 条"); sys.exit(1)


if __name__ == "__main__":
    main()
