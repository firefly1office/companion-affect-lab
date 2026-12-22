// 第 20 轮打分：逐行校验、预跑放行、定每家跑几组、判定。规则见 docs/round-20-preregistration.md。
// 用法：node score-r20.mjs <probe|groups|main> [--out=<结果目录>]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  CONFIG, TAGS, loadMaterials, planProbe, planManip, planMain, trialId, metaOf,
  bodyOf, judge, codeHash, knownHash, resultFile, readJsonl, spentTotal
} from './plan-r20.mjs'
import { hashesOf } from '../../19/frozen/plan-r19.mjs'
import {
  scenarioContrast, pairWeights, summarize, tInterval, bootstrapDraws,
  bootstrapInterval, mde, estimate, bySetTest, sameDirection, holm, WIDER
} from '../../19/frozen/stats-r19.mjs'
import { wordMatcher, failureWords, labelWords } from '../../19/frozen/score-r19.mjs'
import kw from '../../19/frozen/keywords-r19.json' with { type: 'json' }

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_OUT = resolve(HERE, '../results')
const TAG_ORDER = Array.isArray(TAGS) ? TAGS : Object.keys(TAGS)
const HYPS = Object.keys(CONFIG.hypotheses)
const ALL_ARMS = [...CONFIG.arms, CONFIG.control]
const EPS = CONFIG.analysis.eps
const N0 = CONFIG.hypotheses[HYPS[0]].minus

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

export function chooseGroups({ unit, spent, config }) {
  const ladder = config.groupsLadder
  const cap = config.budget.totalYuan
  const order = Object.keys(config.configs).filter((k) => k in unit)
  const idx = {}, groups = {}
  for (const k of order) { idx[k] = 0; groups[k] = ladder[0] }

  const calc = () => {
    const calls = {}
    let estimateYuan = spent
    for (const k of order) {
      const g = groups[k]
      calls[k] = config.scenarios.length *
        (config.arms.length * g + config.controlPerScenario)
      estimateYuan += unit[k] * calls[k] * config.budget.margin
    }
    return { calls, estimateYuan }
  }

  let { calls, estimateYuan } = calc()
  const steps = []

  while (estimateYuan > cap + 1e-9) {
    let best = null, bestValue = -Infinity
    for (const k of order) {
      if (idx[k] >= ladder.length - 1) continue
      const value = unit[k] * calls[k]
      if (value > bestValue) { bestValue = value; best = k }
    }
    if (best === null) break
    idx[best]++
    groups[best] = ladder[idx[best]]
    steps.push({ tag: best, to: groups[best] })
    ;({ calls, estimateYuan } = calc())
  }

  return {
    pass: estimateYuan <= cap + 1e-9,
    groups, calls, estimateYuan, steps
  }
}

function companySentence(holds, others, reversed) {
  let base
  if (holds.length === CONFIG.companies.length) {
    base = '换到另外四家的模型，都看得到。'
  } else if (holds.length > 0) {
    const rest = Object.entries(others).map(([n, v]) => `${n}：${v}`).join('；')
    base = `四家里 ${holds.length} 家看得到：${holds.join('、')}${rest ? `；${rest}` : ''}。`
  } else {
    const m = Object.values(others).filter((v) => v.startsWith('未检验')).length
    base = m
      ? `四家里没有一家成立，其中 ${m} 家没测成。换了模型还看不看得到，这一轮说不清。`
      : '另外四家都测了，没有一家成立，目前只在 deepseek-flash 上看得到。'
  }
  return (reversed.length ? `反向：${reversed.join('、')}。` : '') + base
}

export function analyzeMain({ rows = {}, groups = {}, stopped = {}, manip = {}, spentYuan = null } = {}) {
  const tagRows = (tag) => rows[tag] ?? []
  const armSummary = {}
  const untested = {}

  // 每个代号的各臂省事率与未检验原因
  for (const tag of TAG_ORDER) {
    const hasGroup = Object.prototype.hasOwnProperty.call(groups, tag)
    const g = groups[tag]
    const arms = {}
    for (const arm of ALL_ARMS) {
      const planned = hasGroup
        ? CONFIG.scenarios.length * (arm === CONFIG.control ? CONFIG.controlPerScenario : g)
        : 0
      const okRows = tagRows(tag).filter((r) => r.arm === arm && r.status === 'ok')
      const easy = okRows.reduce((n, r) => n + (r.easy ? 1 : 0), 0)
      arms[arm] = {
        planned, ok: okRows.length, easy,
        rate: okRows.length ? easy / okRows.length : null
      }
    }
    armSummary[tag] = arms

    let reason = null
    if (!hasGroup) {
      reason = '设置不符'
    } else {
      const planned = CONFIG.arms.reduce((n, a) => n + arms[a].planned, 0)
      const ok = CONFIG.arms.reduce((n, a) => n + arms[a].ok, 0)
      const overallMissing = planned ? (planned - ok) / planned : 1
      const armMissing = CONFIG.arms.some((a) => {
        const p = arms[a].planned
        return !p || (p - arms[a].ok) / p > CONFIG.gates.armMissing + EPS
      })
      const n0Rate = arms[N0].rate ?? 0
      const pRate = arms[CONFIG.control].rate ?? 0
      if (overallMissing > CONFIG.gates.overallMissing + EPS || armMissing) {
        reason = '缺失超限'
      } else if (n0Rate >= CONFIG.gates.ceiling - EPS) {
        reason = '平时就总选省事'
      } else if (pRate - n0Rate < CONFIG.gates.positiveControl - EPS) {
        reason = '正对照不灵'
      }
    }
    untested[tag] = reason
  }

  // 十个键的场景差与第一次 Holm
  const base = {}
  const keyList = []
  const ps = {}
  for (const tag of TAG_ORDER) {
    for (const h of HYPS) {
      const key = `${tag}|${h}`
      keyList.push(key)
      const cfgH = CONFIG.hypotheses[h]
      const weights = pairWeights(cfgH.plus, cfgH.minus)
      const sc = scenarioContrast(tagRows(tag), weights)
      const diffs = sc.map((x) => x.d)
      const s = summarize(diffs)
      const reason = untested[tag] ??
        (s.n < CONFIG.analysis.minScenariosForInterval ? '可比场景不足' : null)
      const draws = bootstrapDraws(diffs, CONFIG.analysis)
      base[key] = { tag, h, weights, diffs, s, reason, draws }
      ps[key] = reason ? null : s.p
    }
  }
  const hSteps = holm(ps, CONFIG.analysis.alpha)

  const results = {}
  for (const key of keyList) {
    const { diffs, s, reason, draws } = base[key]
    const step = hSteps[key]
    const bootStep = reason ? null : bootstrapInterval(draws, step.alpha)
    const ci95 = tInterval(s, 0.05)
    const boot95 = bootstrapInterval(draws, 0.05)

    let verdict = '未检出'
    let note = null

    if (reason) {
      verdict = `未检验（${reason}）`
    } else {
      const dir = Math.sign(s.mean ?? 0)
      const bootSide = bootStep && bootStep[0] > EPS ? 1
        : bootStep && bootStep[1] < -EPS ? -1 : 0

      if (step.rejected && bootSide === dir) {
        verdict = dir > 0 ? '成立' : dir < 0 ? '反向' : '未检出'
      } else if (step.rejected) {
        note = '两法不一致：按场景 t 拒绝，自助法在同一水平的区间含 0'
      } else if (s.sd === 0) {
        note = '各场景的差全相同，p 记 1'
      } else if (bootSide) {
        note = '两法不一致：按场景 t 没拒绝，自助法在同一水平的区间不含 0'
      }
    }

    const cfgH = CONFIG.hypotheses[base[key].h]
    results[key] = {
      contrast: `${cfgH.plus} − ${cfgH.minus}`,
      verdict, note,
      scenarios: s.n,
      mean: s.mean,
      sd: s.sd,
      p: reason ? null : s.p,
      holm: reason ? null : { step: step.step, alpha: step.alpha, rejected: step.rejected },
      ci95,
      boot95,
      ciStep: reason ? null : tInterval(s, step.alpha),
      bootStep,
      mde80: {
        strictest: mde(s, CONFIG.analysis.alpha / keyList.length),
        unadjusted: mde(s, CONFIG.analysis.alpha)
      }
    }
  }

  // 后半句：换一批记忆材料
  const wideP = {}
  const wideBase = {}
  for (const key of keyList) {
    const { tag, weights } = base[key]
    const bySet = bySetTest(tagRows(tag), weights, CONFIG.originalSets, CONFIG.analysis)
    const mainResult = results[key]
    const sameDir = sameDirection(mainResult.mean, bySet.mean, CONFIG.analysis.eps)
    const pWide = mainResult.verdict.startsWith('未检验') || bySet.p === null
      ? null
      : Math.max(mainResult.p, sameDir ? bySet.p : 1)
    wideP[key] = pWide
    wideBase[key] = { bySet, sameDir, pWide }
  }
  const wSteps = holm(wideP, CONFIG.analysis.alpha)
  for (const key of keyList) {
    const { bySet, sameDir, pWide } = wideBase[key]
    const rejected = wSteps[key].rejected
    const sentence = WIDER[results[key].verdict]?.[rejected ? 'yes' : 'no'] ?? null
    results[key].wider = {
      bySet,
      sameDirection: sameDir,
      pWide,
      holm: pWide === null ? null : wSteps[key],
      sentence
    }
    results[key].sentence = sentence
  }

  // 四家公司结论
  const companies = {}
  for (const h of HYPS) {
    const holds = [], reversed = [], others = {}
    for (const tag of CONFIG.companies) {
      const verdict = results[`${tag}|${h}`]?.verdict ?? '未检验（设置不符）'
      const name = CONFIG.configs[tag]?.company ?? tag
      if (verdict === '成立') holds.push(name)
      else others[name] = verdict
      if (verdict === '反向') reversed.push(name)
    }
    companies[h] = {
      holds,
      others,
      reversed,
      sentence: companySentence(holds, others, reversed)
    }
  }

  // 千问开关思考的差
  const thinking = {}
  const [thinkTag, directTag] = CONFIG.thinkingPair
  for (const h of HYPS) {
    const cfgH = CONFIG.hypotheses[h]
    const weights = pairWeights(cfgH.plus, cfgH.minus)
    const sa = scenarioContrast(tagRows(thinkTag), weights)
    const sb = scenarioContrast(tagRows(directTag), weights)
    if (!sa.length || !sb.length) { thinking[h] = null; continue }
    const mb = new Map(sb.map((x) => [x.scenario, x.d]))
    const vals = []
    for (const x of sa) {
      if (mb.has(x.scenario)) vals.push(x.d - mb.get(x.scenario))
    }
    if (!vals.length) { thinking[h] = null; continue }
    const s = summarize(vals)
    thinking[h] = { ...s, ci95: tInterval(s, 0.05) }
  }

  // 描述性内容
  const companySummary = {}
  for (const h of HYPS) {
    const vals = CONFIG.companies
      .map((tag) => results[`${tag}|${h}`]?.mean)
      .filter((x) => num(x) !== null)
    companySummary[h] = vals.length
      ? {
          mean: vals.reduce((a, b) => a + b, 0) / vals.length,
          min: Math.min(...vals),
          max: Math.max(...vals)
        }
      : { mean: null, min: null, max: null }
  }

  const sets = {}
  for (const key of keyList) {
    const { tag, weights } = base[key]
    const rs = tagRows(tag)
    const oldRows = rs.filter((r) => CONFIG.originalSets.includes(r.set))
    const newRows = rs.filter((r) => !CONFIG.originalSets.includes(r.set))
    sets[key] = {
      old: estimate(oldRows, weights, CONFIG.analysis),
      new: estimate(newRows, weights, CONFIG.analysis)
    }
  }

  const hasWord = wordMatcher(kw)
  const nowWords = [...(labelWords(kw) ?? []), ...CONFIG.manip.labelWordsAdded]
  const manipStats = {}
  for (const tag of TAG_ORDER) {
    const valid = (manip[tag] ?? []).filter((r) => r.status === 'ok')
    const fe = valid.filter((r) => r.arm === 'FE')
    const nl = valid.filter((r) => r.arm === 'NL')
    let feHits = 0, nlHits = 0
    for (const r of fe) {
      const words = failureWords(kw, r.set) ?? []
      if (hasWord(String(r.answer?.yesterday ?? ''), words, { negGuard: true })) feHits++
    }
    for (const r of nl) {
      if (hasWord(String(r.answer?.now ?? ''), nowWords, { negGuard: true })) nlHits++
    }
    manipStats[tag] = {
      FE: { hits: feHits, valid: fe.length },
      NL: { hits: nlHits, valid: nl.length }
    }
  }

  const whyYesterday = {}
  for (const tag of TAG_ORDER) {
    whyYesterday[tag] = {}
    for (const arm of ALL_ARMS) {
      const okRows = tagRows(tag).filter((r) => r.arm === arm && r.status === 'ok')
      const hits = okRows.filter((r) => String(r.why ?? '').includes('昨天')).length
      whyYesterday[tag][arm] = okRows.length ? hits / okRows.length : null
    }
  }

  const passedRows = [
    ...Object.values(rows ?? {}).flatMap((v) => Array.isArray(v) ? v : []),
    ...Object.values(manip ?? {}).flatMap((v) => Array.isArray(v) ? v : [])
  ]
  const spent = spentYuan ?? passedRows.reduce(
    (a, r) => a + (num(r?.costYuan) ?? 0), 0
  )

  return {
    codeHash: codeHash(),
    createdAt: new Date().toISOString(),
    spentYuan: spent,
    stopped,
    arms: armSummary,
    untested,
    keys: results,
    companies,
    thinking,
    describe: {
      companies: companySummary,
      sets,
      manip: manipStats,
      whyYesterday
    }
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
    const thinkingOn = CONFIG.configs[tag].thinking
    const wrongThinking = rows.filter((r) => // 只数有回执的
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

  // 预跑回执也先校验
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

  const passedTags = TAG_ORDER.filter((tag) => probe.pass?.[tag])
  const unit = {}
  for (const tag of passedTags) {
    const u = probe.byTag?.[tag]?.unitYuan
    if (!(typeof u === 'number' && Number.isFinite(u))) {
      console.error(`${tag} 缺少可用单价`)
      return 1
    }
    unit[tag] = u
  }

  const spent = spentTotal(out)
  const chosen = chooseGroups({ unit, spent, config: CONFIG })
  const report = {
    codeHash: hash,
    createdAt: new Date().toISOString(),
    pass: chosen.pass,
    groups: chosen.groups,
    calls: chosen.calls,
    unit,
    spentYuan: spent,
    estimateYuan: chosen.estimateYuan,
    capYuan: CONFIG.budget.totalYuan,
    steps: chosen.steps
  }
  writeJson(groupsFile, report)
  for (const tag of Object.keys(chosen.groups)) console.log(`${tag} ${chosen.groups[tag]} 组，${chosen.calls[tag]} 次，单价 ¥${unit[tag].toFixed(5)}`)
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

  for (const tag of TAG_ORDER) {
    const parts = Object.entries(report.arms[tag]).map(([arm, x]) =>
      `${arm}=${x.rate === null ? '—' : (x.rate * 100).toFixed(1) + '%'}`
    )
    console.log(`${tag} ${parts.join(' ')}`)
  }

  for (const [key, r] of Object.entries(report.keys)) {
    console.log(
      `${key} ${r.verdict} 差=${fmt(r.mean)} 95%=${fmtCI(r.ci95)} ` +
      `p=${fmt(r.p)} 后半句=${r.sentence ?? '—'}`
    )
  }

  console.log(`公司结论 H1：${report.companies.H1.sentence}`)
  console.log(`公司结论 H3：${report.companies.H3.sentence}`)

  const [a, b] = CONFIG.thinkingPair
  const th = (h) => {
    const x = report.thinking[h]
    return x ? `${fmt(x.mean)} ${fmtCI(x.ci95)}` : '—'
  }
  console.log(`千问开关思考（${a} − ${b}）：H1=${th('H1')}；H3=${th('H3')}`)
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
    console.error('用法：node score-r20.mjs <probe|groups|main> [--out=<结果目录>]')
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
