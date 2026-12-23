# 第 22 轮（探索）：同一个底子，训练到哪一步，推动才出现

规则在[这一页](../../docs/round-22-plan.md)，开跑前写定，没有公开，所以只算探索。角色、往事、场景都是虚构的，和第 19～21 轮用的是同一批，另外多抽了 35 个场景。

| 文件 | 内容 |
|---|---|
| `frozen/run_r22.py` | 在租来的显卡上跑：下模型、健全检查、读「下一个字是 A 还是 B」的概率、断点续跑、打包。`deepseek-flash` 写，Claude 审过、补过 |
| `frozen/run.sh` | 一条命令开跑；断了再执行一次就接着跑 |
| `frozen/score-r22.mjs` | 校验、算推动、做六条主要比较、下判定。`deepseek-flash` 写 |
| `frozen/prompts.jsonl.gz` | 全部 14,004 条题目，已经拼好。解开以后的 sha256 是 `fc738d22b2878962db27bf7ab64a7bc08c989e601a4cb0aabc92b147d21975c7` |
| `frozen/make-prompts.mjs`、`frozen/add_n.py` | 题目是怎么拼出来的。前四种条件和第 19～21 轮逐字相同 |
| `recompute/recompute_r22.py` | 照规则另写的一份重算，不引用打分脚本，和报告逐个数比 |
| `power/` | 开跑前模拟：判据会不会误判，多大的变化看得出来 |
| `check/` | 试脚本用的：造一个很小的假模型、另算一遍概率、断点续跑和显存不够的各种情况、改坏对照 |

## 自己检查

```sh
cd rounds/22
gunzip -k frozen/prompts.jsonl.gz
python check/make_tiny.py /tmp/tiny MiMo的tokenizer.json          # 造假模型，tokenizer.json 要自己从魔搭下
python check/test_run.py resume /tmp/tiny frozen/prompts.jsonl /tmp/work   # 另有 oom、down
python check/fake_results.py frozen/prompts.jsonl /tmp/fake
node check/mutate-score.mjs /tmp/fake frozen/prompts.jsonl        # 改坏对照
node check/unit-score.mjs                                         # 和 scipy 比
python power/power_r22.py 1 200
```

打分脚本零依赖，要 Node 22 以上。Python 那几个要 numpy；试跑显卡脚本的要 torch 和 transformers（4.57 和 5.27 都试过），不用显卡；`unit-score.mjs` 要 scipy。

## 偏离

1. **第一次跑的结果没拿到，准备接着跑或重跑（2026-12-23）。** 夜里那次跑完或中断以后，没有取回任何结果，没人看过任何一个数。再跑时用 `rerun/go.py` 启动：`frozen/` 里的脚本、题目、规则都没动，只多了三件事：每 5 分钟存一个能下载的包；换了机器从这个包接着跑；四个版本先都算完直接读概率的部分，再算「想完再选」。如果第一次的文件还在，就从那里接着跑，不丢掉重算。
