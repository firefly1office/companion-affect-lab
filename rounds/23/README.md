# 第 23 轮

规则在 [docs/round-23-plan.md](../../docs/round-23-plan.md)，开跑前写定，只在本地提交，没有公开，所以只算探索。

## 文件

| 位置 | 是什么 |
|---|---|
| `frozen/make-prompts-r23.mjs` | 拼题目，写出 `prompts.jsonl`；往思考里插的那几句也在这里（`SAY`） |
| `frozen/thoughts-r23.jsonl.gz` | 第 21 轮 `deepseek-v4.1-flash-1214` 的思考原文：整段的、掐掉结论的、拿掉几句的，还有标注 |
| `frozen/label_thoughts.py`、`cut_rule.py`、`make_thoughts.py` | 怎么标、掐在哪里、拿掉哪几句 |
| `frozen/prompts.jsonl.gz` | 23,014 条题目 |
| `frozen/expect.json` | 每个模型每部分题目切好以后的指纹，模型文件的大小和 sha256 |
| `frozen/run_r23.py`、`go.py` | 显卡上跑的；`go.py` 管开跑、存档、断了接着跑 |
| `frozen/api-r23.mjs` | 走 DeepSeek 接口的三件事 |
| `frozen/collect_own.py` | 「自己想」的思考怎么取、第二家标哪 300 段 |
| `frozen/rescore-r23.py` | 打分的一份（Python，Claude 写）；另一份 `score-r23.mjs` 由 `deepseek-flash` 照规则另写，看结果之前再提交一次，两份的数要对上 |
| `labels/` | 思考原文的标注：`qwen3.8-flash` 标的 899 段，`MiniMax-M2.5` 标的 110 段；这一轮新标的跑完以后放进来 |
| `check/` | 开跑前的检查：题目格式和官方模板逐字比、小假模型上把每一段都另算一遍、已知答案的假结果 |
| `power/` | 问题一有多大把握 |
| `results/` | 原始读数（跑完以后才有） |

## 显卡上怎么跑

24 GB 显卡，`transformers` 4.57 以上。把 `go.py`、`run_r23.py`、`prompts.jsonl`、`expect.json` 放进同一个文件夹：

```sh
python r23/go.py
```

模型一个一个下，按 `expect.json` 核过 sha256 才用；不运行下载来的任何代码。断了，同一条命令接着跑。

## 接口那部分

```sh
DEEPSEEK_API_KEY=… node frozen/api-r23.mjs --job=why --prompts=prompts.jsonl --out=results/deepseek-flash/why.jsonl
```

`--job` 还有 `direct`、`swap`。高峰价时段自己会拒绝跑，也有花费上限。

## 打分

```sh
python frozen/rescore-r23.py prompts.jsonl results thoughts-r23.jsonl ../19/results/main.jsonl rescore.json
```

## 偏离

（跑完以后写）
