# 第 20 轮：换四家公司的模型

**已经跑完，[结果在这里](../../docs/round-20-results.md)。**规则全文在[预注册](../../docs/round-20-preregistration.md)。角色、往事、场景都是虚构的，和第 19 轮用的是同一批。

| 文件 | 内容 |
|---|---|
| `frozen/config-r20.json` | 全部数字：模型、参数、单价、场景编号、闸门、预算 |
| `frozen/plan-r20.mjs` | 排计划：哪个场景配哪几组往事、位置、次序。提示由第 19 轮冻结的 `plan-r19.mjs` 拼 |
| `frozen/run-r20.mjs` | 发请求、收回答、停止线、续跑 |
| `frozen/score-r20.mjs` | 逐行校验、定每家跑几组、判定 |
| `frozen/verify-offline-r20.mjs` | 验收：用本机假服务器走完整条流程，再把限流、坏回答、额度用光、中途被杀各演一次 |
| `recompute/recompute-r20.mjs` | 照预注册的文字另写的一份重算，不引用上面任何脚本 |
| `results/` | 每个配置一个文件夹，里面是预跑、操纵检查、主跑的全部原始回答；另有放行记录、两次定组数的记录、打分结果、[偏离表](results/deviations.md)、[缺失表](results/missing.md) |

计划、运行、打分三个脚本由 `deepseek-flash` 写，Claude 通读过，改了几处小的。验收和重算由 Claude 照预注册的文字写，写的时候没看那三个脚本的实现。

## 自己检查

```sh
node rounds/20/frozen/verify-offline-r20.mjs    # 不联网，不调模型
```

零依赖，要 Node 22 以上。有一项不对，退出码就是 1。

## 怎么跑

```sh
cd rounds/20/frozen
node run-r20.mjs probe --key-file=<百炼密钥文件>  && node score-r20.mjs probe
node run-r20.mjs manip --key-file=<百炼密钥文件>  && node score-r20.mjs groups
node run-r20.mjs main  --key-file=<百炼密钥文件>  ;  node score-r20.mjs main
```

会真的花钱，按官方单价算。上限原定 ¥10，主跑之前改成了 ¥15，见[偏离表](results/deviations.md)。中途断了，同一条命令再跑一次就是续跑；要是被强行关掉、留下了 `results/run.lock`，先确认没有别的在跑，删掉它再续。

跑完以后，从原始回答另算一遍，和正式结果逐个数比：

```sh
node rounds/20/recompute/recompute-r20.mjs rounds/20/results
```

## 随机数

写法和[第 19 轮](../19/README.md#随机数和位置表)相同，种子 20：

| 用途 | 标签 | 做法 |
|---|---|---|
| 每个场景的往事次序 | `20\|sets\|场景` | 12 组按编号升序后打乱，取前 G 组 |
| 每两组往事的 A、B 位置 | `20\|pos\|场景\|第几对（从 0 数）` | `[A, B]` 打乱 |
| 每个配置的先后 | `20\|order\|阶段\|配置` | 按试次编号升序后打乱 |

「A」表示省事的那项放在 A。标签里没有配置名的，五个配置共用。
