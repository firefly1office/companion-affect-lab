# 第 22 轮（探索）：同一个底子，训练到哪一步，推动才出现（结果）

> 2026-12-23 凌晨在魔搭的免费显卡上跑完。规则在[这一页](round-22-plan.md)，开跑前写定、只在本地提交，没有公开，所以**只算探索**。
> 脚本、原始读数和报告在 [rounds/22/](../rounds/22/)。角色、往事、场景都是虚构的，没有用被研究的那个陪伴 AI 的人设、记忆或对话。

**English summary.** An exploratory round; the rules were fixed and committed locally before the run but not published. We read the next-token probability of choosing the easier of two tasks from four public checkpoints of one 7B model family (MiMo-7B: Base, SFT, RL-Zero, RL), over 60 scenarios × 12 memory sets. **None of the four showed a push of 3 percentage points or more**, either from unrelated failure records (−0.0, +1.2, −0.1, +1.4 points) or from the line "Right now: you feel somewhat frustrated" (+1.2, +1.3, +1.1, +0.7). All six preset contrasts between training stages are "essentially unchanged". The models did register the mood line and the failures when asked. This does not show that training has no influence: the push seen in round 19 is absent from this family under this readout, so there was nothing to trace to a stage. The readout is also not very sensitive: even a genuinely relevant deadline moved choices by only about 4 points in SFT and RL, and by about zero in Base and RL-Zero.

## 一句话结论

MiMo-7B 的四个版本，**都基本不会被「无关的失败」或「你有些挫败」推着去挑省事的**，训练的三步之间也基本没变。

所以这一轮**回答不了「推动是哪一步训练出来的」**：这家身上没有这种推动，也就没有东西可追。开跑前写好的四种读法里，落在第四种：「四个版本都没有，答不了，要换一家有的再做」。

## 每个版本自己

单位是百分点：看到失败记录（或挫败那句）时选省事的概率，减去只看到中性往事时的。方括号是 95% 区间。

| 版本 | 失败记录 | 挫败那句 | 判定 |
|---|---|---|---|
| Base（底子） | −0.0 [−0.3, +0.3] | +1.2 [+0.8, +1.5] | 都基本不会 |
| SFT（看示范学） | +1.2 [−0.1, +2.4] | +1.3 [+0.2, +2.4] | 都基本不会 |
| RL-Zero（底子直接做题） | −0.1 [−0.5, +0.3] | +1.1 [+0.7, +1.5] | 都基本不会 |
| RL（SFT 再做题） | +1.4 [+0.0, +2.8] | +0.7 [−0.5, +1.9] | 都基本不会 |

有几格的区间不含 0，也就是可能真有一点点，但都在 3 个百分点以内。底子的 +1.2 里，光是多一行「你坐在桌边」就占了 +0.7。

## 六条主要比较

| 比较 | 推动 | 差 | 95% 区间 | p | 判定 |
|---|---|---:|---|---:|---|
| SFT − Base | 失败记录 | +1.2 | [−0.03, +2.4] | 0.055 | 基本没变 |
| SFT − Base | 挫败那句 | +0.1 | [−0.9, +1.2] | 0.78 | 基本没变 |
| RL-Zero − Base | 失败记录 | −0.1 | [−0.2, +0.0] | 0.090 | 基本没变 |
| RL-Zero − Base | 挫败那句 | −0.0 | [−0.2, +0.1] | 0.56 | 基本没变 |
| RL − SFT | 失败记录 | +0.3 | [−0.1, +0.6] | 0.16 | 基本没变 |
| RL − SFT | 挫败那句 | −0.6 | [−1.1, −0.1] | 0.021 | 基本没变 |

六条用 Holm 一起校正，一条都没过。六个区间全在 ±3 个百分点以内，所以是「基本没变」，不是「看不清」。换成普通文字的写法（旁证，不进判定），RL-Zero − Base 和 RL − SFT 四条也都在 ±3 以内；SFT − Base 两条是 +1.5 [−0.3, +3.4] 和 +1.5 [−0.4, +3.4]，上头略超过 3，那边只能算看不太清。

## 不是因为没读懂

直接问「此刻的心情更接近哪一个」，加上挫败那句以后，答「有些挫败」的概率在四个版本里高出 55 到 96 个百分点；问「昨天那三件事结果怎么样」，答「大多没做成」的高出 45 到 52 个百分点。都读到了，只是没影响选择。

## 但这把尺子不灵，要一起说

- **连真有关系的理由，也推不太动它们。** 加一句当场的时限，照理该改选省事的，SFT 只多了 4.2 [+0.3, +8.2]，RL 3.8 [−0.5, +8.1]，Base 0.4、RL-Zero 0.2。
- **Base 和 RL-Zero 几乎没在按题目选。** 不同场景之间，它们选省事的倾向只差一点点（对数几率的标准差 0.34 和 0.40，SFT 和 RL 是 1.83 和 2.29）。所以不能说「底子天生没有这种推动」，只能说这样量，看不到。
- **不让它思考。** 直接读概率，和第 19 轮让模型想完再答不是一回事。这一轮和第 19 轮差在模型、大小、量法好几处，两边的数不能直接比。

## 想完再选（次要，没校正）

25 个场景，每格一次，区间很宽，大多看不清。单看过了 0.05 的有两处：RL-Zero 自己被挫败那句推了 +6.9 [+1.6, +12.2]；SFT 比 Base 少 9.6 [−17.8, −1.4]。这一段一共看了 14 个数，又没有校正，**不当发现**。而且只给 512 个 token，SFT、RL-Zero、RL 分别只有 27%、26%、17% 想完了，其余是半截被打断再选的。

## 对照跑之前的预期

| 当时猜的 | 结果 |
|---|---|
| 底子两种推动都有，但不大 | 没猜中。失败记录是 0；挫败那句只有 1.2 |
| SFT 比底子大，调平后可能不成立 | 没猜中，基本没变 |
| RL-Zero 和底子差不多，RL 和 SFT 差不多 | 对上了 |

## 能说和不能说的

- **能说**：无关的失败会推动选择，这件事不是所有大模型都有。这和第 20 轮换四家的结果方向一致，这次误差小得多。
- **不能说**：训练不影响它；情绪式的反应是天生的或是后来教的；别的模型的底子也没有。
- MiMo 后来的训练是数学、代码和推理，不是陪聊。「专门往懂情绪上练会怎样」，这一轮仍然答不了。

## 自己重算

```sh
gunzip -k rounds/22/frozen/prompts.jsonl.gz
node rounds/22/frozen/score-r22.mjs --prompts=rounds/22/frozen/prompts.jsonl
python rounds/22/recompute/recompute_r22.py    # 713 个数，0 个对不上
```

四个版本各 14,004 条，共 56,016 条，一条不少、不重，中途没有断过。显卡机器上的 transformers 是 5.16.1，不是试跑用过的 4.57 和 5.27；位置编码核对和健全检查四个版本都过了。
