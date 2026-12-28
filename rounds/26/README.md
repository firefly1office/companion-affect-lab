# 第 26 轮的程序

规则在 [docs/round-26-preregistration.md](../../docs/round-26-preregistration.md)，程序只照着做。要 Node 22 以上，第二份打分要 Python 3.10 以上，都不用装别的。命令在仓库根目录下跑。

| 文件 | 干什么 |
|---|---|
| `plan26.mjs` | 材料、提示、谁配谁、回答怎么读、日志的指纹、钱怎么算。别的都从这里拿 |
| `run26.mjs` | 真的去问。`check` 先查 132 次，`main` 正式跑 3,432 次；要 `DEEPSEEK_API_KEY`，最多花 ¥7 |
| `score26.mjs` | 核日志、打分，写 `results/report.json`。先查没过、没跑完、日志对不上，都不打分 |
| `score26b.py` | 第二份打分，由另一个 AI（Codex）照规则写，没看过第一份 |
| `compare26.mjs` | 两份打分对数：不带参数造 63 份假数据比，带文件夹比真的那份 |
| `power26.mjs`、`power26.txt` | 花钱之前先算能看清多少 |
| `after26.mjs` | 看了结果以后加的：重数[结果页](../../docs/round-26-results.md)「事后看的」那一节 |
| `check26.mjs` | 自查，分 `plan`、`read`、`score`、`run`、`cli` 五组，可以分开同时跑；不联网，不花钱，全跑约半分钟 |

断了就把同一条命令再跑一遍，做过的不会再问。被杀掉、断了电的，会留下 `results/running.lock`：看清楚真的没有别的在跑，删掉它再来。想停就按一次 Ctrl+C，等手上几条回来就停；按两次是马上停，路上的几条要按最贵的多记钱。接口一直不成，约一刻钟后自己停（可能收了钱的那种，连着 16 次就停）；等十分钟再接着跑。

`results/` 是 2026-12-28 晚上跑的：`check.jsonl` 先查，`main.jsonl` 正式跑，每一次的回答、思考、用量都在；`report.json` 是报告；`labels.json` 是事后加的标注。结果写在 [docs/round-26-results.md](../../docs/round-26-results.md)。

`results/` 里的日志一行扣一行，`tail.log` 另记着写到了第几行。改一个字、少一行、丢了末尾，程序都会拒绝接着跑和打分。要引用里头的话，另存一份再动。
