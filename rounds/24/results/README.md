# 第 24 轮：原始读数和报告

结果写在 [docs/round-24-results.md](../../../docs/round-24-results.md)，规则在 [docs/round-24-preregistration.md](../../../docs/round-24-preregistration.md)。规则、材料和程序在开跑前已经公开，这个目录是跑完以后加的，别的文件没有动。

| 位置 | 是什么 |
|---|---|
| `pre/pre.jsonl.gz` | 挑场景的 792 次回答（`deepseek-flash`，中性记录） |
| `pre/picked.json` | 照规则选上的 40 个场景 |
| `pre/lean.jsonl.gz` | 千问标的：每段思考第几句露出要选哪件 |
| `pre/thoughts.jsonl.gz` | 甲的前文：思考原文，和掐到哪里 |
| `<模型>/say.jsonl.gz`、`deepseek-flash/swap.jsonl.gz` | 甲：插不同句子以后，下一个字是 A、是 B 的对数概率 |
| `Q-R1/`、`Q-Qwen/` 的 `thinkA`、`thinkB` | 乙：两个千问自己写的思考，和想完以后的读数 |
| `deepseek-flash/real.jsonl.gz` | 丙和它的尺子：真的选了哪件 |
| `labels/` | 乙的标注：`own-qwen` 是千问标的 3,840 段，`own-deepseek` 是 DeepSeek 复标的 2,220 段 |
| `<模型>/sanity.json` | 健全检查：读第 23 轮的旧文字，和那一轮记下的数比 |
| `report.json` | 报告。每个键是什么，见[上一层的说明](../README.md) |

模型的简称：`Q-Base` 是 Qwen3-8B-Base，`Q-Qwen` 是 Qwen3-8B，`Q-R1` 是 DeepSeek-R1-0528-Qwen3-8B，`G-Base` 是 glm-4-9b，`M-Base` 是 MiMo-7B-Base。加量的 `G-Chat`（glm-4-9b-chat）和 `M-RL`（MiMo-7B-RL）没有跑。

## 自己重算

在 `rounds/24/` 里（Python 3 和 Node）：

```sh
gunzip -kr results
node run/plan24.mjs sets memory-sets.json
python run/score24.py results/pre/picked.json results/pre/thoughts.jsonl results report.json
node run/rescore24.mjs results/pre/picked.json results/pre/thoughts.jsonl results memory-sets.json rescore.json
python check/compare24.py rescore.json report.json
```

最后一行应该是「数 921 字 52 对不上 0」，算出来的 `report.json` 和这里的一字不差。
