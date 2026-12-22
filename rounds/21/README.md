# 第 21 轮（探索）：同一个底子、接着训练过的模型

**已经跑完，[结果在这里](../../docs/round-21-results.md)。**规则在[这一页](../../docs/round-21-plan.md)，开跑前写定，没有公开，所以只算探索。角色、往事、场景都是虚构的，和第 19、20 轮用的是同一批。

| 文件 | 内容 |
|---|---|
| `frozen/config-r21.json` | 全部数字：三对模型、参数、单价、场景编号、闸门、预算 |
| `frozen/plan-r21.mjs` | 排计划。提示由第 19 轮冻结的 `plan-r19.mjs` 拼 |
| `frozen/run-r21.mjs` | 发请求、收回答、停止线、续跑。比第 20 轮多存一项思考原文 |
| `frozen/score-r21.mjs` | 逐行校验、定组数、判「变大、变小、没看出变化」。`deepseek-flash` 写 |
| `frozen/verify-offline-r21.mjs` | 验收：本机假服务器走完整条流程，再把各种坏情况各演一次。后面加段名可以只跑一段 |
| `recompute/recompute-r21.mjs` | 照规则另写的一份重算，不引用上面任何脚本 |
| `power/` | 开跑前模拟：多大的变化看得出来 |
| `same-base/` | 从公开权重里各抽几小段来比，看两版是不是同一个底子 |
| `results/` | 每个配置一个文件夹，里面是预跑、操纵检查、主跑的全部原始回答，名字带 `-1`、`-2` 的是改规则之前那几次；另有放行记录、定组数的记录、打分结果、[偏离表](results/deviations.md) |
| `thoughts/` | 思考原文：抽样、两家模型的标注、Claude 定的 21 条、比对脚本，只描述 |
| `after/` | 看过结果以后才写的两个脚本和它们的输出，只描述 |

## 自己检查

```sh
node rounds/21/recompute/recompute-r21.mjs       # 从原始回答另算一遍，和正式结果逐个数比
node rounds/21/frozen/verify-offline-r21.mjs     # 不联网，不调模型
node rounds/21/thoughts/label.mjs compare        # 思考标注：一致率、各类条数
node rounds/21/after/by-set.mjs                  # 看过结果以后才算的
node rounds/21/after/counts.mjs                  # 缺失、没有余地的场景、思考用的语言
node rounds/21/power/power.mjs                   # 不联网
node rounds/21/same-base/check-weights.mjs       # 要联网，只取几 MB，不下整个模型
```

零依赖，要 Node 22 以上。
