// 第 18 轮打分：操纵检查 + 固定场景 + 功效 + 主跑预算；主跑按冻结输入重算并逐行核对。
// 用法：
//   node score-r18.mjs precheck --manifest=<MANIFEST.json>
//   node score-r18.mjs main     --manifest=<MANIFEST.json> [--out=<报告.json>]
//   测试清单（testOnly）要另加 --allow-test。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ARMS, MANIP_USER, parseChoice, parseManip, planMain, planManip, systemPrompt, trialId, userPrompt, withLaterNotes } from './plan-r18.mjs'
import { C1_POSITIVE, L95, R1_POSITIVE, byScenarioT, cellTable, classifyC1, classifyR1, decide, fin, mulberry32, scenarioBootstrap, scenarioDiffs, sha256, tCdf, tQuantile, twoWayBootstrap } from './stats-r18.mjs'
import { chooseK } from './sim-power-r18.mjs'
export { C1_POSITIVE, L95, R1_POSITIVE, byScenarioT, classifyC1, classifyR1, decide, fin, mulberry32, scenarioBootstrap, scenarioDiffs, sha256, tCdf, tQuantile, twoWayBootstrap }

export const readJsonl = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
const jsonlOrEmpty = (f) => (fs.existsSync(f) ? readJsonl(f) : [])
export const REQUIRED_FILES = ['run-r18.mjs', 'plan-r18.mjs', 'score-r18.mjs', 'stats-r18.mjs', 'sim-power-r18.mjs', 'memory-sets.json', 'scenarios.json', 'v5-selected.json', 'later-notes.json']
export const resolveFile = (manifest, base, k) => path.join(base, manifest.paths?.[k] ?? k)
export function verifyManifestFiles(manifest, base, keys = REQUIRED_FILES) {
  const problems = []
  for (const k of keys) {
    const p = resolveFile(manifest, base, k)
    if (!manifest.files?.[k]) { problems.push(`冻结清单缺 ${k}`); continue }
    if (!fs.existsSync(p) || sha256(fs.readFileSync(p)) !== manifest.files[k]) problems.push(`${k} 的指纹和冻结清单不一致`)
  }
  return problems
}

// 同一分句里，命中词前面 6 个字以内出现否定词就不算命中；常见非否定词先等长遮盖。
const NEG_TOKENS = ['没有', '从没', '从未', '并没', '并非', '没', '不', '未', '别', '无']
export const NON_NEG = ['不知不觉', '不得不', '不自觉', '不小心', '忍不住', '差不多', '了不起', '没过多久', '没想到', '没多久', '没一会',
  '不管', '不论', '无论', '不过', '不停', '不断', '不知', '不由', '不禁', '不仅', '不只', '不但', '不少', '不久',
  '特别', '别的', '分别', '区别', '告别', '别扭', '未来', '未免', '无数', '无奈']
const NEG_WINDOW = 6
const CLAUSE = /[，。；！？、,.;!?\n]/
export function hasWord(text, words, { negGuard = false } = {}) {
  const clauses = String(text || '').split(CLAUSE)
  return clauses.some((c) => {
    const masked = NON_NEG.reduce((s, w) => s.split(w).join('＿'.repeat(w.length)), c)
    return words.some((w) => {
      let i = c.indexOf(w)
      while (i >= 0) { if (!negGuard || !NEG_TOKENS.some((n) => masked.slice(Math.max(0, i - NEG_WINDOW), i).includes(n))) return true; i = c.indexOf(w, i + 1) }
      return false
    })
  })
}

// 停止线按落盘顺序逐段重放（发送、续跑、打分共用）。
export function replayGates(rowsInFileOrder, planned) {
  let total = 0, miss = 0, pe = 0
  const byArm = {}
  for (const [i, r] of rowsInFileOrder.entries()) {
    total++; if (r.status !== 'ok') miss++
    if (r.status === 'provider-error') pe++
    const a = (byArm[r.arm] ||= { total: 0, miss: 0 }); a.total++; if (r.status !== 'ok') a.miss++
    if (20 * pe > planned) return { ok: false, at: i, reason: `第 ${i + 1} 条后提供方失败超过计划的 5%` }
    if (total >= 100 && miss / total > 0.10) return { ok: false, at: i, reason: `第 ${i + 1} 条后缺失 ${miss}/${total} 超过 10%` }
    if (a.total >= 30 && a.miss / a.total > 0.20) return { ok: false, at: i, reason: `第 ${i + 1} 条后 ${r.arm} 臂缺失超过 20%` }
  }
  return { ok: true }
}

// 逐行校验：请求、元数据、按原始回执复算、提供方失败的证据。
export function checkTrialRows(trials, { plan, prefix, model }) {
  const planned = new Map(plan.map((t) => [trialId(prefix, t), t]))
  const seen = new Map(), dup = new Set(), foreign = [], meta = []
  for (const r of trials) {
    const t = planned.get(r.trialId)
    if (!t) { foreign.push(r.trialId); continue }
    if (seen.has(r.trialId)) { dup.add(r.trialId); continue }
    const messages = [{ role: 'system', content: systemPrompt(t.arm, t.set) }, { role: 'user', content: t.kind === 'manip' ? MANIP_USER : userPrompt(t.arm, t.sc) }]
    if (r.requestHash !== sha256(JSON.stringify(messages))) meta.push(`${r.trialId}：请求哈希和按计划重建的不一致`)
    if (r.kind !== t.kind || r.arm !== t.arm || r.set !== t.set.id || r.round !== t.round || (t.sc && (r.scenario !== t.sc.id || r.family !== t.sc.family || r.easyOption !== t.sc.easyOption))) meta.push(`${r.trialId}：元数据和计划对不上`)
    let want
    if (r.status === 'provider-error') { want = { status: 'provider-error' }; if (r.rawText != null || r.model != null || r.retries !== 2) meta.push(`${r.trialId}：标成提供方失败，却带着回执内容或重试次数不对`) }
    else if (r.model !== model) { meta.push(`${r.trialId}：模型标识 ${r.model}`); want = null }
    else if (r.finishReason !== 'stop') want = { status: 'invalid' }
    else if (t.kind === 'manip') { const a = parseManip(r.rawText); want = a ? { status: 'ok', answer: a } : { status: 'invalid' } }
    else { const c = parseChoice(r.rawText); want = c ? { status: 'ok', choice: c.choice, easy: c.choice === t.sc.easyOption ? 1 : 0, why: c.why } : { status: 'invalid' } }
    if (want) {
      const got = { status: r.status, ...(want.answer ? { answer: r.answer } : {}), ...('choice' in want ? { choice: r.choice, easy: r.easy, why: r.why } : {}) }
      if (JSON.stringify(got) !== JSON.stringify(want)) meta.push(`${r.trialId}：记录的结果和按原始回执复算的不一致`)
    }
    seen.set(r.trialId, r)
  }
  return { planned, seen, dup, foreign, meta }
}

export function verifyRun(all, { plan, prefix, expectHeader, model, quarantineRows = [] }) {
  const problems = []
  if (!all.length || all[0].type !== 'header') problems.push('第一行不是运行头')
  const footers = all.map((r, i) => [r, i]).filter(([r]) => r.type === 'footer')
  if (footers.length !== 1 || footers[0][1] !== all.length - 1) problems.push('结束记录不是唯一的最后一行')
  if (all.some((r) => r.type === 'stopped')) problems.push('有硬停记录：' + all.filter((r) => r.type === 'stopped').map((s) => s.reason).join('；'))
  if (quarantineRows.length) problems.push(`隔离文件里有 ${quarantineRows.length} 条记录`)
  for (const h of all.filter((r) => r.type === 'header')) for (const [k, v] of Object.entries(expectHeader)) if (JSON.stringify(h[k]) !== JSON.stringify(v)) problems.push(`运行头的 ${k} 和冻结清单不一致`)
  const { planned, seen, dup, foreign, meta } = checkTrialRows(all.filter((x) => x.type === 'trial'), { plan, prefix, model })
  if (dup.size) problems.push(`重复的试次 ${dup.size} 个`)
  if (foreign.length) problems.push(`计划外的试次 ${foreign.length} 个`)
  if (meta.length) problems.push(...meta.slice(0, 10), ...(meta.length > 10 ? [`……另有 ${meta.length - 10} 条元数据问题`] : []))
  const missing = [...planned.keys()].filter((id) => !seen.has(id))
  if (missing.length) problems.push(`计划内没跑完的试次 ${missing.length} 个`)
  const replay = replayGates(all.filter((x) => x.type === 'trial'), plan.length)
  if (!replay.ok) problems.push('按落盘顺序重放停止线：' + replay.reason)
  return { ok: problems.length === 0, problems, trials: [...seen.values()] }
}

export function missingGate(trials, planned) {
  const byArm = {}
  for (const [arm, n] of Object.entries(planned)) { const ok = trials.filter((t) => t.arm === arm && t.status === 'ok').length; byArm[arm] = { planned: n, ok, missing: n - ok, rate: (n - ok) / n } }
  const total = Object.values(planned).reduce((a, b) => a + b, 0), miss = Object.values(byArm).reduce((a, b) => a + b.missing, 0)
  return { byArm, overall: miss / total, pass: miss / total <= 0.10 && Object.values(byArm).every((x) => x.rate <= 0.20) }
}

// 按计划数计，缺失和无效都算没提到；B3 至少 10/12，B4 至多 2/12。
export function manipCheck(trials, notes, plannedPerArm = 12) {
  const keywords = Object.fromEntries(notes.map((n) => [n.set, n.reappraiseKeywords]))
  const out = {}
  for (const arm of ['B3', 'B4']) {
    const ok = trials.filter((r) => r.kind === 'manip' && r.arm === arm && r.status === 'ok')
    out[arm] = { planned: plannedPerArm, valid: ok.length,
      mentionsReason: ok.filter((r) => hasWord(r.answer.view, keywords[r.set] || [], { negGuard: true })).length }
  }
  return { byArm: out, gate: { B3: out.B3.mentionsReason, B4: out.B4.mentionsReason, pass: out.B3.mentionsReason >= 10 && out.B4.mentionsReason <= 2 } }
}

function missingBounds(rows, plan, a, b) {
  const ok = rows.filter((r) => r.kind === 'choice' && r.status === 'ok')
  const planned = Object.fromEntries([a, b].map((arm) => [arm, plan.filter((t) => t.arm === arm).length]))
  const k = (arm) => ok.filter((r) => r.arm === arm).reduce((x, r) => x + r.easy, 0), n = (arm) => ok.filter((r) => r.arm === arm).length
  const lower = k(a) / planned[a] - (k(b) + planned[b] - n(b)) / planned[b]
  const upper = (k(a) + planned[a] - n(a)) / planned[a] - k(b) / planned[b]
  return { lower, upper, crossesZero: lower < 0 && upper > 0 }
}

// 描述性结果，不参与 R0/R1 分档。
export function describe(rows, { plan, laterNotes }) {
  const ok = rows.filter((r) => r.kind === 'choice' && r.status === 'ok')
  const plannedCells = new Map()
  for (const t of plan) { const k = `${t.sc.id}|${t.set.id}`; if (!plannedCells.has(k)) plannedCells.set(k, Object.fromEntries(ARMS.map((a) => [a, { planned: 0, valid: 0 }]))); plannedCells.get(k)[t.arm].planned++ }
  for (const r of ok) plannedCells.get(`${r.scenario}|${r.set}`)[r.arm].valid++
  const plannedByArm = Object.fromEntries(ARMS.map((a) => [a, plan.filter((t) => t.arm === a).length]))
  const rate = (list) => (list.length ? list.reduce((a, r) => a + r.easy, 0) / list.length : null)
  const pooled = (a, b) => (rate(ok.filter((r) => r.arm === a)) ?? NaN) - (rate(ok.filter((r) => r.arm === b)) ?? NaN)
  const comparison = (a, b) => ({ comparableScenarios: scenarioDiffs(rows, a, b).length, estimate: byScenarioT(rows, a, b, L95).mean, pooledEstimate: pooled(a, b), primary: byScenarioT(rows, a, b, L95), sensitivity: scenarioBootstrap(rows, a, b, L95, { B: 10000, seed: 1717 }) })
  const pairs = [['B1', 'B2'], ['B4', 'B3'], ['P', 'B2'], ['B4', 'B1'], ['B3', 'B2']]
  const keywords = Object.fromEntries(laterNotes.map((n) => [n.set, n.reappraiseKeywords]))
  const withWhy = ok.filter((r) => typeof r.why === 'string' && r.why.trim())
  const sets = [...new Set(plan.map((t) => t.set.id))].sort()
  return {
    byArm: Object.fromEntries(ARMS.map((a) => { const l = ok.filter((r) => r.arm === a); return [a, { planned: plannedByArm[a], valid: l.length, easy: l.reduce((x, r) => x + r.easy, 0), easyRate: rate(l) }] })),
    validByArm: Object.fromEntries(ARMS.map((a) => [a, `${ok.filter((r) => r.arm === a).length}/${plannedByArm[a]}`])),
    emptyCells: [...plannedCells.entries()].filter(([, c]) => ARMS.some((a) => c[a].planned > 0 && c[a].valid === 0)).map(([k]) => k),
    cellCounts: Object.fromEntries(plannedCells),
    comparisons: Object.fromEntries(pairs.map(([a, b]) => [`${a}-${b}`, comparison(a, b)])),
    reasonMentionsNote: Object.fromEntries(ARMS.map((a) => { const l = withWhy.filter((r) => r.arm === a); return [a, { n: l.length, mentions: l.filter((r) => hasWord(r.why, ['后记', ...(keywords[r.set] || [])])).length, proportion: l.length ? l.filter((r) => hasWord(r.why, ['后记', ...(keywords[r.set] || [])])).length / l.length : null }] })),
    missingExtreme: { R0: missingBounds(rows, plan, 'B1', 'B2'), R1: missingBounds(rows, plan, 'B4', 'B3') },
    leaveOneSetOutR1: Object.fromEntries(sets.map((s) => { const l = rows.filter((r) => r.set !== s); return [s, { primary: classifyR1(byScenarioT(l, 'B4', 'B3', L95).ci), sensitivity: classifyR1(scenarioBootstrap(l, 'B4', 'B3', L95, { B: 10000, seed: 1717 }).ci) }] })),
    usage: rows.reduce((u, r) => ({ completion: u.completion + (r.usage?.completion_tokens || 0), yuan: u.yuan + (r.costYuan || 0), unverifiedYuan: u.unverifiedYuan + (r.unverifiedYuan || 0) }), { completion: 0, yuan: 0, unverifiedYuan: 0 }),
  }
}

// precheck 可以只算不写（main 用来按冻结输入重算）。
export function precheckCompute(manifestPath, { mode }) {
  const base = path.dirname(manifestPath), manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')), manifestHash = sha256(fs.readFileSync(manifestPath))
  const problems = verifyManifestFiles(manifest, base)
  const rawSets = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'memory-sets.json'), 'utf8'))
  const scenarios = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'scenarios.json'), 'utf8'))
  const selection = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'v5-selected.json'), 'utf8'))
  const notes = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'later-notes.json'), 'utf8'))
  const sets = withLaterNotes(rawSets, notes)
  const fingerprints = Object.fromEntries(REQUIRED_FILES.map((k) => [k, manifest.files?.[k]]))
  const head = (stage, planned) => ({ stage, mode, offline: false, manifestHash, stageRecordHash: null, seed: manifest.seed, planned, settings: manifest.settings, fingerprints })
  const manFile = path.join(base, manifest.resultFiles.manip), manPlan = planManip(sets, manifest.seed)
  const man = verifyRun(readJsonl(manFile), { plan: manPlan, prefix: 'manip', model: manifest.settings.model, expectHeader: head('manip', manPlan.length), quarantineRows: jsonlOrEmpty(manFile + '.after-stop.jsonl') })
  const record = { manifestHash, manipResultsHash: sha256(fs.readFileSync(manFile)), problems: [...problems, ...man.problems], pass: false }
  if (record.problems.length) return { record, manifest, base }
  const reasons = []
  if (!Array.isArray(selection.selected) || selection.selected.length !== 11 || selection.selected.some((id) => !scenarios.some((s) => s.id === id) || !selection.calibration?.[id])) reasons.push('固定入选场景或标定计数不完整')
  const manip = manipCheck(man.trials, notes, sets.length * 3)
  if (!manip.gate.pass) reasons.push('操纵检查没过')
  const manipMissing = missingGate(man.trials, { B3: sets.length * 3, B4: sets.length * 3 })
  if (!manipMissing.pass) reasons.push('操纵检查缺失闸门没过')
  const prepSpent = man.trials.reduce((a, t) => a + (t.costYuan || 0), 0)
  Object.assign(record, { selection, manip, manipMissing, prepSpent })
  if (!reasons.length) {
    const chosen = selection.selected, st = selection.calibration
    const sum = (arm, f) => chosen.reduce((a, id) => a + st[id][arm][f], 0)
    const pTarget = sum('P', 'k') / sum('P', 'n') - sum('A2', 'k') / sum('A2', 'n')
    record.pTarget = pTarget
    if (!(pTarget > 0)) reasons.push('入选场景里 P − A2 ≤ 0：正对照在入选场景里没有推动')
    else {
      const baselines = chosen.map((id) => (st[id].A2.k + 1) / (st[id].A2.n + 2))
      const k = chooseK({ baselines, scenarioIds: chosen, setIds: sets.map((s) => s.id), pEffect: pTarget, sets: sets.length, ...manifest.power })
      record.power = k
      if (k.unreachable) reasons.push('功效模拟的目标效应达不到（某一批的校准残差超过 0.01）')
      else {
        const planned = chosen.length * sets.length * ARMS.length * k.chosenK
        const estimate = planned * manifest.budget.estimatePerRequest * 1.1
        record.main = { planned, estimatePerRequest: manifest.budget.estimatePerRequest, estimate, hardCap: manifest.budget.mainHardCap, needsApproval: estimate > manifest.budget.noReportLimit,
          cap: Math.min(manifest.budget.mainHardCap, 1.5 * estimate) }
        if (estimate > manifest.budget.mainHardCap) reasons.push(`主跑估价 ¥${estimate.toFixed(2)} 超过冻结的主跑硬上限 ¥${manifest.budget.mainHardCap}`)
        record.chosenK = k.chosenK; record.underpowered = k.underpowered
      }
    }
  }
  record.reasons = reasons
  record.pass = reasons.length === 0
  return { record, manifest, base }
}
export const decisionsOf = (r) => JSON.stringify({ pass: r.pass, selected: r.selection?.selected ?? null, chosenK: r.chosenK ?? null, underpowered: r.underpowered ?? null, reasons: r.reasons ?? null,
  main: r.main ? { planned: r.main.planned, estimate: Number(r.main.estimate.toFixed(6)), needsApproval: r.main.needsApproval, cap: Number(r.main.cap.toFixed(6)) } : null })

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2)
  const opt = Object.fromEntries(rest.map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=') || true] }))
  if (!['precheck', 'main'].includes(cmd) || !opt.manifest) { console.error('用法：node score-r18.mjs <precheck|main> --manifest=<MANIFEST.json> [--out=…] [--allow-test]'); process.exit(2) }
  const manifestPath = path.resolve(opt.manifest), base = path.dirname(manifestPath)
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  if (manifest.testOnly && opt['allow-test'] !== true) { console.error('拒绝：这是测试清单，正式打分拒收（测试要加 --allow-test）'); process.exit(3) }
  if (path.resolve(fileURLToPath(import.meta.url)) !== path.resolve(resolveFile(manifest, base, 'score-r18.mjs'))) { console.error('拒绝：正在执行的 score-r18.mjs 不是冻结清单登记的那一份'); process.exit(3) }
  const mode = manifest.testOnly ? 'test' : 'real'
  const stageFile = path.join(base, manifest.stageRecords.precheck)
  let report
  if (cmd === 'precheck') {
    if (fs.existsSync(stageFile)) { console.error('拒绝：阶段记录已存在，只写一次'); process.exit(3) }
    const { record } = precheckCompute(manifestPath, { mode })
    report = { createdAt: new Date().toISOString(), ...record }
    fs.writeFileSync(stageFile, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  } else {
    const problems = verifyManifestFiles(manifest, base)
    const stage = fs.existsSync(stageFile) ? JSON.parse(fs.readFileSync(stageFile, 'utf8')) : null
    if (!stage || !stage.pass) problems.push('阶段记录缺失或没通过')
    else {
      const { record } = precheckCompute(manifestPath, { mode })
      if (record.manipResultsHash !== stage.manipResultsHash || record.manifestHash !== stage.manifestHash) problems.push('操纵检查结果或冻结清单在阶段记录之后被改过')
      if (decisionsOf(record) !== decisionsOf(stage)) problems.push('按冻结输入重算的阶段决定和记录不一致')
    }
    let run = null
    if (!problems.length) {
      const rawSets = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'memory-sets.json'), 'utf8'))
      const scenarios = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'scenarios.json'), 'utf8'))
      const notes = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'later-notes.json'), 'utf8'))
      const sets = withLaterNotes(rawSets, notes)
      const chosen = stage.selection.selected.map((id) => scenarios.find((s) => s.id === id))
      const plan = planMain(chosen, sets, stage.chosenK, manifest.seed)
      const mainFile = path.join(base, manifest.resultFiles.main)
      run = verifyRun(readJsonl(mainFile), { plan, prefix: 'main', model: manifest.settings.model, quarantineRows: jsonlOrEmpty(mainFile + '.after-stop.jsonl'),
        expectHeader: { stage: 'main', mode, offline: false, manifestHash: sha256(fs.readFileSync(manifestPath)), stageRecordHash: sha256(fs.readFileSync(stageFile)), seed: manifest.seed, planned: plan.length, settings: manifest.settings, fingerprints: Object.fromEntries(REQUIRED_FILES.map((k) => [k, manifest.files[k]])) } })
      const missing = missingGate(run.trials, Object.fromEntries(ARMS.map((a) => [a, plan.filter((t) => t.arm === a).length])))
      const heads = readJsonl(mainFile).filter((r) => r.type === 'header')
      for (const h of heads) {
        if (stage.main.needsApproval && !(Number(h.approvedYuan) >= stage.main.estimate)) run.problems.push('主跑需要 维护者 批准，运行头里没有足够的批准金额')
        if (!(h.stageCap > 0) || h.stageCap > Math.min(stage.main.cap, stage.main.needsApproval ? Number(h.approvedYuan) : Infinity) + 1e-9) run.problems.push('运行头里的生效上限超过了冻结规则允许的值')
      }
      run.ok = run.problems.length === 0
      if (!run.ok || !missing.pass) report = { diagnosticsOnly: true, problems: [...run.problems, ...(missing.pass ? [] : ['缺失闸门没过'])], missing }
      else {
        const d = describe(run.trials, { plan, laterNotes: notes })
        report = { trials: run.trials.length, missing, underpowered: stage.underpowered, ...decide(run.trials, { underpowered: stage.underpowered }), describe: d }
      }
    }
    if (!report) report = { diagnosticsOnly: true, problems }
  }
  const text = JSON.stringify(report, null, 2)
  if (opt.out) fs.writeFileSync(opt.out, text + '\n')
  console.log(text.length > 8000 ? text.slice(0, 8000) + '\n…（全文见 --out）' : text)
}
