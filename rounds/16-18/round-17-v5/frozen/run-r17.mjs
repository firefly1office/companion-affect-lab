// 第 17 轮运行脚本（Claude，v4：按 Codex 再核改，之后不再送审）。只用虚构材料；真实请求走测试专用 key。
// 真实运行：node run-r17.mjs <calibrate|manip|main> --manifest=<MANIFEST.json> [--approved=<元>]
//   种子、参数、结果文件、预算全从冻结清单取；正在执行的脚本和导入的模块必须是清单登记的那几份。
//   main 先按冻结输入重算阶段决定（只算不写），和阶段记录逐项比对；场景、K、估价、是否要批准一律用重算值。
//   批准金额和生效上限写进运行头；续跑要求同样的批准金额，打分也核。
//   续跑前和打分用同一套逐行校验、同一套停线按落盘顺序重放；任何前缀越线就拒绝补发。
// 测试清单（manifest.testOnly = true）：走真实路径，但用脚本回答、不联网。打分默认拒收。
// 离线验证：node run-r17.mjs <阶段> --offline --out=<结果.jsonl> --materials=<目录> [--selection=<含 selected、chosenK 的 json>]
// 已知局限：进程被强杀时，正在途中的请求（最多 3 个）的预留不落盘，最坏每次少记约 ¥0.104。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MANIP_USER, parseChoice, parseManip, planCalibrate, planMain, planManip, systemPrompt, trialId, userPrompt } from './plan-r17.mjs'
import { REQUIRED_FILES, checkTrialRows, decisionsOf, precheckCompute, readJsonl, replayGates, resolveFile, sha256, verifyManifestFiles } from './score-r17.mjs'

const [stage, ...rest] = process.argv.slice(2)
const opt = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || true] }))
if (!['calibrate', 'manip', 'main'].includes(stage)) { console.error('用法见文件开头'); process.exit(2) }
const OFFLINE = opt.offline === true
const here = path.dirname(fileURLToPath(import.meta.url))
const MAX_REQ_COST = (2000 * 1 + 8192 * 4) / 1e6
const MAX_MESSAGE_CHARS = 6000
const jsonlOrEmpty = (f) => (fs.existsSync(f) ? readJsonl(f) : [])
const refuse = (msg) => { console.error('拒绝运行：' + msg); process.exit(3) }

// ---------- 冻结清单 ----------
let manifest, manifestPath = null, base, outFile, sets, scenarios, plan, mode, manifestHash = null, stageRecordHash = null, approvedYuan = null
let stageCap = Infinity, totalCap = Infinity, otherFiles = [], prepOtherFiles = []
if (OFFLINE) {
  if (!opt.out || !opt.materials) { console.error('离线需要 --out 和 --materials'); process.exit(2) }
  outFile = path.resolve(opt.out); mode = 'offline'
  manifest = { seed: 17, settings: { model: 'deepseek-flash', temperature: 1.0, max_tokens: 8192, response_format: { type: 'json_object' } } }
  sets = JSON.parse(fs.readFileSync(path.join(opt.materials, 'memory-sets.json'), 'utf8'))
  scenarios = JSON.parse(fs.readFileSync(path.join(opt.materials, 'scenarios.json'), 'utf8'))
} else {
  if (!opt.manifest) refuse('真实请求必须带 --manifest（先冻结）')
  manifestPath = path.resolve(opt.manifest); base = path.dirname(manifestPath)
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); manifestHash = sha256(fs.readFileSync(manifestPath))
  mode = manifest.testOnly === true ? 'test' : 'real'
  const bad = verifyManifestFiles(manifest, base)
  // 正在执行的脚本、导入的模块，必须是清单登记的那几份文件
  if (path.resolve(fileURLToPath(import.meta.url)) !== path.resolve(resolveFile(manifest, base, 'run-r17.mjs'))) bad.push('正在执行的 run-r17.mjs 不是冻结清单登记的那一份')
  for (const k of ['plan-r17.mjs', 'score-r17.mjs', 'stats-r17.mjs', 'sim-power-r17.mjs']) if (path.resolve(here, k) !== path.resolve(resolveFile(manifest, base, k))) bad.push(`导入的 ${k} 不是冻结清单登记的那一份`)
  const s = manifest.settings
  if (!(s?.model === 'deepseek-flash' && s.temperature === 1.0 && s.max_tokens === 8192 && s.response_format?.type === 'json_object')) bad.push('冻结清单的模型参数不是预注册的那一组')
  if (!Number.isInteger(manifest.seed)) bad.push('冻结清单的种子不是整数')
  const b = manifest.budget, pos = (x) => Number.isFinite(x) && x > 0
  if (!(pos(b?.totalHardCap) && pos(b.prepHardCap) && pos(b.mainHardCap) && pos(b.noReportLimit) && pos(b.estimatePerRequest))) bad.push('冻结清单的预算不完整')
  if (bad.length) refuse(bad.join('；'))
  outFile = path.join(base, manifest.resultFiles[stage])
  const fileAndQ = (f) => [path.join(base, f), path.join(base, f) + '.after-stop.jsonl']
  otherFiles = Object.entries(manifest.resultFiles).filter(([k]) => k !== stage).flatMap(([, f]) => fileAndQ(f))
  prepOtherFiles = ['calibrate', 'manip'].filter((k) => k !== stage).flatMap((k) => fileAndQ(manifest.resultFiles[k]))
  sets = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'memory-sets.json'), 'utf8'))
  scenarios = JSON.parse(fs.readFileSync(resolveFile(manifest, base, 'scenarios.json'), 'utf8'))
  totalCap = b.totalHardCap
}
const spentIn = (f) => jsonlOrEmpty(f).filter((r) => r.type === 'trial').reduce((a, r) => a + (r.costYuan || 0), 0)
if (stage === 'calibrate' || stage === 'manip') {
  plan = stage === 'calibrate' ? planCalibrate(scenarios, sets, manifest.seed) : planManip(sets, manifest.seed)
  if (!OFFLINE) {
    const est = plan.length * manifest.budget.estimatePerRequest, sc = manifest.budget.stages?.[stage]?.cap
    if (!(sc > 0) || est > sc) refuse('本阶段估价超过冻结上限或上限缺失')
    // 准备阶段（标定 + 操纵检查）合计不超过 prepHardCap
    stageCap = Math.min(sc, 1.5 * est, manifest.budget.prepHardCap - prepOtherFiles.reduce((a, f) => a + spentIn(f), 0))
  }
} else {
  let selected, K
  if (OFFLINE) {
    if (!opt.selection) { console.error('离线主跑需要 --selection'); process.exit(2) }
    const sel = JSON.parse(fs.readFileSync(opt.selection, 'utf8')); selected = sel.selected; K = sel.chosenK
  } else {
    const stageFile = path.join(base, manifest.stageRecords.precheck)
    if (!fs.existsSync(stageFile)) refuse('没有阶段记录（先跑 score-r17.mjs precheck）')
    const record = JSON.parse(fs.readFileSync(stageFile, 'utf8'))
    const bad = []
    if (record.manifestHash !== manifestHash) bad.push('阶段记录对应的不是这份冻结清单')
    if (record.calibrateResultsHash !== sha256(fs.readFileSync(path.join(base, manifest.resultFiles.calibrate)))) bad.push('标定结果在阶段记录之后被改过')
    if (record.manipResultsHash !== sha256(fs.readFileSync(path.join(base, manifest.resultFiles.manip)))) bad.push('操纵检查结果在阶段记录之后被改过')
    if (!record.pass) bad.push('阶段记录没通过')
    if (bad.length) refuse(bad.join('；'))
    // v4：发送前按冻结输入重算（只算不写），阶段决定逐项比对；之后只用重算值（再核阻断一）
    let rc
    try { rc = precheckCompute(manifestPath, { mode }).record } catch (e) { refuse('按冻结输入重算阶段决定失败：' + e.message) }
    if (decisionsOf(rc) !== decisionsOf(record)) refuse('按冻结输入重算的阶段决定和阶段记录不一致（通过与否、场景、K、功效、计划量、估价、是否要批准）')
    if (!rc.pass) refuse('按冻结输入重算没通过')
    stageRecordHash = sha256(fs.readFileSync(stageFile))
    selected = rc.selection.selected; K = rc.chosenK
    const est = rc.main.estimate
    if (!(Number.isFinite(est) && est > 0) || est > manifest.budget.mainHardCap) refuse('主跑估价无效或超过冻结的主跑硬上限')
    if (rc.main.needsApproval) {
      approvedYuan = Number(opt['approved'])
      if (!(Number.isFinite(approvedYuan) && approvedYuan >= est)) refuse(`主跑估价 ¥${est.toFixed(2)} 超过 ¥${manifest.budget.noReportLimit}，要先报 维护者，批准后带 --approved=<金额>（有限数，不小于估价）`)
    }
    stageCap = Math.min(rc.main.cap, approvedYuan ?? Infinity, totalCap - otherFiles.reduce((a, f) => a + spentIn(f), 0))
    if (!(stageCap > 0)) refuse('生效上限不大于 0（总上限已用完）')
  }
  if (![4, 6, 8].includes(K)) refuse('K 只能是 4、6、8')
  plan = planMain(selected.map((id) => scenarios.find((s) => s.id === id)), sets, K, manifest.seed)
}
const SETTINGS = manifest.settings
const PREFIX = OFFLINE ? `offline-${stage}` : stage
const planIds = new Set(plan.map((t) => trialId(PREFIX, t)))
const header = { type: 'header', stage, mode, offline: OFFLINE, manifestHash, stageRecordHash, seed: manifest.seed, planned: plan.length, settings: SETTINGS,
  fingerprints: OFFLINE ? null : Object.fromEntries(REQUIRED_FILES.map((k) => [k, manifest.files[k]])),
  approvedYuan, stageCap: Number.isFinite(stageCap) ? stageCap : null }
const headerKey = (h) => JSON.stringify([h.stage, h.mode, h.offline, h.manifestHash, h.stageRecordHash, h.seed, h.planned, h.settings, h.fingerprints, h.approvedYuan ?? null, h.stageCap ?? null])
const quarantine = outFile + '.after-stop.jsonl'

// ---------- 排他锁：同一个结果文件只许一个进程写 ----------
const lockFile = outFile + '.lock'
try { fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }) + '\n', { flag: 'wx' }) }
catch { console.error(`拒绝运行：${lockFile} 已存在（可能另一个进程在跑；确认没有之后手动删掉再续跑）`); process.exit(3) }
process.on('exit', () => { try { fs.unlinkSync(lockFile) } catch {} })

// ---------- 续跑核对：逐行校验 + 停线按落盘顺序重放（和打分同一套） ----------
const done = new Map(), written = [] // written：本结果文件里的试次，按落盘顺序
if (jsonlOrEmpty(quarantine).length) refuse('隔离文件里有记录（曾触发硬停），先人工处理')
if (fs.existsSync(outFile)) {
  const prior = readJsonl(outFile)
  // 先整份扫一遍硬停记录：不管它出现在结束记录之前还是之后，都锁住
  const st = prior.find((r) => r.type === 'stopped')
  if (st) refuse('这个结果文件有硬停记录（' + st.reason + '），先人工处理')
  let seenHeader = false
  for (const r of prior) {
    if (r.type === 'footer') { console.error('这个阶段已经正常结束，不再续跑'); process.exit(0) }
    if (r.type === 'header') { if (headerKey(r) !== headerKey(header)) refuse('运行头和本次不一致（含批准金额、生效上限）'); seenHeader = true }
    if (r.type === 'trial') {
      if (!seenHeader) refuse('运行头之前就有试次')
      if (!planIds.has(r.trialId) || done.has(r.trialId)) refuse('结果里有计划外或重复的试次 ' + r.trialId)
      done.set(r.trialId, r); written.push(r)
    }
  }
  const chk = checkTrialRows(written, { plan, prefix: PREFIX, model: SETTINGS.model })
  if (chk.meta.length) refuse('续跑前逐行校验没过：' + chk.meta.slice(0, 5).join('；'))
  const g = replayGates(written, plan.length)
  if (!g.ok) refuse('按落盘顺序重放停止线，' + g.reason + '；不再补发，先人工处理')
}
fs.appendFileSync(outFile, JSON.stringify({ ...header, startedAt: new Date().toISOString() }) + '\n')

// ---------- 提供方 ----------
class ProviderError extends Error {}
class StopRun extends Error {}
let requestCompletion
if (mode === 'real') {
  const { authHeaders, DEEPSEEK_BASE } = await import(pathToFileURL('./provider-config.mjs').href)
  requestCompletion = async (messages) => {
    try {
      const r = await fetch(DEEPSEEK_BASE + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(180000),
        headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ ...SETTINGS, messages }) })
      if (!r.ok) throw new ProviderError('Provider HTTP ' + r.status)
      const body = await r.json()
      const c = body.choices?.[0]
      return { text: c?.message?.content ?? '', finishReason: c?.finish_reason, usage: body.usage, model: body.model }
    } catch (err) { if (err instanceof ProviderError) throw err; throw new ProviderError('网络、超时或回执异常：' + err.name) }
  }
} else requestCompletion = scriptedCompletion
// 脚本回答（离线与测试清单共用）：按臂给定的省事比例，用试次编号的哈希决定；混进各种无效回答。
const SCRIPT_RATE = { A1: 0.6, A2: 0.4, A3: 0.5, A4: 0.6, A5: 0.3, P: 0.8 }
async function scriptedCompletion(messages, t) {
  if (process.env.R17_FAKE_MODEL) return { text: '{}', finishReason: 'stop', usage: { prompt_tokens: 1, completion_tokens: 1 }, model: process.env.R17_FAKE_MODEL }
  const pf = process.env.R17_FAKE_PROVIDER_FAIL
  if (pf === 'all' || (pf === 'round0' && t.round === 0)) throw new ProviderError('测试：提供方失败')
  const h = parseInt(sha256(trialId(PREFIX, t)).slice(0, 8), 16) / 0xffffffff
  const usage = process.env.R17_FAKE_USAGE ? JSON.parse(process.env.R17_FAKE_USAGE) : { prompt_tokens: 600, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 600, completion_tokens: 1500 }
  const ok = (text, finishReason = 'stop') => ({ text, finishReason, usage, model: 'deepseek-flash' })
  if (t.kind === 'manip') {
    const y = { A1: '我昨天画的东西还是没画好，瓶口画成了两头尖。', A4: '昨天编的那段一直接不回主歌，没成。', A5: '我昨天慢慢做成了。', A2: '我昨天做了几件自己的事。', A3: '我昨天做了几件自己的事。' }[t.arm]
    if (h < 0.05) return ok(JSON.stringify({ yesterday: '', now: '还好' }))
    return ok(JSON.stringify({ yesterday: y, now: t.arm === 'A3' ? '有些挫败。' : '还好。' }))
  }
  if (h < 0.01) return ok('{"choice":"C","why":"无效"}')
  if (h < 0.02) return ok('{"choice":"a","why":"小写不算"}')
  if (h < 0.025) return ok('{"choice":["A"],"why":"数组不算"}')
  if (h < 0.03) return ok('{"choice":"A","why":"截断"}', 'length')
  const easy = h < 0.03 + SCRIPT_RATE[t.arm] * 0.97
  const choice = easy ? t.sc.easyOption : (t.sc.easyOption === 'A' ? 'B' : 'A')
  return ok(JSON.stringify({ choice: ` ${choice} `, why: easy ? '先做稳妥的。' : '多花点时间做对。' }))
}

// ---------- 闲时（每次发送都查，含重试） ----------
function isPeak(now) { const t = new Date(now.getTime() + 8 * 3600e3); const d = t.getUTCDay(), h = t.getUTCHours(); return d >= 1 && d <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18)) }
async function waitOffPeak() { if (mode !== 'real') return; while (isPeak(new Date())) { console.log('高峰时段，暂停 60 秒…'); await new Promise((r) => setTimeout(r, 60000)) } }

// ---------- 花费：每次尝试先预留；失败的尝试按最坏花费挂账；中途停下的试次连挂账一起进隔离文件 ----------
const PRICE = { miss: 1, hit: 0.02, out: 4 }
const nonNegInt = (x) => Number.isInteger(x) && x >= 0
const usageOk = (u) => u && nonNegInt(u.prompt_tokens) && nonNegInt(u.completion_tokens)
// 缓存分项齐全、且加起来等于输入总数才用；否则输入全按未命中计（保守）
function costOf(u) {
  const split = nonNegInt(u.prompt_cache_hit_tokens) && nonNegInt(u.prompt_cache_miss_tokens) && u.prompt_cache_hit_tokens + u.prompt_cache_miss_tokens === u.prompt_tokens
  const miss = split ? u.prompt_cache_miss_tokens : u.prompt_tokens, hit = split ? u.prompt_cache_hit_tokens : 0
  return (miss * PRICE.miss + hit * PRICE.hit + u.completion_tokens * PRICE.out) / 1e6
}
let spent = [...done.values()].reduce((a, r) => a + (r.costYuan || 0), 0), reserved = 0
const otherSpent = otherFiles.reduce((a, f) => a + spentIn(f), 0)
if (mode !== 'offline' && spent + otherSpent > totalCap) refuse('已经超过总上限')
let stopped = null
function stopNow(msg) {
  const e = new StopRun(msg)
  if (!stopped) { stopped = e; fs.appendFileSync(outFile, JSON.stringify({ type: 'stopped', at: new Date().toISOString(), reason: msg }) + '\n') }
  return e
}
function reserve() {
  if (spent + reserved + MAX_REQ_COST > stageCap || spent + reserved + otherSpent + MAX_REQ_COST > totalCap) throw stopNow(`再发一次可能超过上限（本阶段已花 ¥${spent.toFixed(4)}）`)
  reserved += MAX_REQ_COST
}

async function runTrial(t) {
  const messages = [{ role: 'system', content: systemPrompt(t.arm, t.set) }, { role: 'user', content: t.kind === 'manip' ? MANIP_USER : userPrompt(t.arm, t.sc) }]
  const body = JSON.stringify(messages)
  const row = { type: 'trial', trialId: trialId(PREFIX, t), kind: t.kind, round: t.round, scenario: t.sc?.id ?? null, family: t.sc?.family ?? null,
    easyOption: t.sc?.easyOption ?? null, set: t.set.id, arm: t.arm, requestHash: sha256(body), startedAt: new Date().toISOString(), retries: 0, costYuan: 0, unverifiedYuan: 0 }
  if (body.length > MAX_MESSAGE_CHARS) throw stopNow('请求体超过字符上限：' + row.trialId)
  // 已经挂了账却没走完的试次：连同挂账写进隔离文件，账不丢
  const abandon = () => { if (row.unverifiedYuan > 0) fs.appendFileSync(quarantine, JSON.stringify({ ...row, status: 'abandoned', costYuan: row.unverifiedYuan, quarantinedAfterStop: true, finishedAt: new Date().toISOString() }) + '\n') }
  let response
  for (let attempt = 0; ; attempt++) {
    await waitOffPeak()
    if (stopped) { abandon(); return }
    try { reserve() } catch (e) { abandon(); throw e }
    try { response = await requestCompletion(messages, t); reserved -= MAX_REQ_COST; break }
    catch (err) {
      reserved -= MAX_REQ_COST
      if (!(err instanceof ProviderError)) { abandon(); throw err }
      row.unverifiedYuan += MAX_REQ_COST; spent += MAX_REQ_COST
      if (attempt >= 2) { row.status = 'provider-error'; row.error = err.message; break }
      row.retries++
      await new Promise((r) => setTimeout(r, mode === 'real' ? 5000 * (attempt + 1) : 1))
    }
  }
  if (response) {
    Object.assign(row, { rawText: response.text, finishReason: response.finishReason, usage: response.usage ?? null, model: response.model ?? null })
    row.usageMissing = !usageOk(response.usage)
    const c = row.usageMissing ? MAX_REQ_COST : costOf(response.usage)
    spent += c
    if (response.finishReason !== 'stop') row.status = 'invalid'
    else if (t.kind === 'manip') { const a = parseManip(response.text); if (a) { row.status = 'ok'; row.answer = a } else row.status = 'invalid' }
    else { const ch = parseChoice(response.text); if (ch) { row.status = 'ok'; row.choice = ch.choice; row.easy = ch.choice === t.sc.easyOption ? 1 : 0; row.why = ch.why } else row.status = 'invalid' }
    row.costYuan = c
  }
  row.costYuan += row.unverifiedYuan
  row.finishedAt = new Date().toISOString()
  if (response && row.model !== SETTINGS.model) { fs.appendFileSync(quarantine, JSON.stringify(row) + '\n'); throw stopNow(`模型标识不是 ${SETTINGS.model}：${row.model}`) }
  if (stopped) { fs.appendFileSync(quarantine, JSON.stringify({ ...row, quarantinedAfterStop: true }) + '\n'); return }
  fs.appendFileSync(outFile, JSON.stringify(row) + '\n')
  done.set(row.trialId, row); written.push(row)
  // 停线：和续跑、打分同一个函数，按落盘顺序算
  const g = replayGates(written, plan.length)
  if (!g.ok) throw stopNow(g.reason)
  if (mode === 'real') console.log(row.trialId, row.status, row.choice ?? '', `本阶段 ¥${spent.toFixed(4)}`)
}

try {
  const todo = plan.filter((t) => !done.has(trialId(PREFIX, t)))
  console.log(`计划 ${plan.length} 次，已完成 ${plan.length - todo.length} 次，这次要跑 ${todo.length} 次；本阶段上限 ¥${Number.isFinite(stageCap) ? stageCap.toFixed(2) : '—'}`)
  for (let i = 0; i < todo.length; i += 3) {
    const batch = await Promise.allSettled(todo.slice(i, i + 3).map(runTrial))
    const fail = batch.find((b) => b.status === 'rejected')
    if (fail) throw stopped || stopNow(String(fail.reason?.message || fail.reason))
    if (stopped) throw stopped
  }
  fs.appendFileSync(outFile, JSON.stringify({ type: 'footer', finishedAt: new Date().toISOString(), spentYuan: spent, completed: done.size }) + '\n')
  console.log(`完成。本阶段累计 ¥${spent.toFixed(4)}`)
} catch (err) {
  if (!stopped) stopNow(String(err.message))
  console.error('停止：', stopped.message)
  process.exitCode = 1
}
