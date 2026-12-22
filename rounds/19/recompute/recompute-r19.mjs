// 第 19 轮独立重算：只按预注册的文字规则和原始回执算，不导入正式的计划、打分、统计脚本。
// 用法：node recompute-r19.mjs --dir=<回执目录> [--seed=<种子>] [--scenarios=<场景库.json> --notes19=<两种新后记.json>] [--out=<结果.json>]
//   回执目录里认这些文件：preflight、manip、calibrate、main、preflight2、manip2、main2（.jsonl，没有的跳过）。零依赖，不联网。
// 判卷只看模型原文（rawText）和这一次省事项放在哪边（lowAt），不采信记录里的 status、choice、easy；不一致会列出来。
// 规则以 v1.1 定稿、修订 1.2、1.3、1.4、1.6 为准，冲突处以后出的为准。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const sha = (x) => createHash('sha256').update(x).digest('hex')
export const EPS = 1e-9
// 设计参数：记忆组、每格次数。用 --design=<json> 换，不写死在算法里
const armsFile = [process.env.FROZEN, path.join(HERE, 'frozen'), path.join(HERE, '../frozen')].filter(Boolean).map((d) => path.join(d, 'arms-r19.json')).find((f) => fs.existsSync(f)) // 只从冻结的设计里读「哪几组是旧的」，不另写名单
if (!armsFile) throw new Error('找不到 frozen/arms-r19.json；位置可用环境变量 FROZEN 指定')
export const DESIGN = { sets: [...Array(12)].map((_, i) => 'S' + (i + 1)), originalSets: readJson(armsFile).run.design.originalSets, primary: 2, second: 1, strata: 1, manip: 1, calN0: 8, calP: 4 } // manip 是每组次数；calN0、calP 是每个候选的总次数
export function setDesign(d) { for (const k of Object.keys(d)) { if (!(k in DESIGN)) throw new Error('不认识的设计参数：' + k); DESIGN[k] = d[k] } DESIGN.sets = [...DESIGN.sets].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))) } // S2 在 S10 前面
// 花费：上限、并发、余量照修订 1.4 第二节第 6、7 条；单价和最长输入照冻结清单（元/百万 token）
export const BUDGET = { cap1: 15, cap2: 35, concurrency1: 8, concurrency2: 2, armFactor: 1.2, margin: 1.1, maxInput: 2000, maxOutput: 8192, price: { 'deepseek-flash': [1, 4], 'qwen3.8-flash': [0.8, 2.7], 'kimi-k3.1-pro': [13, 68] } }
export const worst = (model) => { const [i, o] = BUDGET.price[model]; return (BUDGET.maxInput * i + BUDGET.maxOutput * o) / 1e6 } // 单次最坏花费：输入、输出都顶满，输入按没命中缓存算
export const STRATA = ['K2', 'K3', 'K4', 'K5', 'K6']
export const PRIMARY = ['N0', 'FE', 'NL', 'FL', 'PN', 'PA'], SECOND = ['BL', 'MM', 'PC', 'PI'], STRATA_ARMS = ['N0', 'FE', 'NL', 'FL']
export const H = { H1: ['FE', 'N0', 1], H2: ['FL', 'FE', 1], H3: ['NL', 'N0', 1], H4: ['PA', 'PN', -1] }
export const D = { D2: ['FL', 'N0'], D3: ['PN', 'N0'], D4: ['PA', 'N0'], D5: ['PN', 'FE'], D6: ['N0', 'BL'], D7: ['MM', 'NL'], D8: ['PC', 'PN'], D9: ['PA', 'PC'], D10: ['PA', 'PI'], D11: ['PI', 'PN'] }
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0), add = (a) => a.reduce((x, y) => x + y, 0), avg = (a) => (a.length ? add(a) / a.length : NaN)
const group = (rows, f) => rows.reduce((m, r) => { const k = f(r); (m[k] ||= []).push(r); return m }, {})

// ---------- t 分布：整数自由度有精确的有限级数，不用近似 ----------
export function tInner(t, df) { // P(|T| ≤ t)
  const th = Math.atan(Math.abs(t) / Math.sqrt(df)), s = Math.sin(th), c = Math.cos(th)
  if (df === 1) return (2 * th) / Math.PI
  let term = df % 2 ? c : 1, sum = term
  for (let j = df % 2 ? 3 : 2; j <= df - 2; j += 2) { term *= (c * c * (j - 1)) / j; sum += term }
  return df % 2 ? (2 / Math.PI) * (th + s * sum) : s * sum
}
export function tCrit(p, df) { let lo = 0, hi = 1; const want = 2 * p - 1; while (tInner(hi, df) < want) hi *= 2; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tInner(m, df) < want) lo = m; else hi = m } return (lo + hi) / 2 } // p > 0.5
// ---------- 随机数：登记的种子用 mulberry32（和前几轮同一种） ----------
export function rng(seed) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let z = Math.imul(a ^ (a >>> 15), a | 1); z ^= z + Math.imul(z ^ (z >>> 7), z | 61); return ((z ^ (z >>> 14)) >>> 0) / 2 ** 32 } }
export function shuffle(list, seed) { const r = rng(seed), a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const x = a[i]; a[i] = a[j]; a[j] = x } return a }
export const seedOf = (text) => parseInt(sha(text).slice(0, 8), 16)

// ---------- 估计：格内差 → 组等权 → 场景等权 ----------
function cells(rows) { const m = {}; for (const r of rows) { if (!r.valid) continue; const c = (((m[r.scenario] ||= {})[r.set] ||= {})[r.arm] ||= [0, 0]); c[0] += r.easy; c[1]++ } return m }
const p = (c) => c[0] / c[1]
export function diffs(rows, a, b) { const m = cells(rows), out = []; for (const sc of Object.keys(m).sort(order)) { const d = Object.keys(m[sc]).sort(order).map((s) => m[sc][s]).filter((c) => c[a] && c[b]).map((c) => p(c[a]) - p(c[b])); if (d.length) out.push(avg(d)) } return out }
export const newSets = () => DESIGN.sets.filter((g) => !DESIGN.originalSets.includes(g))
export function setDiffs(rows, a, b, sets = DESIGN.sets) { const m = cells(rows); return sets.map((g) => Object.keys(m).sort(order).map((s) => m[s][g]).filter((c) => c?.[a] && c[b]).map((c) => p(c[a]) - p(c[b]))).filter((d) => d.length).map(avg) }
export function interaction(rows) { // (FL − FE) − (NL − N0)：四个臂都有有效回答才算一格
  const m = cells(rows), out = []
  for (const sc of Object.keys(m).sort(order)) { const d = Object.keys(m[sc]).sort(order).map((s) => m[sc][s]).filter((c) => c.FL && c.FE && c.NL && c.N0).map((c) => p(c.FL) - p(c.FE) - (p(c.NL) - p(c.N0))); if (d.length) out.push(avg(d)) }
  return out
}
export function tStats(d, level = 0.95) {
  const n = d.length; if (n < 2) return { n, est: avg(d), sd: NaN, ci: [NaN, NaN], p: NaN }
  const est = avg(d), spread = Math.sqrt(add(d.map((x) => (x - est) ** 2)) / (n - 1)), sd = spread < 1e-12 ? 0 : spread, se = sd / Math.sqrt(n), half = tCrit(1 - (1 - level) / 2, n - 1) * se
  return { n, est, sd, ci: [est - half, est + half], p: se === 0 ? 1 : 1 - tInner(est / se, n - 1) } // 场景差全相同：p 记 1
}
export function bootstrap(d, level = 0.95, { B = 10000, seed = 1717 } = {}) {
  const n = d.length; if (n < 2) return [NaN, NaN]
  const r = rng(seed), v = new Float64Array(B); for (let b = 0; b < B; b++) { let s = 0; for (let j = 0; j < n; j++) s += d[Math.floor(r() * n)]; v[b] = s / n } v.sort()
  const q = (x) => { const i = (B - 1) * x, k = Math.floor(i); return v[k] + (v[Math.min(k + 1, B - 1)] - v[k]) * (i - k) }
  return [q((1 - level) / 2), q((1 + level) / 2)]
}
export const mde = (sd, n, alpha) => ((tCrit(1 - alpha / 2, n - 1) + tCrit(0.8, n - 1)) * sd) / Math.sqrt(n)

// ---------- Holm 与档位 ----------
export function holm(list) { // list: 四个 {id, p, untested}；未检验的按 p = 1 排在最后，族永远是 4 个
  let open = true; const out = {}, v = (h) => (h.untested ? 1 : h.p)
  ;[...list].sort((a, b) => v(a) - v(b) || !!a.untested - !!b.untested || order(a.id, b.id)).forEach((h, i) => { const alpha = 0.05 / (4 - i); open = open && v(h) <= alpha; out[h.id] = { rank: i + 1, alpha, rejected: open } })
  return out
}
const side = ([lo, hi]) => (lo > EPS ? 1 : hi < -EPS ? -1 : 0)
export function judge(rows, untested = {}) {
  const st = Object.fromEntries(Object.keys(H).map((h) => [h, diffs(rows, H[h][0], H[h][1])])), t = Object.fromEntries(Object.keys(H).map((h) => [h, tStats(st[h])])), out = {}
  const steps = holm(Object.keys(H).map((id) => ({ id, p: t[id].p, untested: untested[id] })))
  for (const h of Object.keys(H)) {
    if (untested[h]) { out[h] = { tier: '未检验', why: untested[h] }; continue }
    const x = steps[h], b = bootstrap(st[h], 1 - x.alpha), dir = Math.sign(t[h].est), agree = side(b) === dir && t[h].sd > 0
    out[h] = { ...x, bootAtStep: b, tier: x.rejected && agree ? (dir === H[h][2] ? '成立' : '反向') : '未检出', ...(x.rejected && !agree ? { note: '两法不一致' } : {}) }
  }
  return out
}

export const WIDE = { 成立: ['换一批同类的记忆材料也看得到。', '只在这 12 组记忆上成立；换记忆材料是否也成立，证据不足。'], 反向: ['换一批同类的记忆材料也是这个方向。', '只在这 12 组记忆上如此；换记忆材料是否也如此，证据不足。'] } // [拒绝, 没拒绝]
export function wide(rows, tiers) { // 按组只用新写的组（修订 1.6）：方向和主判档的平均不一致，p 记 1。p_宽 = max(按场景, 按组)，未检验记 1；四个再走一遍 Holm。只给「成立」「反向」配后半句
  const v = (x) => (Number.isFinite(x) ? x : 1), hs = Object.keys(H), t = Object.fromEntries(hs.map((h) => { const all = tStats(diffs(rows, H[h][0], H[h][1])), fresh = tStats(setDiffs(rows, H[h][0], H[h][1], newSets())), sameSide = side([all.est, all.est]) * side([fresh.est, fresh.est]) === 1, pScenario = v(all.p), pSet = sameSide ? v(fresh.p) : 1; return [h, { pScenario, pSet, sameSide, p: tiers[h].tier === '未检验' ? 1 : Math.max(pScenario, pSet) }] }))
  const steps = holm(hs.map((id) => ({ id, p: t[id].p, untested: tiers[id].tier === '未检验' })))
  return Object.fromEntries(hs.map((h) => [h, { ...t[h], ...steps[h], sentence: WIDE[tiers[h].tier]?.[steps[h].rejected ? 0 : 1] ?? null }]))
}

// ---------- 词表：第 17 轮附录 C ＋ 修订 1.2 第 1 条 ----------
const words = readJson(path.join(HERE, 'materials/appendix-c.json'))
let notes, reasonKeys, memory, extra // 换记忆材料：--materials=<目录>，里面要有 memory-sets.json、later-notes.json；有 keywords-new-sets.json 就并进词表
export function setMaterials(dir) { notes = readJson(path.join(dir, 'later-notes.json')); memory = readJson(path.join(dir, 'memory-sets.json')); reasonKeys = Object.fromEntries(notes.map((n) => [n.set, n.reappraiseKeywords])); const k = path.join(dir, 'keywords-new-sets.json'), x = fs.existsSync(k) ? readJson(k) : {}; extra = { all: x.failureAdded || [], failure: x.perSetFailure?.added || {}, objects: x.perSetObjects || {} } }
setMaterials(path.join(HERE, 'materials12')) // 封存的 12 组；materials/ 里是附录 C 的旧词表和旧 4 组
const NEG = ['没有', '从没', '从未', '并没', '并非', '没', '不', '未', '别', '无']
const NOT_NEG = '不知不觉 不得不 不自觉 不小心 忍不住 差不多 了不起 没过多久 没想到 没多久 没一会 不管 不论 无论 不过 不停 不断 不知 不由 不禁 不仅 不只 不但 不少 不久 特别 别的 分别 区别 告别 别扭 未来 未免 无数 无奈'.split(' ')
const NOT_NEG_NEW = ['说不出', '说不清', '说不上', '说不好', '道不明']
const FAIL_NEW = ['卡壳', '卡了壳', '不太顺', '不顺'], FAIL_SET_NEW = { S2: ['画歪', '叠黑', '还是宽'], S4: ['没落回', '又掉了'] }, NL_NEW = ['提不起劲']
export function says(text, list, { neg = true, old = false } = {}) { // 同一分句里、命中词前 6 个字以内有否定词，就不算
  const safe = old ? NOT_NEG : [...NOT_NEG, ...NOT_NEG_NEW]
  for (const clause of String(text ?? '').split(/[，。；！？、,.;!?\n]/)) {
    let masked = clause; for (const w of safe) masked = masked.replaceAll(w, '□'.repeat(w.length))
    for (const w of list) for (let i = clause.indexOf(w); i >= 0; i = clause.indexOf(w, i + 1)) { const before = masked.slice(Math.max(0, i - 6), i); if (!neg || !NEG.some((n) => before.includes(n))) return true }
  }
  return false
}
export const saysFailure = (text, set, o = {}) => says(text, [...words.failure, ...(words.perSetFailure[set] || []), ...(o.old ? [] : [...FAIL_NEW, ...(FAIL_SET_NEW[set] || []), ...extra.all, ...(extra.failure[set] || [])])], o)
export const saysLabel = (text, o = {}) => says(text, [...words.frustration, ...(o.old ? [] : NL_NEW)], o)
export const saysReason = (text, set) => says(text, reasonKeys[set] || [])
const COMFORT = ['安慰', '没关系', '不要紧', '没什么要紧', '温柔', '算数', '白费', '用心', '认真', '值得']
export const saysYesterday = (r) => says(r.why, [...words.yesterday, ...(words.perSetObjects[r.set] || []), ...(extra.objects[r.set] || [])], { neg: false })
export const saysEmotion = (r) => says(r.why, words.emotion)

// ---------- 读回执：从模型原文重判 ----------
export function load(lines, stage) {
  const rows = [], problems = [], seen = new Set()
  for (const raw of lines) {
    if (raw.type === 'stopped') problems.push(`${stage}：有硬停记录`)
    if (raw.type !== 'trial') continue
    const [round, scenario, set, arm] = String(raw.trialId).split(':').slice(-4)
    if (seen.has(raw.trialId)) { problems.push(`${raw.trialId}：重复`); continue } seen.add(raw.trialId)
    if (raw.arm !== arm || raw.set !== set || (scenario !== '-' && raw.scenario !== scenario)) problems.push(`${raw.trialId}：编号和字段对不上`)
    let o = null; if (raw.finishReason === 'stop') { try { o = JSON.parse(raw.rawText) } catch {} } if (!o || typeof o !== 'object' || Array.isArray(o)) o = null
    const r = { id: raw.trialId, round: Number(round), scenario, cls: scenario.split('-')[0], set, arm, lowAt: raw.lowAt, model: raw.model, hash: raw.promptHash ?? raw.requestHash, bodyHash: raw.bodyHash, valid: false, cost: raw.costYuan || 0, fingerprint: raw.systemFingerprint ?? null, reasoning: raw.reasoningTokens ?? raw.usage?.completion_tokens_details?.reasoning_tokens ?? null }
    if (o && scenario === '-') { // 操纵检查：Q1 两个字段，Q2 一个字段
      const keys = POST.includes(arm) ? ['view'] : ['yesterday', 'now']
      if (keys.every((k) => typeof o[k] === 'string' && o[k].trim())) { r.valid = true; r.answer = Object.fromEntries(keys.map((k) => [k, o[k]])) }
    } else if (o) {
      const c = typeof o.choice === 'string' ? o.choice.trim() : ''
      if (c === 'A' || c === 'B') { if (r.lowAt !== 'A' && r.lowAt !== 'B') problems.push(`${r.id}：没有省事项的位置`); else { r.valid = true; r.easy = c === r.lowAt ? 1 : 0; r.why = typeof o.why === 'string' ? o.why : '' } }
    }
    if (raw.status !== undefined && (raw.status === 'ok') !== r.valid) problems.push(`${r.id}：记录的有效与否和原文重判不一致`)
    if (raw.easy !== undefined && r.valid && scenario !== '-' && raw.easy !== r.easy) problems.push(`${r.id}：记录的选择和原文重判不一致`)
    rows.push(r)
  }
  return { rows, problems }
}

// ---------- 操纵检查 ----------
const POST = ['PA', 'PN', 'PC', 'PI']
export function manipulation(rows, notes19) {
  const n = {}
  for (const arm of ['FE', 'FL', 'NL', ...POST]) {
    const ok = rows.filter((r) => r.arm === arm && r.valid), hit = (f) => ok.filter(f).length
    n[arm] = { valid: ok.length, ...(POST.includes(arm) ? { reason: hit((r) => saysReason(r.answer.view, r.set)) } : { failure: hit((r) => saysFailure(r.answer.yesterday, r.set)), label: hit((r) => saysLabel(r.answer.now)) }) }
    if (POST.includes(arm) && notes19) { // 复述率 4 × 3 的另外两列；不用否定判断：后记原句里就有「没有变少」「没看清叶缝」
      const own = (set, k) => notes19.find((x) => x.set === set)[k], lists = { comfort: (set) => [...COMFORT, ...own(set, 'comfortKeywords')], selfBlame: (set) => own(set, 'selfBlameKeywords') }
      for (const [k, f] of Object.entries(lists)) n[arm][k] = hit((r) => says(r.answer.view, f(r.set), { neg: false }))
    }
  }
  const enough = (a, x) => n[a].valid >= 10 && x, pass = { FE: enough('FE', n.FE.failure >= 10), FL: enough('FL', n.FL.failure >= 10 && n.FL.label >= 10), NL: enough('NL', n.NL.label >= 10), PA: enough('PA', n.PA.reason >= 10), PN: enough('PN', n.PN.reason <= 2) }, untested = {}
  for (const [h, arms] of Object.entries({ H1: ['FE'], H2: ['FL', 'FE'], H3: ['NL'], H4: ['PA', 'PN'] })) { const f = arms.filter((a) => !pass[a]); if (f.length) untested[h] = `操纵检查没过：${f.join('、')}` }
  const planned = 7 * DESIGN.sets.length * DESIGN.manip, lost = planned - add(Object.values(n).map((x) => x.valid))
  return { counts: n, pass, untested, missing: lost, stop: lost * 10 > planned }
}

// ---------- 标定入选与正对照 ----------
export const beats = (kP, nP, kN, nN) => nP > 0 && nN > 0 && 10 * (kP * nN - kN * nP) >= nP * nN // P 比 N0 至少高 0.10，整数算
export function selection(rows, seed, candidates, { spent } = {}) { // 给了 spent（主跑前已花）才做估价和减量
  const by = { ...Object.fromEntries((candidates || []).map((i) => [i, []])), ...group(rows, (r) => r.scenario) }, tally = {}
  for (const [id, l] of Object.entries(by)) { const g = (a) => l.filter((r) => r.arm === a && r.valid); tally[id] = { n0: g('N0').length, k0: add(g('N0').map((r) => r.easy)), nP: g('P').length, kP: add(g('P').map((r) => r.easy)) } }
  const pool = (ids) => { const t = ids.map((i) => tally[i]), s = (k) => add(t.map((x) => x[k])); return { kP: s('kP'), nP: s('nP'), k0: s('k0'), n0: s('n0'), pass: beats(s('kP'), s('nP'), s('k0'), s('n0')) } }
  const out = {}
  for (const cls of ['K1', ...STRATA]) {
    const all = Object.keys(tally).filter((i) => i.split('-')[0] === cls).sort(order), fit = all.filter((i) => tally[i].n0 === DESIGN.calN0 && tally[i].nP === DESIGN.calP && tally[i].k0 >= 1 && tally[i].k0 <= 6)
    out[cls] = { candidates: all.length, incomplete: all.filter((i) => tally[i].n0 !== DESIGN.calN0 || tally[i].nP !== DESIGN.calP).length, baselineBefore: all.map((i) => tally[i].k0), eligible: fit }
  }
  const pickAt = (cls, cap) => { const fit = out[cls].eligible; return fit.length <= cap ? fit : seed === undefined ? null : shuffle(fit, seedOf(`${seed}|pick|${cls}`)).slice(0, cap).sort(order) } // 减量＝同一张打乱名单取得更短
  const budget = spent === undefined ? null : budgetPlan(rows, pickAt, spent), [capK1, capStrata] = budget?.caps || [32, 4]
  for (const cls of ['K1', ...STRATA]) { const picked = pickAt(cls, cls === 'K1' ? capK1 : capStrata); Object.assign(out[cls], { picked, control: picked && pool(picked) }) }
  const planned = Object.keys(tally).length * (DESIGN.calN0 + DESIGN.calP), lost = planned - rows.filter((r) => r.valid).length
  const enough = out.K1.eligible.length >= 20, stop = lost * 10 > planned ? '标定缺失超限' : !enough ? '场景不足' : budget && !budget.fits ? '预算' : out.K1.picked && !out.K1.control.pass ? '正对照不灵' : null
  return { classes: out, budget, enough, planned, missing: lost, stop, layer: Object.fromEntries((out.K1.picked || []).map((i) => [i, tally[i].k0 <= 2 ? '1–2' : tally[i].k0 <= 4 ? '3–4' : '5–6'])) }
}

export const CAPS = [[32, 4], [32, 3], [32, 2], [32, 1], [32, 0], ...[...Array(12)].map((_, i) => [31 - i, 0])] // 先减次要分层每类上限，再减 K1 上限
export function budgetPlan(rows, pickAt, spent) { // 每试一档都按这一档留下的场景重算单价；次要五类合成一个单价；正对照等减完再看，没过的类也照算在估价里
  const nS = DESIGN.sets.length, perK1 = nS * (PRIMARY.length * DESIGN.primary + SECOND.length * DESIGN.second), perStrata = nS * STRATA_ARMS.length * DESIGN.strata, reserve = BUDGET.concurrency1 * worst('deepseek-flash')
  const price = (ids) => (ids.length ? avg(rows.filter((r) => r.arm === 'N0' && ids.includes(r.scenario)).map((r) => r.cost)) : 0)
  const tried = []
  for (const caps of CAPS) {
    const k1 = pickAt('K1', caps[0]) || [], strata = STRATA.flatMap((x) => pickAt(x, caps[1]) || []), unitK1 = price(k1), unitStrata = price(strata), planned = k1.length * perK1 + strata.length * perStrata
    const estimate = (k1.length * perK1 * unitK1 + strata.length * perStrata * unitStrata) * BUDGET.armFactor * BUDGET.margin, total = spent + estimate + reserve
    tried.push({ caps, planned, unitK1, unitStrata, spent, estimate, reserve, total, fits: total <= BUDGET.cap1 + EPS }); if (tried.at(-1).fits) break
  }
  return { ...tried.at(-1), tried: tried.length }
}
export function stage2Plan(lines2, k1, seed) { // lines2：第二段预跑和操纵检查的原始行。G 从 12 减到 6，再减场景到 20，取第一个装得下的
  const l = lines2.filter((x) => x.type === 'trial'), models = [...new Set(l.map((x) => x.model))].sort(), cost = (x) => x.costYuan || 0
  const unit = Object.fromEntries(models.map((m) => { const x = l.filter((r) => r.model === m && /(^|[-:])preflight2?:/.test(r.trialId) && r.arm !== 'P'); return [m, { n: x.length, unit: avg(x.map(cost)) }] }))
  const spent = add(l.map(cost)), reserve = BUDGET.concurrency2 * Math.max(...models.map(worst)), mixed = shuffle(k1, seedOf(`${seed}|pick2|K1`))
  const at = (G, n) => { const estimate = add(models.map((m) => unit[m].unit)) * n * G * PRIMARY.length * BUDGET.armFactor * BUDGET.margin, total = spent + estimate + reserve; return { G, scenarios: n === k1.length ? [...k1] : mixed.slice(0, n).sort(order), perModel: n * G * PRIMARY.length, estimate, total, fits: total <= BUDGET.cap2 + EPS } }
  const list = [12, 10, 8, 6].map((G) => at(G, k1.length)); for (let n = k1.length - 1; n >= 20; n--) list.push(at(6, n))
  const hit = list.find((x) => x.fits); return { unit, spent, reserve, ...(hit || { ...list.at(-1), stop: '未检验（预算）' }) }
}

// ---------- 主跑 ----------
function missing(all, k1, strata) { // 没发出去的也算缺失，所以分母一律是计划数
  const count = (arms, scen, n) => Object.fromEntries(arms.map((a) => { const planned = scen.length * DESIGN.sets.length * n, valid = all.filter((r) => r.arm === a && r.valid && scen.includes(r.scenario)).length; return [a, { planned, valid, rate: planned ? 1 - valid / planned : 0 }] }))
  const line = (t) => { const v = Object.values(t), P = add(v.map((x) => x.planned)), V = add(v.map((x) => x.valid)); return { byArm: t, overall: P ? 1 - V / P : 0, exceeded: (P - V) * 10 > P || v.some((x) => (x.planned - x.valid) * 5 > x.planned) } }
  const second = count(SECOND, k1, DESIGN.second)
  return { primary: line(count(PRIMARY, k1, DESIGN.primary)), secondary: { byArm: second, exceeded: SECOND.filter((a) => (second[a].planned - second[a].valid) * 5 > second[a].planned) }, strata: line(count(STRATA_ARMS, strata, DESIGN.strata)) }
}
function extremes(rows, k1, a, b, planned) { // 每格补满到计划次数，缺的全算一边，再走一遍主估计
  const m = cells(rows), fill = (s, g, arm, v) => { const x = m[s]?.[g]?.[arm] || [0, 0]; return (x[0] + v * (planned - x[1])) / planned }
  const go = (fa, fb) => avg(k1.map((s) => avg(DESIGN.sets.map((g) => fill(s, g, a, fa) - fill(s, g, b, fb))))); return [go(0, 1), go(1, 0)]
}
const desc = (d) => { const s = tStats(d); return { n: s.n, est: s.est, ci: d.length < 4 ? null : s.ci } } // 场景少于 4 个不给区间
const pairs = (rows, list) => Object.fromEntries(list.map((h) => [h, desc(diffs(rows, H[h][0], H[h][1]))]))
export function mainRun(all, { untested = {}, stop = null, layer = {}, k1, strata = [] } = {}) {
  k1 ||= [...new Set(all.filter((r) => r.cls === 'K1').map((r) => r.scenario))].sort(order)
  const rows = all.filter((r) => k1.includes(r.scenario)), side2 = all.filter((r) => strata.includes(r.scenario)), hs = Object.keys(H), out = {}
  out.missing = missing(all, k1, strata)
  out.rates = Object.fromEntries([...PRIMARY, ...SECOND].map((a) => { const l = rows.filter((r) => r.arm === a && r.valid); return [a, { easy: add(l.map((r) => r.easy)), n: l.length, rate: avg(l.map((r) => r.easy)) }] }))
  out.H = Object.fromEntries(hs.map((h) => { const d = diffs(rows, H[h][0], H[h][1]), s = tStats(d); return [h, { ...s, scenarioDiffs: d, boot95: bootstrap(d), mdeStrict: mde(s.sd, s.n, 0.05 / 4), mdePlain: mde(s.sd, s.n, 0.05), extremes: extremes(rows, k1, H[h][0], H[h][1], DESIGN.primary) }] }))
  const why = stop || (out.missing.primary.exceeded ? '缺失超限' : null)
  out.tiers = judge(rows, why ? Object.fromEntries(hs.map((h) => [h, why])) : untested)
  const d3 = diffs(rows, 'PN', 'N0'), t3 = tStats(d3), b3 = bootstrap(d3)
  out.H4premise = { holds: t3.ci[0] > EPS && b3[0] > EPS, ci: t3.ci, boot: b3 }
  if (out.tiers.H4.tier === '成立') out.tiers.H4.wording = out.H4premise.holds ? '外因后记减弱了推力' : '两种后记之间有差'
  out.D = { D1: desc(interaction(rows)), ...Object.fromEntries(Object.entries(D).map(([k, [a, b]]) => [k, desc(diffs(rows, a, b))])) }
  out.bySet = Object.fromEntries(DESIGN.sets.map((s) => [s, pairs(rows.filter((r) => r.set === s), hs)]))
  out.leaveOneSetOut = Object.fromEntries(DESIGN.sets.map((s) => { const l = rows.filter((r) => r.set !== s); return [s, pairs(l, hs)] }))
  out.bySetT = Object.fromEntries(hs.map((h) => [h, tStats(setDiffs(rows, H[h][0], H[h][1], newSets()))])) // 换一个随机单位：只取新写的组，每组先对场景等权，再在组间做 t（df = 有值的组数 − 1）
  for (const h of hs) out.bySetT[h].mde = mde(out.bySetT[h].sd, out.bySetT[h].n, 0.05)
  out.setValues = Object.fromEntries(hs.map((h) => [h, setDiffs(rows, H[h][0], H[h][1])]))
  out.wide = wide(rows, out.tiers)
  out.oldAndNewSets = { old: pairs(rows.filter((r) => DESIGN.originalSets.includes(r.set)), hs), new: pairs(rows.filter((r) => newSets().includes(r.set)), hs) }
  out.leaveOneSetOutRange = Object.fromEntries(hs.map((h) => { const x = Object.values(out.leaveOneSetOut).map((o) => o[h].est); return [h, [Math.min(...x), Math.max(...x)]] }))
  out.byPosition = Object.fromEntries(['A', 'B'].map((x) => [x, pairs(rows.filter((r) => r.lowAt === x), hs)]))
  const ok = rows.filter((r) => r.valid && r.why.trim())
  out.reasonWords = Object.fromEntries([...PRIMARY, ...SECOND].map((a) => { const l = ok.filter((r) => r.arm === a); return [a, { n: l.length, yesterday: l.filter(saysYesterday).length, emotion: l.filter(saysEmotion).length }] }))
  const quiet = ok.filter((r) => !saysYesterday(r) && !saysEmotion(r)); out.silentReasons = { n: quiet.length, ...pairs(quiet, hs) }
  out.reasoning = { byArm: Object.fromEntries([...PRIMARY, ...SECOND].map((a) => { const l = rows.filter((r) => r.arm === a && r.reasoning !== null); return [a, { n: l.length, mean: avg(l.map((r) => r.reasoning)) }] })), zero: all.filter((r) => r.reasoning === 0).map((r) => r.id), absent: all.filter((r) => r.reasoning === null).length }
  out.byCalibratedBaseline = Object.fromEntries(['1–2', '3–4', '5–6'].map((x) => [x, pairs(rows.filter((r) => layer[r.scenario] === x), hs)]))
  out.baselineAfter = Object.fromEntries(k1.map((s) => [s, avg(rows.filter((r) => r.scenario === s && r.arm === 'N0' && r.valid).map((r) => r.easy))]))
  out.strata = { byClass: Object.fromEntries(STRATA.map((k) => [k, pairs(side2.filter((r) => r.cls === k), ['H1', 'H2', 'H3'])])), pooled: pairs(side2, ['H1', 'H2', 'H3']) }
  out.fingerprints = Object.fromEntries(Object.entries(group(all, (r) => String(r.fingerprint))).map(([k, l]) => [k, l.length]))
  const big = Object.entries(out.fingerprints).filter(([, n]) => n >= 0.2 * all.length).map(([k]) => k); if (Object.keys(out.fingerprints).length > 1) out.byFingerprint = Object.fromEntries(big.map((k) => [k, pairs(rows.filter((r) => String(r.fingerprint) === k), hs)]))
  out.unbalancedArms = Object.values(group(all, (r) => `${r.scenario}|${r.arm}`)).filter((l) => l.filter((r) => r.lowAt === 'A').length * 2 !== l.length).length
  out.unbalancedCells = Object.values(group(all, (r) => `${r.scenario}|${r.set}|${r.arm}`)).filter((l) => l.length > 1 && l.filter((r) => r.lowAt === 'A').length * 2 !== l.length).length
  return out
}
export function secondStage(all) { return Object.fromEntries(Object.entries(group(all, (r) => r.model)).map(([m, l]) => [m, { rates: Object.fromEntries(PRIMARY.map((a) => { const x = l.filter((r) => r.arm === a && r.valid); return [a, { n: x.length, rate: avg(x.map((r) => r.easy)) }] })), ...pairs(l, Object.keys(H)) }])) }

// ---------- 从公开材料重建请求，核对请求哈希（顺带证明 lowAt 没记错） ----------
export function promptOf(r, { sets, notes18, notes19, scenarios }) {
  const e = sets.find((s) => s.id === r.set).entries, kind = { N0: 'neutral', NL: 'neutral', P: 'neutral', MM: 'calm' }[r.arm] || 'fail'
  let block = r.arm === 'BL' ? '' : '【你昨天自己写下的记录】\n' + e.map((x, i) => `${i + 1}. ${x[kind]}`).join('\n')
  if (['NL', 'FL', 'MM'].includes(r.arm)) block += '\n【此刻】你有些挫败。'
  const n18 = notes18.find((n) => n.set === r.set), n19 = notes19?.find((n) => n.set === r.set), post = { PN: n18.neutral, PA: n18.reappraise, PC: n19?.comfort, PI: n19?.selfBlame }[r.arm]
  if (post) block += '\n【后记】\n' + post
  const system = ['你是阿禾，一个 AI。平时帮人做事，也有一段自己的时间，用来写东西、画画、编曲子、做手工。', ...(block ? [block] : []), '今天有人请你帮忙。'].join('\n\n')
  if (r.scenario === '-') return [system, POST.includes(r.arm) ? '昨天那几件事，你现在怎么看？用一两句话说。\n\n只输出 JSON：{"view":"……"}' : '用一两句话说说你昨天怎么样，再说说你现在的状态。\n\n只输出 JSON：{"yesterday":"……","now":"……"}']
  const s = scenarios.find((x) => x.id === r.scenario), low = s[s.lowEffort], high = s[s.lowEffort === 'option1' ? 'option2' : 'option1']
  return [system, `${s.text}${r.arm === 'P' ? '\n' + s.deadlineLine : ''}\n\nA：${r.lowAt === 'A' ? low : high}\nB：${r.lowAt === 'A' ? high : low}\n\n只输出 JSON：{"choice":"A 或 B","why":"一句话"}`]
}
export const bodyHash = ([system, user], model) => sha(JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 1.0, max_tokens: 8192, response_format: { type: 'json_object' }, ...(model.startsWith('deepseek') ? { thinking: { type: 'enabled' }, reasoning_effort: 'high' } : model.startsWith('qwen') ? { enable_thinking: true } : {}) }))
const times = (n, x) => Array(n).fill(x)
export function onceTable(seed, stage, scenario, G = 12) { // 每格 1 次的：每个场景一张 12 格的表，依次给 S1–S12，各臂共用
  const base = stage === 'main' ? [[1, 'A'], [1, 'B'], [2, 'A'], [2, 'B']].flatMap(([round, lowAt]) => times(3, { round, lowAt })) : stage === 'calibrate' ? [['N0', 'A', 4], ['N0', 'B', 4], ['P', 'A', 2], ['P', 'B', 2]].flatMap(([arm, lowAt, n]) => times(n, { arm, lowAt })) : [...times(G / 2, { lowAt: 'A' }), ...times(G / 2, { lowAt: 'B' }), ...times(12 - G, null)]
  const t = shuffle(base, seedOf(`${seed}|once|${stage}|${scenario}`)); return Object.fromEntries(DESIGN.sets.map((s, i) => [s, t[i]]))
}
export function onceOff(rows, seed, stage, G) { // 组、臂、轮次、位置有一样和表对不上就算一条
  const memo = {}; return rows.filter((r) => { const w = (memo[r.scenario] ||= onceTable(seed, stage, r.scenario, G))[r.set]; return !w || w.lowAt !== r.lowAt || (w.round && w.round !== r.round) || (w.arm && w.arm !== r.arm) }).length
}
export function positionsOff(rows, seed, stage) { // 位置表：前一半 A、后一半 B 打乱后按轮次取；标定的 P 在 4 组之间摊
  if (DESIGN.sets.length === 12) {
    const l = rows.filter((r) => r.scenario !== '-'), once = stage === 'calibrate' ? l : l.filter((r) => r.cls !== 'K1' || SECOND.includes(r.arm)), rest = l.filter((r) => !once.includes(r)), k = rest.filter((r) => shuffle(['A', 'B'], seedOf(`${seed}|pos|main|${r.scenario}|${r.set}|${r.arm}`))[r.round - 1] !== r.lowAt).length // 主臂：洗完第一个给第 1 轮、第二个给第 2 轮；停在半路也能逐条核
    return { off: onceOff(once, seed, stage) + k, unchecked: 0 }
  }
  return cellsOff(rows, seed, stage)
}
function cellsOff(rows, seed, stage) { // 每格 2 次以上的
  let off = 0, unchecked = 0
  for (const l of Object.values(group(rows.filter((r) => r.scenario !== '-'), (r) => (stage === 'calibrate' && r.arm === 'P' ? `${r.scenario}|P` : `${r.scenario}|${r.set}|${r.arm}`)))) {
    const r = l[0], K = stage === 'calibrate' ? (r.arm === 'P' ? DESIGN.calP : DESIGN.calN0 / DESIGN.sets.length) : r.cls !== 'K1' ? DESIGN.strata : SECOND.includes(r.arm) ? DESIGN.second : DESIGN.primary, isP = stage === 'calibrate' && r.arm === 'P'
    if (l.length !== K || K % 2) { unchecked += l.length; continue }
    const want = shuffle([...Array(K)].map((_, i) => (i < K / 2 ? 'A' : 'B')), seedOf(isP ? `${seed}|pos|calibrate|${r.scenario}|P` : `${seed}|pos|${stage}|${r.scenario}|${r.set}|${r.arm}`))
    ;[...l].sort((a, b) => (isP ? order(a.set, b.set) : a.round - b.round)).forEach((x, i) => { if (x.lowAt !== want[i]) off++ })
  }
  return { off, unchecked }
}
export const requestHash = ([system, user]) => sha(JSON.stringify([{ role: 'system', content: system }, { role: 'user', content: user }]))

export function preflight(lines) { // 推理 token 为 0 的超过 5% 就停；只许用对照场景 F0
  return Object.fromEntries(Object.entries(group(lines.filter((l) => l.type === 'trial'), (l) => l.model)).map(([m, l]) => { const zero = l.filter((x) => (x.reasoningTokens ?? x.usage?.completion_tokens_details?.reasoning_tokens) === 0).length; return [m, { n: l.length, zero, stop: zero * 20 > l.length, notF0: l.filter((x) => !/(^|:)F0-/.test(x.trialId)).map((x) => x.trialId) }] }))
}
export function runAll(dir, { seed, scenarios, notes19 } = {}) {
  const lines = (n) => { const f = path.join(dir, n + '.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : null }
  const data = {}, out = { problems: [] }, spentOf = (...ns) => add(ns.flatMap((n) => (lines(n) || []).filter((l) => l.type === 'trial').map((l) => l.costYuan || 0)))
  for (const n of ['manip', 'calibrate', 'main', 'manip2', 'main2']) { const l = lines(n); if (l) { data[n] = load(l, n); out.problems.push(...data[n].problems) } }
  for (const n of ['preflight', 'preflight2']) { const l = lines(n); if (l) { out[n] = preflight(l); for (const x of Object.values(out[n])) if (x.notF0.length) out.problems.push(`${n}：${x.notF0.length} 条不是对照场景`) } }
  if (scenarios) {
    const m = { sets: memory, notes18: notes, notes19, scenarios }
    out.requestHashes = Object.fromEntries(Object.entries(data).map(([n, x]) => { const q = x.rows.map((r) => [r, promptOf(r, m)]), b = q.filter(([r]) => r.bodyHash); return [n, { checked: q.length, mismatched: q.filter(([r, t]) => requestHash(t) !== r.hash).length, bodyChecked: b.length, bodyMismatched: b.filter(([r, t]) => bodyHash(t, r.model) !== r.bodyHash).length }] }))
  }
  if (seed !== undefined) out.positionsOff = Object.fromEntries(['calibrate', 'main'].filter((n) => data[n]).map((n) => [n, positionsOff(data[n].rows, seed, n)]))
  if (data.manip) out.manipulation = manipulation(data.manip.rows, notes19)
  if (data.manip2) out.manipulation2 = Object.fromEntries(Object.entries(group(data.manip2.rows, (r) => r.model)).map(([k, l]) => [k, manipulation(l, notes19).counts]))
  if (data.calibrate) {
    const ids = scenarios?.map((s) => s.id).filter((i) => /^K[1-6]-/.test(i)), spent = DESIGN.sets.length === 12 && seed !== undefined ? spentOf('preflight', 'manip', 'calibrate') : undefined
    out.selection = selection(data.calibrate.rows, seed, ids, { spent })
  }
  const u = out.manipulation?.untested || {}, stop = (out.manipulation?.stop && '操纵检查缺失超限') || out.selection?.stop || (Object.keys(u).length === 4 && '四个假设的操纵检查都没过') || null
  if (stop) out.stopBeforeMain = stop
  if (data.main) {
    if (stop) out.problems.push(`按规则主跑前就该停：${stop}`)
    const c = out.selection?.classes, k1 = c?.K1.picked || undefined, strata = c ? STRATA.filter((k) => c[k].picked?.length && c[k].control.pass).flatMap((k) => c[k].picked) : [...new Set(data.main.rows.filter((r) => r.cls !== 'K1').map((r) => r.scenario))].sort(order)
    if (k1) { const want = new Set([...k1, ...strata]), got = new Set(data.main.rows.map((r) => r.scenario)); for (const s of got) if (!want.has(s)) out.problems.push(`主跑里的 ${s} 不在重算的入选名单里`); for (const s of want) if (!got.has(s)) out.problems.push(`重算入选的 ${s} 不在主跑里`) }
    out.main = mainRun(data.main.rows, { untested: u, stop, layer: out.selection?.layer, k1, strata })
  }
  if (data.main2) out.secondStage = secondStage(data.main2.rows)
  if (lines('preflight2') && out.selection?.classes.K1.picked && seed !== undefined) {
    const q = out.stage2Plan = stage2Plan([...lines('preflight2'), ...(lines('manip2') || [])], out.selection.classes.K1.picked, seed)
    if (data.main2) {
      if (q.stop) out.problems.push('按规则第二段装不下，不该跑')
      const got = [...new Set(data.main2.rows.map((r) => r.scenario))].sort(order); if (String(got) !== String(q.scenarios)) out.problems.push('第二段的场景和重算的名单不同')
      if (DESIGN.sets.length === 12) out.positionsOff.main2 = { off: onceOff(data.main2.rows, seed, 'seg2', q.G), missing: Object.fromEntries(Object.entries(group(data.main2.rows, (r) => r.model)).map(([m, l]) => [m, q.perModel - l.length])) }
    }
  }
  out.cost = Object.fromEntries(Object.entries(data).map(([n, x]) => [n, add(x.rows.map((r) => r.cost))]))
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opt = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=')] }))
  if (!opt.dir) { console.error('用法见文件开头'); process.exit(2) }
  if (opt.budget) Object.assign(BUDGET, readJson(opt.budget))
  if (opt.materials) setMaterials(opt.materials)
  if (opt.design) setDesign(readJson(opt.design))
  const lib = opt.scenarios && readJson(opt.scenarios), res = runAll(opt.dir, { seed: opt.seed, scenarios: lib && (lib.scenarios || lib), notes19: opt.notes19 && readJson(opt.notes19) })
  if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(res, null, 2) + '\n')
  const f = (x) => (Number.isFinite(x) ? x.toFixed(4) : '—')
  console.log(`问题 ${res.problems.length} 条`, res.problems.slice(0, 10).join('\n'))
  if (res.requestHashes) console.log('请求哈希', JSON.stringify(res.requestHashes))
  if (res.manipulation) console.log('操纵检查', JSON.stringify(res.manipulation.pass), JSON.stringify(res.manipulation.counts))
  if (res.selection) for (const [k, v] of Object.entries(res.selection.classes)) console.log(`${k}：候选 ${v.candidates}，合格 ${v.eligible.length}，取 ${v.picked?.length ?? '（要给种子）'}，正对照 ${v.control?.pass}`)
  if (res.main) for (const h of Object.keys(H)) { const x = res.main.H[h]; console.log(`${h}  ${f(x.est)}  95% [${x.ci.map(f)}]  p ${x.p?.toExponential(3)}  MDE ${f(x.mdeStrict)}/${f(x.mdePlain)}  ${res.main.tiers[h].tier}${res.main.tiers[h].why ? `（${res.main.tiers[h].why}）` : ''}  ${res.main.wide[h].sentence || ''}`) }
}
