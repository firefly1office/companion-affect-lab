# shadow-arms（影子臂）

这个工具在一个现成的"主动找人"循环旁边，计算另几种唤醒策略**本来会**怎么做。它**不改变**宿主的实际行为。设计和判据的来由见 [docs/methods.md](../../docs/methods.md) 第 4 节。

## 文件

| 文件 | 作用 |
|---|---|
| `arms.mjs` | 核心，都是纯函数：`probability`、`reduce`（单个 tick）、`canReseed`、`replay`（离线重建） |
| `gates.mjs` | 判据：G2 离线重建一致、G3b 复演臂复现宿主、G4 不越权、G5 覆盖、G6 不压没、G7 不空转、L1 输入活性 |
| `run-demo.mjs` | 在一份记录上跑完所有臂，打印判据报告 |
| `fixtures/make-synthetic.mjs` | 用一个玩具宿主生成 14 天的合成记录 |
| `fixtures/synthetic-week.json` | 上面那个脚本用默认参数生成的结果；测试会核对两者一致 |
| `arms.test.mjs` | 15 项测试 |

## 臂

```
S0  复演臂   不设概率，到了骰子就醒（p0 = 1 时应逐行等于宿主的实际决定）
S1  状态臂   P = clamp(p0·m, 0.05, 0.85)
             m = 1 + 0.6(social_hunger − 0.35) + 0.3(arousal_c − 0.5) + 0.2·p
S2  变体     同 S1，把 social_hunger 换成 longing
```

所有系数、上下限、冷却时长、时区和每日上限，都在 `DEFAULTS` 里，可以覆盖。

## 每个 tick 需要的输入

- `row`：`{t, tickId, viewOk, inputs, p0, rollDice, rollPick, skipReason, actuallyWoke, chosenChatKey, eventId}`
  - `rollDice`、`rollPick` 是宿主掷出的随机数，所有臂共用。
- `frame`：同一次检查里，宿主账本的只读快照：
  - `seed`：当天的次数、各会话的 `nextAt`、进行中的唤醒；
  - `events`：最近的事件及其结局；
  - `ready`：可选的会话；
  - `priority`：有优先理由的会话（跳过骰子）；
  - `pendingKeys`：正在唤醒中的会话；
  - `beganAt`：本次唤醒的开始时间。
- 只用数值、ID 和时间戳，不需要任何消息正文。

## 合成数据里故意放进去的"真实毛病"

- 过了午夜（约 01:30）才关机，第二天 10 点左右开机。所以长间隔落在同一个日期里，重播种只能是同日重播种（`sameDay: true`）。
- 一条更早一次重启留下的挂起事件，永远不会结算。旧规则会因此永久拒绝重播种。
- `longing` 恒为 1，模拟一个没接通的输入。
- 偶尔视图读失败，有时恰好碰上宿主真的叫了人，这时 S1/S2 的账本变成未知。
- 第 4 天记录器漏了一行。

## 运行

```sh
node run-demo.mjs --offline-p0 0.5
node --test
```

默认样例的预期输出：

```
ticks: 226
  S0: rows=220 reachedDice=102 wouldWake=123 null=6
  S1: rows=199 reachedDice=104 wouldWake=112 null=27
  S2: rows=199 reachedDice=104 wouldWake=112 null=27
reseeds: 2 (tick-15 sameDay, tick-176 sameDay)
PASS  G2_replay
FAIL  G3b_S0_replicates_host          <- 漏记的那一行之后，复演臂和宿主分叉了：G3b 抓到了漏记
PASS  G4_no_overreach
PASS  G5_coverage                     <- 漏记那天被判为不完整，不计入有效日
PASS  G6_S1_vs_S0
FAIL  G7_S1  [idle]  rail=0.97 spread=0.000         <- p0 = 1 时 S1 几乎一直贴着 0.85
FAIL  G7_S2  [not-wired]  rail=1.00 spread=0.000  dead=longing
  L1 longing: NOT LIVE (sd=0.0000)
offline p0=0.5: G7_S1 PASS [active] rail=0.00 spread=0.269
```

用 `makeWeek({dropDay: -1})` 生成一份不漏行的记录，G3b 就会通过（测试里有这一项）。

## 没有实现的

- **G1/G3a**：需要宿主自己的原始数据（单行回放、宿主骰点与闸门的对账），放在这里没有意义。
- **G6 的期望次数**：做了简化，按"优先唤醒记 1、到骰子记 P"来算，没有考虑额度的反馈。只用于描述。
- **L1**：只实现了"有没有变化"（标准差 > 0）。更强的版本要求输入随它所代表的事件而动，比如主人来消息之后 social_hunger 下降。这需要事件时间戳，这里没做。
- **持久化**（从上一条记录行读检查点、崩溃恢复）：留给调用方。`replay()` 只演示了"只用记录行就能重建"这件事。
