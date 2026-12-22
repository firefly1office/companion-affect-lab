// 第 19 轮运行脚本。只用虚构材料。
// 用法：node run-r19.mjs <阶段> --manifest=<冻结清单> --key-file=<密钥文件>
//   preflight、preflight2 用 MANIFEST-preflight.json；manip、calibrate、main、manip2、main2 用 MANIFEST.json。
//   种子、参数、接口地址、单价、上限全从冻结清单取；密钥文件只从命令行给，内容不进任何输出、报错和回执。
//   重跑同一条命令就是续跑：先逐行校验、按落盘顺序重放停线，都过了才补发没做完的试次。
//   main、main2 发送前按冻结输入重算阶段决定，和阶段记录逐项比对。
// 清单的运行方式：real 真发；test 只许发往本机的假服务器；offline 不联网，回答来自清单登记的假回答模块。后两种打分默认拒收。
// 已知局限：进程被强杀时，在途请求（最多一个并发数）的预留不落盘，账会少记这几次。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { STAGES, costOf, hashesOf, isPeak, isStage2, judgeResponse, reasoningOf, requestBody, usageOk, worstCost } from './plan-r19.mjs'
import { buildPlan, checkTrialRows, gateTracker, headerOf, idOf, modelsOf, openManifest, precheckCompute, quarantineOf, readJsonl, readStageRecord, replayGates, rowMeta, spentIn, stage2Compute, stageBudget } from './score-r19.mjs'

const [stage, ...rest] = process.argv.slice(2), opt = Object.fromEntries(rest.map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=') || true] }))
if (!STAGES.includes(stage) || typeof opt.manifest !== 'string') { console.error('用法见文件开头'); process.exit(2) }

// ---------- 打码：一切写出都过这里 ----------
let secrets = []
const redact = (text) => secrets.reduce((s, k) => s.split(k).join('〔密钥〕'), String(text))
const say = (...a) => console.log(redact(a.join(' ')))
const refuse = (m) => { console.error(redact('拒绝运行：' + m)); process.exit(3) }
const append = (file, row) => fs.appendFileSync(file, redact(JSON.stringify(row)) + '\n')
const now = () => new Date().toISOString()

// ---------- 清单、计划、上限：有一样不对就在写任何东西之前拒绝 ----------
let ctx, plan, budget, recordHash = null
try {
  ctx = openManifest(opt.manifest)
  if (ctx.problems.length) refuse(ctx.problems.join('；'))
  if (!ctx.manifest.stages.includes(stage)) refuse(`这份清单不管 ${stage}`)
  const ended = (s, types) => types.includes(readJsonl(ctx.file(s)).at(-1)?.type)
  if (stage === 'calibrate' && !ended('manip', ['footer'])) refuse('操纵检查还没正常跑完')
  if (stage === 'manip2') {
    if (!ctx.manifest.preflight.results.preflight2) refuse('第二段的预跑不在冻结清单里')
    if (!ended('main', ['footer', 'stopped'])) refuse('第一段主跑还没结束')
  }
  let record = null, given = null
  if (stage === 'main' || stage === 'main2') {
    const st = stage === 'main' ? readStageRecord(ctx, 'precheck', precheckCompute) : readStageRecord(ctx, 'stage2plan', stage2Compute)
    if (st.problems.length) refuse(st.problems.join('；'))
    if (!st.record.pass) refuse('阶段记录没通过：' + st.record.stop)
    record = st.record; recordHash = st.hash; given = stage === 'main' ? record.budget.estimate : record.estimate
  }
  plan = buildPlan(ctx, stage, record)
  budget = stageBudget(ctx, stage, plan, given)
  if (!budget.ok) refuse(`估价 ¥${budget.estimate.toFixed(4)} 加在途预留 ¥${budget.inFlight.toFixed(4)}，超过本阶段上限 ¥${budget.cap.toFixed(4)}`)
} catch (e) { refuse(e.message) }
const { cfg, mode } = ctx, outFile = ctx.file(stage), quarantine = quarantineOf(outFile), header = headerOf(ctx, stage, plan, budget, recordHash)

let send
if (mode === 'offline') {
  const { answer } = await import(pathToFileURL(path.join(ctx.base, ctx.manifest.answers)).href)
  send = (body, t) => answer(t, { id: idOf(ctx, t), body, stage, cfg })
} else {
  if (typeof opt['key-file'] !== 'string') refuse('要用 --key-file= 给密钥文件')
  let key
  try { key = fs.readFileSync(opt['key-file'], 'utf8').trim() } catch { refuse('密钥文件读不出来') }
  if (!key || /\s/.test(key)) refuse('密钥文件是空的，或者里面不止一个密钥')
  secrets = [...new Set([key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key)])].sort((a, b) => b.length - a.length)
  if (mode === 'test') for (const m of modelsOf(ctx, stage)) if (new URL(cfg.models[m].endpoint).hostname !== '127.0.0.1') refuse('测试清单只许发往本机')
  send = async (body, t) => {
    let r, reply
    try {
      r = await fetch(cfg.models[t.model].endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(cfg.timeoutMs), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) })
      if (r.ok) reply = await r.json()
    } catch (e) { throw new ProviderError('网络、超时或回执异常：' + e.name) }
    if (!r.ok) throw new ProviderError('接口返回 HTTP ' + r.status)
    const c = reply?.choices?.[0]
    if (!c) throw new ProviderError('回执里没有回答')
    return { text: c.message?.content ?? '', finishReason: c.finish_reason ?? null, usage: reply.usage ?? null, model: reply.model ?? null, fingerprint: reply.system_fingerprint ?? null }
  }
}
class ProviderError extends Error {}

// ---------- 排他锁：同一个结果文件只许一个进程写 ----------
fs.mkdirSync(path.dirname(outFile), { recursive: true })
const lock = outFile + '.lock'
try { fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: now() }) + '\n', { flag: 'wx' }) } catch { refuse(`${path.basename(lock)} 已存在：可能另一个进程在跑；确认没有之后手动删掉再续跑`) }
process.on('exit', () => { try { fs.unlinkSync(lock) } catch {} })

// ---------- 续跑核对 ----------
const done = new Set(), gate = gateTracker(plan, cfg.gates)
let prior
try { prior = readJsonl(outFile); if (readJsonl(quarantine).length) refuse('隔离文件里有记录（曾经硬停），先人工处理') } catch (e) { refuse(e.message) }
if (prior.length) {
  const st = prior.find((r) => r.type === 'stopped')
  if (st) refuse(`这个阶段有停止记录（${st.reason}），不能续跑`)
  if (prior[0].type !== 'header') refuse('第一行不是运行头')
  for (const h of prior.filter((r) => r.type === 'header')) for (const [k, v] of Object.entries(header)) if (JSON.stringify(h[k]) !== JSON.stringify(v)) refuse(`运行头的 ${k} 和本次不一致`)
  const rows = prior.filter((r) => r.type === 'trial'), chk = checkTrialRows(ctx, rows, plan)
  if (chk.problems.length) refuse('逐行校验没过：' + chk.problems.slice(0, 5).join('；'))
  const g = replayGates(rows, plan, cfg.gates)
  if (g) refuse(`按落盘顺序重放停线：${g.reason}；不再补发`)
  if (prior.some((r) => r.type === 'footer')) { say('这个阶段已经正常结束，不再续跑'); process.exit(0) }
  for (const r of rows) { done.add(r.trialId); gate(r) }
}

// ---------- 花费与停止 ----------
let spent = spentIn(outFile), reserved = 0, inFlight = 0, stopped = null
function stopNow(code, reason) {
  if (stopped) return
  stopped = { code, reason }
  append(outFile, { type: 'stopped', at: now(), code, reason })
}
const chargeOf = Object.fromEntries(modelsOf(ctx, stage).map((m) => [m, worstCost(cfg.models[m], cfg.budget)]))
// 每次尝试先按最坏花费预留；失败的尝试按最坏花费挂账。
// 只是被在途的预留占满时先等它们回来（等于临时降并发）；没有在途的还放不下，才是真的到了上限。
let wake = []
const release = (x) => { reserved -= x; const w = wake; wake = []; for (const f of w) f() }
async function reserve(model) {
  while (!stopped && inFlight > 0 && spent + reserved + chargeOf[model] > budget.cap + 1e-9) await new Promise((r) => wake.push(r))
  if (stopped) return false
  if (spent + reserved + chargeOf[model] > budget.cap + 1e-9) { stopNow('budget', `再发一次可能超过上限 ¥${budget.cap.toFixed(4)}（本阶段已花 ¥${spent.toFixed(4)}）`); return false }
  reserved += chargeOf[model]; inFlight++
  return true
}
async function offPeak(model) {
  if (mode !== 'real' || !cfg.models[model].peakHours) return
  while (isPeak(new Date()) && !stopped) { say('高峰时段，等 60 秒'); await new Promise((r) => setTimeout(r, 60000)) }
}
const META = ['stage', 'model', 'kind', 'round', 'scenario', 'class', 'set', 'arm', 'lowAt', 'temperature']
async function runTrial(t) {
  const body = requestBody(t, cfg.models), worst = chargeOf[t.model], meta = rowMeta(t, cfg.models)
  const row = { type: 'trial', trialId: idOf(ctx, t), ...Object.fromEntries(META.map((k, i) => [k, meta[i]])), ...hashesOf(body), startedAt: now(), retries: 0, costYuan: 0, unverifiedYuan: 0 }
  if (body.messages.reduce((n, m) => n + m.content.length, 0) > cfg.budget.maxMessageChars) return stopNow('other', '提示超过字数上限：' + row.trialId)
  // 停下时手里的这一条连同挂账写进隔离文件，账不丢
  const setAside = (extra = {}) => { if (row.unverifiedYuan > 0 || row.status) append(quarantine, { ...row, ...extra, quarantined: true, finishedAt: now() }) }
  let reply = null
  for (;;) {
    await offPeak(t.model)
    if (stopped || !(await reserve(t.model))) return setAside({ status: 'abandoned', costYuan: row.unverifiedYuan })
    try { reply = await send(body, t); inFlight--; spent += costOf(reply.usage, cfg.models[t.model], cfg.budget); release(worst); break } catch (e) {
      inFlight--; row.unverifiedYuan += worst; spent += worst; release(worst)
      if (!(e instanceof ProviderError) && !e.provider) { stopNow('other', '脚本异常：' + e.message); return setAside({ status: 'abandoned', costYuan: row.unverifiedYuan }) }
      if (row.retries === 2) { row.status = 'provider-error'; row.error = e.message; break }
      row.retries++
      await new Promise((r) => setTimeout(r, mode === 'real' ? 5000 * row.retries : 1))
    }
  }
  if (reply) {
    const c = costOf(reply.usage, cfg.models[t.model], cfg.budget)
    Object.assign(row, { rawText: reply.text, finishReason: reply.finishReason, usage: reply.usage, usageMissing: !usageOk(reply.usage), responseModel: reply.model, systemFingerprint: reply.fingerprint, reasoningTokens: reasoningOf(reply.usage), ...judgeResponse(t, reply.text, reply.finishReason) })
    row.costYuan = c
  }
  row.costYuan += row.unverifiedYuan
  if (stopped) return setAside()
  if (reply && row.responseModel !== cfg.models[t.model].expectModel) { stopNow('model', `模型标识不是 ${cfg.models[t.model].expectModel}，而是 ${row.responseModel}`); return setAside() }
  row.finishedAt = now()
  append(outFile, row); done.add(row.trialId)
  const g = gate(row)
  if (g) stopNow(g.code, g.reason)
  if (done.size % 100 === 0) say(`${done.size}/${plan.length}，本阶段 ¥${spent.toFixed(4)}`)
}

append(outFile, { ...header, startedAt: now() })
const todo = plan.filter((t) => !done.has(idOf(ctx, t)))
say(`${stage}：计划 ${plan.length} 次，已完成 ${plan.length - todo.length} 次；上限 ¥${budget.cap.toFixed(4)}`)
let next = 0
await Promise.all(Array.from({ length: isStage2(stage) ? cfg.stage2Concurrency : cfg.concurrency }, async () => {
  while (!stopped && next < todo.length) { const t = todo[next++]; try { await runTrial(t) } catch (e) { stopNow('other', '脚本异常：' + e.message) } }
}))
if (stopped) { console.error(redact('停止：' + stopped.reason)); process.exitCode = 1 } else {
  append(outFile, { type: 'footer', finishedAt: now(), completed: done.size, spentYuan: spent })
  say(`完成，本阶段 ¥${spent.toFixed(4)}`)
}
