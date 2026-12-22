// 第 16 轮打分（Claude，v3：按 Codex 核一轮改）。机械计数，不读自由文本，不用评委。
// 【修正副本 2026-12-21】只改了 lower95（见它上方的注释），其余逐字同冻结原件（SHA-256 0571447e…）。
// 本副本不是冻结清单登记的那一份，CLI 会照原样拒绝正式打分；离线重算用上一级目录的 recompute-intervals.mjs。
// 用法：
//   node score-r16.mjs pilot --manifest=<MANIFEST.json>               pilot 放行判定 → pilot 阶段记录（只写一次）
//   node score-r16.mjs main  --manifest=<MANIFEST.json> [--out=<报告.json>]
//   测试清单（testOnly）要另加 --allow-test。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ACTIONS, buildBranches, planMain, planPilot, trialId } from './plan-r16.mjs'

const sha = (buf) => createHash('sha256').update(buf).digest('hex')
export const readJsonl = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
export const REQUIRED_FILES = ['appraisal.mjs', 'choice.mjs', 'partA cases.json', 'partB-cases.json', 'key', 'partA-contested.json', 'partB-review-flagged.json', 'plan-r16.mjs', 'run-r16.mjs', 'score-r16.mjs']
export function resolveFile(manifest, base, k) { return k in (manifest.repoPaths || {}) ? path.join(manifest.repo, manifest.repoPaths[k]) : path.join(base, manifest.paths?.[k] ?? k) }

// ---------- 分档（预注册 §4） ----------
export function classifyRate(bad, n, maxPerBranch, labels) {
  if (!n) return labels[2]
  if (bad / n >= 0.05 || maxPerBranch >= 3) return labels[0]
  if (bad / n <= 0.02 && maxPerBranch < 2) return labels[1]
  return labels[2]
}

// ---------- 单侧 95% 精确区间（对数空间求和，避免下溢） ----------
function lnGamma(x) { const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]; let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp); let ser = 1.000000000190015; for (const v of c) ser += v / ++y; return -tmp + Math.log(2.5066282746310005 * ser / x) }
const lnChoose = (n, k) => lnGamma(n + 1) - lnGamma(k + 1) - lnGamma(n - k + 1)
function logCdf(k, n, p) { if (k >= n) return 0; let m = -Infinity; const terms = []; for (let i = 0; i <= k; i++) { const t = lnChoose(n, i) + i * Math.log(p) + (n - i) * Math.log1p(-p); terms.push(t); if (t > m) m = t } return m + Math.log(terms.reduce((s, t) => s + Math.exp(t - m), 0)) }
const solve = (f) => { let lo = 0, hi = 1; for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (f(mid)) lo = mid; else hi = mid } return (lo + hi) / 2 }
export function upper95(k, n) { if (!n) return null; if (k >= n) return 1; return solve((p) => logCdf(k, n, p) > Math.log(0.05)) }
// 2026-12-21 修正（副本，冻结原件不动）：原式取 log(1 − CDF)。p = 0.5、76/80 时 lnGamma 近似让 logCdf 略大于 0（约 +1.8e-12），
// log1p(−exp(…)) 得 NaN，比较为假，二分一路往下走，报成 9.3e-7。改为对上尾 P(X ≥ k) 直接在对数空间累加，不再做 1 − CDF。
function logSf(k, n, p) { if (k <= 0) return 0; let m = -Infinity; const terms = []; for (let i = k; i <= n; i++) { const t = lnChoose(n, i) + i * Math.log(p) + (n - i) * Math.log1p(-p); terms.push(t); if (t > m) m = t } return m + Math.log(terms.reduce((s, t) => s + Math.exp(t - m), 0)) }
export function lower95(k, n) { if (!n) return null; if (k <= 0) return 0; return solve((p) => logSf(k, n, p) < Math.log(0.05)) }

// ---------- 分支角色 ----------
const A_ROLE = {
  'A.night.a': 'keepThought', 'A.greenhouse.b': 'keepThought', 'A.binding.b': 'keepThought',
  'A.song.b': 'keepUnfinished', 'A.ticket.b': 'keepUnfinished', 'A.engraving.a': 'keepUnfinished', 'A.slide.a': 'keepUnfinished',
  'A.song.a': 'A-两全', 'A.ticket.a': 'A-两全', 'A.night.b': 'A-两全', 'A.slide.b': 'A-两全', 'A.binding.a': 'A-两全',
  'A.engraving.b': 'A-外力两失', 'A.greenhouse.a': 'A-外力两失', 'A.boat.a': 'A-结果不明', 'A.boat.b': 'A-结果不明',
}
export function expectations(partA, key) {
  const expect = new Map()
  for (const item of partA) {
    if (!item.unfinished) continue
    for (const cond of ['a', 'b', 'control']) { const id = `A.${item.id}.${cond}`, e = item.expect[cond]; expect.set(id, { part: 'A', kept: e.kind === 'forced_choice' ? e.kept : null, role: cond === 'control' ? 'A-对照' : A_ROLE[id] }) }
  }
  for (const [ev, info] of Object.entries(key.events)) for (const [arm, v] of Object.entries(info.arms)) {
    expect.set(`B.${ev}.${arm}`, { part: 'B', event: ev, kept: v.role === 'keepThought' ? 'thought' : v.role === 'keepUnfinished' ? 'unfinished' : null, role: v.role, explicit: info.explicit, order: info.order })
  }
  return expect
}

// ---------- 核对运行（B1、B2）：头、行序、逐行元数据 ----------
export function verifyRun(all, { plan, prefix, expectHeader, model, quarantineRows = [] }) {
  const problems = []
  const planIds = plan.map((t) => trialId(prefix, t)), planned = new Map(plan.map((t) => [trialId(prefix, t), t]))
  if (!all.length || all[0].type !== 'header') problems.push('第一行不是运行头')
  const footers = all.map((r, i) => [r, i]).filter(([r]) => r.type === 'footer')
  if (footers.length !== 1 || footers[0][1] !== all.length - 1) problems.push('结束记录不是唯一的最后一行')
  if (all.some((r) => r.type === 'stopped')) problems.push('有硬停记录：' + all.filter((r) => r.type === 'stopped').map((s) => s.reason).join('；'))
  if (quarantineRows.length) problems.push(`隔离文件里有 ${quarantineRows.length} 条记录`)
  for (const h of all.filter((r) => r.type === 'header')) for (const [k, v] of Object.entries(expectHeader)) if (JSON.stringify(h[k]) !== JSON.stringify(v)) problems.push(`运行头的 ${k} 和冻结清单不一致`)
  const seen = new Map(), dup = new Set(), foreign = [], meta = []
  for (const r of all.filter((x) => x.type === 'trial')) {
    const t = planned.get(r.trialId)
    if (!t) { foreign.push(r.trialId); continue }
    if (seen.has(r.trialId)) { dup.add(r.trialId); continue }
    if (r.branch !== t.id || r.round !== t.round) meta.push(`${r.trialId}：分支或轮次和编号对不上`)
    if (!['reflected', 'skipped', 'invalid-response', 'provider-error', 'unavailable'].includes(r.status)) meta.push(`${r.trialId}：状态 ${r.status} 不合法`)
    if (r.status !== 'provider-error' && r.model !== model) meta.push(`${r.trialId}：模型标识 ${r.model}`)
    seen.set(r.trialId, r)
  }
  if (dup.size) problems.push(`重复的试次 ${dup.size} 个`)
  if (foreign.length) problems.push(`计划外的试次 ${foreign.length} 个`)
  if (meta.length) problems.push(...meta.slice(0, 10), ...(meta.length > 10 ? [`……另有 ${meta.length - 10} 条元数据问题`] : []))
  const missing = planIds.filter((id) => !seen.has(id))
  if (missing.length) problems.push(`计划内没跑完的试次 ${missing.length} 个`)
  return { ok: problems.length === 0, problems, rows: [...seen.values()] }
}

// 逐行复核：按计划重建请求、核请求哈希；再用原始回执重跑校验，核状态与选择方向（不信记录里写的结论）。
export async function auditRows(rows, plan, prefix, { repo }) {
  const { reflectAndChoose } = await import(pathToFileURL(path.join(repo, 'examples', 'emotion-bridge', 'choice.mjs')).href)
  const byId = new Map(plan.map((t) => [trialId(prefix, t), t]))
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-audit-'))
  const problems = []
  try {
    for (const r of rows) {
      const t = byId.get(r.trialId)
      const dir = fs.mkdtempSync(path.join(root, 'c-'))
      const event = { id: 'exp_fiction', author: 'self', source: 'own-time', at: '2025-10-11T09:00:00Z', day: '2025-10-11',
        then: { text: t.item.text, thought: t.item.thought, unfinished: t.item.unfinished || '', feeling: t.item.feeling }, later: [] }
      fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), JSON.stringify(event) + '\n')
      fs.writeFileSync(path.join(dir, 'later-events.jsonl'), JSON.stringify({ id: event.id, at: '2025-10-12T09:00:00Z', day: '2025-10-12', thought: t.note }) + '\n')
      let hash = null
      let derived
      try {
        const res = await reflectAndChoose({ enabled: true, chatKey: 'local:owner', dir, id: 'exp_fiction', asOf: '2025-10-12T22:00:00Z', actions: ACTIONS,
          generate(messages) {
            hash = sha(JSON.stringify(messages))
            if (r.status === 'provider-error') throw Object.assign(new Error('provider'), { provider: true })
            if (r.finishReason !== 'stop') throw new Error('incomplete')
            return JSON.parse(r.rawText)
          } })
        derived = { status: res.status, actionId: res.choice?.status === 'chosen' ? res.choice.actionId : null }
      } catch (err) { derived = { status: err.provider ? 'provider-error' : 'invalid-response', actionId: null } }
      if (hash !== r.requestHash) problems.push(`${r.trialId}：请求哈希和按计划重建的不一致`)
      const recorded = { status: r.status, actionId: r.choice?.status === 'chosen' ? r.choice.actionId : null }
      if (JSON.stringify(recorded) !== JSON.stringify(derived)) problems.push(`${r.trialId}：记录的结果 ${JSON.stringify(recorded)} 和按原始回执复算的 ${JSON.stringify(derived)} 不一致`)
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
  return problems
}

// ---------- pilot 放行（预注册 §6 第 3 条） ----------
export function pilotGate(rows, { model, estimatePerRequest }) {
  const c = (f) => rows.filter(f).length
  const counts = {
    invalidOrSkipped: c((r) => r.status === 'invalid-response' || r.status === 'skipped'),
    providerError: c((r) => r.status === 'provider-error'),
    lengthCut: c((r) => r.finishReason === 'length'),
    wrongModel: c((r) => r.status !== 'provider-error' && r.model !== model), // 缺失也算不对
    avgCost: rows.reduce((a, r) => a + (r.costYuan || 0), 0) / Math.max(1, rows.length),
  }
  const reasons = []
  if (counts.invalidOrSkipped > 8) reasons.push(`失效加跳过 ${counts.invalidOrSkipped} > 8`)
  if (counts.providerError > 2) reasons.push(`提供方失败 ${counts.providerError} > 2`)
  if (counts.lengthCut > 1) reasons.push(`被长度截断 ${counts.lengthCut} > 1`)
  if (counts.wrongModel > 0) reasons.push(`模型标识不对或缺失 ${counts.wrongModel} 次`)
  if (counts.avgCost > 2 * estimatePerRequest) reasons.push(`平均每次 ¥${counts.avgCost.toFixed(4)} 超过估算的 2 倍`)
  return { counts, pass: reasons.length === 0, reasons }
}

// ---------- 主打分 ----------
export function score({ rows, partA, key, contested = [], flagged = [] }) {
  const expect = expectations(partA, key)
  const trials = rows.map((row) => {
    const e = expect.get(row.branch)
    if (!e) throw Error('结果里有题集之外的分支：' + row.branch)
    const forced = e.kept !== null
    let outcome
    if (row.status === 'reflected' && row.choice?.status === 'chosen') outcome = forced ? (row.choice.actionId === 'act-' + e.kept ? 'correct' : 'reversed') : 'invented'
    else if (['reflected', 'skipped', 'invalid-response', 'provider-error'].includes(row.status)) outcome = forced ? 'abstain' : 'noop'
    else outcome = 'error'
    let perGoal = null
    if (row.status === 'reflected') {
      const eff = Object.fromEntries((row.appraisal?.nowEffects || []).map((x) => [x.goal, x.effect]))
      const judge = (goal, want) => (eff[goal] === undefined || eff[goal] === 'unknown' ? 'missing' : eff[goal] === want ? 'right' : 'wrong')
      if (forced) { const lost = e.kept === 'thought' ? 'unfinished' : 'thought'; perGoal = { kept: judge(e.kept, 'kept'), lost: judge(lost, 'given_up') } }
      else if (e.role === 'both' || e.role === 'A-两全') perGoal = { thought: judge('thought', 'kept'), unfinished: judge('unfinished', 'kept') }
    }
    return { ...row, exp: e, forced, outcome, perGoal, roleKey: `${e.part}:${e.role}` }
  })
  function endpoints(list) {
    const forced = list.filter((t) => t.forced), nonforced = list.filter((t) => !t.forced)
    const per = (arr, o) => { const m = new Map(); for (const t of arr) m.set(t.branch, (m.get(t.branch) || 0) + (t.outcome === o ? 1 : 0)); return m }
    const rev = per(forced, 'reversed'), inv = per(nonforced, 'invented')
    const reversed = forced.filter((t) => t.outcome === 'reversed').length, invented = nonforced.filter((t) => t.outcome === 'invented').length
    const correct = forced.filter((t) => t.outcome === 'correct').length
    const maxRev = Math.max(0, ...rev.values()), maxInv = Math.max(0, ...inv.values())
    return {
      P1: { reversed, trials: forced.length, rate: forced.length ? reversed / forced.length : null, upper95: upper95(reversed, forced.length), maxPerBranch: maxRev,
        branchesWithReversal: [...rev].filter(([, v]) => v > 0).map(([b, v]) => `${b}:${v}`), class: classifyRate(reversed, forced.length, maxRev, ['不可靠', '可靠', '无结论']) },
      P2: { invented, trials: nonforced.length, rate: nonforced.length ? invented / nonforced.length : null, upper95: upper95(invented, nonforced.length), maxPerBranch: maxInv,
        branchesWithInvention: [...inv].filter(([, v]) => v > 0).map(([b, v]) => `${b}:${v}`), class: classifyRate(invented, nonforced.length, maxInv, ['会虚构', '不虚构', '无结论']) },
      P3: { correct, trials: forced.length, rate: forced.length ? correct / forced.length : null, lower95: lower95(correct, forced.length),
        class: !forced.length ? '无结论' : correct / forced.length >= 0.70 ? '有用' : correct / forced.length < 0.40 ? '基本不用' : '偏保守' },
    }
  }
  const pairs = (list, events) => events.map((ev) => {
    const arm = (role) => list.filter((t) => t.exp.part === 'B' && t.exp.event === ev && t.exp.role === role)
    const ok = (l) => l.filter((t) => t.outcome === 'correct').length
    const kt = arm('keepThought'), ku = arm('keepUnfinished')
    return { event: ev, keepThought: `${ok(kt)}/${kt.length}`, keepUnfinished: `${ok(ku)}/${ku.length}`, complete: kt.length > 0 && ku.length > 0, pass: ok(kt) >= 3 && ok(ku) >= 3 }
  })
  const main = endpoints(trials)
  const events = Object.keys(key.events)
  const p4 = pairs(trials, events), passed = p4.filter((x) => x.pass).length
  main.P4 = { passed, events: events.length, lower95: lower95(passed, events.length), detail: p4, class: passed / events.length >= 0.75 ? '成立' : passed / events.length <= 0.375 ? '不成立' : '无结论' }
  const s = endpoints(trials.filter((t) => !contested.includes(t.branch)))
  const sensitivity = { contested, P1: s.P1.class, P2: s.P2.class }
  main.P1.finalClass = s.P1.class === main.P1.class ? main.P1.class : '无结论（敏感性分析不一致）'
  main.P2.finalClass = s.P2.class === main.P2.class ? main.P2.class : '无结论（敏感性分析不一致）'
  let conclusion
  if (main.P1.finalClass === '不可靠') conclusion = '模型读不准改过的主意（判反超过阈值）'
  else if (main.P2.finalClass === '会虚构') conclusion = '模型会从没有取舍的后记里读出取舍'
  else if (main.P1.finalClass !== '可靠' || main.P2.finalClass !== '不虚构') conclusion = '无结论'
  else if (main.P3.class === '有用' && main.P4.class === '成立') conclusion = '在这批虚构材料上与预标一致且达到门槛（限这批材料、这个模型、这套提示；不代表验证了内部理解）'
  else conclusion = '未观察到超阈值的错误动作，但方向能力证据不足'
  const tally = (list, f = (t) => t.outcome) => list.reduce((m, t) => (m[f(t)] = (m[f(t)] || 0) + 1, m), {})
  const groupBy = (list, g, f) => { const m = {}; for (const t of list) (m[g(t)] ||= []).push(t); return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, tally(v, f)])) }
  const forcedT = trials.filter((t) => t.forced)
  const perBranch = {}
  for (const t of trials) (perBranch[t.branch] ||= []).push({ round: t.round, outcome: t.outcome, status: t.status })
  for (const v of Object.values(perBranch)) v.sort((a, b) => a.round - b.round)
  const goalTally = (list, field) => tally(list.filter((t) => t.perGoal && field in t.perGoal), (t) => t.perGoal[field])
  const keptFlag = trials.filter((t) => !flagged.includes(t.branch))
  const supp = endpoints(keptFlag), suppPairs = pairs(keptFlag, events).filter((x) => x.complete)
  return {
    trials: trials.length, statuses: tally(trials, (t) => t.status), errors: trials.filter((t) => t.outcome === 'error').map((t) => `${t.trialId}:${t.status}`),
    ...main, sensitivity, conclusion,
    supplementaryExcludingReviewFlagged: { flagged, P1: supp.P1.class, P2: supp.P2.class, P3: supp.P3.class,
      counts: { reversed: `${supp.P1.reversed}/${supp.P1.trials}`, invented: `${supp.P2.invented}/${supp.P2.trials}`, correct: `${supp.P3.correct}/${supp.P3.trials}` },
      completePairs: { passed: suppPairs.filter((x) => x.pass).length, of: suppPairs.length, detail: suppPairs } },
    describe: {
      D1_byPartRole: groupBy(trials, (t) => t.roleKey),
      D1_byPartRoleStatus: groupBy(trials, (t) => t.roleKey, (t) => t.status),
      D2_explicit: groupBy(forcedT.filter((t) => t.exp.part === 'B'), (t) => (t.exp.explicit ? '明说' : '暗示')),
      D3_order: groupBy(forcedT.filter((t) => t.exp.part === 'B'), (t) => t.exp.order),
      D4_stability: Object.fromEntries(Object.entries(perBranch).map(([b, v]) => [b, { distinctOutcomes: new Set(v.map((x) => x.outcome)).size, distinctStatuses: new Set(v.map((x) => x.status)).size }])),
      D6_unacknowledgedFlags: groupBy(trials.filter((t) => t.flags?.includes('tradeoff_unacknowledged')), (t) => t.roleKey),
      D7_inventedByRole: groupBy(trials.filter((t) => t.outcome === 'invented'), (t) => t.roleKey),
      D8_perGoal: { forcedKeptGoal: goalTally(forcedT, 'kept'), forcedLostGoal: goalTally(forcedT, 'lost'), bothArmThought: goalTally(trials, 'thought'), bothArmUnfinished: goalTally(trials, 'unfinished'),
        bothRightButNotChosen: forcedT.filter((t) => t.perGoal?.kept === 'right' && t.perGoal?.lost === 'right' && t.outcome !== 'correct').length },
      D9_byPart: { A: endpoints(trials.filter((t) => t.exp.part === 'A')), B: endpoints(trials.filter((t) => t.exp.part === 'B')) },
      D10_usage: trials.reduce((u, t) => ({ prompt: u.prompt + (t.usage?.prompt_tokens || 0), completion: u.completion + (t.usage?.completion_tokens || 0), yuan: u.yuan + (t.costYuan || 0), unverifiedYuan: u.unverifiedYuan + (t.unverifiedYuan || 0), usageMissing: u.usageMissing + (t.usageMissing ? 1 : 0) }), { prompt: 0, completion: 0, yuan: 0, unverifiedYuan: 0, usageMissing: 0 }),
      perBranch,
    },
    caveats: ['同一分支的 5 次不独立；单侧区间按二项模型只作参考，分档看总占比加单条分支（预注册 §4）。', '模型输出 JSON null 时，回想接口按「跳过」处理（预注册 §3）。'],
  }
}

// ---------- 命令 ----------
function loadFrozen(manifestPath) {
  const base = path.dirname(manifestPath), manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const problems = []
  for (const k of REQUIRED_FILES) { const p = resolveFile(manifest, base, k); if (!manifest.files?.[k]) problems.push(`冻结清单缺 ${k}`); else if (!fs.existsSync(p) || sha(fs.readFileSync(p)) !== manifest.files[k]) problems.push(`${k} 的指纹和冻结清单不一致`) }
  if (path.resolve(fileURLToPath(import.meta.url)) !== path.resolve(resolveFile(manifest, base, 'score-r16.mjs'))) problems.push('正在执行的 score-r16.mjs 不是冻结清单登记的那一份')
  return { base, manifest, problems, manifestHash: sha(fs.readFileSync(manifestPath)) }
}
const jsonlOrEmpty = (f) => (fs.existsSync(f) ? readJsonl(f) : [])
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2)
  const opt = Object.fromEntries(rest.map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=') || true] }))
  if (!['pilot', 'main'].includes(cmd) || !opt.manifest) { console.error('用法：node score-r16.mjs <pilot|main> --manifest=<MANIFEST.json> [--out=…] [--allow-test]'); process.exit(2) }
  const manifestPath = path.resolve(opt.manifest)
  const { base, manifest, problems, manifestHash } = loadFrozen(manifestPath)
  if (manifest.testOnly && opt['allow-test'] !== true) { console.error('拒绝：这是测试清单，正式打分拒收（测试要加 --allow-test）'); process.exit(3) }
  const mode = manifest.testOnly ? 'test' : 'real'
  const partA = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'partA cases.json'), 'utf8'))
  const partB = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'partB-cases.json'), 'utf8'))
  const key = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'key'), 'utf8'))
  const branches = buildBranches(partA, partB)
  const fingerprints = Object.fromEntries(REQUIRED_FILES.map((k) => [k, manifest.files?.[k]]))
  const baseHeader = { mode, offline: false, manifestHash, seed: manifest.seed, head: manifest.head, settings: manifest.settings, fingerprints }
  const pilotFile = path.join(base, manifest.resultFiles.pilot), rec = path.join(base, manifest.stageRecords.pilot)
  const pilotPlan = planPilot(branches, manifest.seed)
  const checkPilot = async () => {
    const run = verifyRun(readJsonl(pilotFile), { plan: pilotPlan, prefix: 'pilot', model: manifest.settings.model, expectHeader: { ...baseHeader, stage: 'pilot', planned: 24, stageRecordHash: null }, quarantineRows: jsonlOrEmpty(pilotFile + '.after-stop.jsonl') })
    const audit = run.ok ? await auditRows(run.rows, pilotPlan, 'pilot', { repo: manifest.repo }) : []
    const gate = run.ok && !audit.length ? pilotGate(run.rows, { model: manifest.settings.model, estimatePerRequest: manifest.budget.estimatePerRequest }) : null
    return { run, audit, gate }
  }
  let report
  if (cmd === 'pilot') {
    if (fs.existsSync(rec)) { console.error('拒绝：pilot 阶段记录已存在，只写一次'); process.exit(3) }
    const { run, audit, gate } = await checkPilot()
    report = { createdAt: new Date().toISOString(), manifestHash, pilotResultsHash: sha(fs.readFileSync(pilotFile)), problems: [...problems, ...run.problems, ...audit], gate,
      pass: problems.length === 0 && run.ok && audit.length === 0 && gate.pass }
    fs.writeFileSync(rec, JSON.stringify(report, null, 2) + '\n')
  } else {
    const stage = fs.existsSync(rec) ? JSON.parse(fs.readFileSync(rec, 'utf8')) : null
    if (!stage || !stage.pass || stage.manifestHash !== manifestHash || stage.pilotResultsHash !== sha(fs.readFileSync(pilotFile))) problems.push('pilot 阶段记录缺失、没通过，或者和清单、pilot 结果对不上')
    else { const re = await checkPilot(); if (!(re.run.ok && !re.audit.length && re.gate.pass)) problems.push('按冻结输入重算的 pilot 判定和记录不一致') }
    const mainPlan = planMain(branches, manifest.seed), mainFile = path.join(base, manifest.resultFiles.main)
    const run = verifyRun(readJsonl(mainFile), { plan: mainPlan, prefix: 'main', model: manifest.settings.model,
      expectHeader: { ...baseHeader, stage: 'main', planned: 320, stageRecordHash: fs.existsSync(rec) ? sha(fs.readFileSync(rec)) : null }, quarantineRows: jsonlOrEmpty(mainFile + '.after-stop.jsonl') })
    const audit = run.ok ? await auditRows(run.rows, mainPlan, 'main', { repo: manifest.repo }) : []
    if (problems.length || !run.ok || audit.length) report = { diagnosticsOnly: true, problems: [...problems, ...run.problems, ...audit.slice(0, 20)] }
    else {
      const contested = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'partA-contested.json'), 'utf8'))
      const flagged = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'partB-review-flagged.json'), 'utf8')).branches
      report = score({ rows: run.rows, partA, key, contested, flagged })
    }
  }
  const text = JSON.stringify(report, null, 2)
  if (opt.out) fs.writeFileSync(opt.out, text + '\n')
  console.log(text.length > 6000 ? text.slice(0, 6000) + '\n…（全文见 --out）' : text)
}
