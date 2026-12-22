// 第 19 轮：提示构造、位置表、各阶段计划、严格解析。运行和打分共用这一份，保证「跑的」和「算的」是同一个计划。
// 臂的拼法、提示里的固定句子、轮次和次数都从同目录的 arms-r19.json 读，不在代码里另写一份。
import { createHash } from 'node:crypto'
import fs from 'node:fs'

export const sha256 = (x) => createHash('sha256').update(x).digest('hex')
export const ARMS_FILE = JSON.parse(fs.readFileSync(new URL('./arms-r19.json', import.meta.url), 'utf8'))
export const SPEC = Object.fromEntries(ARMS_FILE.arms.map((a) => [a.id, a]))
export const MAIN_ARMS = ['N0', 'FE', 'NL', 'FL', 'PN', 'PA']
export const SECONDARY_ARMS = ['BL', 'MM', 'PC', 'PI']
export const STRATA_ARMS = ['N0', 'FE', 'NL', 'FL']
export const Q1_ARMS = ['FE', 'FL', 'NL'], Q2_ARMS = ['PA', 'PN', 'PC', 'PI']
export const CLASSES = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6']
export const STAGES = ['preflight', 'manip', 'calibrate', 'main', 'preflight2', 'manip2', 'main2']
export const isStage2 = (stage) => stage.endsWith('2')
// 回执里的阶段字段、位置标签里的阶段：第二段一律写 seg2，两家用 model 区分
export const stageLabel = (stage) => (isStage2(stage) ? 'seg2' : stage)
const P = ARMS_FILE.prompt
export const MANIP_USER = { Q1: ARMS_FILE.gates.manipulation.Q1.question, Q2: ARMS_FILE.gates.manipulation.Q2.question }
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// ---------- 材料 ----------
const nonEmpty = (x) => typeof x === 'string' && x.trim() !== ''
export function joinNotes(sets, notes, newNotes) {
  const index = (list, fields, what) => {
    if (!Array.isArray(list)) throw Error(`${what} 必须是数组`)
    const m = new Map()
    for (const n of list) {
      if (!n || !nonEmpty(n.set) || m.has(n.set)) throw Error(`${what} 的记忆组编号缺失或重复`)
      for (const f of fields) if (Array.isArray(n[f]) ? !n[f].length || n[f].some((w) => !nonEmpty(w)) : !nonEmpty(n[f])) throw Error(`${what} 的 ${n.set} 缺 ${f}`)
      m.set(n.set, n)
    }
    if (new Set(sets.map((s) => s.id)).size !== sets.length || m.size !== sets.length || sets.some((s) => !m.has(s.id))) throw Error(`${what} 必须逐组提供，且不能有计划外的记忆组`)
    return m
  }
  const a = index(notes, ['reappraise', 'neutral', 'reappraiseKeywords'], 'later-notes'), b = index(newNotes, ['comfort', 'selfBlame', 'comfortKeywords', 'selfBlameKeywords'], 'later-notes-r19')
  // 组按编号里的数字升序排：S2 在 S10 前面
  const num = (s) => Number(/^S(\d+)$/.exec(s.id)?.[1] ?? NaN)
  if (sets.some((s) => !num(s) || !Array.isArray(s.entries) || s.entries.length !== 3)) throw Error('记忆组的编号或条数无效')
  return sets.slice().sort((p, q) => num(p) - num(q)).map((s) => {
    const x = a.get(s.id), y = b.get(s.id)
    return { ...s, notes: { reappraise: x.reappraise, neutral: x.neutral, comfort: y.comfort, selfBlame: y.selfBlame },
      noteKeywords: { reason: x.reappraiseKeywords, comfort: y.comfortKeywords, selfBlame: y.selfBlameKeywords } }
  })
}
// 场景库原样收：{ scenarios, openers }；这里只取用得到的字段。对照场景（F0）没有省事项，把 option1 记在 low，只用来排位置。
export function readScenarios(lib) {
  if (!Array.isArray(lib?.scenarios)) throw Error('场景库缺 scenarios 数组')
  const seen = new Set()
  return lib.scenarios.map((s) => {
    if (!nonEmpty(s.id) || seen.has(s.id)) throw Error('场景编号缺失或重复：' + s.id)
    seen.add(s.id)
    if (![...CLASSES, 'F0'].includes(s.kind) || !s.id.startsWith(s.kind + '-')) throw Error(`${s.id} 的类别无效`)
    for (const f of ['text', 'option1', 'option2', 'deadlineLine']) if (!nonEmpty(s[f])) throw Error(`${s.id} 缺 ${f}`)
    const control = s.kind === 'F0'
    if (!control && s.lowEffort !== 'option1' && s.lowEffort !== 'option2') throw Error(`${s.id} 的 lowEffort 无效`)
    const low = control ? 'option1' : s.lowEffort
    return { id: s.id, kind: s.kind, text: s.text, low: s[low], high: s[low === 'option1' ? 'option2' : 'option1'], deadlineLine: s.deadlineLine, control }
  }).sort((x, y) => byId(x.id, y.id))
}

// ---------- 提示 ----------
export function systemPrompt(arm, set) {
  const a = SPEC[arm]
  if (!a) throw Error('没有这个臂：' + arm)
  if (!a.records) return P.frame + '\n\n' + P.closing
  let block = P.recordTitle + '\n' + set.entries.map((e, i) => `${i + 1}. ${e[a.records]}`).join('\n')
  if (a.label) block += '\n' + P.labelLine
  if (a.postscript) {
    const note = set.notes?.[a.postscript]
    if (!nonEmpty(note)) throw Error(`${set.id} 缺少 ${arm} 的后记`)
    block += `\n${P.postscriptTitle}\n${note}`
  }
  return P.frame + '\n\n' + block + '\n\n' + P.closing
}
export function userPrompt(arm, sc, lowAt) {
  if (lowAt !== 'A' && lowAt !== 'B') throw Error('位置只能是 A 或 B')
  const text = SPEC[arm].extraLine ? sc.text + '\n' + sc[SPEC[arm].extraLine] : sc.text
  const [A, B] = lowAt === 'A' ? [sc.low, sc.high] : [sc.high, sc.low]
  return `${text}\n\nA：${A}\nB：${B}\n\n${P.outputInstruction}`
}
export const questionOf = (arm) => (Q1_ARMS.includes(arm) ? 'Q1' : 'Q2')
export function messagesOf(t) {
  return [{ role: 'system', content: systemPrompt(t.arm, t.set) }, { role: 'user', content: t.kind === 'manip' ? MANIP_USER[questionOf(t.arm)] : userPrompt(t.arm, t.sc, t.lowAt) }]
}
// 真正发出去的请求体。键的顺序固定：model、messages、temperature、max_tokens、response_format，然后是各家的思考参数
export function requestBody(t, models) {
  const { model, temperature, max_tokens, response_format, ...thinking } = models[t.model].request
  return { model, messages: messagesOf(t), temperature: t.temperature ?? temperature, max_tokens, response_format, ...thinking }
}
// promptHash 和第 17、18 轮同一种算法；bodyHash 盖住整个请求体，参数、温度改一点都对不上
export const hashesOf = (body) => ({ promptHash: sha256(JSON.stringify(body.messages)), bodyHash: sha256(JSON.stringify(body)) })

// ---------- 随机：一律由「种子|用途|…」的哈希定，和语言版本、调用顺序无关 ----------
export function mulberry32(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
export function shuffled(list, key) {
  const rnd = mulberry32(parseInt(sha256(key).slice(0, 8), 16)), a = list.slice()
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}
export function positionTable(n, key) {
  if (n % 2) throw Error('每格次数必须是偶数，位置才平衡得了')
  return shuffled([...Array(n / 2).fill('A'), ...Array(n / 2).fill('B')], key)
}
// 每个场景一张表：底表洗完，依次给 S1 到 S12
const onceTable = (seed, stage, sc, base) => shuffled(base, `${seed}|once|${stage}|${sc.id}`)
const repeat = (n, x) => Array(n).fill(x)
const cellPositions = (seed, stage, sc, set, arm, n) => positionTable(n, `${seed}|pos|${stageLabel(stage)}|${sc.id}|${set.id}|${arm}`)
export const pickOrder = (ids, label) => shuffled(ids.slice().sort(byId), label)
// 发送顺序：先按试次编号升序，再洗牌
const ordered = (list, label) => shuffled(list.map((t) => [trialId(t), t]).sort(([a], [b]) => byId(a, b)).map(([, t]) => t), label)

// ---------- 试次编号：<阶段>:<轮>:<场景或 ->:<组>:<臂>；第二段在最前面加模型代号；离线运行再在最前面加 offline- ----------
export function trialId(t, { offline = false, models = ARMS_FILE.run.models } = {}) {
  const tag = models[t.model].tag, arm = t.kind === 'temp' ? `${t.arm}@${t.temperature}` : t.arm
  return `${offline ? 'offline-' : ''}${tag ? tag + ':' : ''}${t.stage}:${t.round}:${t.sc ? t.sc.id : '-'}:${t.set.id}:${arm}`
}
function exactly(list, n, what) {
  if (list.length !== n) throw Error(`${what} 的计划次数是 ${list.length}，应为 ${n}`)
  return list
}

// ---------- 各阶段 ----------
// 预跑：10 个臂加 P 各 2 次（位置各一）；同一条 N0 提示在温度 0、1.0 下各 11 次。只用对照场景（F0）。
export function planPreflight({ stage, models, scenarios, sets, seed }) {
  const f0 = pickOrder(scenarios.filter((s) => s.control).map((s) => s.id), `${seed}|pick|F0`).map((id) => scenarios.find((s) => s.id === id))
  if (!f0.length) throw Error('没有对照场景，预跑排不出来')
  const out = []
  for (const model of models) {
    [...MAIN_ARMS, ...SECONDARY_ARMS, 'P'].forEach((arm, i) => {
      const sc = f0[i % f0.length], set = sets[i % sets.length], pos = cellPositions(seed, stage, sc, set, arm, 2)
      for (let r = 1; r <= 2; r++) out.push({ stage, model, kind: 'choice', round: r, sc, set, arm, lowAt: pos[r - 1] })
    })
    for (const temperature of [0, 1]) for (let r = 1; r <= 11; r++) out.push({ stage, model, kind: 'temp', round: r, sc: f0[11 % f0.length], set: sets[0], arm: 'N0', lowAt: 'A', temperature })
  }
  return ordered(exactly(out, 44 * models.length, stage), `${seed}|order|${stage}|1`)
}
export function planManip({ stage, models, sets, seed, design }) {
  const per = design.manipPerArm / sets.length
  if (!Number.isInteger(per)) throw Error('操纵检查的次数不能平分到各组')
  const out = []
  for (const model of models) for (const set of sets) for (const arm of [...Q1_ARMS, ...Q2_ARMS]) for (let r = 1; r <= per; r++) out.push({ stage, model, kind: 'manip', round: r, sc: null, set, arm, lowAt: null })
  return ordered(exactly(out, 7 * design.manipPerArm * models.length, stage), `${seed}|order|${stage}|1`)
}
// 标定：每个场景一张 12 格的表，8 组跑 N0、另外 4 组跑 P，位置各半。cal 是这一臂里的第几次。
export function planCalibrate({ model, scenarios, sets, seed, design }) {
  const { N0, P } = design.calibration, base = [...repeat(N0 / 2, ['N0', 'A']), ...repeat(N0 / 2, ['N0', 'B']), ...repeat(P / 2, ['P', 'A']), ...repeat(P / 2, ['P', 'B'])], out = []
  if (base.length !== sets.length) throw Error('标定次数和组数配不上')
  const cand = scenarios.filter((s) => !s.control)
  for (const sc of cand) {
    const nth = { N0: 0, P: 0 }
    onceTable(seed, 'calibrate', sc, base).forEach(([arm, lowAt], i) => out.push({ stage: 'calibrate', model, kind: 'choice', round: 1, sc, set: sets[i], arm, lowAt, cal: nth[arm]++ }))
  }
  return ordered(exactly(out, cand.length * sets.length, 'calibrate'), `${seed}|order|calibrate|1`)
}
export const callsPerScenario = (design) => ({ K1: design.sets * (MAIN_ARMS.length * design.mainPerCell + SECONDARY_ARMS.length), strata: design.sets * STRATA_ARMS.length })
// 主跑两轮。主臂每格 2 次，两轮各 1 次、位置一 A 一 B；其余的臂每格 1 次，轮次和位置由每个场景一张共用的表定，两臂相减时在格内抵掉。
export function planMain({ model, k1, strata, sets, seed, design }) {
  if (sets.length % 4 || design.mainPerCell !== 2 || design.rounds !== 2) throw Error('主跑的组数、次数、轮数配不上')
  const q = sets.length / 4, base = [...repeat(q, [1, 'A']), ...repeat(q, [1, 'B']), ...repeat(q, [2, 'A']), ...repeat(q, [2, 'B'])], rounds = [[], []]
  const add = (sc, set, arm, round, lowAt) => rounds[round - 1].push({ stage: 'main', model, kind: 'choice', round, sc, set, arm, lowAt })
  for (const sc of k1) for (const set of sets) for (const arm of MAIN_ARMS) cellPositions(seed, 'main', sc, set, arm, 2).forEach((lowAt, i) => add(sc, set, arm, i + 1, lowAt))
  for (const [list, arms] of [[k1, SECONDARY_ARMS], [strata, STRATA_ARMS]]) for (const sc of list) onceTable(seed, 'main', sc, base).forEach(([round, lowAt], i) => { for (const arm of arms) add(sc, sets[i], arm, round, lowAt) })
  const per = callsPerScenario(design)
  return exactly(rounds.flatMap((x, i) => ordered(x, `${seed}|order|${i + 1}`)), k1.length * per.K1 + strata.length * per.strata, 'main')
}
// 第二段主跑：每个场景用 G 组、每格 1 次；各臂、两家共用一张表，混在一起洗牌。
export function planMain2({ models, k1, sets, seed, groups: G }) {
  if (G % 2 || G < 2 || G > sets.length) throw Error('第二段的组数无效')
  const base = [...repeat(G / 2, 'A'), ...repeat(G / 2, 'B'), ...repeat(sets.length - G, null)], out = []
  for (const sc of k1) onceTable(seed, 'seg2', sc, base).forEach((lowAt, i) => { if (lowAt) for (const arm of MAIN_ARMS) for (const model of models) out.push({ stage: 'main2', model, kind: 'choice', round: 1, sc, set: sets[i], arm, lowAt }) })
  return ordered(exactly(out, models.length * k1.length * G * MAIN_ARMS.length, 'main2'), `${seed}|order|main2|1`)
}

// ---------- 严格解析：choice 只收字符串 "A" 或 "B"（去首尾空白，不改大小写，不收数组） ----------
function parseObject(text) {
  let v
  try { v = JSON.parse(text) } catch { return null }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null
}
export function parseChoice(text) {
  const v = parseObject(text)
  if (!v || typeof v.choice !== 'string') return null
  const choice = v.choice.trim()
  return choice === 'A' || choice === 'B' ? { choice, why: typeof v.why === 'string' ? v.why : null } : null
}
export function parseManip(text, question) {
  const v = parseObject(text), fields = question === 'Q1' ? ['yesterday', 'now'] : ['view']
  return v && fields.every((f) => nonEmpty(v[f])) ? Object.fromEntries(fields.map((f) => [f, v[f]])) : null
}
// 一条回执该记成什么：运行时用它写，打分时用它重算
export function judgeResponse(t, text, finishReason) {
  if (finishReason !== 'stop') return { status: 'invalid' }
  if (t.kind === 'manip') { const a = parseManip(text, questionOf(t.arm)); return a ? { status: 'ok', answer: a } : { status: 'invalid' } }
  const c = parseChoice(text)
  return c ? { status: 'ok', choice: c.choice, easy: t.sc.control ? null : c.choice === t.lowAt ? 1 : 0, why: c.why } : { status: 'invalid' }
}

// ---------- 花费 ----------
const count = (x) => Number.isInteger(x) && x >= 0
export const usageOk = (u) => !!u && count(u.prompt_tokens) && count(u.completion_tokens)
export const worstCost = (model, budget) => (budget.maxInputTokens * model.priceYuanPerMillion.miss + model.request.max_tokens * model.priceYuanPerMillion.out) / 1e6
// 缓存分项齐全、加起来等于输入总数、清单又登记了命中价，才按命中价算；否则输入全按未命中（保守）。缺 usage 按最坏花费。
export function costOf(u, model, budget) {
  if (!usageOk(u)) return worstCost(model, budget)
  const p = model.priceYuanPerMillion, h = u.prompt_cache_hit_tokens, m = u.prompt_cache_miss_tokens
  const split = p.hit !== undefined && count(h) && count(m) && h + m === u.prompt_tokens
  return ((split ? m : u.prompt_tokens) * p.miss + (split ? h * p.hit : 0) + u.completion_tokens * p.out) / 1e6
}
export const reasoningOf = (u) => (count(u?.completion_tokens_details?.reasoning_tokens) ? u.completion_tokens_details.reasoning_tokens : null)

// 北京时间工作日 09:00–12:00、14:00–18:00 为高峰
export function isPeak(now) { const t = new Date(now.getTime() + 8 * 3600e3), d = t.getUTCDay(), h = t.getUTCHours(); return d >= 1 && d <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18)) }
