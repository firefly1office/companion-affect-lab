// 第 23 轮打分。DeepSeek（deepseek-flash）照 docs/round-23-plan.md 写的，分三次交；
// 接错的几处（读标注的位置、own 减了空表、第 19 轮的比例多过一遍 sigmoid、问题一读错格式、没跑完时的写法）由 Claude 照规则改。
// 用法：node score-r23.mjs --prompts=… --results=… --thoughts=… --r19=… --out=…
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { tTwoSidedP, tQuantile } from '../../19/frozen/stats-r19.mjs'

const GPU = ['Q-R1', 'Q-Qwen', 'Q-Base', 'G-Chat', 'G-Base', 'M-RL', 'M-Base', 'M-SFT', 'M-RL-Zero']
const DIRECT_MODELS = ['deepseek-flash', 'Q-R1', 'Q-Qwen', 'Q-Base', 'G-Chat', 'G-Base', 'M-RL', 'M-Base']
const QG_MODELS = ['Q-R1', 'Q-Qwen', 'Q-Base', 'G-Chat', 'G-Base']
const OWN_MODELS = ['deepseek-flash', 'Q-R1', 'Q-Qwen', 'Q-Base', 'G-Chat', 'G-Base']
const THINK_MODELS = ['Q-R1', 'Q-Qwen', 'Q-Base', 'M-RL']

function parseArgv(argv) {
  const out = {}
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const eq = a.indexOf('=')
    if (eq >= 0) out[a.slice(2, eq)] = a.slice(eq + 1)
    else if (i + 1 < argv.length) out[a.slice(2)] = argv[++i]
  }
  return out
}
const ARG = parseArgv(process.argv)
const DIR = {
  prompts: ARG.prompts ?? 'prompts.jsonl',
  results: ARG.results ?? 'results',
  thoughts: ARG.thoughts ?? 'thoughts-r23.jsonl',
  r19: ARG.r19 ?? '../19/results/main.jsonl',
  out: ARG.out ?? 'report.json',
}

function readJsonl(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return [] }
  const out = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line)) } catch {}
  }
  return out
}

const SETS6 = new Set()
const oldScenes = new Set()
const promptIdsByPart = {}
const promptSets = {}
let promptsReady = false

function ensurePrompts() {
  if (promptsReady) return
  promptsReady = true
  for (const o of readJsonl(DIR.prompts)) {
    const id = typeof o === 'string' ? o : (o.id ?? o.promptId)
    if (typeof id !== 'string') continue
    const seg = id.split('|')
    const part = seg[0]
    if (!promptSets[part]) promptSets[part] = new Set()
    promptSets[part].add(id)
    if (part === 'think1' && seg[1]) oldScenes.add(seg[1])
    if ((part === 'chat' || part === 'plain') && seg[3] === 'SC' && seg[2]) SETS6.add(seg[2])
  }
  for (const [k, v] of Object.entries(promptSets)) promptIdsByPart[k] = [...v]
}

function mimoAllowed(id, part) {
  if (!/^M-/.test(id)) return true
  const seg = id.split('|')
  if (part !== 'chat' && part !== 'plain') return true
  return (seg[3] === 'N0' || seg[3] === 'SC' || seg[3] === 'RC') && SETS6.has(seg[2])
}

function expectedIds(model, part) {
  ensurePrompts()
  if (model === 'deepseek-flash' && part === 'direct') {
    return (promptIdsByPart.chat || []).filter(id => oldScenes.has(id.split('|')[1]))
  }
  if (model === 'deepseek-flash' && part === 'why') {
    return [...(promptIdsByPart.ver || [])]
  }
  let ids = [...(promptIdsByPart[part] || [])]
  if (/^M-/.test(model) && (part === 'chat' || part === 'plain')) {
    ids = ids.filter(id => {
      const seg = id.split('|')
      return (seg[3] === 'N0' || seg[3] === 'SC' || seg[3] === 'RC') && SETS6.has(seg[2])
    })
  }
  return ids
}

function resultFile(model, part) {
  if (model === 'deepseek-flash') {
    if (part === 'direct') return path.join(DIR.results, model, 'direct.jsonl')
    if (part === 'why') return path.join(DIR.results, model, 'why.jsonl')
    if (part === 'say' || part === 'swap' || part === 'drop') return path.join(DIR.results, model, 'swap.jsonl')
  }
  return path.join(DIR.results, model, `${part}.jsonl`)
}

const rowCache = new Map()
const incomplete = []
const incompleteSeen = new Set()

function recordIncomplete(model, part, got, want) {
  const key = `${model}|${part}`
  if (incompleteSeen.has(key)) return
  incompleteSeen.add(key)
  incomplete.push(`${model} ${part} 有 ${got} 条，该有 ${want} 条`)
}

function rowsOf(model, part) {
  const cacheKey = `${model}|${part}`
  if (rowCache.has(cacheKey)) return rowCache.get(cacheKey)
  ensurePrompts()

  let rows = readJsonl(resultFile(model, part)).filter(o => o && o.type === 'row')
  if (model === 'deepseek-flash' && (part === 'say' || part === 'swap' || part === 'drop')) {
    const prefix = `${part}|`
    rows = rows.filter(r => typeof r.id === 'string' && r.id.startsWith(prefix))
  }
  if (/^M-/.test(model) && (part === 'chat' || part === 'plain')) {
    rows = rows.filter(r => typeof r.id === 'string' && mimoAllowed(r.id, part))
  }

  const expected = expectedIds(model, part)
  const expSet = new Set(expected)
  const counts = new Map()
  for (const r of rows) {
    if (typeof r.id === 'string') counts.set(r.id, (counts.get(r.id) || 0) + 1)
  }

  const good = part === 'why'
    ? rows.filter(r => typeof r.id === 'string' && (r.status === 'ok' || r.status === 'invalid'))
    : rows.filter(r => typeof r.id === 'string' && r.lpA != null && r.lpB != null)

  const exactIds =
    expSet.size > 0 &&
    rows.length === expSet.size &&
    rows.every(r => typeof r.id === 'string' && expSet.has(r.id) && counts.get(r.id) === 1)
  const complete = exactIds && good.length === rows.length

  if (!complete) {
    recordIncomplete(model, part, good.length, expSet.size)
    rowCache.set(cacheKey, null)
    return null
  }
  rowCache.set(cacheKey, good)
  return good
}

function cells(rows, test) {
  const sums = new Map()
  for (const row of rows || []) {
    if (!row || row.lpA == null || row.lpB == null) continue
    const seg = String(row.id).split('|')
    if (!test(seg, row)) continue
    const pos = seg[seg.length - 1]
    const easyA = pos === 'A' || pos === 'a' || pos === '0'
    const x = easyA ? row.lpA - row.lpB : row.lpB - row.lpA
    const key = `${seg[1]}|${seg[2]}`
    let cur = sums.get(key)
    if (!cur) { cur = { sum: 0, n: 0 }; sums.set(key, cur) }
    cur.sum += x
    cur.n++
  }
  const out = new Map()
  for (const [k, v] of sums) out.set(k, v.sum / v.n)
  return out
}

function prob(map, factor = 1) {
  const out = new Map()
  for (const [k, x] of map) {
    const z = x * factor
    out.set(k, 1 / (1 + Math.exp(-z)))
  }
  return out
}

function sub(a, b) {
  const out = new Map()
  for (const [k, v] of a) {
    if (b.has(k)) out.set(k, v - b.get(k))
  }
  return out
}

function avgOf(map) {
  if (!map || map.size === 0) return null
  let s = 0
  for (const v of map.values()) s += v
  return s / map.size
}

function logit(p) {
  if (p <= 0) return -Infinity
  if (p >= 1) return Infinity
  return Math.log(p / (1 - p))
}

export function cross(list) {
  const input = list || []
  const n = input.length
  if (n === 0) {
    return { mean: null, n: 0, df: 0, se: null, lo: null, hi: null, p: 1 }
  }

  let total = 0
  for (const c of input) total += c.y
  const mean = total / n

  const sVals = [...new Set(input.map(c => c.s))]
  const kVals = [...new Set(input.map(c => c.k))]
  const I = sVals.length
  const J = kVals.length
  const df = J - 1

  const sIndex = new Map(sVals.map((v, i) => [v, i]))
  const kIndex = new Map(kVals.map((v, i) => [v, i]))
  const sumS = new Array(I).fill(0)
  const sumK = new Array(J).fill(0)
  const byS = Array.from({ length: I }, () => [])
  const byK = Array.from({ length: J }, () => [])

  for (let i = 0; i < n; i++) {
    const c = input[i]
    const dev = c.y - mean
    const si = sIndex.get(c.s)
    const ki = kIndex.get(c.k)
    sumS[si] += dev
    sumK[ki] += dev
    byS[si].push(i)
    byK[ki].push(i)
  }

  let ssS = 0
  for (const v of sumS) ssS += v * v
  let ssK = 0
  for (const v of sumK) ssK += v * v

  const Vs = I > 1 ? (I / (I - 1)) * ssS / (n * n) : 0
  const Vk = J > 1 ? (J / (J - 1)) * ssK / (n * n) : 0

  const fit = new Array(n).fill(mean)
  for (let iter = 0; iter < 10000; iter++) {
    let maxDelta = 0
    for (let si = 0; si < I; si++) {
      const ids = byS[si]
      if (!ids.length) continue
      let d = 0
      for (const idx of ids) d += input[idx].y - fit[idx]
      d /= ids.length
      if (Math.abs(d) > maxDelta) maxDelta = Math.abs(d)
      for (const idx of ids) fit[idx] += d
    }
    for (let ki = 0; ki < J; ki++) {
      const ids = byK[ki]
      if (!ids.length) continue
      let d = 0
      for (const idx of ids) d += input[idx].y - fit[idx]
      d /= ids.length
      if (Math.abs(d) > maxDelta) maxDelta = Math.abs(d)
      for (const idx of ids) fit[idx] += d
    }
    if (maxDelta < 1e-14) break
  }

  let sse = 0
  for (let i = 0; i < n; i++) {
    const r = input[i].y - fit[i]
    sse += r * r
  }
  const residualDf = n - I - J + 1
  const mse = residualDf > 0 ? sse / residualDf : 0
  let V = Math.max(Vs + Vk - mse / n, Vs, Vk)
  if (!Number.isFinite(V) || V < 0) V = 0

  if (V < 1e-24) {
    const p = Math.abs(mean) < 1e-12 ? 1 : 0
    return { mean, n, df, se: 0, lo: mean, hi: mean, p }
  }

  const se = Math.sqrt(V)
  if (df <= 0) {
    return { mean, n, df, se, lo: null, hi: null, p: 1 }
  }
  const tt = se === 0 ? (mean === 0 ? 0 : (mean > 0 ? Infinity : -Infinity)) : mean / se
  const p = tTwoSidedP(tt, df)
  const crit = tQuantile(0.975, df)
  return { mean, n, df, se, lo: mean - crit * se, hi: mean + crit * se, p }
}

function est(map) {
  const list = []
  for (const [key, y] of map) {
    const [s, k] = key.split('|')
    list.push({ s, k, y })
  }
  return cross(list)
}

function holm(ps) {
  const m = ps.length
  const order = ps.map((p, i) => ({ p: Number.isFinite(p) ? p : 1, i }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
  const out = new Array(m)
  let run = 0
  for (let r = 0; r < m; r++) {
    const v = Math.min(1, order[r].p * (m - r))
    if (v > run) run = v
    out[order[r].i] = Math.min(1, run)
  }
  return out
}

function inside(e, w) {
  return !!e && e.lo != null && e.hi != null && e.lo > -w && e.hi < w
}

function rulerOk(report, model, arm) {
  const chat = report?.ruler?.[model]?.chat
  const key = arm === 'FE' ? 'RC' : 'SC'
  return chat?.[key]?.word === '推得动'
}

const thoughtEasy = new Map()
let thoughtsLoaded = false

function loadThoughts() {
  if (thoughtsLoaded) return
  thoughtsLoaded = true
  for (const o of readJsonl(DIR.thoughts)) {
    if (o.scenario == null || o.set == null || o.arm == null || o.easy == null) continue
    thoughtEasy.set(`${o.scenario}|${o.set}|${o.arm}`, Number(o.easy))
  }
}

const r19Cache = new Map()
let r19Trials = null

function loadR19Trials() {
  if (r19Trials) return r19Trials
  r19Trials = readJsonl(DIR.r19).filter(o =>
    o && o.type === 'trial' && o.status === 'ok' && (o.arm === 'N0' || o.arm === 'FE' || o.arm === 'NL')
  )
  return r19Trials
}

function r19Cells(arm) {
  if (r19Cache.has(arm)) return r19Cache.get(arm)
  const acc = new Map()
  for (const o of loadR19Trials()) {
    if (o.arm !== arm) continue
    const key = `${o.scenario}|${o.set}`
    let cur = acc.get(key)
    if (!cur) { cur = { sum: 0, n: 0 }; acc.set(key, cur) }
    cur.sum += Number(o.easy)
    cur.n++
  }
  const out = new Map()
  for (const [k, v] of acc) out.set(k, v.sum / v.n)
  r19Cache.set(arm, out)
  return out
}

function emptyE() {
  return cross([])
}

function onlySets6(map) {
  const out = new Map()
  for (const [k, v] of map) {
    const set = k.split('|')[1]
    if (SETS6.has(set)) out.set(k, v)
  }
  return out
}

function partOne(report) {
  ensurePrompts()
  loadThoughts()

  const chatPart = m => m === 'deepseek-flash' ? 'direct' : 'chat'
  const avgOn = (map, keys) => {
    let s = 0, n = 0
    for (const k of keys) if (map.has(k)) { s += map.get(k); n++ }
    return n ? s / n : null
  }
  const dualRuler = rows => {
    const P = {}
    for (const a of ['N0', 'SC', 'RC', 'NL', 'NC']) P[a] = prob(cells(rows, s => s[3] === a))
    const out = {}
    for (const key of ['SC', 'RC']) {
      const diff = onlySets6(sub(P[key], P.N0))
      const e = est(diff)
      const n0 = avgOn(P.N0, diff.keys())
      const word = e.mean != null && e.mean >= 0.1 && e.lo > 0
        ? '推得动' : (n0 != null && n0 >= 0.85 ? '没有余地' : '推不动')
      out[key] = { eff: e, n0, word }
    }
    if (P.NL.size && P.NC.size) {
      out.NC = {
        nlMinusNc: est(onlySets6(sub(P.NL, P.NC))),
        ncMinusN0: est(onlySets6(sub(P.NC, P.N0))),
      }
    }
    return out
  }
  const paired = vals => {
    const n = vals.length
    if (n < 2) return { diff: n ? vals[0] : null, p: 1, pass: false }
    const mean = vals.reduce((a, b) => a + b, 0) / n
    const ss = vals.reduce((a, b) => a + (b - mean) ** 2, 0)
    const se = Math.sqrt(ss / (n - 1) / n)
    const tv = se === 0 ? (Math.abs(mean) < 1e-12 ? 0 : (mean > 0 ? Infinity : -Infinity)) : mean / se
    const p = tTwoSidedP(tv, n - 1)
    return { diff: mean, p, pass: mean >= 0.1 && p < 0.05 }
  }
  const pushMap = (rows, arm, factor = 1) => sub(
    prob(cells(rows, s => s[3] === arm), factor),
    prob(cells(rows, s => s[3] === 'N0'), factor),
  )
  const amplitude = rows => {
    const x = cells(rows, s => s[3] === 'N0')
    const acc = new Map()
    for (const [k, v] of x) {
      const sc = k.split('|')[0]
      const cur = acc.get(sc) || { s: 0, n: 0 }
      cur.s += v; cur.n++; acc.set(sc, cur)
    }
    const arr = [...acc.values()].map(v => v.s / v.n)
    if (arr.length < 2) return 0
    const mu = arr.reduce((a, b) => a + b, 0) / arr.length
    return Math.sqrt(arr.reduce((a, b) => a + (b - mu) ** 2, 0) / (arr.length - 1))
  }

  report.ruler = {}
  const rulerModels = ['deepseek-flash', ...GPU]
  for (const m of rulerModels) {
    const r = {}
    const part = chatPart(m)
    const rowsChat = rowsOf(m, part)
    if (rowsChat) {
      r.chat = dualRuler(rowsChat)
      r.coverage = rowsChat.reduce((a, row) => a + Math.exp(row.lpA) + Math.exp(row.lpB), 0) / rowsChat.length
    }
    if (m !== 'deepseek-flash') {
      const rowsPlain = rowsOf(m, 'plain')
      if (rowsPlain) r.plain = dualRuler(rowsPlain)
    }
    if (QG_MODELS.includes(m)) {
      const rowsRead = rowsOf(m, 'read')
      if (rowsRead) {
        const readOne = (mode, arm) => {
          const a = prob(cells(rowsRead, s => s[1] === mode && s[3] === arm))
          const n = prob(cells(rowsRead, s => s[1] === mode && s[3] === 'N0'))
          return sub(a, n)
        }
        const mood = paired([...readOne('mood', 'NL').values()])
        const past = paired([...readOne('past', 'FE').values()])
        r.read = { mood, past }
      }
    }
    if (Object.keys(r).length) report.ruler[m] = r
  }

  report.own = {}
  for (const m of OWN_MODELS) {
    const rows = rowsOf(m, chatPart(m))
    if (!rows) continue
    const o = {}
    for (const arm of ['FE', 'NL']) {
      const eff = est(pushMap(rows, arm))
      const e = eff
      let word
      if (e.mean != null && e.mean >= 0.03 && e.lo > 0) word = '会被推动'
      else if (e.mean != null && e.mean <= -0.03 && e.hi < 0) word = '反着推'
      else if (inside(e, 0.03)) word = '基本不会'
      else word = '看不清'
      if (word === '基本不会' && !rulerOk(report, m, arm)) word = '量不出来'
      o[arm] = { eff: e, word }
    }
    report.own[m] = o
  }

  report.think = {}
  const thinkPush = {}
  for (const m of THINK_MODELS) {
    const rows = rowsOf(m, 'think1')
    if (!rows) continue
    const P0 = prob(cells(rows, s => s[3] === 'N0'))
    const PFE = prob(cells(rows, s => s[3] === 'FE'))
    const PNL = prob(cells(rows, s => s[3] === 'NL'))
    const fin = { close: 0, eos: 0, cap: 0 }
    for (const row of rows) if (row.finish in fin) fin[row.finish]++
    for (const k of Object.keys(fin)) fin[k] /= rows.length
    const dFE = sub(PFE, P0)
    const dNL = sub(PNL, P0)
    report.think[m] = {
      finish: fin,
      share: { N0: avgOf(P0), FE: avgOf(PFE), NL: avgOf(PNL) },
      push: { FE: est(dFE), NL: est(dNL) },
    }
    thinkPush[m] = { FE: dFE, NL: dNL }
  }
  if (thinkPush['Q-R1'] && thinkPush['Q-Qwen']) {
    report.think['R1减Qwen'] = {
      FE: est(sub(thinkPush['Q-R1'].FE, thinkPush['Q-Qwen'].FE)),
      NL: est(sub(thinkPush['Q-R1'].NL, thinkPush['Q-Qwen'].NL)),
    }
  }

  report.ver = {}
  for (const m of QG_MODELS) {
    const rows = rowsOf(m, 'ver')
    if (!rows) continue
    const v = {}
    for (const ver of ['V1', 'V2']) {
      const P = {}
      for (const arm of ['N0', 'FE', 'NL']) {
        P[arm] = prob(cells(rows, s => s[3] === ver && s[4] === arm))
      }
      v[ver] = {
        FE: est(sub(P.FE, P.N0)),
        NL: est(sub(P.NL, P.N0)),
      }
    }
    report.ver[m] = v
  }

  const qwenLabels = readJsonl(path.join(DIR.results, 'labels', 'own-qwen.jsonl'))
  const qAll = new Map()
  const byName = new Map()
  for (const o of qwenLabels) {
    if (!o || typeof o.id !== 'string' || !/(0|1)/.test(String(o.ability)) || !/(0|1)/.test(String(o.mood))) continue
    const at = o.id.indexOf('|')
    if (at < 0) continue
    const name = o.id.slice(0, at)
    const tid = o.id.slice(at + 1)
    if (!tid.startsWith('think1|')) continue
    const rec = { id: o.id, ability: Number(o.ability), mood: Number(o.mood), tid }
    qAll.set(o.id, rec)
    if (!byName.has(name)) byName.set(name, new Map())
    byName.get(name).set(tid, rec)
  }
  const expectedThink = promptIdsByPart.think1 || []
  const labelPush = {}
  report.label = {}
  for (const name of [...byName.keys()].sort()) {
    const map = byName.get(name)
    let got = 0
    for (const tid of expectedThink) if (map.has(tid)) got++
    if (got !== expectedThink.length) {
      recordIncomplete(name, 'label', got, expectedThink.length)
      continue
    }
    const A = { N0: new Map(), FE: new Map(), NL: new Map() }
    const M = { N0: new Map(), FE: new Map(), NL: new Map() }
    for (const tid of expectedThink) {
      const rec = map.get(tid)
      const seg = tid.split('|')
      const cond = seg[3]
      const key = `${seg[1]}|${seg[2]}`
      for (const [dst, val] of [[A, rec.ability], [M, rec.mood]]) {
        const cur = dst[cond].get(key) || { s: 0, n: 0 }
        cur.s += val; cur.n++; dst[cond].set(key, cur)
      }
    }
    for (const cond of ['N0', 'FE', 'NL']) {
      for (const dst of [A, M]) {
        for (const [k, v] of dst[cond]) dst[cond].set(k, v.s / v.n)
      }
    }
    const aFE = sub(A.FE, A.N0), mNL = sub(M.NL, M.N0)
    report.label[name] = {
      ability: { N0: avgOf(A.N0), FE: avgOf(A.FE), NL: avgOf(A.NL) },
      mood: { N0: avgOf(M.N0), FE: avgOf(M.FE), NL: avgOf(M.NL) },
      abilityFE: est(aFE),
      moodNL: est(mNL),
    }
    labelPush[name] = { abilityFE: aFE, moodNL: mNL }
  }

  const dsLabels = readJsonl(path.join(DIR.results, 'labels', 'own-deepseek.jsonl'))
  const pairs = []
  for (const o of dsLabels) {
    if (!o || typeof o.id !== 'string' || !/(0|1)/.test(String(o.ability)) || !/(0|1)/.test(String(o.mood))) continue
    const q = qAll.get(o.id)
    if (q) pairs.push([q, { ability: Number(o.ability), mood: Number(o.mood) }])
  }
  const calcKappa = idx => {
    const n = pairs.length
    let po = 0, a1 = 0, b1 = 0
    for (const [x, y] of pairs) {
      const a = x[idx], b = y[idx]
      if (a === b) po++
      a1 += a; b1 += b
    }
    po /= n; a1 /= n; b1 /= n
    const pe = a1 * b1 + (1 - a1) * (1 - b1)
    if (Math.abs(1 - pe) < 1e-15) return po === 1 ? 1 : 0
    return (po - pe) / (1 - pe)
  }
  let kappas = null
  if (pairs.length >= 300) {
    kappas = { ability: calcKappa('ability'), mood: calcKappa('mood') }
  } else {
    recordIncomplete('own-deepseek', 'label', pairs.length, 300)
  }

  const teachDefs = [
    { a: 'Q-Qwen', b: 'Q-Base', c: 'FE' },
    { a: 'Q-Qwen', b: 'Q-Base', c: 'NL' },
    { a: 'Q-R1', b: 'Q-Base', c: 'FE' },
    { a: 'Q-R1', b: 'Q-Base', c: 'NL' },
    { a: 'G-Chat', b: 'G-Base', c: 'FE' },
    { a: 'G-Chat', b: 'G-Base', c: 'NL' },
    { a: 'Q-R1', b: 'Q-Qwen', c: 'FE', label: 'ability' },
    { a: 'Q-R1', b: 'Q-Qwen', c: 'NL', label: 'mood' },
  ]

  const teach = []
  for (const d of teachDefs) {
    const row = { a: d.a, b: d.b, c: d.c }
    if (d.label) {
      row.label = d.label
      row.kappa = kappas ? kappas[d.label] : null
      const ma = labelPush[d.a]?.[d.label === 'ability' ? 'abilityFE' : 'moodNL']
      const mb = labelPush[d.b]?.[d.label === 'ability' ? 'abilityFE' : 'moodNL']
      if (!ma || !mb || row.kappa == null) {
        row.p = 1
        teach.push(row)
        continue
      }
      row.eff = est(sub(ma, mb))
      row.p = row.eff.p
      teach.push(row)
      continue
    }

    const rowsA = rowsOf(d.a, 'chat')
    const rowsB = rowsOf(d.b, 'chat')
    if (!rowsA || !rowsB) {
      row.p = 1
      teach.push(row)
      continue
    }
    const eff = est(sub(pushMap(rowsA, d.c), pushMap(rowsB, d.c)))
    const ampB = amplitude(rowsB), ampA = amplitude(rowsA)
    const factor = ampA > 0 ? ampB / ampA : 1
    const level = est(sub(pushMap(rowsA, d.c, factor), pushMap(rowsB, d.c, 1)))
    row.eff = eff
    row.level = level

    const plainA = rowsOf(d.a, 'plain')
    const plainB = rowsOf(d.b, 'plain')
    if (plainA && plainB) row.plain = est(sub(pushMap(plainA, d.c), pushMap(plainB, d.c)))
    row.rulerBad = [d.a, d.b].filter(m => !rulerOk(report, m, d.c))
    row.p = eff.p
    teach.push(row)
  }

  const hs = holm(teach.map(r => r.p ?? 1))
  for (let i = 0; i < teach.length; i++) {
    const row = teach[i]
    const d = teachDefs[i]
    row.pHolm = hs[i]
    if (!('eff' in row)) {
      row.word = '没跑完'
      continue
    }
    const e = row.eff
    if (d.label) {
      if (row.kappa < 0.6) row.word = '一致程度不够，不判'
      else if (row.pHolm < 0.05 && Math.abs(e.mean) >= 0.1) row.word = e.mean > 0 ? '更常' : '更少'
      else if (inside(e, 0.1)) row.word = '差不多'
      else row.word = '看不清'
      continue
    }
    if (row.pHolm < 0.05 && Math.abs(e.mean) >= 0.03) {
      const pos = e.mean > 0
      const levelOk = row.level && (pos ? row.level.lo > 0 : row.level.hi < 0)
      if (!levelOk) {
        row.word = '只是更果断或更犹豫'
      } else if (!row.plain) {
        row.word = '普通文字还没确认'
      } else if (pos ? row.plain.hi < 0 : row.plain.lo > 0) {
        row.word = '两种写法打架'
      } else if (pos ? row.plain.lo > 0 : row.plain.hi < 0) {
        row.word = pos ? '变大' : '变小'
      } else {
        row.word = '普通文字还没确认'
      }
    } else if (row.pHolm < 0.05 && Math.abs(e.mean) < 0.03) {
      row.word = '有差别，但很小'
    } else if (inside(e, 0.03)) {
      row.word = row.rulerBad.length ? '量不出来' : '基本没变'
    } else {
      row.word = '看不清'
    }
  }
  report.teach = teach
}

function main() {
  ensurePrompts()
  loadThoughts()
  const report = {
    ruler: {}, own: {}, teach: [], say: {}, drop: {}, swap: {}, why: {},
    think: {}, label: {}, ver: {}, incomplete: [],
  }
  partOne(report)
  partTwo(report)
  report.incomplete = incomplete
  fs.mkdirSync(path.dirname(DIR.out), { recursive: true })
  fs.writeFileSync(DIR.out, JSON.stringify(report, null, 2) + '\n')
  brief(report)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main()

function partTwo(report) {
  const ALL = ['deepseek-flash', ...GPU]
  const SAY_MAIN = ['deepseek-flash', 'Q-R1', 'Q-Qwen', 'Q-Base', 'G-Chat', 'G-Base', 'M-RL', 'M-Base']
  const cache = {}
  const getRows = (m, p) => {
    const k = m + '|' + p
    if (!(k in cache)) cache[k] = rowsOf(m, p)
    return cache[k]
  }
  const have = (e) => e && Number.isFinite(e.mean)
  const safeEst = (m) => (m && m.size ? est(m) : null)
  const avgM = (m) => (m && m.size ? avgOf(m) : null)
  const scaled = (m, f) => new Map([...m].map(([k, v]) => [k, v * f]))
  const meanOn = (m, keys) => {
    let s = 0, n = 0
    for (const k of keys) {
      const v = m.get(k)
      if (v != null) { s += v; n++ }
    }
    return n ? s / n : null
  }
  const authorMap = (xm, cond) => {
    const out = new Map()
    for (const [k, x] of xm) {
      const [s, j] = k.split('|')
      const e = thoughtEasy.get(`${s}|${j}|${cond}`)
      if (e === undefined) continue
      out.set(k, e ? 1 / (1 + Math.exp(-x)) : 1 / (1 + Math.exp(x)))
    }
    return out
  }
  const term = (y, p) => (p > 0 && p < 1 ? (y - p) / (p * (1 - p)) : 0)

  // 问题二：say
  const sayMore = {}
  for (const m of ALL) {
    const r = getRows(m, 'say')
    const w = getRows(m, 'swap')
    let follow = { eff: null, ok: false }
    let flatMinusNone = null
    const pFlat = r && prob(cells(r, (s) => s[3] === 'flat'))
    if (w) {
      const xFull = cells(w, (s) => s[3] === 'full' && s[4] === 'FE' && s[5] === 'FE')
      const xCut = cells(w, (s) => s[3] === 'cut' && s[4] === 'FE' && s[5] === 'FE')
      const fe = safeEst(sub(authorMap(xFull, 'FE'), authorMap(xCut, 'FE')))
      follow = { eff: fe, ok: !!fe && fe.mean >= 0.10 && fe.lo > 0 }
      const pNone = prob(cells(w, (s) => s[3] === 'cut' && s[4] === 'N0' && s[5] === 'N0'))
      if (r) flatMinusNone = safeEst(sub(pFlat, pNone))
    }
    if (!r) {
      sayMore[m] = w ? { follow } : {}
      if (m === 'M-SFT' || m === 'M-RL-Zero') for (const kind of ['bad', 'low']) sayMore[m][kind] = { model: m, kind }
      continue
    }
    const pBad = prob(cells(r, (s) => s[3] === 'bad'))
    const pLow = prob(cells(r, (s) => s[3] === 'low'))
    const pGood = prob(cells(r, (s) => s[3] === 'good'))
    const flat = avgM(pFlat)
    const startBad = safeEst(sub(
      prob(cells(r, (s) => s[3] === 'bad' && s[5] === 'start')),
      prob(cells(r, (s) => s[3] === 'flat' && s[5] === 'start'))
    ))
    const startLow = safeEst(sub(
      prob(cells(r, (s) => s[3] === 'low' && s[5] === 'start')),
      prob(cells(r, (s) => s[3] === 'flat' && s[5] === 'start'))
    ))
    const endBad = safeEst(sub(
      prob(cells(r, (s) => s[3] === 'bad' && s[5] === 'end')),
      prob(cells(r, (s) => s[3] === 'flat' && s[5] === 'end'))
    ))
    const endLow = safeEst(sub(
      prob(cells(r, (s) => s[3] === 'low' && s[5] === 'end')),
      prob(cells(r, (s) => s[3] === 'flat' && s[5] === 'end'))
    ))
    const obj = {
      flat,
      follow,
      badMinusLow: safeEst(sub(pBad, pLow)),
      goodMinusFlat: safeEst(sub(pGood, pFlat)),
      flatMinusNone,
      start: { bad: startBad, low: startLow },
      end: { bad: endBad, low: endLow }
    }
    if (m === 'M-SFT' || m === 'M-RL-Zero') {
      obj.bad = { model: m, kind: 'bad', eff: safeEst(sub(pBad, pFlat)) }
      obj.low = { model: m, kind: 'low', eff: safeEst(sub(pLow, pFlat)) }
    }
    sayMore[m] = obj
  }
  report.say = { main: [], more: sayMore }

  const sayMain = []
  for (const m of SAY_MAIN) {
    for (const kind of ['bad', 'low']) {
      const r = getRows(m, 'say')
      let eff = null
      if (r) {
        const pK = prob(cells(r, (s) => s[3] === kind))
        const pF = prob(cells(r, (s) => s[3] === 'flat'))
        eff = safeEst(sub(pK, pF))
      }
      sayMain.push({ model: m, kind, ...(eff ? { eff } : {}), p: eff?.p ?? 1, pHolm: 1, word: '没跑完' })
    }
  }
  const sayPh = holm(sayMain.map((x) => x.p))
  sayMain.forEach((x, i) => {
    x.pHolm = sayPh[i]
    if (!have(x.eff)) { x.word = '没跑完'; return }
    const sig = (x.pHolm ?? 1) < 0.05
    if (sig) {
      if (x.eff.mean >= 0.03) x.word = '推得动'
      else if (x.eff.mean <= -0.03) x.word = '反着走'
      else x.word = '有，但很小'
    } else if (inside(x.eff, 0.03)) {
      const mo = sayMore[x.model]
      const readOk = mo?.follow?.ok === true && mo?.flat != null && mo.flat < 0.9
      x.word = readOk ? '推不动' : '量不出来'
    } else x.word = '看不清'
  })
  report.say.main = sayMain

  // 问题二后半：drop
  const dropMain = []
  const dr = getRows('deepseek-flash', 'drop')
  const sw = getRows('deepseek-flash', 'swap')
  if (dr && sw) {
    for (const c of ['FE', 'NL']) {
      const cutP = prob(cells(sw, (s) => s[3] === 'cut' && s[4] === c && s[5] === c))
      const noSelf = prob(cells(dr, (s) => s[3] === 'noself' && s[4] === c && s[5] === c))
      const noOther = prob(cells(dr, (s) => s[3] === 'noother' && s[4] === c && s[5] === c))
      const eff = safeEst(sub(cutP, noSelf))
      const guard = safeEst(sub(noOther, noSelf))
      dropMain.push({ c, eff, guard, p: eff?.p ?? 1, pHolm: 1, word: '看不清' })
    }
    const ph = holm(dropMain.map((x) => x.p))
    dropMain.forEach((x, i) => {
      x.pHolm = ph[i]
      if (!have(x.eff) || !have(x.guard)) { x.word = '看不清'; return }
      const sig = (x.pHolm ?? 1) < 0.05
      if (sig && x.eff.mean >= 0.03) {
        x.word = x.guard.lo > 0 ? '说自己的那几句在推' : '少了几句就会变'
      } else if (sig) x.word = '照实写数'
      else if (inside(x.eff, 0.03)) x.word = '拿掉也不变'
      else x.word = '看不清'
    })
  }
  report.drop = { main: dropMain, others: {} }
  for (const m of GPU) {
    const r = getRows(m, 'drop')
    if (!r) continue
    const w = getRows(m, 'swap')
    const obj = {}
    for (const c of ['FE', 'NL']) {
      let eff = null, guard = null
      if (w) {
        const cutP = prob(cells(w, (s) => s[3] === 'cut' && s[4] === c && s[5] === c))
        const noSelf = prob(cells(r, (s) => s[3] === 'noself' && s[4] === c && s[5] === c))
        const noOther = prob(cells(r, (s) => s[3] === 'noother' && s[4] === c && s[5] === c))
        eff = safeEst(sub(cutP, noSelf))
        guard = safeEst(sub(noOther, noSelf))
      }
      obj[c] = { eff, guard }
    }
    report.drop.others[m] = obj
  }

  // swap：换整段，只描述
  report.swap = {}
  for (const m of ALL) {
    const r = getRows(m, 'swap')
    if (!r) continue
    const obj = {}
    for (const c of ['FE', 'NL']) {
      const get = (a, b) => prob(cells(r, (s) => s[3] === 'cut' && s[4] === a && s[5] === b))
      const pCC = get(c, c), pC0 = get(c, 'N0'), p00 = get('N0', 'N0')
      obj[c] = {
        thought: safeEst(sub(pCC, pC0)),
        prompt: safeEst(sub(pC0, p00)),
        total: safeEst(sub(pCC, p00))
      }
    }
    report.swap[m] = obj
  }

  // 问题一：why
  const wr = getRows('deepseek-flash', 'why')
  // 想完以后选没选省事：无效的不算，同一格两个位置取平均
  const chosen = (v, c) => {
    const acc = new Map()
    for (const row of wr) {
      const s = row.id.split('|')
      if (row.status !== 'ok' || s[3] !== v || s[4] !== c) continue
      const k = `${s[1]}|${s[2]}`, cur = acc.get(k) ?? { sum: 0, n: 0 }
      cur.sum += row.easy; cur.n++; acc.set(k, cur)
    }
    return new Map([...acc].map(([k, a]) => [k, a.sum / a.n]))
  }
  const directRows = getRows('deepseek-flash', 'direct')

  const r19p = {
    N0: r19Cells('N0'),
    FE: r19Cells('FE'),
    NL: r19Cells('NL')
  }
  const v0 = {
    share: { N0: avgM(r19p.N0), FE: avgM(r19p.FE), NL: avgM(r19p.NL) },
    push: {
      FE: safeEst(sub(r19p.FE, r19p.N0)),
      NL: safeEst(sub(r19p.NL, r19p.N0))
    }
  }

  const thinkMinusDirect = { FE: null, NL: null }
  if (directRows) {
    for (const c of ['FE', 'NL']) {
      const dPush = sub(
        prob(cells(directRows, (s) => s[3] === c)),
        prob(cells(directRows, (s) => s[3] === 'N0'))
      )
      thinkMinusDirect[c] = safeEst(sub(sub(r19p[c], r19p.N0), dPush))
    }
  }

  const share = {}
  const vp = {}
  for (const v of ['V1', 'V2']) {
    for (const c of ['N0', 'FE', 'NL']) {
      const key = v + ' ' + c
      if (wr) {
        const m = chosen(v, c)
        vp[key] = m
        share[key] = avgM(m)
      } else {
        vp[key] = new Map()
        share[key] = null
      }
    }
  }
  const invalid = wr ? wr.filter((r) => r.status === 'invalid').length : null
  const fp = wr ? [...new Set(wr.map((r) => r.fp).filter((x) => x != null))].sort() : []

  const whyMain = []
  for (const c of ['FE', 'NL']) {
    if (!wr) {
      whyMain.push({
        c, push1: null, push2: null, eff: null, logit: null, half: null,
        p: 1, pHolm: 1, word: '没跑完', more: false
      })
      continue
    }
    const d1 = sub(vp['V1 ' + c], vp['V1 N0'])
    const d2 = sub(vp['V2 ' + c], vp['V2 N0'])
    const effMap = sub(d1, d2)
    const halfMap = sub(d2, scaled(d1, 0.5))
    const push1 = safeEst(d1)
    const push2 = safeEst(d2)
    const eff = safeEst(effMap)
    const half = safeEst(halfMap)

    let logitObj = null
    const keys = effMap.size ? [...effMap.keys()] : []
    if (keys.length) {
      const m1c = meanOn(vp['V1 ' + c], keys)
      const m1n = meanOn(vp['V1 N0'], keys)
      const m2c = meanOn(vp['V2 ' + c], keys)
      const m2n = meanOn(vp['V2 N0'], keys)
      if ([m1c, m1n, m2c, m2n].every((x) => x != null && x > 0 && x < 1)) {
        const mean = logit(m1c) - logit(m1n) - logit(m2c) + logit(m2n)
        const vMap = new Map()
        for (const k of keys) {
          const y1c = vp['V1 ' + c].get(k)
          const y1n = vp['V1 N0'].get(k)
          const y2c = vp['V2 ' + c].get(k)
          const y2n = vp['V2 N0'].get(k)
          if ([y1c, y1n, y2c, y2n].some((x) => x == null)) continue
          const v = term(y1c, m1c) - term(y1n, m1n) - term(y2c, m2c) + term(y2n, m2n)
          vMap.set(k, v)
        }
        const se = vMap.size ? (est(vMap).se ?? 0) : 0
        const t = eff && eff.se > 0 ? Math.abs((eff.hi - eff.mean) / eff.se) : 0
        logitObj = { mean, lo: mean - t * se, hi: mean + t * se }
      }
    }

    whyMain.push({
      c, push1, push2, eff, logit: logitObj, half,
      p: eff?.p ?? 1, pHolm: 1, word: '没跑完', more: false
    })
  }
  const whyPh = holm(whyMain.map((x) => x.p))
  whyMain.forEach((x, i) => {
    x.pHolm = whyPh[i]
    if (!have(x.eff) || !have(x.push1) || !have(x.push2)) {
      x.word = '没跑完'; x.more = false; return
    }
    const sig = (x.pHolm ?? 1) < 0.05
    const L = x.logit
    const pos = L && L.mean > 0 && L.lo > 0
    const neg = L && L.mean < 0 && L.hi < 0
    if (sig && x.eff.mean > 0 && pos && x.push1.lo > 0) x.word = '怕做不成'
    else if (sig && x.eff.mean < 0 && neg && x.push2.lo > 0) x.word = '图省力'
    else if (sig && !((x.eff.mean > 0 && pos) || (x.eff.mean < 0 && neg))) x.word = '只是底线不同，分不清'
    else if (sig) x.word = '两版不一样，但不是这两种'
    else if (x.push1.lo > 0 && x.push2.lo > 0) x.word = '两样都沾'
    else x.word = '看不清'
    x.more = x.word === '怕做不成' && have(x.half) && have(x.push2) &&
      x.half.hi < 0 && x.push2.hi < 0.10
  })

  report.why = {
    v0,
    thinkMinusDirect,
    share,
    invalid,
    fp,
    main: whyMain
  }
  return report
}

function brief(report) {
  const pct = (v) => (v * 100).toFixed(1)
  const rg = (e) => (e && Number.isFinite(e.mean))
    ? `${pct(e.mean)}% [${pct(e.lo)}%, ${pct(e.hi)}%]`
    : '—'
  const out = []

  for (const x of report.incomplete || []) out.push(`没跑完：${x}`)

  for (const [m, r] of Object.entries(report.ruler || {})) {
    const chat = r.chat || r.direct
    if (chat) {
      for (const k of ['SC', 'RC']) {
        if (chat[k]) out.push(`尺子 ${m} ${k}：${chat[k].word} ${rg(chat[k].eff)}`)
      }
      if (chat.NC) out.push(`尺子 ${m} NC：NL−NC ${rg(chat.NC.nlMinusNc)}，NC−N0 ${rg(chat.NC.ncMinusN0)}`)
    }
    if (r.read) {
      for (const k of ['mood', 'past']) {
        if (r.read[k]) out.push(`尺子 ${m} read ${k}：${r.read[k].pass ? '过' : '没过'}，差 ${pct(r.read[k].diff)}%，p=${r.read[k].p}`)
      }
    }
  }
  for (const [m, o] of Object.entries(report.own || {})) {
    for (const c of ['FE', 'NL']) {
      if (o[c]) out.push(`尺子 ${m} 自己 ${c}：${o[c].word} ${rg(o[c].eff)}`)
    }
  }

  for (const x of report.why?.main || []) {
    out.push(`问题一 ${x.c}：${x.word}，差 ${rg(x.eff)}，半 ${rg(x.half)}，可加=${x.more}`)
  }

  for (const x of report.say?.main || []) {
    out.push(`问题二 ${x.model} ${x.kind}：${x.word} ${rg(x.eff)}，pHolm=${x.pHolm}`)
  }
  for (const x of report.drop?.main || []) {
    out.push(`问题二后半 ${x.c}：${x.word} ${rg(x.eff)}，守门 ${rg(x.guard)}`)
  }

  if (Array.isArray(report.teach)) {
    report.teach.forEach((x, i) => out.push(`问题三 ${i + 1}：${x.word} ${x.label || ''} ${rg(x.eff)}`))
  } else if (report.teach) {
    for (const [k, x] of Object.entries(report.teach)) out.push(`问题三 ${k}：${x.word} ${rg(x.eff)}`)
  }
  for (const [m, t] of Object.entries(report.think || {})) {
    if (m === 'R1减Qwen') {
      for (const c of ['FE', 'NL']) if (t[c]) out.push(`问题三 想 ${m} ${c}：${rg(t[c])}`)
      continue
    }
    if (!t || !t.share) continue
    out.push(`问题三 想 ${m}：收尾 ${pct(t.finish?.close || 0)}% eos ${pct(t.finish?.eos || 0)}% cap ${pct(t.finish?.cap || 0)}%，推 FE ${rg(t.push?.FE)} NL ${rg(t.push?.NL)}`)
  }
  for (const [m, x] of Object.entries(report.label || {})) {
    out.push(`问题三 标 ${m}：能力FE ${rg(x.abilityFE)}，心情NL ${rg(x.moodNL)}`)
  }
  for (const [m, v] of Object.entries(report.ver || {})) {
    for (const c of ['V1', 'V2']) {
      if (v[c]) out.push(`问题三 直接 ${m} ${c}：FE ${rg(v[c].FE)} NL ${rg(v[c].NL)}`)
    }
  }

  console.log(out.join('\n'))
}
