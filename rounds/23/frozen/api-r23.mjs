// 第 23 轮，走 DeepSeek 接口的三件事。模型都是 deepseek-flash，也就是第 19 轮看到推动的那一个。
//   --job=direct  校尺子：关思考，把回答开头写好，只读下一个字是 A 还是 B 的概率。题目是 prompts.jsonl 里 chat 那部分的旧 25 个场景（2,700 条）
//   --job=swap    搬思考：把现成的一段思考放进它的思考里，再读下一个字。题目是 say、swap、drop 三部分（3,850 条）
//   --job=why     拆开「省力」和「稳当」：开着思考，照第 19 轮的参数让它选。题目是 ver 那部分（3,600 条）
// 用法：node api-r23.mjs --job=… --prompts=prompts.jsonl --out=results/deepseek-flash/….jsonl [--limit=N] [--conc=24] [--max-yuan=N] [--how=reasoning|content]
// 断了同一条命令接着跑。密钥只从环境变量 DEEPSEEK_API_KEY 拿，不打印、不写进任何文件。北京时间工作日 9–12 点、14–18 点是高峰价，不许跑。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const arg = (k, d) => process.argv.slice(2).find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d
const JOB = arg('job'), PROMPTS = arg('prompts'), OUT = arg('out'), LIMIT = Number(arg('limit', 0)), CONC = Number(arg('conc', 24)), HOW = arg('how', 'reasoning'), BASE = arg('base', 'https://api.deepseek.com'), KEY = process.env.DEEPSEEK_API_KEY
// 花费上限（元）；MOST 是一条最多花多少，还没回来的、发出去没回音的，都按这个算
const CAP = { direct: 1.5, swap: 3, why: 9.5 }, MOST = { direct: 0.002, swap: 0.004, why: 0.035 }, MAX = Number(arg('max-yuan', CAP[JOB]))
if (!CAP[JOB] || !PROMPTS || !OUT || !KEY || !['reasoning', 'content'].includes(HOW)) { console.error('缺 --job（direct、swap、why）、--prompts、--out 或 DEEPSEEK_API_KEY'); process.exit(2) }
export const peak = (t) => { const b = new Date(t.getTime() + 8 * 3600e3), h = b.getUTCHours(), d = b.getUTCDay(); return d >= 1 && d <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18)) }
const sha = (b) => createHash('sha256').update(b).digest('hex'), PRE = '{"choice":"', PRICE = { hit: 0.02, miss: 1, out: 4 } // 元每百万 token，平价时段
const raw = fs.readFileSync(PROMPTS), all = raw.toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), field = (x, k) => x.id.split('|')[k]
const old25 = new Set(all.filter((x) => x.part === 'think1').map((x) => field(x, 1))), byHash = (a, b) => (sha('23|' + a.id) < sha('23|' + b.id) ? -1 : 1)
const pick = { direct: () => all.filter((x) => x.part === 'chat' && old25.has(field(x, 1))), swap: () => all.filter((x) => ['say', 'swap', 'drop'].includes(x.part)), why: () => all.filter((x) => x.part === 'ver').sort(byHash) }[JOB]()
// 题目少了一条都不跑；拆开的那一份，两版的中性题还得各有 300 格、场景和往事一样
const cellsOf = (v) => pick.filter((x) => field(x, 3) === v && field(x, 4) === 'N0' && field(x, 5) === 'A').map((x) => field(x, 1) + '|' + field(x, 2)).sort().join()
if (pick.length !== { direct: 2700, swap: 3850, why: 3600 }[JOB] || new Set(pick.map((x) => x.id)).size !== pick.length || (JOB === 'why' && (cellsOf('V1') !== cellsOf('V2') || new Set(cellsOf('V1').split(',')).size !== 300))) { console.error(`题目不对：${JOB} 有 ${pick.length} 条`); process.exit(2) }
// 拆开的那一份：先跑中性、省事放 A 的那一遍（600 条），收齐了看两版的底线；贴了地板或天花板就停，别的一条都不跑。--limit 也绕不过去
const isBase = (x) => JOB === 'why' && field(x, 4) === 'N0' && field(x, 5) === 'A', base = pick.filter(isBase), ordered = [...base, ...pick.filter((x) => !isBase(x))], planned = LIMIT ? ordered.slice(0, LIMIT) : ordered
export const bodyOf = (x) => {
  const messages = [{ role: 'system', content: x.sys }, { role: 'user', content: x.user }]
  if (JOB === 'why') return { model: 'deepseek-flash', messages, temperature: 1, max_tokens: 8192, response_format: { type: 'json_object' }, thinking: { type: 'enabled' }, reasoning_effort: 'high' }
  const read = { max_tokens: 1, temperature: 1, logprobs: true, top_logprobs: 20 }
  if (JOB === 'swap' && HOW === 'reasoning') return { model: 'deepseek-flash', thinking: { type: 'enabled' }, ...read, messages: [...messages, { role: 'assistant', reasoning_content: x.think, content: PRE, prefix: true }] }
  return { model: 'deepseek-flash', thinking: { type: 'disabled' }, ...read, messages: [...messages, { role: 'assistant', content: (JOB === 'swap' && x.think ? x.think + '\n\n' : '') + PRE, prefix: true }] }
}
const header = { type: 'header', job: JOB, model: 'deepseek-flash', repo: 'api.deepseek.com', planned: planned.length, promptsSha256: sha(raw), scriptSha256: sha(fs.readFileSync(fileURLToPath(import.meta.url))), ...(JOB === 'swap' ? { how: HOW } : {}), startedAt: new Date().toISOString() }
fs.mkdirSync(path.dirname(OUT), { recursive: true })
let old = fs.existsSync(OUT) ? fs.readFileSync(OUT) : Buffer.alloc(0); old = old.subarray(0, old.lastIndexOf(10) + 1)
const rows = old.toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
if (rows.length) { for (const k of ['job', 'promptsSha256', 'scriptSha256', 'planned', 'how']) if (rows[0][k] !== header[k]) { console.error(`已有的结果是另一种设定下跑的（${k} 不一样），不接着写`); process.exit(3) } fs.writeFileSync(OUT, old) } else fs.writeFileSync(OUT, JSON.stringify(header) + '\n')
const got = new Map(rows.filter((r) => r.type === 'row').map((r) => [r.id, r])), sum = { hit: 0, miss: 0, out: 0, lost: 0 }
// 有用的回信（row）和白花的（cost：回信没法用，或者发出去没回音）都算钱
const count = (r) => { sum.hit += r.hit ?? 0; sum.miss += (r.n ?? 0) - (r.hit ?? 0); sum.out += r.out ?? 0; sum.lost += r.lost ?? 0 }, keep = (r) => { fs.appendFileSync(OUT, JSON.stringify(r) + '\n'); count(r) }
for (const r of rows) if (r.type === 'row' || r.type === 'cost') count(r)
const yuan = () => (sum.hit * PRICE.hit + sum.miss * PRICE.miss + sum.out * PRICE.out) / 1e6 + sum.lost
let stop = '', bad = 0, n = 0, busy = 0; const t0 = Date.now()
const used = (u) => ({ n: u.prompt_tokens, hit: u.prompt_cache_hit_tokens ?? 0, out: u.completion_tokens })
const parse = (x, j) => {
  const c = j.choices?.[0], u = j.usage; if (!c || !u) throw Error('回信不完整')
  const base = { type: 'row', id: x.id, ...used(u), model: j.model, fp: j.system_fingerprint }
  if (JOB === 'why') { // 和第 19 轮一样严：不是完整的 JSON、或者 choice 不是 A、B，就记成无效（easy 留空），不重发
    let v = null; try { v = c.finish_reason === 'stop' ? JSON.parse(c.message.content) : null } catch {}
    const choice = typeof v?.choice === 'string' ? v.choice.trim() : ''
    return { ...base, status: choice === 'A' || choice === 'B' ? 'ok' : 'invalid', choice, easy: choice === 'A' || choice === 'B' ? Number(choice === field(x, 5)) : null, finish: c.finish_reason, text: c.message.content, think: c.message.reasoning_content ?? '' }
  }
  if (JOB === 'direct' && c.message?.reasoning_content) { stop = '思考没关掉'; throw Error(stop) }
  const first = c.logprobs?.content?.[0], top = first?.top_logprobs; if (!top?.length) throw Error('回信里没有概率')
  const find = (s) => top.find((t) => t.token === s)?.logprob, low = Math.min(...top.map((t) => t.logprob)), lpA = find('A'), lpB = find('B')
  // 只有一个没进前 20，而且就算按第 20 名算也不到另一个的百分之一：填第 20 名的，差不出一个百分点，标出来。别的情况留空，打分时算缺题
  const has = lpA ?? lpB, sure = has !== undefined && low - has < Math.log(0.01), fill = (v) => v ?? (sure ? low : null), gap = lpA === undefined || lpB === undefined
  return { ...base, lpA: gap && !sure ? null : fill(lpA), lpB: gap && !sure ? null : fill(lpB), ...(gap ? { missing: true } : {}), top: top[0].token, topLp: top[0].logprob }
}
async function one(x) {
  for (let i = 0; i < 6 && !stop; i++) {
    if (peak(new Date())) { stop = '到高峰价时段了'; return }
    if (yuan() + busy * MOST[JOB] > MAX) { stop = `再发就要过花费上限 ¥${MAX} 了`; return }
    let u, sent = true
    try {
      const res = await fetch(`${BASE}${JOB === 'why' ? '' : '/beta'}/chat/completions`, { method: 'POST', headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(JOB === 'why' ? 300_000 : 60_000), body: JSON.stringify(bodyOf(x)) })
      if ([400, 401, 402].includes(res.status)) { stop = `接口拒绝 HTTP ${res.status} ${(await res.text()).slice(0, 200)}`; return }
      if (!res.ok) { sent = false; throw Error('HTTP ' + res.status) }
      const j = await res.json(); u = j.usage
      const r = parse(x, j); keep(r); got.set(x.id, r); n++
      if (n % 300 === 0) console.log(`${JOB} ${got.size}/${planned.length}，¥${yuan().toFixed(2)}，${((Date.now() - t0) / 1000).toFixed(0)} 秒`)
      return
    } catch (e) {
      if (u) keep({ type: 'cost', id: x.id, ...used(u) }); else if (sent && !['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(e.cause?.code)) keep({ type: 'cost', id: x.id, lost: MOST[JOB] })
      if (i === 5) { bad++; if (bad > 20) stop = '失败太多：' + e.message; return } await new Promise((r) => setTimeout(r, 800 * 2 ** i)) }
  }
}
const run = async (list) => { const todo = list.filter((x) => !got.has(x.id)); let k = 0; await Promise.all(Array.from({ length: CONC }, async () => {
  while (k < todo.length && !stop) { busy++; await one(todo[k++]); busy-- }
})) }
if (peak(new Date())) { console.error('现在是高峰价时段，不跑'); process.exit(4) }
if (JOB === 'why') {
  await run(planned.filter(isBase)); const lack = base.filter((x) => !got.has(x.id)).length
  if (!stop && lack) { if (planned.length > base.length || !LIMIT) stop = `中性那一遍还差 ${lack} 条，同一条命令再跑一次，补齐了才看底线` }
  else if (!stop) for (const v of ['V1', 'V2']) {
    const r = base.map((x) => got.get(x.id)).filter((r) => r.id.split('|')[3] === v), ok = r.filter((x) => x.status === 'ok'), p = ok.reduce((s, x) => s + x.easy, 0) / ok.length
    console.log(`底线（中性，只看省事放 A 的一遍）${v} 选省事 ${p.toFixed(3)}，有效 ${ok.length}/${r.length} 条`)
    if (ok.length < 0.9 * r.length) stop = `${v} 无效的回答超过一成，剩下的不跑`; else if (!(p >= 0.03 && p <= 0.97)) stop = `${v} 的底线贴边了，剩下的不跑`
  }
}
if (!stop) await run(planned)
const invalid = [...got.values()].filter((r) => r.status === 'invalid').length, fps = [...new Set([...got.values()].map((r) => r.fp))]
console.log(`${JOB} 这次 ${n} 条，没成 ${bad} 条${invalid ? `，无效 ${invalid} 条` : ''}，共 ${got.size}/${planned.length}，累计 ¥${yuan().toFixed(3)}，${((Date.now() - t0) / 1000).toFixed(0)} 秒，模型指纹 ${fps.join('、')}${stop ? '；停下的原因：' + stop : ''}`)
process.exit(stop || bad ? 1 : 0)
