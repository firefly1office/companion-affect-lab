# companion-affect-lab

**English summary.** Two weeks of preregistered experiments on one long-running AI companion: an LLM wrapped by a host program that does memory retrieval, prompt assembly and proactive "should I reach out now?" ticks. The question: *does the companion's internal state (mood coordinates, social hunger, arousal…) change what it recalls, what it says, and when it reaches out?* Honest answer so far: **state → retrieval → the model reads back what it was shown is established. State → generation (round 14): mood words written into the prompt showed no detectable effect on everyday tone (formally inconclusive); the host's explicit behaviour lines derived from mood did change reply length, and the model reports the written mood when asked directly (exploratory).** **Memory → choice: shown in one model, mostly not reproduced in four others (one fictional character, only "easy job or hard job" tasks). In `deepseek-flash`, in a preregistered confirmatory round, a written record of unrelated past failures shifted a later choice toward the easier option (0.38 → 0.72), and so did a single status line (0.38 → 0.59); both also hold on newly written memory sets. On models from four other companies only GLM-5 showed both effects, and it passed the positive control exactly at the threshold; Qwen3.8-Flash and MiniMax-M2.5 were "not detected", and Kimi K2.5 could not be tested ([round 20](docs/round-20-results.md)). Rounds 21–23 are exploratory (rules fixed before the run but not published): no detectable change between two releases of the same base model ([round 21](docs/round-21-results.md)); essentially no push in four MiMo-7B checkpoints ([round 22](docs/round-22-results.md)); and inserting one sentence such as "I usually end up failing at things" into an otherwise identical train of thought moved seven of eight models 3–13 points toward the easier option, base models included; this holds for the four wordings tried, and none of the comparisons survives correction once wording counts as a source of error ([round 23](docs/round-23-results.md)). In a preregistered follow-up, one of four primary comparisons was confirmed: from the same Qwen3-8B base, adding the line "you feel somewhat frustrated" raised the share of thoughts citing mood as a reason more in the model trained by DeepSeek than in the one trained by Qwen (+20.7 points [15.1, 26.4]), which is about what they write, not why they choose; inserting general self-critical sentences the model itself had written was not detected, in `deepseek-flash` or in three base models, and neither was a record that differs only in whether things worked out ([round 24](docs/round-24-results.md)). In another preregistered round, with scenarios and entries reused from earlier rounds, the same failure entries, word for word, still moved `deepseek-flash` toward the easier option when the heading named another AI (+17.6 points [11.3, 23.9]) or a person (+16.7 [10.8, 22.7]) instead of "you" (+22.0 [12.3, 31.7]); averaged over the two, that is 0.78 times the push under "you" (95% range 0.55 to 1.24), and which heading pushes more was not resolved ([round 26](docs/round-26-results.md)). Another exploratory round asked something else: does the way a fictional character treats someone follow how it turned out last time, once she has written about that day in her own notebook? In `deepseek-flash` it followed only weakly when nothing pointed to the notebook (6.9 points), and more when one added line said that the notebook mentioned this person, without saying what was in it (20.1; difference +13.2 [5.4, 21.0]); she opened the notebook before acting in 98% of meetings with that line and in 6% without it ([round 27](docs/round-27-results.md)). That a later external explanation weakens the push, seen in round 18, did not replicate: not detected, +0.010 [−0.040, 0.060]. Not detected does not mean absent: any difference inside that interval remains plausible. See the [round 19 results](docs/round-19-results.md).** Several claims we once counted as evidence collapsed under independent re-analysis. For example, a "causal effect on generation" turned out to be fixed by the host's ranking in 140/160 items; on the 20 items where the model actually had a choice, it was 11/20, a coin flip. Other collapses came from a pairwise judge that mostly compared reply length, and from a persona card that forbade the very behaviour under test. This repo shares the [evidence ledger](docs/evidence-ledger.md), the [methods and the mistakes](docs/methods.md), [literature notes](docs/literature-notes.md), and two small zero-dependency tools: an [echo/template detector](tools/echo-detector/) and a [shadow-arm simulator with its pass/fail gates](tools/shadow-arms/). All data in this repo is synthetic.

---

## 问了什么

一个陪伴 AI 的内部状态（心情坐标、社交饥渴度、唤醒度等宿主里维护的数值），会不会改变下面三件事：

1. 它**想起**什么：检索时先摆哪几件旧事；
2. 它**说**什么：生成的回复内容；
3. 它**什么时候主动找人**。

被研究的是**一个长期运行的陪伴 AI**：一个商用大模型，外面包一层宿主程序，宿主负责记忆、拼提示和定时主动唤醒。研究由几个模型分工完成，分别负责设计、实现和验收，关键结论再交给另一个模型独立复算；人类维护者负责调度和拍板。

## 一句话答案

> **状态 → 检索 → 模型照着念：成立。状态 → 生成：心情词本身对日常语气没测到作用（无结论）；宿主由心情派生的显式指令会改变说话长短，被直接问心情时会照着说（探索性，见[第 14 轮](docs/round-14-state-to-generation.md)）。状态 → 主动找人的时机：正在用影子臂记录，还没有可以下的结论。**

更具体地说：

- **站得住**：情绪加权改变了"四件旧事里先摆哪两件"（40/40 组，宿主层交互 +0.500）；模型忠实提及摆给它的东西（158/160）；模型强烈跟随列表顺序（83.5%）。
- **塌了**：
  - 那个"状态对生成有因果作用"的结果，因果路径全在宿主排序那一步；
  - "状态不改变表达"的阴性结论，评者其实主要在比长度；
  - "两面依据能让它接住两面"的零效应，被角色卡里一条禁令混杂了；
  - "提升 19"只在自编题上成立。
- **站得住，但换了模型不一定还测得出**（预注册，都只用了一个虚构角色）。[第 19 轮](docs/round-19-results.md)，`deepseek-flash`：记录里写着和今天无关的失败，模型会更常选省事的那项，省事率 0.38 → 0.72；单独一行「【此刻】你有些挫败。」也会，0.38 → 0.59。两条都是换一批同类的记忆材料也看得到。[第 20 轮](docs/round-20-results.md)同样的题换四家公司的模型：只有智谱的 `glm-5` 也成立（正对照压着线过），千问、MiniMax 未检出，Kimi 没测成；我们事先猜多数会成立，猜错了。只测了「挑容易的还是难的」这类、平时不总选省事的场景，这不说明模型有情绪。
- **只算探索**（规则写在开跑前，但当时没有公开；都是虚构角色）。三轮都在追「为什么有的模型会被推动、有的不会」：
  - [第 21 轮](docs/round-21-results.md)，同一个底子的前后两版（DeepSeek、智谱各一对）：没看出变化。
  - [第 22 轮](docs/round-22-results.md)，MiMo-7B 训练不同阶段的四个版本：都基本没有这种推动，所以答不了「是哪一步训练出来的」。
  - [第 23 轮](docs/round-23-results.md)，往同一段思考里只插一句「我老是做砸」：八个模型里七个更往省事那边偏，多 3 到 13 个百分点，没做过对话后训练的底子也会；第八个看不清。只说试过的四种说法；第 24 轮换成模型自己写过的句子，没检出（见下）。插一句「我心情不好」，只有一个模型过了同样的线。
  - 「失败记录」是一整包：没做成、自责、撂下不干，混在一起，这几轮都分不开。
- **也只算探索，换了个问题**：[第 27 轮](docs/round-27-results.md)。那天这样待一个人，管用或者没用，夜里她自己往本子上写；隔一两天再见到他，还这样待他吗？`deepseek-flash` 演一个虚构角色：什么都不说，做法只跟着上回的结果变 6.9 个百分点；见面时只提一句「你的本子上写过老方。」，不说写了什么，变 20.1，多 13.2 [5.4, 21.0]，过了开跑前定的线。跟把旧事直接摆出来没看出差。那一句是我们递的，不能说她自己想起来了；跟着变也不等于学对了。
- **规则先公开再跑的确认**：[第 24 轮](docs/round-24-results.md)。四条主要比较只过了一条，我们事先猜四条都会过，猜错了三条。
  - **确认**：同一个千问底子，记录里多一行「你有些挫败」，思考里把心情写成理由的比例，DeepSeek 教的那个比千问教的多涨 20.7 个百分点 [15.1, 26.4]。说的是写出来的字，不是它选什么的原因。
  - **没检出**：往思考里插模型自己写过的笼统自评，`deepseek-flash` 是 +2.1 [0.2, 4.0]，四条一起校正以后没过；三个底子平均 −0.4 [−1.0, 0.3]。记录里只差「没成」和「成了」，+6.3 [−0.1, 12.6]。没检出不等于没有。
  - 整包的失败记录仍然推得动 `deepseek-flash`，+22.5 [14.6, 30.4]。是里面哪一样在推，还不知道。
- **抬头写成别人的失败，也推得动 `deepseek-flash`**，规则也是先公开再跑：[第 26 轮](docs/round-26-results.md)，还是虚构角色，还是「挑容易的还是难的」，场景和往事都是从前几轮用过的里头挑的，不是新材料。看过三条没做成的记录，跟看过三条平常的比，省事率多出来：抬头写「你」，22.0 个百分点 [12.3, 31.7]；正文一个字不动，抬头写另一个 AI，17.6 [11.3, 23.9]；写一个人，16.7 [10.8, 22.7]。两种别人平均是写「你」时的 0.78 倍 [0.55, 1.24]，过了事先写死的「一半以上」；哪边多出来更多，没看出来。所以不能说「非得是它自己的失败才推得动」，也不能说「谁的失败都一样」。这不说明它有自我，也不说明它替别人难过。
- **没有重现**：第 18 轮看到「补一段后来才知道原因在外面，推力变小」，第 19 轮换了场景、加了往事，判定是未检出：和中性后记差 +0.010 [−0.040, 0.060]。看不出来不等于没有，这个区间里的差都还说得通。
- **没数**：生成端需要新设计，每格都让模型真的有得选并平衡顺序；一套 96 题的密封盲测集尚未开封。

能证明的上限是"状态值 → 宿主排序 → 摆到模型面前的旧事先后"。它是否"感到"了什么，不在任何判据之内。

## 目录

| 路径 | 内容 |
|---|---|
| [记忆库应该替模型读懂多少？](exploratory/memory-understanding/) | 独立探索。为什么更能看懂最后一句，事实判断却没有提高？附四轮中文虚构对话、一次旧题小试和离线复算程序。 |
| [问它记不记得之前，先查查题目](exploratory/asking-about-the-past/) | 独立探索。同一段经历换个问法，两段相反的过去从全分不清到全分清；手记摆回去，动作变了，却没接着做。一个 4B 本地模型，附六份虚构数据和离线复算程序。 |
| [docs/evidence-ledger.md](docs/evidence-ledger.md) | 证据总账：站得住的、塌了的、还没数的，附数字和塌法 |
| [docs/round-14-state-to-generation.md](docs/round-14-state-to-generation.md) | 第 14 轮：写进提示的心情会不会改变它说什么（预注册、冻结、双评委；Q2 无结论，Q3 不通过，附探索性描述和这一轮自己犯的错） |
| [docs/round-16-18-memory-to-choice.md](docs/round-16-18-memory-to-choice.md) | 第 16–18 轮：写进记忆的失败会不会推动一个无关的选择，补一段后来的理解会不会减弱它（虚构角色；证据偏弱） |
| [rounds/16-18/](rounds/16-18/) | 第 16–18 轮的冻结脚本、材料、全部原始回答和重算脚本 |
| [docs/round-19-results.md](docs/round-19-results.md) | 第 19 轮**结果**：换新场景和 12 组记忆再测。H1、H3 成立：换一批同类的记忆材料也看得到；H4 未检出；H2 未检验 |
| [docs/round-19-preregistration.md](docs/round-19-preregistration.md) | 第 19 轮预注册：四个假设、判据、停止线、功效，跑之前就写死并公开 |
| [rounds/19/](rounds/19/) | 第 19 轮的冻结脚本和材料、材料的来历（含剔除的）、全部原始回答、独立重算脚本、功效模拟 |
| [docs/round-20-results.md](docs/round-20-results.md) | 第 20 轮**结果**：题目和提示不变，换阿里、月之暗面、智谱、MiniMax 四家的模型再测。只有智谱的 `glm-5` 成立，两家未检出，一家没测成 |
| [docs/round-20-preregistration.md](docs/round-20-preregistration.md) | 第 20 轮预注册：测谁、判据、闸门、花费，跑之前就公开 |
| [rounds/20/](rounds/20/) | 第 20 轮的设定、脚本、验收、全部原始回答和独立重算脚本 |
| [docs/round-21-results.md](docs/round-21-results.md) | 第 21 轮**结果**（探索）：同一个底子的前后两版，推动没看出变化。[规则](docs/round-21-plan.md)、[脚本和原始回答](rounds/21/) |
| [docs/round-22-results.md](docs/round-22-results.md) | 第 22 轮**结果**（探索）：MiMo-7B 的四个版本，都基本不会被推动。[规则](docs/round-22-plan.md)、[脚本和原始读数](rounds/22/) |
| [docs/round-23-results.md](docs/round-23-results.md) | 第 23 轮**结果**（探索）：一句「我老是做砸」推得动八个模型里的七个，没做过对话后训练的底子也会（只说试过的四种说法）。[规则](docs/round-23-plan.md)、[脚本和原始读数](rounds/23/) |
| [docs/round-24-results.md](docs/round-24-results.md) | 第 24 轮**结果**（确认）：四条主要比较过了一条，DeepSeek 教的千问更常拿心情当理由；另外三条没检出 |
| [docs/round-24-preregistration.md](docs/round-24-preregistration.md) | 第 24 轮预注册：四条主要比较、判据、把握、花费，跑之前就公开。[材料和程序](rounds/24/)、[原始读数](rounds/24/results/) |
| [docs/round-26-results.md](docs/round-26-results.md) | 第 26 轮**结果**（规则先公开再跑，`deepseek-flash`）：同一段失败，抬头换成别人，省事率还是多出来：另一个 AI 的 17.6 个百分点，一个人的 16.7，写「你」的 22.0。两种别人平均还剩一半以上，哪边更多没看出来 |
| [docs/round-26-preregistration.md](docs/round-26-preregistration.md) | 第 26 轮预注册：只换抬头，别的一字不差；怎么算、怎么说、什么时候停，跑之前就公开。[程序](rounds/26/)、[每条回答](rounds/26/results/) |
| [docs/round-27-results.md](docs/round-27-results.md) | 第 27 轮**结果**（探索）：那天的事她写在自己的本子里，再见面时只提一句「你的本子上写过老方。」，做法就更跟着上回的结果变，多 13.2 个百分点。前头两批里没过线的、没跑完的也写了。[规矩](rounds/27/rules.md)、[程序和原始回答](rounds/27/) |
| [docs/methods.md](docs/methods.md) | 预注册、密封盲测集、独立来源复核、影子臂与离线重建；"判据先拿真实状态试"的教训 |
| [docs/literature-notes.md](docs/literature-notes.md) | 文献笔记摘要（评价理论、建构论、动力学、测量、AI 情感计算、意识争议、社会性情绪） |
| [viewer/](viewer/) | 看原始回答的网页：第 19 到 22 轮的回答一对一对摆出来，变的和没变的都在。双击 `viewer/index.html` 就能看，不联网，中英两种界面 |
| [tools/echo-detector/](tools/echo-detector/) | 传声筒/模板检测器：系统提醒打开后，回复是否趋同于模板、是否照抄提醒原文 |
| [tools/shadow-arms/](tools/shadow-arms/) | 影子臂：`P(wake) = clamp(p0 × m(state))`，每臂各记各的账（次数上限、逐会话冷却），重播种规则（含 `sameDay`），以及通过线 G2–G7 和输入活性检查 L1 |

## 运行

只需要 Node.js 18 及以上，零依赖。

```sh
node --test                              # 在仓库根目录运行：两个工具 21 项，第 19 轮独立重算 36 项
node tools/echo-detector/cli.mjs tools/echo-detector/fixtures/templated.json
node tools/shadow-arms/run-demo.mjs --offline-p0 0.5
node rounds/16-18/recompute.mjs          # 从原始回答重算第 16–18 轮
node rounds/19/library/check.mjs         # 核第 19 轮的材料：从交稿重走筛选，对全部指纹
node rounds/19/results/compare.mjs       # 从原始回答重算第 19 轮，和正式结果逐个数比
node rounds/20/recompute/recompute-r20.mjs     # 从原始回答重算第 20 轮，和正式结果逐个数比（要 Node 22）
node viewer/check/verify.mjs             # 网页里的每条回答，和原始文件逐字节对（要 Node 22）
node rounds/20/frozen/verify-offline-r20.mjs   # 第 20 轮的脚本验收：不联网，用本机假服务器走完整条流程（要 Node 22）
```

各工具目录下的 README 说明了输入格式，以及合成数据上的预期输出。

## 不在这里的

- 任何真实对话、真实记忆、真实账本、真实人设卡。
- 宿主程序本身。工具里只保留了与宿主无关的通用逻辑。
- 那套 96 题密封集的题面和金标（未开封，也不会在这里公开）。

## 许可

代码采用 MIT 许可，见 [LICENSE](LICENSE)。文档可以自由引用，请注明出处。第 19 轮的材料和数据采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.zh-hans)。
