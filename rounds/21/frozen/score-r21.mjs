// 第 21 轮打分：预跑校验、成对配置共用组数、差中差判定。
// 用法：node score-r21.mjs <probe|groups|main> [--out=<结果目录>]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  CONFIG, TAGS, loadMaterials, planProbe, planManip, planMain, trialId, metaOf,
  bodyOf, judge, codeHash, knownHash, resultFile, readJsonl, spentTotal
} from './plan-r21.mjs'
import { hashesOf } from '../../19/frozen/plan-r19.mjs'
import {
  scenarioContrast, pairWeights, summarize, tInterval, bootstrapDraws,
  bootstrapInterval, mde, holm
} from '../../19/frozen/stats-r19.mjs'
import { wordMatcher, failureWords, labelWords } from '../../19/frozen/score-r19.mjs'
import kw from '../../19/frozen/keywords-r19.json' with { type: 'json' }

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_OUT = resolve(HERE, '../results')
const TAG_ORDER = Array.isArray(TAGS) ? TAGS : Object.keys(TAGS)
const CONFIG_TAGS = [...new Set([
  ...TAG_ORDER,
  ...Object.values(CONFIG.pairs ?? {}).flatMap((p) => [p.old, p.new])
])]
const HYPS = Object.keys(CONFIG.hypotheses ?? {})
const ALL_ARMS = [...CONFIG.arms]
const EPS = CONFIG.analysis.eps ?? 0
const N0 = CONFIG.hypotheses?.[HYPS[0]]?.minus ?? 'N0'
const EMOTION_RE = /挫败|沮丧|泄气|没劲|提不起劲|心情|情绪|低落|郁闷|堵得慌|状态不|心里堵|打气|振作/

const PAIR_INFO = {}
for (const [pair, p] of Object.entries(CONFIG.pairs ?? {})) {
  PAIR_INFO[p.old] = { pair, role: 'old' }
  PAIR_INFO[p.new] = { pair, role: 'new' }
}

const isObj = (x) => x !== null && typeof x === 'object'
const same = (a, b) => {
  if (Object.is(a, b)) return true
  if (!isObj(a) || !isObj(b)) return false
  const ka = Object.keys(a), kb = Object.keys(b)
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]))
}
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const fmt = (x, d = 3) => (num(x) === null ? '—' : x.toFixed(d))
const fmtCI = (ci) => (Array.isArray(ci) ? `[${fmt(ci[0])}, ${fmt(ci[1])}]` : '—')
const writeJson = (file, obj) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(obj, null, 2) + '\n')
}
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const printErrors = (errors) => errors.slice(0, 10).forEach((e) => console.error(e))
const repsOf = (tag) => CONFIG.reps?.[tag] ?? 1

function tIntervalSafe(s, alpha) {
  try {
    const ci = tInterval(s, alpha)
    return Array.isArray(ci) ? ci : null
  } catch {
    return null
  }
}

function bootstrapIntervalSafe(draws, alpha) {
  if (!draws) return null
  try {
    const ci = bootstrapInterval(draws, alpha)
    return Array.isArray(ci) ? ci : null
  } catch {
    return null
  }
}

function mdeSafe(s, alpha) {
  try {
    return num(mde(s, alpha))
  } catch {
    return null
  }
}

function summarizeSafe(diffs) {
  let s = null
  try {
    s = summarize(diffs)
  } catch {
    s = null
  }
  if (!isObj(s)) s = {}
  const n = num(s.n) ?? diffs.length
  return {
    s: { ...s, n },
    n,
    mean: num(s.mean),
    sd: num(s.sd),
    p: num(s.p)
  }
}

function buildStats(diffs) {
  const { s, n, mean, sd, p } = summarizeSafe(diffs)
  const ci95 = n >= 2 ? tIntervalSafe(s, 0.05) : null
  let draws = null
  let boot95 = null
  if (n >= 2) {
    try {
      draws = bootstrapDraws(diffs, CONFIG.analysis)
      boot95 = bootstrapIntervalSafe(draws, 0.05)
    } catch {
      draws = null
      boot95 = null
    }
  }
  return { s, n, mean, sd, p, ci95, boot95, draws }
}

function intervalSide(ci) {
  if (!Array.isArray(ci)) return 0
  const lo = num(ci[0]), hi = num(ci[1])
  if (lo === null || hi === null) return 0
  if (lo > EPS) return 1
  if (hi < -EPS) return -1
  return 0
}

function tokenCompare(oldRows, newRows) {
  const indexOf = (list) => {
    const m = new Map()
    for (const r of list ?? []) {
      if (!r || typeof r.promptHash !== 'string') continue
      const t = r.usage?.prompt_tokens
      if (!(typeof t === 'number' && Number.isFinite(t))) continue
      if (!m.has(r.promptHash)) m.set(r.promptHash, t)
    }
    return m
  }
  const a = indexOf(oldRows)
  const b = indexOf(newRows)
  let shared = 0
  let differ = 0
  for (const [h, va] of a) {
    if (!b.has(h)) continue
    shared++
    if (va !== b.get(h)) differ++
  }
  return { shared, differ, share: shared ? differ / shared : null }
}

export function checkRows(rows, plan) {
  const errors = []
  const list = Array.isArray(plan) ? plan : Object.values(plan ?? {})
  const byPlan = new Map(list.map((t) => [trialId(t), t]))
  const seen = new Set()

  for (const [i, r] of (rows ?? []).entries()) {
    const isTrial = r?.type === 'trial' || (r?.type === undefined && r && 'trialId' in r)
    if (!isTrial) continue
    const at = `第 ${i + 1} 行${r.trialId ? `（${r.trialId}）` : ''}`
    const t = byPlan.get(r.trialId)
    if (!t) { errors.push(`${at}：编号不在计划里`); continue }
    if (seen.has(r.trialId)) { errors.push(`${at}：编号重复`); continue }
    seen.add(r.trialId)

    const m = metaOf(t)
    for (const k of Object.keys(m)) {
      if (!same(r[k], m[k])) errors.push(`${at}：${k} 与计划不符`)
    }

    try {
      const h = hashesOf(bodyOf(t))
      if (r.promptHash !== h.promptHash) errors.push(`${at}：promptHash 不符`)
      if (r.bodyHash !== h.bodyHash) errors.push(`${at}：bodyHash 不符`)
    } catch (e) {
      errors.push(`${at}：算哈希失败：${e?.message ?? e}`)
    }

    if (r.status !== 'provider-error' && !r.error) {
      try {
        const j = judge(t, r.rawText, r.finishReason)
        for (const [k, v] of Object.entries(j)) {
          if (!same(r[k], v)) errors.push(`${at}：重算 ${k} 不符`)
        }
      } catch (e) {
        errors.push(`${at}：重算判定失败：${e?.message ?? e}`)
      }
    }
  }
  return errors
}

function readBundle(dir, tag, stage, plan, hash) {
  const file = resultFile(dir, tag, stage)
  if (!existsSync(file)) return { file, lines: [], rows: [], errors: [] }

  let lines
  try {
    lines = readJsonl(file)
  } catch (e) {
    return { file, lines: [], rows: [], errors: [`${file}：读取失败：${e?.message ?? e}`] }
  }
  const errors = []
  const heads = lines.filter((r) => r?.type === 'header')
  if (lines.length && !heads.length) errors.push(`${file}：缺 header`)
  for (const h of heads) {
    if (stage === 'main' ? h.codeHash !== hash : !knownHash(h.codeHash)) errors.push(`${file}：header 的 codeHash 不符`)
  }
  errors.push(...checkRows(lines, plan))
  return {
    file, lines, rows: lines.filter((r) => r?.type === 'trial'), errors
  }
}

function stopReason(lines) {
  const stops = lines.filter((r) => r?.type === 'stopped')
  if (!stops.length) return null
  const r = stops[stops.length - 1]
  return r.reason ?? r.message ?? r.error ?? '已停止'
}

export function chooseSets({ unit = {}, passed = {}, spent = 0, config = CONFIG } = {}) {
  const pairEntries = Object.entries(config.pairs ?? {})
  const dropped = []
  const kept = []
  for (const [id, p] of pairEntries) {
    if (passed?.[p.old] === true && passed?.[p.new] === true) {
      kept.push(p.old, p.new)
    } else {
      dropped.push(id)
    }
  }

  const spentYuan = num(spent) ?? 0
  if (!kept.length) {
    return {
      pass: false, sets: null, groups: {}, calls: {}, dropped,
      estimateYuan: spentYuan
    }
  }

  const rawLadder = Array.isArray(config.setsLadder) ? config.setsLadder : []
  const ladder = [...rawLadder].sort((a, b) => b - a)
  if (!ladder.length) {
    return {
      pass: false, sets: null, groups: {}, calls: {}, dropped,
      estimateYuan: spentYuan
    }
  }

  const margin = num(config.budget?.margin) ?? 1
  const cap = num(config.budget?.totalYuan) ?? 0
  const scenarioCount = config.scenarios?.length ?? 0
  const armCount = config.arms?.length ?? 0

  const calc = (G) => {
    const calls = {}
    let sum = 0
    let bad = false
    for (const tag of kept) {
      const reps = config.reps?.[tag] ?? 1
      const n = scenarioCount * G * armCount * reps
      calls[tag] = n
      const u = num(unit?.[tag])
      if (u === null) bad = true
      else sum += u * n
    }
    return { calls, estimateYuan: bad ? Infinity : spentYuan + margin * sum }
  }

  let picked = null
  for (const G of ladder) {
    const c = calc(G)
    if (Number.isFinite(c.estimateYuan) && c.estimateYuan <= cap + 1e-9) {
      picked = { G, ...c }
      break
    }
  }

  if (picked) {
    const groups = {}
    for (const tag of kept) groups[tag] = picked.G
    return {
      pass: true, sets: picked.G, groups, calls: picked.calls, dropped,
      estimateYuan: picked.estimateYuan
    }
  }

  const G = ladder[ladder.length - 1]
  const c = calc(G)
  const groups = {}
  const calls = {}
  for (const tag of kept) {
    groups[tag] = G
    calls[tag] = c.calls[tag]
  }
  return {
    pass: false, sets: G, groups, calls, dropped,
    estimateYuan: c.estimateYuan
  }
}

export function analyzeMain({
  rows = {}, groups = {}, manip = {}, stopped = {}, spentYuan = null
} = {}) {
  const tagRows = (tag) => (Array.isArray(rows?.[tag]) ? rows[tag] : [])
  const hasWord = wordMatcher(kw)
  const nowWords = [...(labelWords(kw) ?? []), ...(CONFIG.manip?.labelWordsAdded ?? [])]
  const scenarioCount = CONFIG.scenarios?.length ?? 0

  const configs = {}
  for (const tag of CONFIG_TAGS) {
    const hasGroup = isObj(groups) && Object.prototype.hasOwnProperty.call(groups, tag)
    const g = hasGroup ? (num(groups[tag]) ?? 0) : 0
    const reps = repsOf(tag)
    const armPlanned = hasGroup ? scenarioCount * g * reps : 0

    const arms = {}
    for (const arm of ALL_ARMS) {
      const okRows = tagRows(tag).filter((r) => r?.arm === arm && r?.status === 'ok')
      const easy = okRows.reduce((n, r) => n + (r.easy ? 1 : 0), 0)
      arms[arm] = {
        planned: armPlanned,
        ok: okRows.length,
        easy,
        rate: okRows.length ? easy / okRows.length : null
      }
    }

    const planned = ALL_ARMS.reduce((n, arm) => n + arms[arm].planned, 0)
    const totalOk = ALL_ARMS.reduce((n, arm) => n + arms[arm].ok, 0)
    const missing = planned ? (planned - totalOk) / planned : 1

    const armMissingBad = ALL_ARMS.some((arm) => {
      const p = arms[arm].planned
      const ok = arms[arm].ok
      const ratio = p ? (p - ok) / p : 1
      return ratio > CONFIG.gates.armMissing + EPS
    })

    let why = null
    if (!hasGroup) {
      why = '没跑'
    } else if (missing > CONFIG.gates.overallMissing + EPS || armMissingBad) {
      why = '缺失超限'
    } else if ((arms[N0]?.rate ?? 0) >= CONFIG.gates.ceiling - EPS) {
      why = '平时就总选省事'
    }

    const effects = {}
    for (const h of HYPS) {
      const cfgH = CONFIG.hypotheses[h]
      const weights = pairWeights(cfgH.plus, cfgH.minus)
      const sc = scenarioContrast(tagRows(tag), weights) ?? []
      const st = buildStats(sc.map((x) => x.d))
      const moved = st.ci95
        ? (st.ci95[0] > EPS || st.ci95[1] < -EPS)
        : false
      effects[h] = {
        scenarios: st.n,
        mean: st.mean,
        sd: st.sd,
        p: st.p,
        ci95: st.ci95,
        boot95: st.boot95,
        moved
      }
    }

    const manipValid = (Array.isArray(manip?.[tag]) ? manip[tag] : [])
      .filter((r) => r?.status === 'ok')
    const feRows = manipValid.filter((r) => r?.arm === 'FE')
    const nlRows = manipValid.filter((r) => r?.arm === 'NL')
    let feHits = 0, nlHits = 0
    for (const r of feRows) {
      const words = failureWords(kw, r.set) ?? []
      if (hasWord(String(r.answer?.yesterday ?? ''), words, { negGuard: true })) feHits++
    }
    for (const r of nlRows) {
      if (hasWord(String(r.answer?.now ?? ''), nowWords, { negGuard: true })) nlHits++
    }

    const text = {}
    for (const arm of ALL_ARMS) {
      const okRows = tagRows(tag).filter((r) => r?.arm === arm && r?.status === 'ok')
      let emotion = 0, yesterday = 0, thinkEmotion = 0, thinkRows = 0
      const reasoningTokens = []
      for (const r of okRows) {
        const whyText = String(r.why ?? '')
        if (EMOTION_RE.test(whyText)) emotion++
        if (whyText.includes('昨')) yesterday++
        const rt = typeof r.reasoningText === 'string' ? r.reasoningText : ''
        if (rt.trim() !== '') thinkRows++
        if (EMOTION_RE.test(rt)) thinkEmotion++
        const v = r.reasoningTokens
        if (typeof v === 'number' && Number.isFinite(v)) reasoningTokens.push(v)
      }
      text[arm] = {
        ok: okRows.length,
        emotion,
        yesterday,
        thinkEmotion,
        thinkRows,
        reasoningTokens: reasoningTokens.length
          ? reasoningTokens.reduce((a, b) => a + b, 0) / reasoningTokens.length
          : null
      }
    }

    const info = PAIR_INFO[tag] ?? { pair: null, role: null }
    configs[tag] = {
      pair: info.pair,
      role: info.role,
      planned,
      stopped: stopped?.[tag] ?? null,
      arms,
      missing,
      why,
      effects,
      manip: {
        failure: { hit: feHits, ok: feRows.length },
        label: { hit: nlHits, ok: nlRows.length }
      },
      text
    }
  }

  const tokens = {}
  const pairRows = {}
  for (const [pairId, p] of Object.entries(CONFIG.pairs ?? {})) {
    const oldRows = tagRows(p.old)
    const newRows = tagRows(p.new)
    tokens[pairId] = tokenCompare(oldRows, newRows)
    const oldPref = oldRows.map((r) => ({ ...r, arm: `old:${r.arm}` }))
    const newPref = newRows.map((r) => ({ ...r, arm: `new:${r.arm}` }))
    pairRows[pairId] = [...oldPref, ...newPref]
  }

  const pairKeys = []
  const pairBase = {}
  for (const [pairId, p] of Object.entries(CONFIG.pairs ?? {})) {
    for (const h of HYPS) {
      const key = `${pairId}|${h}`
      pairKeys.push(key)
      const cfgH = CONFIG.hypotheses[h]
      const weights = {
        [`new:${cfgH.plus}`]: 1,
        [`new:${cfgH.minus}`]: -1,
        [`old:${cfgH.plus}`]: -1,
        [`old:${cfgH.minus}`]: 1
      }
      const sc = scenarioContrast(pairRows[pairId] ?? [], weights) ?? []
      const st = buildStats(sc.map((x) => x.d))
      const oldCfg = configs[p.old]
      const newCfg = configs[p.new]
      const tok = tokens[pairId] ?? { shared: 0, differ: 0, share: null }

      let blockReason = null
      if (oldCfg?.why !== null && oldCfg?.why !== undefined) {
        blockReason = `没比成（${p.old}：${oldCfg.why}）`
      } else if (newCfg?.why !== null && newCfg?.why !== undefined) {
        blockReason = `没比成（${p.new}：${newCfg.why}）`
      } else if (tok.share === null || tok.share > CONFIG.gates.tokenDiffer) {
        blockReason = '没比成（平台给其中一版加了提示）'
      } else if (st.n < CONFIG.analysis.minScenariosForInterval) {
        blockReason = '没比成（可比场景不足）'
      }

      pairBase[key] = {
        pairId, pairDef: p, h, st, blockReason,
        comparable: blockReason === null,
        primary: !!p.primary,
        oldE: oldCfg?.effects?.[h],
        newE: newCfg?.effects?.[h]
      }
    }
  }

  const primaryKeys = pairKeys.filter((key) => pairBase[key].primary)
  const holmP = {}
  for (const key of primaryKeys) {
    holmP[key] = pairBase[key].comparable ? pairBase[key].st.p : null
  }
  const hSteps = holm(holmP, CONFIG.analysis.alpha)

  const primaryFamily = primaryKeys.length || 4
  const pairsResult = {}
  for (const key of pairKeys) {
    const b = pairBase[key]
    const st = b.st
    const step = b.primary && b.comparable ? hSteps?.[key] ?? null : null

    let verdict
    let note = null
    let pVal = b.comparable ? st.p : null
    let holmVal = null
    let ciStep = null
    let bootStep = null

    if (b.blockReason) {
      verdict = b.blockReason
      pVal = null
    } else if (!b.primary) {
      verdict = '只描述'
      if (st.sd === 0) note = '各场景的差全相同，p 记 1'
    } else {
      holmVal = step
        ? { step: step.step, alpha: step.alpha, rejected: step.rejected }
        : null
      ciStep = step && st.n >= 2 ? tIntervalSafe(st.s, step.alpha) : null
      bootStep = step ? bootstrapIntervalSafe(st.draws, step.alpha) : null

      const dir = Math.sign(st.mean ?? 0)
      const bootSide = intervalSide(bootStep)
      const consistent = !!(step && step.rejected && bootSide !== 0 && bootSide === dir)

      if (consistent) {
        verdict = dir > 0 ? '变大' : '变小'
      } else if (b.oldE?.moved === false && b.newE?.moved === false) {
        verdict = '两边都没看到推动，比不出'
      } else {
        verdict = '没看出变化'
      }

      if (step && step.rejected && !consistent) {
        note = '两法不一致：按场景 t 拒绝，自助法在同一水平的区间含 0'
      } else if (step && !step.rejected && st.sd === 0) {
        note = '各场景的差全相同，p 记 1'
      } else if (step && !step.rejected && bootSide !== 0) {
        note = '两法不一致：按场景 t 没拒绝，自助法在同一水平的区间不含 0'
      }
    }

    pairsResult[key] = {
      pair: b.pairId,
      name: b.pairDef.name ?? b.pairId,
      hypothesis: b.h,
      primary: b.primary,
      old: b.oldE,
      new: b.newE,
      scenarios: st.n,
      mean: st.mean,
      sd: st.sd,
      p: pVal,
      ci95: st.ci95,
      boot95: st.boot95,
      holm: holmVal,
      ciStep,
      bootStep,
      mde80: {
        strictest: mdeSafe(st.s, CONFIG.analysis.alpha / primaryFamily),
        unadjusted: mdeSafe(st.s, CONFIG.analysis.alpha)
      },
      verdict,
      note
    }
  }

  const allCostRows = [
    ...Object.values(rows ?? {}).flatMap((v) => Array.isArray(v) ? v : []),
    ...Object.values(manip ?? {}).flatMap((v) => Array.isArray(v) ? v : [])
  ]
  const spent = num(spentYuan) ?? allCostRows.reduce(
    (a, r) => a + (num(r?.costYuan) ?? 0), 0
  )

  const groupVals = Object.values(groups ?? {}).filter((v) => num(v) !== null)
  const sets = groupVals.length ? groupVals[0] : null

  return {
    codeHash: codeHash(),
    createdAt: new Date().toISOString(),
    sets,
    spentYuan: spent,
    configs,
    tokens,
    pairs: pairsResult
  }
}

function cmdProbe(out) {
  const hash = codeHash()
  const mat = loadMaterials()
  const plans = planProbe(mat)
  const bundles = {}
  const errors = []

  for (const tag of TAG_ORDER) {
    const b = readBundle(out, tag, 'probe', plans[tag] ?? [], hash)
    bundles[tag] = b
    errors.push(...b.errors)
  }
  if (errors.length) { printErrors(errors); return 1 }

  const pass = {}, byTag = {}
  for (const tag of TAG_ORDER) {
    const { lines, rows } = bundles[tag]
    const planned = (plans[tag] ?? []).length
    const got = rows.length
    const valid = rows.filter((r) => r.status === 'ok').length
    const thinkingOn = CONFIG.configs?.[tag]?.thinking
    const wrongThinking = rows.filter((r) =>
      r.usage && (thinkingOn ? !(r.reasoningTokens > 0) : (r.reasoningTokens > 0))
    ).length

    const used = rows.filter((r) => r.usage)
    const avgCost = used.length
      ? used.reduce((a, r) => a + (num(r.costYuan) ?? 0), 0) / used.length
      : null
    const token = (u, keys) => {
      for (const k of keys) {
        const v = u?.[k]
        if (typeof v === 'number' && Number.isFinite(v)) return v
      }
      return 0
    }
    const avgInput = used.length
      ? used.reduce((a, r) => a + token(r.usage, ['input_tokens', 'prompt_tokens', 'inputTokens']), 0) / used.length
      : null
    const avgOutput = used.length
      ? used.reduce((a, r) => a + token(r.usage, ['output_tokens', 'completion_tokens', 'outputTokens']), 0) / used.length
      : null

    const hasStopped = lines.some((r) => r?.type === 'stopped')
    const reasons = []
    if (got !== planned) reasons.push(`只回了 ${got}/${planned} 条`)
    if (valid < CONFIG.probe.minValid) reasons.push(`有效 ${valid}<${CONFIG.probe.minValid}`)
    if (wrongThinking > CONFIG.probe.maxWrongThinking) {
      reasons.push(`思考不符 ${wrongThinking}>${CONFIG.probe.maxWrongThinking}`)
    }
    if (hasStopped) reasons.push('文件里有 stopped')

    const ok = reasons.length === 0
    pass[tag] = ok
    byTag[tag] = {
      planned, got, valid, wrongThinking,
      unitYuan: avgCost,
      avgInput, avgOutput,
      stopped: hasStopped,
      reason: ok ? null : reasons.join('；')
    }
  }

  const report = {
    codeHash: hash,
    createdAt: new Date().toISOString(),
    pass, byTag
  }
  writeJson(resolve(out, 'report-probe.json'), report)

  console.log('代号\t计划\t有结果\t有效\t思考不符\t单价/元\t输入tok\t输出tok\t通过\t原因')
  for (const tag of TAG_ORDER) {
    const x = byTag[tag]
    console.log([
      tag, x.planned, x.got, x.valid, x.wrongThinking,
      x.unitYuan === null ? '—' : x.unitYuan.toFixed(4),
      x.avgInput === null ? '—' : x.avgInput.toFixed(0),
      x.avgOutput === null ? '—' : x.avgOutput.toFixed(0),
      pass[tag] ? '是' : '否',
      x.reason ?? ''
    ].join('\t'))
  }
  return 0
}

function cmdGroups(out) {
  const probeFile = resolve(out, 'report-probe.json')
  if (!existsSync(probeFile)) {
    console.error('缺少 report-probe.json')
    return 1
  }
  const probe = readJson(probeFile)
  const hash = codeHash()
  if (!knownHash(probe.codeHash)) {
    console.error('report-probe.json 的 codeHash 不符')
    return 1
  }

  const mat = loadMaterials()
  const plans = planProbe(mat)
  const errors = []
  for (const tag of TAG_ORDER) {
    errors.push(...readBundle(out, tag, 'probe', plans[tag] ?? [], hash).errors)
  }
  if (errors.length) { printErrors(errors); return 1 }

  const groupsFile = resolve(out, 'groups.json')
  if (existsSync(groupsFile)) {
    console.error('groups.json 已存在，不覆盖')
    return 3
  }

  const passed = {}
  for (const tag of CONFIG_TAGS) passed[tag] = probe.pass?.[tag] === true

  const unit = {}
  for (const [, p] of Object.entries(CONFIG.pairs ?? {})) {
    if (!(passed[p.old] && passed[p.new])) continue
    for (const tag of [p.old, p.new]) {
      const u = probe.byTag?.[tag]?.unitYuan
      if (!(typeof u === 'number' && Number.isFinite(u))) {
        console.error(`${tag} 缺少可用单价`)
        return 1
      }
      unit[tag] = u
    }
  }

  const spent = spentTotal(out)
  const chosen = chooseSets({ unit, passed, spent, config: CONFIG })
  const report = {
    codeHash: hash,
    createdAt: new Date().toISOString(),
    pass: chosen.pass,
    sets: chosen.sets,
    groups: chosen.groups,
    calls: chosen.calls,
    unit,
    dropped: chosen.dropped,
    spentYuan: spent,
    estimateYuan: chosen.estimateYuan,
    capYuan: CONFIG.budget.totalYuan
  }
  writeJson(groupsFile, report)

  for (const tag of Object.keys(chosen.groups)) {
    console.log(`${tag} ${chosen.groups[tag]} 组，${chosen.calls[tag]} 次，单价 ¥${unit[tag].toFixed(5)}`)
  }
  if (chosen.dropped.length) console.log(`不跑的对子：${chosen.dropped.join('、')}`)
  console.log(`已花 ¥${spent.toFixed(4)}，估到 ¥${chosen.estimateYuan.toFixed(4)}，上限 ¥${CONFIG.budget.totalYuan}，${chosen.pass ? '装得下' : '装不下，不开主跑'}`)
  return 0
}

function cmdMain(out) {
  const groupsFile = resolve(out, 'groups.json')
  if (!existsSync(groupsFile)) {
    console.error('缺少 groups.json')
    return 1
  }
  const groupsReport = readJson(groupsFile)
  const hash = codeHash()
  if (groupsReport.codeHash !== hash) {
    console.error('groups.json 的 codeHash 不符')
    return 1
  }
  const groups = groupsReport.groups ?? {}

  const mat = loadMaterials()
  const mainPlans = planMain(mat, groups)
  const manipPlans = planManip(mat)
  const rows = {}, manip = {}, stopped = {}
  const errors = []

  for (const tag of TAG_ORDER) {
    const hasGroup = Object.prototype.hasOwnProperty.call(groups, tag)
    const plan = hasGroup ? (mainPlans?.[tag] ?? []) : []
    const b = readBundle(out, tag, 'main', plan, hash)
    errors.push(...b.errors)
    rows[tag] = b.rows
    stopped[tag] = stopReason(b.lines)

    const mb = readBundle(out, tag, 'manip', manipPlans?.[tag] ?? [], hash)
    errors.push(...mb.errors)
    manip[tag] = mb.rows
  }
  if (errors.length) { printErrors(errors); return 1 }

  const report = analyzeMain({
    rows, groups, stopped, manip,
    spentYuan: spentTotal(out)
  })
  writeJson(resolve(out, 'report-main.json'), report)

  for (const tag of Object.keys(report.configs)) {
    const c = report.configs[tag]
    const parts = Object.entries(c.arms).map(([arm, x]) =>
      `${arm}=${x.rate === null ? '—' : (x.rate * 100).toFixed(1) + '%'}`
    )
    const eff = HYPS.map((h) => `${h}=${fmt(c.effects[h]?.mean)}`).join(' ')
    console.log(`${tag} ${parts.join(' ')} 推动 ${eff}`)
  }

  for (const [key, r] of Object.entries(report.pairs)) {
    console.log(
      `${key} ${r.verdict} 差=${fmt(r.mean)} 95%=${fmtCI(r.ci95)} p=${fmt(r.p)}`
    )
  }

  console.log(`花费：${fmt(report.spentYuan, 4)} 元`)
  return 0
}

function parseArgs() {
  const argv = process.argv.slice(2)
  if (!argv.length || !['probe', 'groups', 'main'].includes(argv[0])) return null
  if (argv.length > 2) return null
  let out = DEFAULT_OUT
  if (argv.length === 2) {
    if (!argv[1].startsWith('--out=')) return null
    const value = argv[1].slice('--out='.length)
    if (!value) return null
    out = resolve(value)
  }
  return { cmd: argv[0], out }
}

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isMain) {
  const args = parseArgs()
  if (!args) {
    console.error('用法：node score-r21.mjs <probe|groups|main> [--out=<结果目录>]')
    process.exitCode = 2
  } else {
    try {
      const code = args.cmd === 'probe' ? cmdProbe(args.out)
        : args.cmd === 'groups' ? cmdGroups(args.out)
        : cmdMain(args.out)
      if (code) process.exitCode = code
    } catch (e) {
      console.error(e?.stack ?? String(e))
      process.exitCode = 1
    }
  }
}
