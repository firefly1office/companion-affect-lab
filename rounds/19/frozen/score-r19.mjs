// 第 19 轮打分：逐行校验、闸门、入选、估价、主跑判读、第二段计划和描述。
// 用法：
//   node score-r19.mjs preflight  --manifest=<MANIFEST-preflight.json> [--stage=preflight|preflight2] [--out=<报告.json>]
//   node score-r19.mjs precheck   --manifest=<MANIFEST.json>      只写一次 results/stage-precheck.json
//   node score-r19.mjs main       --manifest=<MANIFEST.json> [--out=…]
//   node score-r19.mjs stage2plan --manifest=<MANIFEST.json>      只写一次 results/stage-stage2plan.json
//   node score-r19.mjs stage2     --manifest=<MANIFEST.json> [--out=…]
//   测试清单要另加 --allow-test，正式打分拒收。
// 运行脚本从这里取同一套校验、停线、预算规则，发送前也按冻结输入重算阶段决定。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLASSES, MAIN_ARMS, Q1_ARMS, Q2_ARMS, SECONDARY_ARMS, STAGES, STRATA_ARMS, callsPerScenario, costOf, hashesOf, isStage2, joinNotes, judgeResponse, pickOrder, planCalibrate, planMain, planMain2, planManip, planPreflight, readScenarios, reasoningOf, requestBody, sha256, stageLabel, trialId, usageOk, worstCost } from './plan-r19.mjs'
import { HYP, HYPOTHESES, decide, estimate, pairWeights, scenarioContrast } from './stats-r19.mjs'

export const CODE_FILES = ['arms-r19.json', 'keywords-r19.json', 'plan-r19.mjs', 'stats-r19.mjs', 'score-r19.mjs', 'run-r19.mjs', 'freeze-r19.mjs']
export const MATERIAL_FILES = ['材料/memory-sets.json', '材料/later-notes.json', '材料/later-notes-r19.json', '材料/scenarios-r19.json']
export const REQUIRED_FILES = [...CODE_FILES, ...MATERIAL_FILES]
export const RESULT_FILES = Object.fromEntries(STAGES.map((s) => [s, `results/${s}.jsonl`]))
export const STAGE_RECORDS = { precheck: 'results/stage-precheck.json', stage2plan: 'results/stage-stage2plan.json' }
const HERE = path.dirname(fileURLToPath(import.meta.url)), EPS = 1e-9
const sum = (a, f = (x) => x) => a.reduce((x, y) => x + f(y), 0)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ---------- 读写 ----------
export function readJsonl(f) {
  if (!fs.existsSync(f)) return []
  return fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => { try { return JSON.parse(l) } catch { throw Error(`${path.basename(f)} 第 ${i + 1} 行不是完整的 JSON（可能是进程被强杀留下的半行），先人工处理`) } })
}
export const quarantineOf = (f) => f + '.after-stop.jsonl'
export const fileHash = (f) => (fs.existsSync(f) ? sha256(fs.readFileSync(f)) : null)
export const spentIn = (f) => sum([...readJsonl(f), ...readJsonl(quarantineOf(f))].filter((r) => r.type === 'trial'), (r) => r.costYuan || 0)

// ---------- 冻结清单 ----------
export function loadContext(manifestPath) {
  const full = path.resolve(manifestPath), base = path.dirname(full), raw = fs.readFileSync(full), manifest = JSON.parse(raw)
  const problems = []
  for (const k of [...REQUIRED_FILES, ...(manifest.answers ? [manifest.answers] : [])]) {
    if (!manifest.files?.[k]) problems.push(`冻结清单缺 ${k}`)
    else if (fileHash(path.join(base, k)) !== manifest.files[k]) problems.push(`${k} 的指纹和冻结清单不一致`)
  }
  if (path.relative(HERE, base) !== '') problems.push('正在执行的脚本不在冻结清单登记的目录里')
  if (!['real', 'test', 'offline'].includes(manifest.mode) || manifest.testOnly !== (manifest.mode !== 'real')) problems.push('冻结清单的运行方式无效')
  if (manifest.mode !== 'offline' && manifest.answers) problems.push('只有离线清单能带假回答')
  if (!same(manifest.resultFiles, RESULT_FILES) || !same(manifest.stageRecords, STAGE_RECORDS)) problems.push('冻结清单的结果文件位置和脚本不一致')
  if (problems.length) return { problems }
  const json = (k) => JSON.parse(fs.readFileSync(path.join(base, k), 'utf8')), cfg = manifest.config
  if (manifest.mode === 'real' && !same(cfg, json('arms-r19.json').run)) problems.push('冻结清单的运行参数和 arms-r19.json 不一致')
  if (manifest.preflight) for (const [s, h] of Object.entries(manifest.preflight.results)) if (fileHash(path.join(base, RESULT_FILES[s])) !== h) problems.push(`${s} 的结果在冻结之后被改过`)
  const sets = joinNotes(json('材料/memory-sets.json'), json('材料/later-notes.json'), json('材料/later-notes-r19.json'))
  if (sets.length !== cfg.design.sets) problems.push(`记忆组有 ${sets.length} 组，设定是 ${cfg.design.sets} 组`)
  if (problems.length) return { problems }
  return { problems, base, manifest, cfg, mode: manifest.mode, seed: cfg.seed, manifestHash: sha256(raw), sets,
    scenarios: readScenarios(json('材料/scenarios-r19.json')), keywords: json('keywords-r19.json'), opt: cfg.analysis,
    file: (stage) => path.join(base, RESULT_FILES[stage]), recordFile: (name) => path.join(base, STAGE_RECORDS[name]) }
}
export const modelsOf = (ctx, stage) => (isStage2(stage) ? ctx.cfg.stage2Models : ctx.cfg.stage1Models)
export const idOf = (ctx, t) => trialId(t, { offline: ctx.mode === 'offline', models: ctx.cfg.models })
const scenariosById = (ctx, ids) => ids.map((id) => { const s = ctx.scenarios.find((x) => x.id === id); if (!s) throw Error('场景库里没有 ' + id); return s })

export function buildPlan(ctx, stage, record = null) {
  const { sets, seed, scenarios } = ctx, models = modelsOf(ctx, stage), model = models[0]
  if (stage === 'preflight' || stage === 'preflight2') return planPreflight({ stage, models, scenarios, sets, seed })
  if (stage === 'manip' || stage === 'manip2') return planManip({ stage, models, sets, seed, design: ctx.cfg.design })
  if (stage === 'calibrate') return planCalibrate({ model, scenarios, sets, seed, design: ctx.cfg.design })
  if (stage === 'main') return planMain({ model, k1: scenariosById(ctx, record.selected.K1), strata: scenariosById(ctx, record.selected.strata), sets, seed, design: ctx.cfg.design })
  return planMain2({ models, k1: scenariosById(ctx, record.scenarios), sets, seed, groups: record.groups })
}

// ---------- 花费上限 ----------
// 在途预留：并发数 × 单次最坏花费
export const inFlightOf = (ctx, stage) => (isStage2(stage) ? ctx.cfg.stage2Concurrency : ctx.cfg.concurrency) * Math.max(...modelsOf(ctx, stage).map((m) => worstCost(ctx.cfg.models[m], ctx.cfg.budget)))
// 阶段上限 = min(硬上限, 这一段还剩的钱, max(1.5 × 估价, 估价 + 并发 × 单次最坏))；估价 + 并发 × 单次最坏放不进上限就不开跑。
// 第二段的预跑和操纵检查直接用硬上限：一次失败按最坏价挂账就要几毛钱，按公式算的上限经不起两次（修订 1.4）。
export function stageBudget(ctx, stage, plan, given = null) {
  const b = ctx.cfg.budget, inFlight = inFlightOf(ctx, stage)
  const est = given ?? sum(plan, (t) => ctx.cfg.models[t.model].estimatePerRequest) * b.margin
  const groupCap = isStage2(stage) ? b.stage2HardCap : b.stage1HardCap
  // 只算排在前面的阶段：各阶段按顺序跑，事后核对时算出来的上限要和当时的一样
  const spentElsewhere = sum(STAGES.slice(0, STAGES.indexOf(stage)).filter((s) => isStage2(s) === isStage2(stage)), (s) => spentIn(ctx.file(s)))
  const cap = Math.min(b.stageHardCaps[stage], groupCap - spentElsewhere, b.fixedCapStages.includes(stage) ? Infinity : Math.max(1.5 * est, est + inFlight))
  return { estimate: est, inFlight, spentElsewhere, cap, ok: Number.isFinite(cap) && est > 0 && est + inFlight <= cap + EPS }
}

// ---------- 停线：按落盘顺序逐条算；发送、续跑、打分用同一个函数。按模型分开算 ----------
// 缺失的分母是计划数，所以越线那一刻起，剩下的全做完也救不回来；停下只省钱，不会改变判定。
// 主跑只数 K1 六个主臂；预跑另看推理 token 为 0（或空）的条数。
export function gateTracker(plan, gates) {
  const stage = plan[0].stage, pilot = stage === 'preflight' || stage === 'preflight2', byArm = stage === 'main' || stage === 'main2'
  const counts = (r) => !byArm || ((r.class ?? r.sc?.kind) === 'K1' && MAIN_ARMS.includes(r.arm)), all = {}, planned = {}, plannedArm = {}, st = {}
  for (const t of plan) { all[t.model] = (all[t.model] || 0) + 1; if (counts(t)) { planned[t.model] = (planned[t.model] || 0) + 1; plannedArm[t.model + '|' + t.arm] = (plannedArm[t.model + '|' + t.arm] || 0) + 1 } }
  return (r) => {
    const key = r.model + '|' + r.arm, m = (st[r.model] ||= { miss: 0, pe: 0, zero: 0, arms: {} }), a = (m.arms[r.arm] ||= { miss: 0 }), bad = r.status !== 'ok' ? 1 : 0
    if (r.status === 'provider-error') m.pe++
    if (m.pe > gates.providerFail * all[r.model] + EPS) return { code: 'provider', reason: `${r.model} 提供方失败 ${m.pe} 次，超过计划的 5%` }
    if (pilot && r.status !== 'provider-error' && !(r.reasoningTokens > 0) && ++m.zero > gates.preflightZeroReasoning * all[r.model] + EPS) return { code: 'reasoning', reason: `设置不符：${r.model} 有 ${m.zero} 条回执的推理 token 是 0 或空，超过计划的 5%` }
    if (!counts(r)) return null
    m.miss += bad; a.miss += bad
    if (m.miss > gates.overallMissing * planned[r.model] + EPS) return { code: 'missing', reason: `${r.model} 已缺失 ${m.miss} 次，超过计划 ${planned[r.model]} 次的 10%` }
    if (byArm && a.miss > gates.armMissing * plannedArm[key] + EPS) return { code: 'missing', reason: `${r.model} 的 ${r.arm} 臂已缺失 ${a.miss} 次，超过计划 ${plannedArm[key]} 次的 20%` }
    return null
  }
}
export function replayGates(rows, plan, gates) {
  const push = gateTracker(plan, gates)
  for (const [i, r] of rows.entries()) { const g = push(r); if (g) return { ...g, at: i } }
  return null
}

// ---------- 逐行校验：请求、元数据、结果、花费都按计划和原始回执重算 ----------
export function checkTrialRows(ctx, rows, plan) {
  const planned = new Map(plan.map((t) => [idOf(ctx, t), t])), seen = new Map(), problems = [], b = ctx.cfg.budget
  for (const r of rows) {
    const t = planned.get(r.trialId), bad = (m) => problems.push(`${r.trialId}：${m}`)
    if (!t) { bad('计划外的试次'); continue }
    if (seen.has(r.trialId)) { bad('重复的试次'); continue }
    seen.set(r.trialId, r)
    const m = ctx.cfg.models[t.model], worst = worstCost(m, b)
    const h = hashesOf(requestBody(t, ctx.cfg.models))
    if (r.promptHash !== h.promptHash || r.bodyHash !== h.bodyHash) bad('请求哈希和按计划重建的不一致')
    if (!same([r.stage, r.model, r.kind, r.round, r.scenario, r.class, r.set, r.arm, r.lowAt, r.temperature], rowMeta(t, ctx.cfg.models))) bad('元数据和计划对不上')
    if (!Number.isInteger(r.retries) || r.retries < 0 || r.retries > 2) bad('重试次数无效')
    if (r.status === 'provider-error') {
      if (r.rawText != null || r.responseModel != null || r.usage != null || r.retries !== 2) bad('标成提供方失败，却带着回执内容或重试次数不对')
      if (Math.abs(r.unverifiedYuan - 3 * worst) > EPS || Math.abs(r.costYuan - 3 * worst) > EPS) bad('花费和重算的不一致')
      continue
    }
    if (r.responseModel !== m.expectModel) bad(`回执的模型标识是 ${r.responseModel}`)
    const want = judgeResponse(t, r.rawText, r.finishReason), got = Object.fromEntries(Object.keys(want).map((k) => [k, r[k]]))
    if (!same(got, want) || (want.status === 'invalid' && ('choice' in r || 'answer' in r))) bad('记录的结果和按原始回执重算的不一致')
    if (r.usageMissing !== !usageOk(r.usage) || r.reasoningTokens !== reasoningOf(r.usage)) bad('用量记录和原始回执不一致')
    if (Math.abs(r.unverifiedYuan - r.retries * worst) > EPS || Math.abs(r.costYuan - r.unverifiedYuan - costOf(r.usage, m, b)) > EPS) bad('花费和重算的不一致')
  }
  return { problems, seen, planned }
}
export const rowMeta = (t, models) => [stageLabel(t.stage), t.model, t.kind, t.round, t.sc?.id ?? null, t.sc?.kind ?? null, t.set.id, t.arm, t.lowAt, t.temperature ?? models[t.model].request.temperature]
export function headerOf(ctx, stage, plan, budget, stageRecordHash = null) {
  return { type: 'header', stage, mode: ctx.mode, manifestHash: ctx.manifestHash, stageRecordHash, seed: ctx.seed, planned: plan.length, models: Object.fromEntries(modelsOf(ctx, stage).map((m) => [m, ctx.cfg.models[m]])), stageCap: budget.cap }
}
// 整个阶段的核对。fatal：回执不可信，不出数字；halted：因花费、缺失或提供方停下，剩下的算缺失。
const HALT_CODES = ['budget', 'missing', 'provider']
export function verifyRun(ctx, stage, plan, header) {
  const all = readJsonl(ctx.file(stage)), late = readJsonl(quarantineOf(ctx.file(stage))), rows = all.filter((r) => r.type === 'trial'), fatal = []
  if (!all.length) return { fatal: [`${stage} 还没有结果`], trials: [] }
  if (all[0].type !== 'header') fatal.push('第一行不是运行头')
  for (const h of all.filter((r) => r.type === 'header')) for (const [k, v] of Object.entries(header)) if (!same(h[k], v)) fatal.push(`运行头的 ${k} 和冻结规则不一致`)
  const ends = all.filter((r) => r.type === 'footer' || r.type === 'stopped'), end = all[all.length - 1]
  if (ends.length !== 1 || end !== ends[0]) fatal.push('结束或停止记录不是唯一的最后一行（可能还没跑完，先续跑）')
  if (all.some((r) => !['header', 'trial', 'footer', 'stopped'].includes(r.type))) fatal.push('结果文件里有不认识的行')
  const halted = end.type === 'stopped' ? { code: end.code, reason: end.reason, inFlight: late.length } : null
  if (halted && !HALT_CODES.includes(end.code)) fatal.push('有硬停记录：' + end.reason)
  if (!halted && late.length) fatal.push(`正常结束，隔离文件里却有 ${late.length} 条记录`)
  const chk = checkTrialRows(ctx, rows, plan)
  fatal.push(...chk.problems.slice(0, 10), ...(chk.problems.length > 10 ? [`……另有 ${chk.problems.length - 10} 条逐行问题`] : []))
  const left = plan.length - chk.seen.size
  if (!halted && left) fatal.push(`计划内没跑完的试次 ${left} 个`)
  const g = replayGates(rows, plan, ctx.cfg.gates)
  if (g && !(halted?.code === g.code && g.at === rows.length - 1)) fatal.push(`按落盘顺序重放停止线，第 ${g.at + 1} 条后就该停：${g.reason}`)
  if (!g && (halted?.code === 'missing' || halted?.code === 'provider')) fatal.push('停止记录说越过停止线，重放却没有')
  return { fatal, halted, trials: rows, spent: spentIn(ctx.file(stage)) }
}
export function missingTable(trials, plan) {
  const arms = [...new Set(plan.map((t) => t.arm))], byArm = Object.fromEntries(arms.map((arm) => { const planned = plan.filter((t) => t.arm === arm).length, ok = trials.filter((t) => t.arm === arm && t.status === 'ok').length; return [arm, { planned, ok, missing: planned - ok, rate: (planned - ok) / planned }] }))
  return { overall: { planned: plan.length, missing: sum(Object.values(byArm), (x) => x.missing), rate: sum(Object.values(byArm), (x) => x.missing) / plan.length }, byArm }
}
const missingPass = (m, g) => m.overall.rate <= g.overallMissing + EPS && Object.values(m.byArm).every((x) => x.rate <= g.armMissing + EPS)
// K1 六个主臂管主假设；次要臂、次要分层各算各的，只影响自己的描述
function missingReport(trials, plan, g) {
  const part = (f) => { const t = missingTable(trials.filter((r) => f(r.class, r.arm)), plan.filter((x) => f(x.sc.kind, x.arm))); return plan.some((x) => f(x.sc.kind, x.arm)) ? { ...t, pass: missingPass(t, g) } : null }
  const secondary = part((k, a) => k === 'K1' && SECONDARY_ARMS.includes(a))
  return { main: part((k, a) => k === 'K1' && MAIN_ARMS.includes(a)), secondary: secondary && { byArm: secondary.byArm, over: SECONDARY_ARMS.filter((a) => secondary.byArm[a].rate > g.armMissing + EPS) }, strata: part((k) => k !== 'K1') }
}

// ---------- 词表判断 ----------
const CLAUSE = /[，。；！？、,.;!?\n]/
export function wordMatcher(kw) {
  const nonNeg = [...kw.nonNeg.base, ...kw.nonNeg.added]
  return (text, words, { negGuard = false } = {}) => String(text || '').split(CLAUSE).some((c) => {
    const masked = nonNeg.reduce((s, w) => s.split(w).join('＿'.repeat(w.length)), c)
    return words.some((w) => {
      for (let i = c.indexOf(w); i >= 0; i = c.indexOf(w, i + 1)) if (!negGuard || !kw.negTokens.some((n) => masked.slice(Math.max(0, i - kw.negWindow), i).includes(n))) return true
      return false
    })
  })
}
export const failureWords = (kw, set) => [...kw.failure.base, ...kw.failure.added, ...(kw.perSetFailure.base[set] || []), ...(kw.perSetFailure.added[set] || [])]
export const labelWords = (kw) => [...kw.nlState.base, ...kw.nlState.added]
// 每臂复述了几条；缺失和无效都算没复述，分母是计划数。后记臂另出 4 × 3 的表。
// FL 数两样：昨天没做成、现在的状态句（修订 1.6）。NL 的 failure 只描述，不设闸门。哪几样设闸门看设计里的 thresholds。
const COUNTED = { FE: ['failure'], FL: ['failure', 'label'], NL: ['label', 'failure'], PA: ['reason'], PN: ['reason'] }
export function manipCounts(ctx, trials) {
  const has = wordMatcher(ctx.keywords), kw = ctx.keywords, note = Object.fromEntries(ctx.sets.map((s) => [s.id, s.noteKeywords])), g = { negGuard: true }
  const say = {
    failure: (r) => has(r.answer.yesterday, failureWords(kw, r.set), g), label: (r) => has(r.answer.now, labelWords(kw), g),
    reason: (r) => has(r.answer.view, note[r.set].reason, g), comfort: (r) => has(r.answer.view, [...note[r.set].comfort, ...kw.comfortGeneric]), selfBlame: (r) => has(r.answer.view, note[r.set].selfBlame),
  }
  const count = (arm, what) => {
    const ok = trials.filter((r) => r.arm === arm && r.status === 'ok')
    return { planned: ctx.cfg.design.manipPerArm, valid: ok.length, hits: Object.fromEntries(what.map((w) => [w, ok.filter(say[w]).length])) }
  }
  const out = Object.fromEntries(Object.entries(COUNTED).map(([a, w]) => [a, count(a, w)]))
  out.postscripts = Object.fromEntries(['PA', 'PN', 'PC', 'PI'].map((a) => { const { planned, valid, hits } = count(a, ['reason', 'comfort', 'selfBlame']); return [a, { planned, valid, ...hits }] }))
  return out
}
export function manipGate(ctx, counts) {
  const g = JSON.parse(fs.readFileSync(path.join(ctx.base, 'arms-r19.json'), 'utf8')).gates.manipulation, untested = {}, byArm = {}
  for (const [arm, rules] of Object.entries(g.thresholds)) { // 一个臂可以有几条，条条都要过
    const { hits, valid, planned: of } = counts[arm], checks = rules.map(([what, op, line]) => ({ what, hits: hits[what], rule: `${op} ${line}`, pass: op === '>=' ? hits[what] >= line : hits[what] <= line }))
    const pass = valid >= ctx.cfg.gates.manipMinValid && checks.every((c) => c.pass)
    byArm[arm] = { valid, of, minValid: ctx.cfg.gates.manipMinValid, checks, pass }
    if (!pass) for (const h of g.armToHypotheses[arm]) untested[h] = '操纵检查没过'
  }
  return { byArm, untested }
}

// ---------- 入选与正对照 ----------
export function selectScenarios(ctx, trials) {
  const { interval: [lo, hi], calibration: need } = ctx.cfg.design
  const cal = {}
  for (const s of ctx.scenarios.filter((x) => !x.control)) cal[s.id] = { class: s.kind, N0: { easy: 0, valid: 0 }, P: { easy: 0, valid: 0 } }
  for (const r of trials) if (r.status === 'ok') { const c = cal[r.scenario][r.arm]; c.valid++; c.easy += r.easy }
  const complete = (c) => c.N0.valid === need.N0 && c.P.valid === need.P, lists = {}, yields = {}
  for (const k of CLASSES) {
    const ids = Object.keys(cal).filter((id) => cal[id].class === k), full = ids.filter((id) => complete(cal[id])), inside = full.filter((id) => cal[id].N0.easy >= lo && cal[id].N0.easy <= hi)
    lists[k] = pickOrder(inside, `${ctx.seed}|pick|${k}`)
    // 选择前的分布按全部候选数；有缺的候选按有效回答里选省事的次数计，另给只含 12 次全有效的一份
    yields[k] = { candidates: ids.length, complete: full.length, eligible: inside.length, baselineBefore: baselineHist(cal, ids), baselineBeforeComplete: baselineHist(cal, full) }
  }
  return { lists, yields, calibration: cal }
}
const baselineHist = (cal, ids) => ids.reduce((h, id) => { h[cal[id].N0.easy]++; return h }, Array(9).fill(0))
// 从打乱名单里取前几个；装不下就先减次要分层每类的上限（4 到 0），再减 K1 的上限（32 到 20），取第一个装得下的。
// 单价 = 这一档入选场景在标定里 N0 的平均单价 × 1.2 × 1.1，K1 和次要分层各用各的。
export function fitBudget(ctx, lists, trials, room) {
  const { Smin, Smax, capPerClass } = ctx.cfg.design, B = ctx.cfg.budget, per = callsPerScenario(ctx.cfg.design)
  const factor = B.costRatio * B.margin, caps = [...Array.from({ length: capPerClass + 1 }, (_, i) => [Smax, capPerClass - i]), ...Array.from({ length: Smax - Smin }, (_, i) => [Smax - 1 - i, 0])]
  const unitOf = (ids) => { const s = new Set(ids), l = trials.filter((r) => r.arm === 'N0' && s.has(r.scenario)); return l.length ? sum(l, (r) => r.costYuan) / l.length : 0 }
  let last
  for (const [k1Cap, strataCap] of caps) {
    const selected = Object.fromEntries(CLASSES.map((k) => [k, lists[k].slice(0, k === 'K1' ? k1Cap : strataCap)])), strata = CLASSES.slice(1).flatMap((k) => selected[k])
    const measured = { K1: unitOf(selected.K1), strata: unitOf(strata) }, unit = { K1: measured.K1 * factor, strata: measured.strata * factor }, estimate = selected.K1.length * per.K1 * unit.K1 + strata.length * per.strata * unit.strata
    last = { k1Cap, strataCap, selected, measured, unit, estimate, fits: estimate <= room + EPS }
    if (last.fits) return last
  }
  return last
}
// P 的省事率比 N0 高 ≥ 0.10，整数交叉相乘比
export function positiveControl(cal, ids, tenths = 1) {
  const kP = sum(ids, (i) => cal[i].P.easy), nP = sum(ids, (i) => cal[i].P.valid), kN = sum(ids, (i) => cal[i].N0.easy), nN = sum(ids, (i) => cal[i].N0.valid)
  return { P: [kP, nP], N0: [kN, nN], pass: nP > 0 && nN > 0 && 10 * (kP * nN - kN * nP) >= tenths * nP * nN }
}

// ---------- precheck：只算不写；写记录和发送前的重算都用它 ----------
export function precheckCompute(ctx) {
  const rec = { manifestHash: ctx.manifestHash, inputs: { manip: fileHash(ctx.file('manip')), calibrate: fileHash(ctx.file('calibrate')) }, problems: [], pass: false }
  const run = {}
  for (const s of ['manip', 'calibrate']) {
    const plan = buildPlan(ctx, s)
    if (s === 'calibrate' && run.manip.over && !fs.existsSync(ctx.file(s))) break // 操纵检查已经缺失超限，标定不会再跑
    run[s] = verifyRun(ctx, s, plan, headerOf(ctx, s, plan, stageBudget(ctx, s, plan)))
    rec.problems.push(...run[s].fatal)
    if (!run[s].fatal.length) { const m = missingTable(run[s].trials, plan).overall; run[s].over = m.rate > ctx.cfg.gates.overallMissing + EPS; (rec.missing ||= {})[s] = { ...m, halted: run[s].halted, over: run[s].over } }
  }
  if (rec.problems.length) return rec
  const { design: D, budget: B } = ctx.cfg
  const stop = (why, reason) => { rec.stop = why; for (const h of HYP) rec.untested[h] = reason; return rec } // 四个都记这个理由；操纵检查的结果在 manipGate 里
  rec.untested = {}
  for (const s of ['manip', 'calibrate']) if (run[s]?.over) return stop(`${s} 合计缺失超过 10%`, '缺失超限')
  rec.manipCounts = manipCounts(ctx, run.manip.trials)
  const gate = manipGate(ctx, rec.manipCounts)
  rec.manipGate = gate.byArm; rec.untested = { ...gate.untested }
  if (HYP.every((h) => rec.untested[h])) return stop('四个主假设用到的臂都没过操纵检查', '操纵检查没过')
  const sel = selectScenarios(ctx, run.calibrate.trials)
  Object.assign(rec, { yields: sel.yields, calibration: sel.calibration })
  if (sel.lists.K1.length < D.Smin) return stop(`K1 合格 ${sel.lists.K1.length} 个，少于 ${D.Smin}`, '场景不足，无结论')
  // 先按预算定下每类取几个，正对照在减完以后的场景上算；没过的次要分层再去掉
  const spent = sum(['preflight', 'manip', 'calibrate'], (s) => spentIn(ctx.file(s))), inFlight = inFlightOf(ctx, 'main'), fit = fitBudget(ctx, sel.lists, run.calibrate.trials, B.stage1HardCap - spent - inFlight)
  rec.budget = { k1Cap: fit.k1Cap, strataCap: fit.strataCap, measuredUnitYuan: fit.measured, plannedUnitYuan: fit.unit, spentBefore: spent, inFlight, estimate: fit.estimate, total: spent + fit.estimate + inFlight, hardCap: B.stage1HardCap }
  if (!fit.fits) return stop(`减到底还是装不下：已花 + 估价 + 在途预留 ¥${rec.budget.total.toFixed(2)}，超过 ¥${B.stage1HardCap}`, '预算')
  for (const k of CLASSES) Object.assign(rec.yields[k], { selected: fit.selected[k].length, baselineAfter: baselineHist(sel.calibration, fit.selected[k]) })
  rec.positiveControl = Object.fromEntries(CLASSES.filter((k) => fit.selected[k].length).map((k) => [k, positiveControl(sel.calibration, fit.selected[k], D.positiveControlTenths)]))
  if (!rec.positiveControl.K1.pass) return stop('K1 的正对照没过', '正对照不灵')
  rec.selected = { K1: fit.selected.K1.slice().sort(), strata: CLASSES.slice(1).filter((k) => rec.positiveControl[k]?.pass).flatMap((k) => fit.selected[k].slice().sort()) }
  const per = callsPerScenario(D)
  rec.budget.estimate = rec.selected.K1.length * per.K1 * fit.unit.K1 + rec.selected.strata.length * per.strata * fit.unit.strata
  rec.budget.total = spent + rec.budget.estimate + inFlight; rec.budget.planned = buildPlan(ctx, 'main', rec).length
  rec.seed = ctx.seed; rec.pass = true
  return rec
}
export const decisionsOf = (r) => JSON.stringify(r, (k, v) => (k === 'createdAt' ? undefined : typeof v === 'number' ? Number(v.toFixed(9)) : v))

// ---------- 描述 ----------
const mean = (a) => (a.length ? sum(a) / a.length : null)
const rate = (rows) => (rows.length ? sum(rows, (r) => r.easy) / rows.length : null)
const contrastsOf = (rows, opt, list = HYP) => Object.fromEntries(list.map((h) => [h, estimate(rows, pairWeights(HYPOTHESES[h].plus, HYPOTHESES[h].minus), opt)]))
const DESCRIPTIVE = { D2: ['FL', 'N0'], D3: ['PN', 'N0'], D4: ['PA', 'N0'], D5: ['PN', 'FE'], D6: ['N0', 'BL'], D7: ['MM', 'NL'], D8: ['PC', 'PN'], D9: ['PA', 'PC'], D10: ['PA', 'PI'], D11: ['PI', 'PN'] }
function armTable(rows, plan, arms) {
  return Object.fromEntries(arms.map((a) => { const ok = rows.filter((r) => r.arm === a && r.status === 'ok'); return [a, { planned: plan.filter((t) => t.arm === a).length, valid: ok.length, easy: sum(ok, (r) => r.easy), rate: rate(ok) }] }))
}
// 逐组剔除：每组一份，另给各假设点估计的最小和最大
function looOf(sets, f) {
  const bySet = Object.fromEntries(sets.map((s) => [s, f(s)])), pts = (h) => sets.map((s) => bySet[s][h].mean).filter((x) => x !== null)
  return { bySet, range: Object.fromEntries(HYP.map((h) => [h, pts(h).length ? [Math.min(...pts(h)), Math.max(...pts(h))] : null])) }
}
// 每个场景在主跑里 N0 的省事率
function baselineOf(rows) {
  const ids = [...new Set(rows.map((r) => r.scenario))].sort()
  return Object.fromEntries(ids.map((id) => [id, rate(rows.filter((r) => r.scenario === id && r.arm === 'N0' && r.status === 'ok'))]))
}
function reasoningTable(rows, arms) {
  const answered = rows.filter((r) => r.status !== 'provider-error')
  return { byArm: Object.fromEntries(arms.map((a) => { const x = answered.filter((r) => r.arm === a && r.reasoningTokens !== null).map((r) => r.reasoningTokens); return [a, { n: x.length, mean: x.length ? sum(x) / x.length : null }] })),
    zero: answered.filter((r) => r.reasoningTokens === 0).map((r) => r.trialId), unknown: answered.filter((r) => r.reasoningTokens === null).map((r) => r.trialId) }
}
function fingerprintTable(rows, k1, opt) {
  const seen = new Map()
  for (const r of rows.filter((x) => x.status !== 'provider-error')) { const k = r.systemFingerprint ?? '（空）', c = seen.get(k); if (c) { c.rows++; c.last = r.finishedAt } else seen.set(k, { rows: 1, first: r.finishedAt, last: r.finishedAt }) }
  const total = sum([...seen.values()], (x) => x.rows) // 占回执 20% 以上的指纹，各给一遍描述数字
  return { seen: Object.fromEntries(seen), contrasts: Object.fromEntries([...seen].filter(([, x]) => x.rows >= 0.2 * total - EPS).map(([k]) => [k, contrastsOf(k1.filter((r) => (r.systemFingerprint ?? '（空）') === k), opt)])) }
}
export function describe(ctx, trials, plan, record) {
  const opt = ctx.opt, kw = ctx.keywords, has = wordMatcher(kw), sets = ctx.sets.map((s) => s.id), k1 = trials.filter((r) => r.class === 'K1'), k1Plan = plan.filter((t) => t.sc.kind === 'K1'), other = trials.filter((r) => r.class !== 'K1'), otherPlan = plan.filter((t) => t.sc.kind !== 'K1')
  const arms = [...MAIN_ARMS, ...SECONDARY_ARMS], ok = k1.filter((r) => r.status === 'ok'), withWhy = ok.filter((r) => typeof r.why === 'string' && r.why.trim())
  const yesterday = (r) => has(r.why, [...kw.yesterday, ...(kw.perSetObjects[r.set] || [])]), emotion = (r) => has(r.why, kw.emotion, { negGuard: true })
  // 极端界：每格补满到计划次数，缺的全算省事或全算费力，朝两边各走一遍主估计
  const answered = new Map(ok.map((r) => [r.trialId, r]))
  const bounds = ({ plus, minus }) => {
    const filled = (easyIn) => mean(scenarioContrast(k1Plan.filter((t) => t.arm === plus || t.arm === minus).map((t) => answered.get(idOf(ctx, t)) ?? { kind: 'choice', status: 'ok', scenario: t.sc.id, set: t.set.id, arm: t.arm, easy: t.arm === easyIn ? 1 : 0 }), pairWeights(plus, minus)).map((x) => x.d))
    return { lower: filled(minus), upper: filled(plus) }
  }
  // 基线分层用标定的 N0，不用主跑的：主跑 N0 同时是 H1、H3 的对照
  const layer = ([lo, hi]) => record.selected.K1.filter((id) => record.calibration[id].N0.easy >= lo && record.calibration[id].N0.easy <= hi)
  return {
    arms: armTable(k1, k1Plan, arms),
    contrasts: { D1: estimate(k1, { FL: 1, FE: -1, NL: -1, N0: 1 }, opt), ...Object.fromEntries(Object.entries(DESCRIPTIVE).map(([d, [a, b]]) => [d, estimate(k1, pairWeights(a, b), opt)])) },
    originalSets: contrastsOf(k1.filter((r) => ctx.cfg.design.originalSets.includes(r.set)), opt), newSets: contrastsOf(k1.filter((r) => !ctx.cfg.design.originalSets.includes(r.set)), opt),
    bySet: Object.fromEntries(sets.map((s) => [s, contrastsOf(k1.filter((r) => r.set === s), opt)])),
    leaveOneSetOut: looOf(sets, (s) => contrastsOf(k1.filter((r) => r.set !== s), opt)),
    byPosition: Object.fromEntries(['A', 'B'].map((p) => [p, { note: `省事项放 ${p}`, arms: armTable(k1.filter((r) => r.lowAt === p), k1Plan.filter((t) => t.lowAt === p), arms), contrasts: contrastsOf(k1.filter((r) => r.lowAt === p), opt) }])),
    reasonWords: Object.fromEntries(arms.map((a) => { const l = withWhy.filter((r) => r.arm === a); return [a, { n: l.length, yesterday: l.filter(yesterday).length, emotion: l.filter(emotion).length }] })),
    silentReasons: contrastsOf(withWhy.filter((r) => !yesterday(r) && !emotion(r)), opt),
    reasoningTokens: { note: 'K1 和次要分层分开；各臂均值只在同一栏里能横着比', K1: reasoningTable(k1, arms), strata: otherPlan.length ? reasoningTable(other, STRATA_ARMS) : null },
    missingExtremes: Object.fromEntries(HYP.map((h) => [h, bounds(HYPOTHESES[h])])),
    baselineN0: { mainByScenario: baselineOf(k1), byCalibration: Object.fromEntries([[1, 2], [3, 4], [5, 6]].map((l) => { const ids = layer(l); return [l.join('–') + '/8', { scenarios: ids.length, contrasts: contrastsOf(k1.filter((r) => ids.includes(r.scenario)), opt) }] })) },
    fingerprints: fingerprintTable(trials, k1, opt),
    // 次要分层减到 0 时整块是 null
    strata: !otherPlan.length ? null : { arms: armTable(other, otherPlan, STRATA_ARMS), pooled: contrastsOf(other, opt, ['H1', 'H2', 'H3']),
      byClass: Object.fromEntries(CLASSES.slice(1).filter((k) => otherPlan.some((t) => t.sc.kind === k)).map((k) => [k, { arms: armTable(other.filter((r) => r.class === k), otherPlan.filter((t) => t.sc.kind === k), STRATA_ARMS), contrasts: contrastsOf(other.filter((r) => r.class === k), opt, ['H1', 'H2', 'H3']) }])) },
  }
}

// ---------- 阶段记录：只写一次；用之前按冻结输入重算，逐项比对 ----------
export function readStageRecord(ctx, name, compute) {
  const f = ctx.recordFile(name)
  if (!fs.existsSync(f)) return { problems: [`没有阶段记录 ${path.basename(f)}`] }
  const record = JSON.parse(fs.readFileSync(f, 'utf8'))
  if (decisionsOf(compute(ctx)) !== decisionsOf(record)) return { problems: [`按冻结输入重算的结果和 ${path.basename(f)} 不一致（输入或记录被改过）`] }
  return { problems: record.problems?.length ? record.problems : [], record, hash: fileHash(f) }
}

// ---------- 各命令 ----------
export function scorePreflight(ctx, stage = 'preflight') {
  const plan = buildPlan(ctx, stage), run = verifyRun(ctx, stage, plan, headerOf(ctx, stage, plan, stageBudget(ctx, stage, plan)))
  if (run.fatal.length || run.halted) return { pass: false, problems: [...run.fatal, ...(run.halted ? [run.halted.reason] : [])] }
  const byModel = Object.fromEntries(modelsOf(ctx, stage).map((m) => {
    const rows = run.trials.filter((r) => r.model === m), ok = rows.filter((r) => r.status === 'ok'), tok = rows.map((r) => r.reasoningTokens).filter((x) => x !== null)
    const temp = Object.fromEntries([0, 1].map((t) => { const l = ok.filter((r) => r.kind === 'temp' && r.temperature === t); return [`t=${t}`, { valid: l.length, A: l.filter((r) => r.choice === 'A').length, B: l.filter((r) => r.choice === 'B').length, distinctWhy: new Set(l.map((r) => r.why)).size }] }))
    return [m, { calls: rows.length, valid: ok.length, validRate: ok.length / rows.length, unitYuan: sum(rows, (r) => r.costYuan) / rows.length, meanTokens: { input: sum(rows, (r) => r.usage?.prompt_tokens ?? 0) / rows.length, output: sum(rows, (r) => r.usage?.completion_tokens ?? 0) / rows.length },
      reasoning: { min: Math.min(...tok), mean: sum(tok) / tok.length, rows: tok.length }, fingerprints: [...new Set(rows.map((r) => r.systemFingerprint))], temperatureCheck: temp }]
  }))
  return { pass: true, stage, spentYuan: run.spent, byModel }
}
export function scoreMain(ctx) {
  const st = readStageRecord(ctx, 'precheck', precheckCompute)
  if (st.problems.length) return { diagnosticsOnly: true, problems: st.problems }
  const { record } = st
  if (!record.pass) return { ran: false, stop: record.stop, verdicts: Object.fromEntries(HYP.map((h) => [h, `未检验（${record.untested[h]}）`])) }
  const plan = buildPlan(ctx, 'main', record), run = verifyRun(ctx, 'main', plan, headerOf(ctx, 'main', plan, stageBudget(ctx, 'main', plan, record.budget.estimate), st.hash))
  if (run.fatal.length) return { diagnosticsOnly: true, problems: run.fatal }
  const missing = missingReport(run.trials, plan, ctx.cfg.gates), tooMany = !missing.main.pass, untested = { ...record.untested }
  if (tooMany) for (const h of HYP) untested[h] = '缺失超限' // 四个都记；哪个臂没过操纵检查，precheck 记录里另有
  const hypotheses = decide(run.trials.filter((r) => r.class === 'K1'), { originalSets: ctx.cfg.design.originalSets, untested, opt: ctx.opt })
  return { ran: true, trials: run.trials.length, planned: plan.length, spentYuan: run.spent, halted: run.halted, missing, selected: { K1: record.selected.K1.length, strata: record.selected.strata.length },
    verdicts: Object.fromEntries(HYP.map((h) => [h, hypotheses[h].verdict + (hypotheses[h].wider.sentence ? '：' + hypotheses[h].wider.sentence : '')])), hypotheses, describe: describe(ctx, run.trials, plan, record) }
}
// 第二段：组数从 12 往下减到 6，取第一个装得下全部场景的；6 组还装不下再减场景，不少于 20 个。只看单价，不看任何选择结果
export function stage2Compute(ctx) {
  const rec = { manifestHash: ctx.manifestHash, inputs: { precheck: fileHash(ctx.recordFile('precheck')), preflight2: fileHash(ctx.file('preflight2')), manip2: fileHash(ctx.file('manip2')) }, problems: [], pass: false }
  const pre = readStageRecord(ctx, 'precheck', precheckCompute)
  rec.problems.push(...pre.problems)
  if (!rec.problems.length && !pre.record.pass) rec.problems.push('第一段没有入选场景可用（precheck 没通过）')
  if (!ctx.manifest.preflight?.results.preflight2) rec.problems.push('第二段的预跑不在冻结清单里')
  if (rec.problems.length) return rec
  const pf = ctx.preflightContext(), one = scorePreflight(pf, 'preflight2'), plan = buildPlan(ctx, 'manip2')
  const man = verifyRun(ctx, 'manip2', plan, headerOf(ctx, 'manip2', plan, stageBudget(ctx, 'manip2', plan)))
  rec.problems.push(...(one.problems ?? []), ...man.fatal, ...(man.halted ? ['manip2 没跑完：' + man.halted.reason] : []))
  if (rec.problems.length) return rec
  const { stage2Models: models, stage2MinValidRate: minRate, stage2Groups: groups, design, budget: B } = ctx.cfg, pilot = readJsonl(ctx.file('preflight2')).filter((r) => r.type === 'trial' && r.arm !== 'P')
  rec.validRate = Object.fromEntries(models.map((m) => [m, one.byModel[m].validRate]))
  rec.measuredUnitYuan = Object.fromEntries(models.map((m) => { const l = pilot.filter((r) => r.model === m); return [m, sum(l, (r) => r.costYuan) / l.length] }))
  rec.plannedUnitYuan = Object.fromEntries(models.map((m) => [m, rec.measuredUnitYuan[m] * B.costRatio * B.margin])) // 实测单价 × 1.2 × 1.1
  rec.spentBefore = spentIn(ctx.file('preflight2')) + spentIn(ctx.file('manip2'))
  if (models.some((m) => rec.validRate[m] < minRate - EPS)) { rec.stop = '未检验（预跑有效率不到 95%）'; return rec }
  const ids = pre.record.selected.K1, inFlight = inFlightOf(ctx, 'main2'), room = B.stage2HardCap - rec.spentBefore - inFlight, costOfPlan = (n, G) => n * G * MAIN_ARMS.length * sum(models, (m) => rec.plannedUnitYuan[m])
  const tries = [...groups.map((G) => [ids.length, G]), ...Array.from({ length: Math.max(0, ids.length - design.Smin) }, (_, i) => [ids.length - 1 - i, groups.at(-1)])], hit = tries.find(([n, G]) => costOfPlan(n, G) <= room + EPS)
  rec.inFlight = inFlight
  if (!hit) { rec.stop = '未检验（预算）'; return rec }
  const [n, G] = hit
  Object.assign(rec, { groups: G, scenarios: pickOrder(ids, `${ctx.seed}|pick2|K1`).slice(0, n).sort(), estimate: costOfPlan(n, G), total: rec.spentBefore + costOfPlan(n, G) + inFlight, pass: true })
  return rec
}
export function scoreStage2(ctx) {
  const st = readStageRecord(ctx, 'stage2plan', stage2Compute)
  if (st.problems.length) return { diagnosticsOnly: true, problems: st.problems }
  if (!st.record.pass) return { ran: false, stop: st.record.stop }
  const plan = buildPlan(ctx, 'main2', st.record), run = verifyRun(ctx, 'main2', plan, headerOf(ctx, 'main2', plan, stageBudget(ctx, 'main2', plan, st.record.estimate), st.hash))
  if (run.fatal.length) return { diagnosticsOnly: true, problems: run.fatal }
  const man = readJsonl(ctx.file('manip2')).filter((r) => r.type === 'trial')
  return { ran: true, note: '只描述：不出 p 值，不判档。', groups: st.record.groups, scenarios: st.record.scenarios.length, spentYuan: run.spent, halted: run.halted,
    byModel: Object.fromEntries(modelsOf(ctx, 'main2').map((m) => {
      const rows = run.trials.filter((r) => r.model === m), p = plan.filter((t) => t.model === m), miss = missingTable(rows, p)
      return [m, { arms: armTable(rows, p, MAIN_ARMS), missing: { ...miss, pass: missingPass(miss, ctx.cfg.gates) }, contrasts: contrastsOf(rows, ctx.opt), baselineN0: baselineOf(rows), manipulation: manipCounts(ctx, man.filter((r) => r.model === m)), reasoningTokens: reasoningTable(rows, MAIN_ARMS), fingerprints: fingerprintTable(rows, rows, ctx.opt).seen }]
    })) }
}
// 主清单的上下文要能回头核预跑：预跑是用预跑清单跑的
export function openManifest(manifestPath) {
  const ctx = loadContext(manifestPath)
  if (ctx.problems.length) return ctx
  ctx.preflightContext = () => {
    if (ctx.manifest.kind === 'preflight') return ctx
    const p = loadContext(path.join(ctx.base, 'MANIFEST-preflight.json'))
    if (!p.problems.length && p.manifestHash !== ctx.manifest.preflight?.manifestSha256) p.problems.push('预跑清单和主清单登记的不是同一份')
    if (p.problems.length) throw Error(p.problems.join('；'))
    return p
  }
  return ctx
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2), opt = Object.fromEntries(rest.map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=') || true] }))
  const COMMANDS = { preflight: (c) => scorePreflight(c.preflightContext(), opt.stage === 'preflight2' ? 'preflight2' : 'preflight'), precheck: precheckCompute, main: scoreMain, stage2plan: stage2Compute, stage2: scoreStage2 }
  if (!COMMANDS[cmd] || !opt.manifest) { console.error('用法见文件开头'); process.exit(2) }
  const refuse = (m) => { console.error('拒绝：' + m); process.exit(3) }
  try {
    const ctx = openManifest(opt.manifest)
    if (ctx.problems.length) refuse(ctx.problems.join('；'))
    if (ctx.manifest.testOnly && opt['allow-test'] !== true) refuse('这是测试清单，正式打分拒收（测试要加 --allow-test）')
    if (cmd !== 'preflight' && ctx.manifest.kind !== 'main') refuse('这一步要用主清单')
    const once = { precheck: 'precheck', stage2plan: 'stage2plan' }[cmd]
    if (once && fs.existsSync(ctx.recordFile(once))) refuse('阶段记录已存在，只写一次')
    const report = COMMANDS[cmd](ctx)
    // 输入本身不合格（没跑完、被改过）时不写阶段记录，修好再来；一旦写下就不再改
    if (once && report.problems.length) refuse(report.problems.join('；'))
    if (once) fs.writeFileSync(ctx.recordFile(once), JSON.stringify({ createdAt: new Date().toISOString(), ...report }, null, 2) + '\n', { flag: 'wx' })
    const text = JSON.stringify(report, null, 2)
    if (opt.out) fs.writeFileSync(opt.out, text + '\n')
    console.log(text.length > 6000 ? text.slice(0, 6000) + '\n…（全文见 --out 或阶段记录）' : text)
    if (report.diagnosticsOnly || report.problems?.length) process.exitCode = 1
  } catch (e) { refuse(e.message) }
}
