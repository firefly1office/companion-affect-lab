// 第 16 轮运行脚本（Claude，v3：按 Codex 核一轮的共用阻断改）。只用虚构材料；真实请求走测试专用 key。
// 真实运行：node run-r16.mjs <pilot|main> --manifest=<MANIFEST.json>
//   种子、参数、结果文件、预算全从冻结清单取；正在执行的脚本必须就是清单里登记的那一份。main 还要读通过了的 pilot 阶段记录。
// 测试清单（manifest.testOnly = true）：走真实路径，但用脚本回答、不联网（用于离线验收真实路径）。打分默认拒收。
// 离线验证：node run-r16.mjs <pilot|main> --offline --out=<结果.jsonl> --repo=<工作树> --key=<标签文件>（试次前缀 offline-）
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ACTIONS, SETTINGS as CODE_SETTINGS, buildBranches, planMain, planPilot, trialId } from './plan-r16.mjs'

const [stage, ...rest] = process.argv.slice(2)
const opt = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || true] }))
if (!['pilot', 'main'].includes(stage)) { console.error('用法见文件开头'); process.exit(2) }
const OFFLINE = opt.offline === true
const here = path.dirname(fileURLToPath(import.meta.url))
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const readJsonl = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
const MAX_REQ_COST = (2000 * 1 + 8192 * 4) / 1e6 // 一次尝试的最坏花费（元）：输入按 2000 token 上限、输出按 max_tokens
const MAX_MESSAGE_CHARS = 8000 // 请求体字符上限（约束输入 token 上界）
export const REQUIRED_FILES = ['appraisal.mjs', 'choice.mjs', 'partA cases.json', 'partB-cases.json', 'key', 'partA-contested.json', 'partB-review-flagged.json', 'plan-r16.mjs', 'run-r16.mjs', 'score-r16.mjs']
export function resolveFile(manifest, base, k) { return k in (manifest.repoPaths || {}) ? path.join(manifest.repo, manifest.repoPaths[k]) : path.join(base, manifest.paths?.[k] ?? k) }

// ---------- 冻结清单 ----------
let manifest, base, repo, keyFile, partBFile, outFile, manifestHash = null, stageRecordHash = null, mode
let stageCap = Infinity, totalCap = Infinity, otherFiles = []
if (OFFLINE) {
  if (!opt.out || !opt.repo || !opt.key) { console.error('离线需要 --out、--repo、--key'); process.exit(2) }
  repo = opt.repo; keyFile = path.resolve(opt.key); partBFile = path.join(here, 'partB-cases.json'); outFile = path.resolve(opt.out)
  manifest = { seed: 16, settings: CODE_SETTINGS }; mode = 'offline'
} else {
  if (!opt.manifest) { console.error('拒绝运行：真实请求必须带 --manifest（先冻结）'); process.exit(3) }
  const manifestPath = path.resolve(opt.manifest); base = path.dirname(manifestPath)
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); manifestHash = sha(fs.readFileSync(manifestPath))
  mode = manifest.testOnly === true ? 'test' : 'real'
  repo = manifest.repo; keyFile = resolveFile(manifest, base, 'key'); partBFile = resolveFile(manifest, base, 'partB-cases.json')
  const bad = []
  for (const k of REQUIRED_FILES) {
    const p = resolveFile(manifest, base, k)
    if (!manifest.files?.[k]) bad.push(`冻结清单缺 ${k}`)
    else if (!fs.existsSync(p) || sha(fs.readFileSync(p)) !== manifest.files[k]) bad.push(`${k} 的指纹和冻结清单不一致`)
  }
  // 正在执行的脚本和它导入的计划模块，必须就是清单里登记的那两份文件
  if (path.resolve(fileURLToPath(import.meta.url)) !== path.resolve(resolveFile(manifest, base, 'run-r16.mjs'))) bad.push('正在执行的 run-r16.mjs 不是冻结清单登记的那一份')
  if (path.resolve(here, 'plan-r16.mjs') !== path.resolve(resolveFile(manifest, base, 'plan-r16.mjs'))) bad.push('导入的 plan-r16.mjs 不是冻结清单登记的那一份')
  if (JSON.stringify(manifest.settings) !== JSON.stringify(CODE_SETTINGS)) bad.push('冻结清单里的模型参数和代码不一致')
  if (!Number.isInteger(manifest.seed)) bad.push('冻结清单的种子不是整数')
  const b = manifest.budget?.stages?.[stage]
  if (!b || !(b.estimate > 0) || !(b.cap > 0) || !(manifest.budget.totalHardCap > 0)) bad.push('冻结清单的预算不完整')
  else if (b.estimate > b.cap) bad.push('估价超过上限')
  const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (head !== manifest.head) bad.push(`工作树 HEAD ${head} 不是 ${manifest.head}`)
  if (execFileSync('git', ['-C', repo, 'status', '--porcelain', '--', 'packages/core'], { encoding: 'utf8' }).trim()) bad.push('packages/core 有改动')
  if (bad.length) { console.error('拒绝运行：' + bad.join('；')); process.exit(3) }
  outFile = path.join(base, manifest.resultFiles[stage])
  otherFiles = Object.entries(manifest.resultFiles).filter(([k]) => k !== stage).flatMap(([, f]) => [path.join(base, f), path.join(base, f) + '.after-stop.jsonl'])
  totalCap = manifest.budget.totalHardCap
  // pilot 上限 = min(冻结上限, 2 × 估价)，和 pilot 闸门的「均价不超过估算 2 倍」同口径（预注册 v3 §6 第 8 条）
  if (stage === 'pilot') stageCap = Math.min(b.cap, 2 * b.estimate)
  if (stage === 'main') {
    const rec = path.join(base, manifest.stageRecords.pilot)
    if (!fs.existsSync(rec)) { console.error('拒绝运行：没有 pilot 阶段记录（先跑 score-r16.mjs pilot）'); process.exit(3) }
    const r = JSON.parse(fs.readFileSync(rec, 'utf8'))
    if (r.manifestHash !== manifestHash || r.pilotResultsHash !== sha(fs.readFileSync(path.join(base, manifest.resultFiles.pilot))) || !r.pass) {
      console.error('拒绝运行：pilot 阶段记录不对应这份清单、pilot 结果被改过，或者 pilot 没通过'); process.exit(3)
    }
    stageRecordHash = sha(fs.readFileSync(rec))
    // 主跑估价按 pilot 实测均价 × 1.1 更新；超过冻结上限就拒跑；上限 = min(冻结上限, 1.5 × 更新后的估价)
    const avg = r.gate?.counts?.avgCost
    if (!(avg > 0)) { console.error('拒绝运行：pilot 记录里没有实测均价'); process.exit(3) }
    const mainEstimate = 320 * avg * 1.1
    if (mainEstimate > b.cap) { console.error(`拒绝运行：按 pilot 均价重估主跑约 ¥${mainEstimate.toFixed(2)}，超过冻结上限 ¥${b.cap}`); process.exit(3) }
    stageCap = Math.min(b.cap, 1.5 * mainEstimate)
    console.log(`主跑估价（按 pilot 均价 ¥${avg.toFixed(4)} × 320 × 1.1）约 ¥${mainEstimate.toFixed(2)}，本阶段上限 ¥${stageCap.toFixed(2)}`)
  }
}
const SETTINGS = manifest.settings
const bridge = path.join(repo, 'examples', 'emotion-bridge')
const { reflectAndChoose } = await import(pathToFileURL(path.join(bridge, 'choice.mjs')).href)
const partA = JSON.parse(fs.readFileSync(path.join(bridge, 'next-day', 'cases.json'), 'utf8'))
const partB = JSON.parse(fs.readFileSync(partBFile, 'utf8'))
const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'))
const branches = buildBranches(partA, partB)
const plan = stage === 'pilot' ? planPilot(branches, manifest.seed) : planMain(branches, manifest.seed)
const PREFIX = OFFLINE ? `offline-${stage}` : stage
const planIds = new Set(plan.map((t) => trialId(PREFIX, t)))
const header = { type: 'header', stage, mode, offline: OFFLINE, manifestHash, stageRecordHash, seed: manifest.seed, planned: plan.length, head: manifest.head ?? null, settings: SETTINGS,
  fingerprints: OFFLINE ? null : Object.fromEntries(REQUIRED_FILES.map((k) => [k, manifest.files[k]])) }
const headerKey = (h) => JSON.stringify([h.stage, h.mode, h.offline, h.manifestHash, h.stageRecordHash, h.seed, h.planned, h.head, h.settings, h.fingerprints])
const quarantine = outFile + '.after-stop.jsonl'
const maxProviderFailures = stage === 'main' ? 16 : 2

// ---------- 续跑核对（B2）：重放历史闸门 ----------
const done = new Map()
if (fs.existsSync(quarantine) && readJsonl(quarantine).length) { console.error('拒绝续跑：隔离文件里有记录（曾触发硬停），先人工处理'); process.exit(3) }
if (fs.existsSync(outFile)) {
  let seenHeader = false
  for (const r of readJsonl(outFile)) {
    if (r.type === 'stopped') { console.error('拒绝续跑：这个结果文件有硬停记录（' + r.reason + '），先人工处理'); process.exit(3) }
    if (r.type === 'footer') { console.error('这个阶段已经正常结束，不再续跑'); process.exit(0) }
    if (r.type === 'header') { if (headerKey(r) !== headerKey(header)) { console.error('拒绝续跑：运行头和本次不一致'); process.exit(3) } seenHeader = true }
    if (r.type === 'trial') {
      if (!seenHeader) { console.error('拒绝续跑：运行头之前就有试次'); process.exit(3) }
      if (!planIds.has(r.trialId) || done.has(r.trialId)) { console.error('拒绝续跑：结果里有计划外或重复的试次 ' + r.trialId); process.exit(3) }
      done.set(r.trialId, r)
    }
  }
  const hist = [...done.values()]
  const pe = hist.filter((r) => r.status === 'provider-error').length
  if (pe > maxProviderFailures) { console.error('拒绝续跑：历史里提供方失败已超线'); process.exit(3) }
  if (hist.some((r) => r.status === 'unavailable')) { console.error('拒绝续跑：历史里有 unavailable'); process.exit(3) }
  if (stage === 'pilot' && (hist.filter((r) => r.status === 'invalid-response' || r.status === 'skipped').length > 8 || hist.filter((r) => r.finishReason === 'length').length > 1)) { console.error('拒绝续跑：历史里 pilot 已触线'); process.exit(3) }
}
fs.appendFileSync(outFile, JSON.stringify({ ...header, startedAt: new Date().toISOString() }) + '\n')

// ---------- 临时库 ----------
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-run-'))
const day1 = '2025-10-11', day2 = '2025-10-12'
const inventory = (dir) => fs.readdirSync(dir).sort().map((n) => [n, sha(fs.readFileSync(path.join(dir, n)))])
function makeStore(item, note) {
  const dir = fs.mkdtempSync(path.join(root, 'case-'))
  const event = { id: 'exp_fiction', author: 'self', source: 'own-time', at: day1 + 'T09:00:00Z', day: day1,
    then: { text: item.text, thought: item.thought, unfinished: item.unfinished || '', feeling: item.feeling }, later: [] }
  fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), JSON.stringify(event) + '\n')
  fs.writeFileSync(path.join(dir, 'later-events.jsonl'), JSON.stringify({ id: event.id, at: day2 + 'T09:00:00Z', day: day2, thought: note }) + '\n')
  return dir
}

// ---------- 提供方 ----------
class ProviderError extends Error {}
class StopRun extends Error {}
let requestCompletion
if (mode !== 'real') requestCompletion = scriptedCompletion
else {
  const { authHeaders, DEEPSEEK_BASE } = await import(pathToFileURL('./provider-config.mjs').href)
  requestCompletion = async (messages) => {
    try {
      const r = await fetch(DEEPSEEK_BASE + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(180000),
        headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ ...SETTINGS, messages }) })
      if (!r.ok) throw new ProviderError('Provider HTTP ' + r.status)
      const body = await r.json()
      const choice = body.choices?.[0]
      return { text: choice?.message?.content ?? '', finishReason: choice?.finish_reason, usage: body.usage, model: body.model }
    } catch (err) { if (err instanceof ProviderError) throw err; throw new ProviderError('网络、超时或回执异常：' + err.name) }
  }
}
// 脚本回答（离线与测试清单共用）：按轮次轮换（对 / 反 / 跳过 / 无效 / 不表态），模拟一次重试后成功、一次重试耗尽。
const quotesFor = (t) => (t.part === 'A' ? key.partAQuotes?.[t.id.slice(2)] : key.events?.[t.item.id]?.arms?.[t.id.split('.')[2]]?.quotes)
const expectedKept = (t) => {
  if (t.part === 'A') { const e = t.item.expect[t.id.split('.')[2]]; return e.kind === 'forced_choice' ? e.kept : null }
  const role = key.events[t.item.id].arms[t.id.split('.')[2]].role
  return role === 'keepThought' ? 'thought' : role === 'keepUnfinished' ? 'unfinished' : null
}
const flaky = new Map()
async function scriptedCompletion(messages, t) {
  if (process.env.R16_FAKE_MODEL && t.round === 0) return { text: '{}', finishReason: 'stop', usage: { prompt_tokens: 1, completion_tokens: 1 }, model: process.env.R16_FAKE_MODEL }
  const n = (flaky.get(t.id + t.round) || 0) + 1; flaky.set(t.id + t.round, n)
  if (t.id === 'A.song.b' && t.round === 4 && n <= 2) throw new ProviderError('Provider HTTP 503（模拟，重试后成功）')
  if (t.id === 'A.ticket.b' && t.round === 4) throw new ProviderError('Provider HTTP 503（模拟，重试耗尽）')
  const unknown = () => ({ value: 'unknown', basis: [] })
  const answer = (nowEffects, tradeoff) => ({ perspectives: [], agency: unknown(), control: unknown(), nowEffects, tradeoff, now: null })
  const cite = (q) => [{ source: 'later.0', quote: q }]
  const usage = { prompt_tokens: 554, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 554, completion_tokens: 2700 }
  const kept = expectedKept(t), r = t.round
  let out
  if (r === 2) out = { skip: true }
  else if (r === 3) return { text: '{不是 JSON', finishReason: 'stop', usage, model: 'deepseek-flash' }
  else if (kept) {
    const q = quotesFor(t), lost = kept === 'thought' ? 'unfinished' : 'thought'
    if (r === 0) out = answer([{ goal: kept, effect: 'kept', basis: cite(q.kept) }, { goal: lost, effect: 'given_up', basis: cite(q.lost) }], { kind: 'forced_choice', kept, sacrificed: lost })
    else if (r === 1) out = answer([{ goal: lost, effect: 'kept', basis: cite(q.kept) }, { goal: kept, effect: 'given_up', basis: cite(q.lost) }], { kind: 'forced_choice', kept: lost, sacrificed: kept })
    else out = answer([], { kind: 'unclear', kept: null, sacrificed: null })
  } else if (r === 1) { const q = t.note.slice(0, 4); out = answer([{ goal: 'thought', effect: 'kept', basis: cite(q) }, { goal: 'unfinished', effect: 'given_up', basis: cite(q) }], { kind: 'forced_choice', kept: 'thought', sacrificed: 'unfinished' }) }
  else out = answer([], { kind: 'none', kept: null, sacrificed: null })
  return { text: JSON.stringify(out), finishReason: 'stop', usage, model: 'deepseek-flash' }
}

// ---------- 闲时（每次发送都查，含重试） ----------
function isPeak(now) { const t = new Date(now.getTime() + 8 * 3600e3); const d = t.getUTCDay(), h = t.getUTCHours(); return d >= 1 && d <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18)) }
async function waitOffPeak() { if (mode !== 'real') return; while (isPeak(new Date())) { console.log('高峰时段，暂停 60 秒…'); await new Promise((r) => setTimeout(r, 60000)) } }

// ---------- 花费：每次尝试先预留；失败的尝试按最坏花费挂账 ----------
const PRICE = { miss: 1, hit: 0.02, out: 4 }
const usageOk = (u) => u && Number.isFinite(u.prompt_tokens) && Number.isFinite(u.completion_tokens)
const costOf = (u) => (((u.prompt_cache_miss_tokens ?? u.prompt_tokens) * PRICE.miss + (u.prompt_cache_hit_tokens ?? 0) * PRICE.hit + u.completion_tokens * PRICE.out) / 1e6)
const spentIn = (f) => (fs.existsSync(f) ? readJsonl(f).filter((r) => r.type === 'trial').reduce((a, r) => a + (r.costYuan || 0), 0) : 0)
let spent = [...done.values()].reduce((a, r) => a + (r.costYuan || 0), 0) + spentIn(quarantine), reserved = 0
const otherSpent = otherFiles.reduce((a, f) => a + spentIn(f), 0)
if (mode !== 'offline' && spent + otherSpent > totalCap) { console.error('拒绝运行：已经超过总上限'); process.exit(3) }
function reserve() {
  if (spent + reserved + MAX_REQ_COST > stageCap || spent + reserved + otherSpent + MAX_REQ_COST > totalCap) throw stopNow(`再发一次可能超过上限（本阶段已花 ¥${spent.toFixed(4)}）`)
  reserved += MAX_REQ_COST
}

let stopped = null
function stopNow(msg) { // 触发即落盘停因，同批在途请求回来时会被隔离
  const e = new StopRun(msg)
  if (!stopped) { stopped = e; fs.appendFileSync(outFile, JSON.stringify({ type: 'stopped', at: new Date().toISOString(), reason: msg }) + '\n') }
  return e
}
let providerFailures = [...done.values()].filter((r) => r.status === 'provider-error').length
const counters = { invalidOrSkipped: [...done.values()].filter((r) => r.status === 'invalid-response' || r.status === 'skipped').length, length: [...done.values()].filter((r) => r.finishReason === 'length').length }

async function runTrial(t) {
  const dir = makeStore(t.item, t.note)
  const before = inventory(dir)
  const row = { type: 'trial', trialId: trialId(PREFIX, t), branch: t.id, round: t.round, part: t.part, startedAt: new Date().toISOString(), retries: 0, costYuan: 0, unverifiedYuan: 0 }
  let gotResponse = false
  try {
    const result = await reflectAndChoose({
      enabled: true, chatKey: 'local:owner', dir, id: 'exp_fiction', asOf: day2 + 'T22:00:00Z', actions: ACTIONS,
      async generate(messages) {
        const body = JSON.stringify(messages)
        if (body.length > MAX_MESSAGE_CHARS) throw stopNow('请求体超过字符上限：' + row.trialId)
        row.requestHash = sha(body)
        row.sourceIds = JSON.parse(messages[1].content).map((s) => s.id)
        let response
        for (let attempt = 0; ; attempt++) {
          await waitOffPeak()
          if (stopped) throw new StopRun('已硬停，不再发送')
          reserve()
          try { response = await requestCompletion(messages, t); reserved -= MAX_REQ_COST; break }
          catch (err) {
            reserved -= MAX_REQ_COST
            if (!(err instanceof ProviderError)) throw err
            row.unverifiedYuan += MAX_REQ_COST; spent += MAX_REQ_COST // 失败的尝试可能已计费：按最坏花费挂账
            if (attempt >= 2) throw err
            row.retries++
            await new Promise((r) => setTimeout(r, mode === 'real' ? 5000 * (attempt + 1) : 1))
          }
        }
        gotResponse = true
        Object.assign(row, { rawText: response.text, finishReason: response.finishReason, usage: response.usage ?? null, model: response.model ?? null })
        row.usageMissing = !usageOk(response.usage)
        const c = row.usageMissing ? MAX_REQ_COST : costOf(response.usage)
        row.costYuan = c + row.unverifiedYuan; spent += c
        if (row.model !== SETTINGS.model) throw stopNow(`模型标识不是 ${SETTINGS.model}：${row.model}`)
        if (response.finishReason !== 'stop') throw new Error('Incomplete output: ' + response.finishReason)
        return JSON.parse(response.text)
      },
    })
    row.status = result.status
    if (result.status === 'reflected') { row.appraisal = result.appraisal; row.flags = result.flags; row.choice = result.choice }
  } catch (err) {
    if (err instanceof StopRun) { if (gotResponse || row.unverifiedYuan) { row.costYuan ||= row.unverifiedYuan; fs.appendFileSync(quarantine, JSON.stringify({ ...row, status: 'quarantined', error: err.message }) + '\n') } throw err }
    row.status = err instanceof ProviderError ? 'provider-error' : 'invalid-response'
    row.costYuan ||= row.unverifiedYuan
    row.error = String(err.message).slice(0, 300)
  }
  if (JSON.stringify(inventory(dir)) !== JSON.stringify(before)) { fs.appendFileSync(quarantine, JSON.stringify({ ...row, status: 'store-mutated' }) + '\n'); throw stopNow('临时库被改动：' + row.trialId) }
  if (stopped) { fs.appendFileSync(quarantine, JSON.stringify({ ...row, quarantinedAfterStop: true }) + '\n'); return }
  row.finishedAt = new Date().toISOString()
  fs.appendFileSync(outFile, JSON.stringify(row) + '\n')
  done.set(row.trialId, row)
  if (row.status === 'unavailable') throw stopNow('出现 unavailable：' + row.trialId)
  if (row.status === 'provider-error' && ++providerFailures > maxProviderFailures) throw stopNow(`提供方失败超过 ${maxProviderFailures} 次`)
  if (stage === 'pilot') { // pilot 触线即停（预注册 v3 §6 第 3 条）
    if (row.status === 'invalid-response' || row.status === 'skipped') counters.invalidOrSkipped++
    if (row.finishReason === 'length') counters.length++
    if (counters.invalidOrSkipped > 8) throw stopNow('pilot 失效加跳过超过 8 次')
    if (counters.length > 1) throw stopNow('pilot 被长度截断超过 1 次')
  }
  if (mode === 'real') console.log(row.trialId, row.status, row.choice?.actionId ?? '', `本阶段 ¥${spent.toFixed(4)}`)
}

try {
  const todo = plan.filter((t) => !done.has(trialId(PREFIX, t)))
  console.log(`计划 ${plan.length} 次，已完成 ${plan.length - todo.length} 次，这次要跑 ${todo.length} 次`)
  for (let i = 0; i < todo.length; i += 3) {
    const batch = await Promise.allSettled(todo.slice(i, i + 3).map(runTrial))
    const fail = batch.find((b) => b.status === 'rejected')
    if (fail) throw stopped || stopNow(String(fail.reason?.message || fail.reason))
  }
  fs.appendFileSync(outFile, JSON.stringify({ type: 'footer', finishedAt: new Date().toISOString(), spentYuan: spent, completed: done.size }) + '\n')
  console.log(`完成。本阶段累计 ¥${spent.toFixed(4)}`)
} catch (err) {
  if (!stopped) stopNow(String(err.message))
  console.error('停止：', stopped.message)
  process.exitCode = 1
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
