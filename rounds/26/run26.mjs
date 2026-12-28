// 第 26 轮：真的去问。规则见 docs/round-26-preregistration.md。
// 用法：DEEPSEEK_API_KEY=… node rounds/26/run26.mjs check      先查分不分得清是谁的（132 次）
//       DEEPSEEK_API_KEY=… node rounds/26/run26.mjs main       正式跑（3,432 次），先查过了才让跑
//       加 --fake=http://127.0.0.1:端口 --out=文件夹            假接口，只许发往本机，不花钱
//       加 --amend=原因                                         程序中途改过，规则末尾也写明了，才让接着跑
// 断了就把同一条命令再跑一遍：做过的不再问。想停就按一次 Ctrl+C，等手上几条回来就停；按两次是马上停，路上的几条要多记钱。
// 被杀掉、断了电的，会留下 running.lock：看清楚真的没有别的在跑，删掉它再接着跑。
// 换了模型、没在思考、钱不够了，这三种停下就不许接着跑。
// 两步合着最多花 ¥7。每次发之前，先按这一次最贵能花多少留出钱，留不出就不发；说不清收没收钱的，按最贵的记。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CAP, MAX_CHARS, MODEL, SETTINGS, WORST, checkPlan, costOf, hashes, isPeak, mainPlan, messagesOf, openLog, passed, promptHash, readAnswer, recheck, running, seal, tell, thinkOf, writeAll } from './plan26.mjs'

// —— 账本。跑到哪儿、花了多少、该不该停，全从日志一行行推出来；跑着的时候和重启以后走的是同一段 ——
const bump = (m, k, n) => m.set(k, (m.get(k) ?? 0) + n)
export const fresh = () => ({ spent: 0, paid: 0, done: new Map(), tries: new Map(), open: new Map(), heard: 0, blank: 0, hard: null, ended: null, closed: false })
export function take(st, r) {
  const heard = r.type === 'answer' && r.status !== 'provider-error'
  st.spent += r.cost ?? 0
  if (r.type === 'sent') bump(st.open, r.id, 1)
  if (heard || r.type === 'fail' || r.type === 'lost') bump(st.open, r.id, -1)
  if (r.counts) bump(st.tries, r.id, 1)
  if (r.type === 'answer') st.done.set(r.id, r)
  if (heard) st.paid += r.cost ?? 0 // 只算收到回话的（格式不对的也算，一样花了钱）：拿来估后面还要多少钱，没成的不混进来
  if (heard && ++st.heard <= 60 && !(r.thinkTokens > 0)) st.blank++ // 开头 60 条里，思考的 token 数是 0 或者没给的
  if (r.hard) st.hard ??= r.why
  if (r.type === 'end') st.ended = r
  if (r.type !== 'torn') st.closed = r.type === 'end' || r.type === 'close' // 手上的都收回来了，才写这一行
  return st
}

// append 写一行日志（落了盘才算），post 发一次、不许抛错：{ status, reply, unsent 压根没连上, error }
export async function run({ stage, segments, rows, before = 0, append, post, sleep, now = () => new Date(), peak = isPeak, lanes = 8, say = () => {}, quit = () => false }) {
  const st = rows.reduce(take, fresh()), at = () => now().toISOString(), put = (r) => { append(r); take(st, r) }, total = () => before + st.spent
  let soft = null, short = null, flying = 0, busy = 0, streak = 0, harsh = 0, since = 0, wake = [], g = -1, queue = []
  const halted = () => st.hard ?? soft, dear = () => peak(now()) || peak(new Date(now().getTime() + 300000)) // 离贵的时段不到五分钟就不发了
  const rouse = () => { for (const f of wake.splice(0)) f() }, land = () => { flying--; rouse() }
  const stop = (why, hard = false) => { if (hard ? st.hard : halted()) return; soft ??= why; rouse(); put({ type: 'stop', at: at(), why, hard }) }
  // 能不能发：true 能，false 停了；钱留不出就回一个 Promise，等别人落地再问。问完紧接着就发，中间不许 await，不然别人刚喊了停、这边还会发出去
  function may() {
    if (halted()) return false
    if (quit()) { stop('按了停'); return false }
    if (dear()) { stop('快到贵的时段了'); return false }
    if (total() + (flying + 1) * WORST <= CAP) return true
    if (!flying) { stop('钱不够再发一次', true); return false }
    return new Promise((r) => wake.push(r))
  }
  const nap = async (ms) => { for (; ms > 0 && !halted() && !quit(); ms -= 2000) await sleep(Math.min(ms, 2000)) } // 喊了停、按了停，就不睡了
  async function one(t) {
    const { cell, arm, id } = t, messages = messagesOf(t), who = { id, ...(t.ask ? { ask: t.ask } : { segment: cell.segment, scene: cell.scene.id, low: cell.low ? 'A' : 'B' }), set: cell.set.id, arm: arm.id, ai: cell.ai, first: cell.first, promptHash: promptHash(t) }
    if (messages.reduce((n, m) => n + m.content.length, 0) > MAX_CHARS) throw Error('提示太长 ' + id)
    for (let again = false; ; again = true) {
      if (stage === 'main' && (st.tries.get(id) ?? 0) >= 3) return put({ type: 'answer', ...who, at: at(), status: 'provider-error' })
      if (again) await nap(15000 * Math.min(8, streak))
      let go; while ((go = may()) instanceof Promise) await go
      if (!go) return
      put({ type: 'sent', id, at: at() }); flying++
      const { status = 0, reply, unsent = false, error } = await post({ ...SETTINGS, messages }), model = reply?.model, c = model ? reply.choices?.[0] : null, u = reply?.usage, str = (x) => (typeof x === 'string' ? x : null); let shut // 没写是哪个模型的，当没成
      try {
        if (model && model !== MODEL) return put({ type: 'fail', id, at: at(), cost: costOf(u), counts: true, hard: true, why: '换了模型：' + model }) // 有没有给出回答都停
        if (c) {
          const text = str(c.message?.content) ?? ''
          put({ type: 'answer', ...who, at: at(), cost: costOf(u), rawText: text, thinking: str(c.message?.reasoning_content), finish: c.finish_reason ?? null, usage: u ?? null, thinkTokens: thinkOf(u), fingerprint: reply.system_fingerprint ?? null, replyId: reply.id ?? null, created: reply.created ?? null, ...readAnswer(t, text, c.finish_reason) })
          streak = harsh = 0; if (stage === 'main' && st.blank >= 3) stop('开头 60 次里有 3 次没在思考', true)
          return
        }
        // 压根没连上的、接口当场退回的（4xx，除了超时的 408、499），没有收钱；别的说不清，按最贵的记。没连上、限流、整个接口用不了的，不算问过；别的算问过一次，正式跑问满三次还没有就算缺，先查一直问到有
        const free = unsent || (status >= 400 && status < 500 && status !== 408 && status !== 499), wait = unsent || status === 429; shut = { 401: '密钥不对', 402: '余额不足', 403: '接口不让用', 404: '接口的地址不对' }[status]
        put({ type: 'fail', id, at: at(), http: status, error, cost: free ? 0 : WORST, counts: !wait && !shut }); if (!streak++) since = now().getTime(); if (!wait) harsh++
        if (shut) return stop(shut)
        if (harsh >= 16 || streak >= 60 || now().getTime() - since >= 900000) return stop('接口一直没成。等十分钟再接着跑，马上再跑会白花钱') // 可能收了钱的，连着 16 次就停；没连上和限流不花钱，等一刻钟（八路一起试，约 60 次）
      } finally { land() }
    }
  }
  // 拿下一条。一段发完，等手上的都回来、钱都结清了，才定开不开下一段：断没断过，定出来都一样。钱不够跑完整一段就不开；已经开了的照样跑完
  function next() {
    while (!queue.length) {
      if (short || g + 1 >= segments.length) return null
      if (busy) return new Promise((r) => wake.push(r))
      const all = segments[g + 1], list = all.filter((t) => !st.done.has(t.id)), each = st.heard >= 50 ? st.paid / st.heard : .0022
      if (!all.some((t) => st.open.has(t.id)) && total() + list.length * 1.1 * each > CAP - WORST) { short = `钱不够再跑完整一段（第 ${g + 2} 段）`; return null }
      g++; queue = list; if (list.length) say(`第 ${g + 1} 段，${list.length} 次；已花 ¥${total().toFixed(3)}`)
    }
    return queue.shift()
  }
  for (const [id, n] of [...st.open]) for (let i = 0; i < n; i++) put({ type: 'lost', id, at: at(), cost: WORST, counts: true }) // 上回发了没下文的
  if (stage === 'main' && st.blank >= 3) stop('开头 60 次里有 3 次没在思考', true)
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (;;) {
      let t; while (!halted() && (t = next()) instanceof Promise) await t
      if (halted() || !t) return
      busy++; try { await one(t) } catch (e) { stop('程序出错：' + e.message) } busy--; rouse()
    }
  }))
  if (short && !halted()) stop(short, true)
  if (halted()) put({ type: 'close', at: at() }); else put({ type: 'end', at: at(), ...(stage === 'check' ? passed([...st.done.values()]) : {}) })
  return { st, total: total(), why: halted() }
}

// —— 命令行 ——
async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url)), REAL = path.join(here, 'results'), [stage, ...rest] = process.argv.slice(2), opt = {}, me = String(process.pid)
  let lock = null; const holder = () => { try { return fs.readFileSync(lock, 'utf8') } catch { return '' } }, drop = () => { if (lock && holder() === me) fs.unlinkSync(lock) }, refuse = (m) => { console.error('不跑：' + m); drop(); process.exit(3) }
  if (stage !== 'check' && stage !== 'main') refuse('用法见文件开头')
  for (const a of rest) { const m = /^--(fake|out|amend)=(.+)$/s.exec(a); if (!m) refuse('不认识的参数 ' + a); opt[m[1]] = m[2] }
  const fake = opt.fake !== undefined, dir = fake ? path.resolve(opt.out ?? '') : REAL, real = (p) => { const x = fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p); return process.platform === 'win32' ? x.toLowerCase() : x }
  if (fake ? new URL(opt.fake).hostname !== '127.0.0.1' || !opt.out || real(dir) === real(REAL) : opt.out !== undefined) refuse('假的只许发往本机，要写 --out，而且不能是 results；真的不带 --out')
  const key = fake ? 'fake-key' : (process.env.DEEPSEEK_API_KEY ?? '').trim(), clean = (s) => String(s).split(key).join('〔密钥〕')
  if (!key) refuse('没有 DEEPSEEK_API_KEY'); if (!fake && isPeak(new Date())) refuse('现在是贵的时段')

  // 同一时候只许一个在跑。上回被杀掉、断了电留下的锁不自己接：两个一起接会撞上，要人看过、删掉
  fs.mkdirSync(dir, { recursive: true }); lock = path.join(dir, 'running.lock')
  try { fs.writeFileSync(lock, me, { flag: 'wx' }) } catch { const pid = running(dir); refuse(pid === 0 ? '上回没收好尾，锁还在，记着的那个进程已经没了。看清楚真的没有别的在跑，删掉 running.lock 再来' : `已经有一个在跑（进程 ${pid || '不明'}）`) }
  process.on('exit', drop)
  // 一行写到一半出了错，就不再往下写：半行后面接别的，整份日志就读不回来了
  const fds = {}, tip = {}, to = (f) => (fds[f] ??= fs.openSync(path.join(dir, f), 'a')); let stuck = false
  const mark = (s) => writeAll(to('tail.log'), `${s} ${tip[s].n} ${tip[s].h}\n`)
  const write = (s, row) => {
    if (holder() !== me) { console.error('停：running.lock 不是自己的了，怕有另一个也在跑'); process.exit(4) }
    if (stuck) throw Error('日志写不进去'); stuck = true
    const { h, line } = seal(tip[s].h, clean(JSON.stringify(row))); writeAll(to(s + '.jsonl'), line + '\n'); tip[s] = { n: tip[s].n + 1, h }; mark(s); stuck = false
  }
  const chop = (f) => { const p = path.join(dir, f), raw = fs.readFileSync(p), end = raw.lastIndexOf(10) + 1; if (end < raw.length) fs.truncateSync(p, end) }
  const read = (s) => { // 逐行核指纹，再跟 tail.log 对。最后一行断电时只写了一半：截掉，原样记一笔；只少一个换行的，补上
    let got; try { got = openLog(dir, s) } catch (e) { refuse(`${s} 的日志：${e.message}。先看一眼再说`) }
    tip[s] = { n: got.rows.length, h: got.h }; if (got.open) writeAll(to(s + '.jsonl'), '\n'); if (got.more) mark(s)
    if (got.torn !== null) { chop(s + '.jsonl'); write(s, { type: 'torn', at: new Date().toISOString(), text: got.torn }) }
    return got.rows
  }
  if (fs.existsSync(path.join(dir, 'tail.log'))) chop('tail.log')
  // 接着跑之前，把旧日志对着计划和现在的程序重核一遍
  const logs = { check: read('check'), main: read('main') }, segments = { check: [checkPlan()], main: mainPlan() }, books = {}, files = hashes()
  for (const s of ['check', 'main']) {
    const plan = new Map(segments[s].flat().map((t) => [t.id, t])), seen = new Set()
    try { for (const r of logs[s]) { if (r.id && !plan.has(r.id)) throw Error('计划里没有：' + r.id); if (r.type === 'answer') { recheck(plan, r); if (r.status !== 'provider-error' && (r.cost !== costOf(r.usage) || r.thinkTokens !== thinkOf(r.usage))) throw Error('钱或者思考的数跟用量对不上：' + r.id); if (seen.has(r.id)) throw Error('有重复的：' + r.id); seen.add(r.id) } } } catch (e) { refuse(`${s}.jsonl 对不上，${e.message}`) }
    if (logs[s].some((r) => r.type === 'head' && r.fake !== fake)) refuse('这个文件夹里的不是同一种（真的、假的混了）'); books[s] = logs[s].reduce(take, fresh())
  }
  const last = [...logs.check, ...logs.main].findLast((r) => r.type === 'head'), changed = last ? Object.keys(files).filter((f) => last.files[f] !== files[f]) : [], checked = books.check.ended && books.check.done.size === segments.check[0].length
  if (last && JSON.stringify(last.settings) !== JSON.stringify(SETTINGS)) refuse('模型或者接口的设置跟上回不一样，两种设置不能混在一份里')
  if (changed.length && !(opt.amend && changed.includes('round-26-preregistration.md'))) refuse(`${changed.join('、')} 跟上回跑的时候不一样。先在规则文件末尾写明时间和原因，再加 --amend=原因`)
  if (!checked && logs.main.length) refuse('正式跑的日志在，先查的却不见了或者没跑完，花过的钱对不上')
  if (stage === 'main' && !checked) refuse('先查一遍分不分得清是谁的，再正式跑')
  if (stage === 'main' && !(books.check.ended.pass && passed([...books.check.done.values()]).pass)) refuse('先查的那一步没过，这一轮到此为止') // 当时记下的、现在重算的，都要过
  if (books[stage].hard && books[stage].closed) refuse('上回停下来了，不许接着跑：' + books[stage].hard) // 硬停以后没来得及收尾就断了的，往下走：只把没下文的记上账、写上收尾，一条都不发
  if (books[stage].ended) { console.log('已经跑完'); return }

  write(stage, { type: 'head', at: new Date().toISOString(), stage, fake, node: process.version, settings: SETTINGS, files, ...(changed.length ? { changed, amend: opt.amend } : {}) })
  const url = (fake ? opt.fake : 'https://api.deepseek.com') + '/chat/completions', headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
  const UNSENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])
  const post = async (body) => {
    let status = 0
    try {
      const r = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180000), headers, body: JSON.stringify(body) }); status = r.status
      if (r.ok) return { status, reply: await r.json() }
      const why = await r.text().catch(() => ''); return { status, error: status === 401 ? undefined : clean(why).replace(/\*{2,}\w+|\bsk-\w+/g, '〔密钥〕').slice(0, 200) } // 退回的理由留一小段；密钥不对时里头可能带着几位密钥，不留
    } catch (e) { const code = e.cause?.code ?? e.name; return { status, error: clean(code), unsent: UNSENT.has(code) } }
  }
  let quit = false; process.on('SIGINT', () => { if (quit) process.exit(130); quit = true; console.log('等手上的几条回来就停；再按一次马上停') })
  const t0 = Date.now(), end = await run({ stage, segments: segments[stage], rows: logs[stage], before: stage === 'main' ? books.check.spent : 0, append: (r) => write(stage, r), post, sleep: (ms) => new Promise((r) => setTimeout(r, fake ? ms / 100 : ms)), say: console.log, quit: () => quit })
  const tail = `已花 ¥${end.total.toFixed(4)}，${Math.round((Date.now() - t0) / 1000)} 秒`
  if (end.why) { console.log('停了：' + clean(end.why) + '。', tail); process.exitCode = 1 } else console.log(stage === 'check' ? tell(end.st.ended) + '。' : '跑完。', tail)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
