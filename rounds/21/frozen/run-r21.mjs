// 第 21 轮运行脚本：从第 20 轮的 run-r20.mjs 改来，只多存一项思考过程的原文。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CONFIG, TAGS, loadMaterials, planProbe, planManip, planMain, trialId, metaOf,
  bodyOf, judge, codeFiles, codeHash, knownHash, resultFile, readJsonl, spentTotal,
  costOf, worstCost, reasoningOf, hashesOf
} from './plan-r21.mjs'

const USAGE = '用法：node run-r21.mjs <probe|manip|main> --key-file=<路径> [--out=<结果目录>] [--base=<本机地址>]'
let secret = ''
let lockPath = null
let lockMine = false
let baseUrl = null
let spent = 0
let reserved = 0
let inflight = 0 // 在途几次。用整数判断有没有在途的：预留是小数，减完可能剩尾数
let finished = false
let budgetStopped = false
let budgetWaiters = new Set()
let states = []

const redactString = (x) => {
  const s = String(x)
  return secret ? s.split(secret).join('〔密钥〕') : s
}
const redactValue = (x) => {
  if (typeof x === 'string') return redactString(x)
  if (Array.isArray(x)) return x.map(redactValue)
  if (x && typeof x === 'object') {
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [redactString(k), redactValue(v)]))
  }
  return x
}
const say = (s) => console.log(redactString(s))
const fail = (s) => console.error(redactString(s))

function usage() {
  console.error(USAGE)
}

function parseArgs(argv) {
  const stage = argv[0]
  if (!['probe', 'manip', 'main'].includes(stage)) return null
  let keyFile = null
  let out = fileURLToPath(new URL('../results', import.meta.url))
  let base = null
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--key-file=')) {
      if (keyFile !== null) return null
      keyFile = a.slice('--key-file='.length)
      if (!keyFile) return null
    } else if (a.startsWith('--out=')) {
      if (a === '--out=') return null
      out = a.slice('--out='.length)
    } else if (a.startsWith('--base=')) {
      if (base !== null) return null
      base = a.slice('--base='.length)
      if (!base) return null
    } else {
      return null
    }
  }
  if (!keyFile) return null
  if (base !== null) {
    let u
    try { u = new URL(base) } catch { return null }
    if (u.hostname !== '127.0.0.1') return null
  }
  return { stage, keyFile, out, base }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function appendLine(file, obj) {
  fs.appendFileSync(file, JSON.stringify(redactValue(obj)) + '\n')
}

function tryJson(text) {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

function receiptFrom(obj) {
  return {
    requestId: obj?.id ?? null,
    responseModel: obj?.model ?? null,
    usage: obj?.usage ?? null
  }
}

function extractCode(obj) {
  const c = obj?.error?.code ?? obj?.code
  if (c == null) return null
  return typeof c === 'string' ? c : JSON.stringify(c)
}

function networkReason(e) {
  const cause = e?.cause?.code ?? e?.cause?.message
  return `${e?.name ?? 'Error'}: ${e?.message ?? String(e)}${cause ? ` (${cause})` : ''}`
}

function notifyBudget() {
  const list = [...budgetWaiters]
  budgetWaiters.clear()
  for (const wake of list) wake()
}

function waitBudget() {
  return new Promise((resolve) => budgetWaiters.add(resolve))
}

function settleReserve(worst, actual) {
  inflight--
  reserved = inflight > 0 ? Math.max(0, reserved - worst) : 0
  spent += actual
  notifyBudget()
}

async function reserveBudget(worst, st) {
  while (true) {
    if (st.stop || budgetStopped) return false
    if (spent + reserved + worst <= CONFIG.budget.totalYuan) {
      reserved += worst
      inflight++
      return true
    }
    if (inflight > 0) {
      await waitBudget()
      continue
    }
    budgetStopped = true
    for (const s of states) stopTag(s, 'budget', 'budget')
    notifyBudget()
    return false
  }
}

function stopTag(st, code, reason) {
  if (!st || st.done || st.stop) return
  st.stop = { code, reason }
  appendLine(st.file, { type: 'stopped', at: new Date().toISOString(), code, reason })
  for (const wake of [...st.waiters]) wake()
  st.waiters.clear()
  notifyBudget()
}

function waitOrStop(ms, st) {
  if (st.stop || budgetStopped) return Promise.resolve()
  return new Promise((resolve) => {
    let timer
    const wake = () => {
      clearTimeout(timer)
      st.waiters.delete(wake)
      resolve()
    }
    timer = setTimeout(wake, ms)
    st.waiters.add(wake)
  })
}

function makeRecord(t, hashes, startedAt, attemptsMade, judged, fields) {
  const rec = {
    type: 'trial',
    trialId: trialId(t),
    ...metaOf(t),
    ...hashes,
    startedAt,
    finishedAt: new Date().toISOString(),
    retries: Math.max(0, attemptsMade - 1),
    ...judged,
    rawText: fields.rawText ?? null,
    reasoningText: fields.reasoningText ?? null,
    finishReason: fields.finishReason ?? null,
    reasoningTokens: fields.reasoningTokens ?? null,
    usage: fields.usage ?? null,
    responseModel: fields.responseModel ?? null,
    requestId: fields.requestId ?? null,
    costYuan: fields.costYuan
  }
  if (fields.error !== undefined) rec.error = fields.error
  return rec
}

function writeTrial(st, rec) {
  appendLine(st.file, rec)
  st.totalCount++
  if (rec.status === 'ok') st.okCount++
  else st.badCount++
  if (rec.status === 'provider-error') st.providerCount++
  if (typeof rec.costYuan === 'number') st.tagSpent += rec.costYuan

  const floor = Math.floor(st.totalCount / 100) * 100
  if (floor > st.lastProgress && floor > 0) {
    say(`[${st.tag}] ${st.totalCount}/${st.planned} 有效 ${st.okCount} 全轮 ¥${spent.toFixed(4)}`)
    st.lastProgress = floor
  }

  if (st.stage === 'main' && !st.stop) {
    if (st.badCount > CONFIG.gates.overallMissing * st.planned) {
      stopTag(st, 'missing', 'missing')
    } else if (st.providerCount > CONFIG.gates.providerFail * st.planned) {
      stopTag(st, 'provider', 'provider')
    }
  }
}

function writeProviderError(st, t, hashes, startedAt, attemptsMade, timeoutCost, lastErr, receipt) {
  if (attemptsMade <= 0) return
  const usage = receipt?.usage ?? null
  const rec = makeRecord(t, hashes, startedAt, attemptsMade, { status: 'provider-error' }, {
    rawText: null,
    finishReason: null,
    reasoningTokens: reasoningOf(usage),
    usage,
    responseModel: receipt?.responseModel ?? null,
    requestId: receipt?.requestId ?? null,
    costYuan: timeoutCost,
    error: lastErr || 'provider-error'
  })
  writeTrial(st, rec)
}

async function callOnce(url, bodyText) {
  const signal = AbortSignal.timeout(CONFIG.run.timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: bodyText,
      redirect: 'error',
      signal
    })
    const text = await res.text()
    return { status: res.status, text }
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' ||
      (signal.aborted && (signal.reason?.name === 'TimeoutError' || signal.reason?.name === 'AbortError'))
    return { timeout, error: e }
  }
}

async function runTrial(t, st) {
  if (st.stop || budgetStopped) return
  const startedAt = new Date().toISOString()
  const cfg = CONFIG.configs[t.model]
  const body = bodyOf(t)
  const hashes = hashesOf(body)
  const worst = worstCost(cfg, CONFIG.budget)
  const url = baseUrl ?? cfg.endpoint
  let attemptsMade = 0
  let timeoutCost = 0
  let lastErr = ''
  let lastReceipt = { requestId: null, responseModel: null, usage: null }

  for (let n = 1; n <= CONFIG.run.attempts; n++) {
    if (st.stop || budgetStopped) {
      writeProviderError(st, t, hashes, startedAt, attemptsMade, timeoutCost, lastErr, lastReceipt)
      return
    }
    const got = await reserveBudget(worst, st)
    if (!got) return
    if (st.stop || budgetStopped) {
      settleReserve(worst, 0)
      writeProviderError(st, t, hashes, startedAt, attemptsMade, timeoutCost, lastErr, lastReceipt)
      return
    }

    attemptsMade++
    lastReceipt = { requestId: null, responseModel: null, usage: null }
    const r = await callOnce(url, JSON.stringify(body))

    if (r.timeout) {
      timeoutCost += worst
      settleReserve(worst, worst)
      lastErr = '超时'
    } else if (r.error) {
      settleReserve(worst, 0)
      lastErr = networkReason(r.error)
    } else if (r.status === 200) {
      const data = tryJson(r.text)
      const choice = data?.choices?.[0]
      if (choice) {
        const usage = data.usage ?? null
        const actual = costOf(usage, cfg, CONFIG.budget)
        settleReserve(worst, actual)
        const responseModel = data.model ?? null
        if (responseModel !== cfg.expectModel) {
          stopTag(st, 'model', `model: 期望 ${cfg.expectModel}，收到 ${responseModel}`)
          return
        }
        const content = choice?.message?.content
        const rawText = typeof content === 'string' ? content : content == null ? '' : String(content)
        const finishReason = choice?.finish_reason ?? null
        const rec = makeRecord(t, hashes, startedAt, attemptsMade, judge(t, rawText, finishReason), {
          rawText,
          reasoningText: typeof choice?.message?.reasoning_content === 'string' ? choice.message.reasoning_content : null,
          finishReason,
          reasoningTokens: reasoningOf(usage),
          usage,
          responseModel,
          requestId: data.id ?? null,
          costYuan: actual + timeoutCost
        })
        writeTrial(st, rec)
        return
      }
      settleReserve(worst, 0)
      lastErr = '200 无 choices[0]'
      lastReceipt = receiptFrom(data)
    } else {
      const obj = tryJson(r.text)
      if (r.status === 400 && /data_?inspection_?failed/i.test(r.text)) {
        settleReserve(worst, 0)
        const receipt = receiptFrom(obj)
        const rec = makeRecord(t, hashes, startedAt, attemptsMade, { status: 'invalid' }, {
          rawText: null,
          finishReason: null,
          reasoningTokens: reasoningOf(receipt.usage),
          usage: receipt.usage,
          responseModel: receipt.responseModel,
          requestId: receipt.requestId,
          costYuan: timeoutCost,
          error: '内容审核拦下'
        })
        writeTrial(st, rec)
        return
      }
      if (r.status >= 400 && r.status < 500 && r.status !== 429) {
        settleReserve(worst, 0)
        const code = extractCode(obj)
        stopTag(st, 'http', `HTTP ${r.status}${code ? ' ' + code : ''}`)
        return
      }
      settleReserve(worst, 0)
      lastErr = `HTTP ${r.status}`
      lastReceipt = receiptFrom(obj)
    }

    if (st.stop || budgetStopped) {
      writeProviderError(st, t, hashes, startedAt, attemptsMade, timeoutCost, lastErr, lastReceipt)
      return
    }
    if (n < CONFIG.run.attempts) {
      const delay = process.env.R21_FAST_RETRY === '1' ? 1 : (CONFIG.run.backoffMs[n - 1] ?? 0)
      await waitOrStop(delay, st)
    }
  }

  writeProviderError(st, t, hashes, startedAt, attemptsMade, timeoutCost, lastErr, lastReceipt)
}

async function worker(st) {
  while (true) {
    if (st.stop || budgetStopped) return
    if (st.next >= st.queue.length) return
    const t = st.queue[st.next++]
    await runTrial(t, st)
  }
}

async function runTag(st) {
  await Promise.all(Array.from({ length: CONFIG.run.concurrency }, () => worker(st)))
  if (!st.stop) {
    appendLine(st.file, {
      type: 'footer',
      finishedAt: new Date().toISOString(),
      completed: st.totalCount,
      spentYuan: st.tagSpent
    })
  }
  st.done = true
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args) {
    usage()
    return 2
  }

  let rawKey
  try {
    rawKey = fs.readFileSync(args.keyFile, 'utf8')
  } catch (e) {
    fail('拒绝：读不到密钥文件：' + e.message)
    return 3
  }
  const candidate = rawKey.trim()
  if (!candidate || /\s/.test(candidate)) {
    fail('拒绝：密钥为空或含空白字符')
    return 3
  }
  secret = candidate
  baseUrl = args.base

  const currentHash = codeHash()
  let selected = []
  let groups = null

  if (args.stage === 'probe') {
    selected = [...TAGS]
  } else if (args.stage === 'manip') {
    let report
    try {
      report = readJson(`${args.out}/report-probe.json`)
    } catch (e) {
      fail('拒绝：读不到 report-probe.json：' + e.message)
      return 3
    }
    if (!knownHash(report?.codeHash)) {
      fail('拒绝：report-probe.json 的 codeHash 不一致')
      return 3
    }
    const pass = report?.pass && typeof report.pass === 'object' ? report.pass : {}
    selected = TAGS.filter((tag) => pass[tag] === true)
  } else {
    let groupsDoc
    let probeReport
    try {
      groupsDoc = readJson(`${args.out}/groups.json`)
    } catch (e) {
      fail('拒绝：读不到 groups.json：' + e.message)
      return 3
    }
    if (groupsDoc?.pass !== true) {
      fail('拒绝：groups.json 的 pass 不是 true')
      return 3
    }
    if (groupsDoc?.codeHash !== currentHash) {
      fail('拒绝：groups.json 的 codeHash 不一致')
      return 3
    }
    if (!groupsDoc.groups || typeof groupsDoc.groups !== 'object' || Array.isArray(groupsDoc.groups)) {
      fail('拒绝：groups.json 缺 groups')
      return 3
    }
    try {
      probeReport = readJson(`${args.out}/report-probe.json`)
    } catch (e) {
      fail('拒绝：读不到 report-probe.json：' + e.message)
      return 3
    }
    if (!knownHash(probeReport?.codeHash)) {
      fail('拒绝：report-probe.json 的 codeHash 不一致')
      return 3
    }
    groups = groupsDoc.groups
  }

  const mat = loadMaterials()
  let plans
  if (args.stage === 'probe') {
    plans = planProbe(mat)
  } else if (args.stage === 'manip') {
    plans = planManip(mat)
  } else {
    try {
      plans = planMain(mat, groups)
    } catch (e) {
      fail('拒绝：groups 无效：' + e.message)
      return 3
    }
    selected = Object.keys(plans)
  }

  fs.mkdirSync(args.out, { recursive: true })
  lockPath = `${args.out}/run.lock`
  try {
    fs.writeFileSync(lockPath, '', { flag: 'wx' })
    lockMine = true
  } catch (e) {
    if (e.code === 'EEXIST') {
      fail('拒绝：run.lock 已存在')
      return 3
    }
    throw e
  }

  const files = codeFiles()
  const items = []
  let refusal = null

  for (const tag of selected) {
    const plan = plans[tag] ?? []
    const planned = plan.length
    const file = resultFile(args.out, tag, args.stage)
    const exists = fs.existsSync(file)
    const rows = exists ? readJsonl(file) : []

    if (exists) {
      const head = rows[0]
      if (!head || head.type !== 'header' || head.codeHash !== currentHash || head.planned !== planned) {
        refusal = `拒绝：${file} 的 codeHash 或 planned 不一致`
        break
      }
      if (rows.some((r) => r?.type === 'footer')) {
        items.push({ tag, action: 'done' })
        continue
      }
      const stoppedRow = rows.find((r) => r?.type === 'stopped')
      if (stoppedRow) {
        items.push({ tag, action: 'stopped', stoppedRow })
        continue
      }
      let totalCount = 0
      let okCount = 0
      let providerCount = 0
      let tagSpent = 0
      const ids = new Set()
      for (const r of rows) {
        if (r?.type !== 'trial') continue
        totalCount++
        if (r.status === 'ok') okCount++
        if (r.status === 'provider-error') providerCount++
        if (typeof r.costYuan === 'number') tagSpent += r.costYuan
        if (typeof r.trialId === 'string') ids.add(r.trialId)
      }
      items.push({
        tag, action: 'run', resume: true, file, planned,
        queue: plan.filter((t) => !ids.has(trialId(t))),
        totalCount, okCount, providerCount, tagSpent
      })
    } else {
      items.push({ tag, action: 'run', resume: false, file, planned, queue: plan.slice() })
    }
  }

  if (refusal) {
    fail(refusal)
    return 3
  }

  spent = spentTotal(args.out)
  reserved = 0
  inflight = 0
  budgetStopped = false
  budgetWaiters = new Set()
  states = []

  const now = new Date().toISOString()
  for (const item of items) {
    if (item.action !== 'run') continue
    fs.mkdirSync(path.dirname(item.file), { recursive: true })
    if (item.resume) {
      appendLine(item.file, { type: 'resume', at: now })
    } else {
      appendLine(item.file, {
        type: 'header',
        round: CONFIG.round,
        stage: args.stage,
        model: item.tag,
        planned: item.planned,
        codeHash: currentHash,
        files,
        startedAt: now
      })
    }
    const totalCount = item.resume ? item.totalCount : 0
    const st = {
      tag: item.tag,
      stage: args.stage,
      file: item.file,
      planned: item.planned,
      queue: item.queue,
      next: 0,
      stop: null,
      done: false,
      waiters: new Set(),
      totalCount,
      okCount: item.resume ? item.okCount : 0,
      badCount: item.resume ? totalCount - item.okCount : 0,
      providerCount: item.resume ? item.providerCount : 0,
      tagSpent: item.resume ? item.tagSpent : 0,
      lastProgress: Math.floor(totalCount / 100) * 100
    }
    item.state = st
    states.push(st)
  }

  await Promise.all(states.map(runTag))

  let stoppedAny = items.some((item) => item.action === 'stopped')
  for (const item of items) {
    if (item.action === 'run') {
      const st = item.state
      if (st.stop) {
        stoppedAny = true
        say(`[${item.tag}] 停止 ${st.stop.code}: ${st.stop.reason}`)
      } else {
        say(`[${item.tag}] 完成 ${st.totalCount}/${st.planned} 花费 ¥${st.tagSpent.toFixed(4)}`)
      }
    } else if (item.action === 'done') {
      say(`[${item.tag}] 已完成（跳过）`)
    } else {
      stoppedAny = true
      const s = item.stoppedRow ?? {}
      say(`[${item.tag}] 已停止（跳过） ${s.code ?? ''} ${s.reason ?? ''}`)
    }
  }
  return stoppedAny ? 1 : 0
}

process.on('exit', () => {
  if (!finished) {
    console.error('没跑完就退出了，不能当成跑完；同一条命令可以续跑')
    process.exitCode = 1
  }
  if (lockMine && lockPath) {
    try { fs.unlinkSync(lockPath) } catch {}
  }
})

main().then((code) => {
  finished = true
  process.exitCode = code
}).catch((e) => {
  finished = true
  fail(e?.stack ?? String(e))
  process.exitCode = 1
})
