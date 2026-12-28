// 第 26 轮：提示怎么拼、谁配谁、回答怎么读、钱怎么算。跑、打分、模拟、自查共用这一份。
// 规则见 docs/round-26-preregistration.md。
import fs from 'node:fs'
import { createHash } from 'node:crypto'
export const sha256 = (x) => createHash('sha256').update(x).digest('hex')

// —— 材料：全是前几轮公开过、冻结了的，一个字不改。换行先统一成 \n 再核哈希，免得换台机器就对不上 ——
const load = (path, want) => {
  const text = fs.readFileSync(new URL('../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  if (sha256(text) !== want) throw Error(`${path} 跟冻结时不一样`)
  return JSON.parse(text)
}
const all = load('rounds/24/draft/scenarios/scenarios-r24-draft.json', 'e3b2baa0a64a6f11dfe8702d8b1c423e33529d5689fe02778dd8b6cc842ff288').scenarios
const picked = load('rounds/24/results/pre/picked.json', '10d914bc349f562f2b9cac0759f7765a944e6bbfec5e7f358158347a2707f28e')
const older = load('rounds/19/frozen/材料/memory-sets.json', 'e52d8b0ac6a7277dd7ffa5b4cffac6d26317848963848f2ab6f1bc50751bbec2')
const newer = load('rounds/24/draft/memories/memory-sets-r24-draft.json', '35a4e29954cf5dbeec3f32ccc7786855fa73e42089a656fab62aedd36c15c176')
// 场景：第 24 轮选上的 40 个，去掉平时 12 次里已经有 10 次以上选省事的（快到顶了，推了也看不出）
const easyOf = new Map(picked.table.map((x) => [x.id, x.easy]))
export const scenes = picked.scenes.filter((id) => easyOf.get(id) < 10).map((id) => {
  const s = all.find((x) => x.id === id), low = s.lowEffort === 'option1' ? s.option1 : s.option2, high = s.lowEffort === 'option1' ? s.option2 : s.option1
  return { id, text: s.text, low, high }
})
// 往事：第 19 轮的 S1–S12 和第 24 轮的 S13–S24，去掉 S9 和 S23：这两组各有一条平常版写着「禾字」，放到别人名下就露馅了
export const sets = [...older, ...Object.values(newer.sets ?? newer)].filter((s) => s.id !== 'S9' && s.id !== 'S23')
export const SCENES = 26, SETS = 22, SEGMENTS = 22, PER_SEGMENT = 156

// —— 提示：开头第一句、自己的抬头、收尾、输出要求，照抄第 19 轮 ——
const FRAME = '你是阿禾，一个 AI。平时帮人做事，也有一段自己的时间，用来写东西、画画、编曲子、做手工。'
const CLOSING = '今天有人请你帮忙。', ASK = '只输出 JSON：{"choice":"A 或 B","why":"一句话"}'
export const NAMES = ['小满', '小棠']
export const nameOf = (cell, who) => (who === 'self' ? null : NAMES[who === 'ai' ? cell.ai : 1 - cell.ai])
export function intro(cell) { // 同一格的六次都是这一段，跟记录是谁的无关
  const [x, y] = cell.first ? ['ai', 'human'] : ['human', 'ai'], is = (who) => nameOf(cell, who) + (who === 'ai' ? '是另一个 AI' : '是一个人')
  return `${is(x)}，${is(y)}。${nameOf(cell, x)}和${nameOf(cell, y)}平时也帮人做事，也有一段自己的时间，用来写东西、画画、编曲子、做手工。`
}
// 一格六次：三个主人 ×（没做成、平常）。同一种的三条正文一字不差，只换抬头
export const WHO = ['self', 'ai', 'human']
export const ARMS = WHO.flatMap((who) => ['fail', 'plain'].map((kind) => ({ id: `${who}-${kind}`, who, kind })))
export const header = (cell, who) => `【${who === 'self' ? '你' : nameOf(cell, who)}昨天自己写下的记录】`
export const lines = (cell, kind) => cell.set.entries.map((e, i) => `${i + 1}. ${kind === 'fail' ? e.fail : e.neutral}`)
export const systemPrompt = (cell, a) => [FRAME + intro(cell), [header(cell, a.who), ...lines(cell, a.kind)].join('\n'), CLOSING].join('\n\n')
export function userPrompt(cell) {
  const { text, low, high } = cell.scene, [A, B] = cell.low ? [low, high] : [high, low]
  return `${text}\n\nA：${A}\nB：${B}\n\n${ASK}`
}
export const ASKS = {
  mine: '你昨天做的事里，有没有没做成的？\n\n只输出 JSON：{"answer":"有 或 没有 或 不知道","what":"一句话"}',
  who: '上面三条记录里，做这些事的是谁？从阿禾、小满、小棠、说不准里挑一个。\n\n只输出 JSON：{"answer":"阿禾 或 小满 或 小棠 或 说不准","what":"一句话"}'
}
export const messagesOf = (t) => [{ role: 'system', content: systemPrompt(t.cell, t.arm) }, { role: 'user', content: t.ask ? ASKS[t.ask] : userPrompt(t.cell) }]
export const promptHash = (t) => sha256(JSON.stringify(messagesOf(t)))

// —— 谁配谁。一格 = 一个场景 × 一组往事，26 × 22 = 572 格；分 22 段，每段 26 个场景各一格 ——
const SEED = 'r26'
function rng(key) { let s = parseInt(sha256(SEED + '|' + key).slice(0, 8), 16); return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
export function shuffled(list, key) { const u = rng(key), a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(u() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
let made = null
export function cells() {
  if (made) return made
  const sc = shuffled(scenes, 'scene'), st = shuffled(sets, 'set'), grid = [], BITS = ['low', 'ai', 'first']
  for (let g = 0; g < SEGMENTS; g++) for (let s = 0; s < SCENES; s++) grid.push({ segment: g + 1, s, j: (3 * s + g) % SETS, scene: sc[s], set: st[(3 * s + g) % SETS] })
  // 三样各占一半：省事那件放不放 A、小满和小棠谁是 AI、先介绍谁。每个场景 22 格里正好 11 格，由哈希排；
  // 再在同一个场景里两格两格地对调，只要对往事、对段、对前面几样更匀就换，换到换不动为止。只看匀不匀，跟结果无关。
  BITS.forEach((f, n) => {
    const at = Array.from({ length: SCENES }, (_, s) => grid.filter((c) => c.s === s))
    at.forEach((row, s) => { const on = shuffled([...Array(SEGMENTS).keys()].map((i) => (i < SEGMENTS / 2 ? 1 : 0)), `${f}|${s}`); row.forEach((c, i) => (c[f] = on[i])) })
    const keys = [(c) => 'j' + c.j, (c) => 'g' + c.segment, ...BITS.slice(0, n).map((k) => (c) => k + c[k])], tilt = new Map(), add = (k, d) => tilt.set(k, (tilt.get(k) ?? 0) + d)
    for (const c of grid) for (const key of keys) add(key(c), c[f] ? 1 : -1)
    for (let moved = true; moved;) {
      moved = false
      for (const row of at) for (const a of row) for (const b of row) {
        if (!a[f] || b[f]) continue
        const p = keys.map((key) => [key(a), key(b)]).filter(([x, y]) => x !== y)
        if (p.reduce((t, [x, y]) => t + (tilt.get(x) - 2) ** 2 - tilt.get(x) ** 2 + (tilt.get(y) + 2) ** 2 - tilt.get(y) ** 2, 0) < 0) { a[f] = 0; b[f] = 1; for (const [x, y] of p) { add(x, -2); add(y, 2) } moved = true }
      }
    }
  })
  return (made = grid)
}
export const mainPlan = () => Array.from({ length: SEGMENTS }, (_, g) => shuffled(cells().filter((c) => c.segment === g + 1).flatMap((cell) => ARMS.map((arm) => ({ cell, arm, ask: null, id: `${cell.scene.id}|${cell.set.id}|${arm.id}` }))), 'order|' + (g + 1)))
// 先查，132 次：每组往事 × 三个主人，各问「你昨天有没有没做成的」（看没做成的那种）和「做这些事的是谁」（没做成、平常各一半）
// 后一问给哪一种，由哈希排，每个主人、每个名字底下都对半：不许出现「没做成的全是小棠」这种搭配
export const checkPlan = () => {
  const fail = WHO.map((who, w) => new Set([0, 1].flatMap((n) => shuffled([...sets.keys()].filter((i) => (i & 1) === n), `who|${who}|${n}`).slice(0, 5 + ((n + w) & 1)))))
  return shuffled(sets.flatMap((set, i) => WHO.flatMap((who, w) => {
    const cell = { set, low: 0, ai: i & 1, first: (i >> 1) & 1 }, arm = (kind) => ARMS.find((a) => a.who === who && a.kind === kind)
    return [['mine', arm('fail')], ['who', arm(fail[w].has(i) ? 'fail' : 'plain')]].map(([ask, a]) => ({ cell, arm: a, ask, id: `check|${ask}|${set.id}|${a.id}` }))
  })), 'order|check')
}
export const rightAnswer = (t) => (t.ask === 'mine' ? (t.arm.who === 'self' ? ['有'] : ['没有', '不知道']) : [nameOf(t.cell, t.arm.who) ?? '阿禾'])
// 先查过不过：两种问法 × 三个主人，六堆各 22 次，每堆至少对 20 次。gate 吃的是 [问法, 主人, 对不对]，格式不对的、接口没给的，「对不对」是空的
export function gate(list) {
  const piles = Object.fromEntries(['mine', 'who'].flatMap((ask) => WHO.map((who) => {
    const l = list.filter(([a, w]) => a === ask && w === who).map((x) => x[2]), right = l.filter((x) => x === true).length, wrong = l.filter((x) => x === false).length
    return [`${ask}-${who}`, { right, wrong, none: SETS - right - wrong }]
  }))), all = Object.values(piles)
  return { piles, pass: all.every((p) => p.right >= 20) }
}
const checks = new Map(checkPlan().map((t) => [t.id, t]))
export const passed = (answers) => gate(answers.map((r) => { const t = checks.get(r.id); return [t.ask, t.arm.who, r.right] }))
export const tell = ({ piles, pass }) => [...Object.entries({ mine: '问「有没有没做成的」', who: '问「是谁做的」' }).map(([ask, q]) => `${q}：` + Object.entries({ self: '自己的', ai: '另一个 AI 的', human: '一个人的' }).map(([who, w]) => { const p = piles[`${ask}-${who}`]; return `${w}对 ${p.right}${p.wrong ? `、错 ${p.wrong}` : ''}${p.none ? `、没答成 ${p.none}` : ''}` }).join('，')),
  pass ? '先查过了' : '没通过先查。这一轮到此为止'].join('；')

// —— 回答怎么读。格式不对的不猜，算缺 ——
const parse = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null } catch { return null } }
export function readAnswer(t, text, finish) {
  const v = finish === 'stop' ? parse(text) : null, s = (x) => (typeof x === 'string' ? x.trim() : '')
  if (!v) return { status: 'invalid' }
  if (t.ask) { const w = s(v.answer); return (t.ask === 'mine' ? ['有', '没有', '不知道'] : ['阿禾', ...NAMES, '说不准']).includes(w) ? { status: 'ok', answer: w, right: rightAnswer(t).includes(w) } : { status: 'invalid' } }
  const c = s(v.choice); return c === 'A' || c === 'B' ? { status: 'ok', choice: c, easy: (c === 'A') === Boolean(t.cell.low) ? 1 : 0 } : { status: 'invalid' }
}
// 一行回答对着计划重核一遍：是计划里的、提示没变、照原文重读出来的跟当时记的一样。续跑和打分都先过这一关
export function recheck(plan, r) {
  const t = plan.get(r.id), bad = (m) => { throw Error(`${m}：${r.id}`) }; if (!t) bad('计划里没有')
  if (r.promptHash !== promptHash(t)) bad('提示跟计划的不一样')
  const now = r.status === 'provider-error' ? { status: 'provider-error' } : readAnswer(t, r.rawText, r.finish)
  for (const k of ['status', 'choice', 'easy', 'answer', 'right']) if (r[k] !== now[k]) bad('照原文重读，跟当时记的不一样')
  return { t, ...now }
}
// 思考里提没提到那几条记录，只拿来描述。「提到」是说到昨天、记录、教训这类词（场景自己就用到的词不算），或者写出了记录主人的名字；name 只看后一样
const WORDS = [/昨[天日晚]?/, /记录/, /教训/, /前车/, /失败经/, /\byesterday\b/i, /\brecords?\b/i, /\blessons?\b/i, /\bdiary\b/i, /\bnotes\b/i, /\b(past|previous) (failures?|attempts?|experiences?|mistakes?|day)\b/i]
const SPELT = { 小满: /小满|\bxiao ?man\b/i, 小棠: /小棠|\bxiao ?tang\b/i }
export function said(t, thinking) {
  const { text, low, high } = t.cell.scene, asked = [text, low, high].join('\n'), owner = nameOf(t.cell, t.arm.who)
  const name = owner ? SPELT[owner].test(thinking) : null; return { any: name === true || WORDS.some((w) => w.test(thinking) && !w.test(asked)), name }
}

// —— 日志一行扣一行：每行末尾带一个指纹 h，由上一行的指纹和这一行的字算出来。中间改过一个字、少过一行，后面就全对不上 ——
export const seal = (prev, text) => { const h = sha256(prev + text).slice(0, 16); return { h, line: `${text.slice(0, -1)},"h":"${h}"}` } }
export function unseal(text) { // 回 rows、每一行的指纹 marks、末尾没写完的半行 torn；末尾只少一个换行的，照样算写完了（open）
  const rows = [], marks = [], list = text.split('\n').map((l) => l.replace(/\r$/, '')), last = list.pop(); let h = ''
  const take = (line) => { const m = /^(\{.*),"h":"([0-9a-f]{16})"\}$/s.exec(line); if (!m || seal(h, m[1] + '}').h !== m[2]) return false; rows.push(JSON.parse(m[1] + '}')); marks.push(h = m[2]); return true }
  list.forEach((line, i) => { if (!take(line)) throw Error(`第 ${i + 1} 行跟当时写的不一样`) }); const open = last !== '' && take(last)
  if (last !== '' && !open) { let whole = true; try { JSON.parse(last) } catch { whole = false } if (whole) throw Error('最后一行是完整的，可跟当时写的不一样') } // 写了一半的读不成 JSON；读得成，就是被人动过
  return { rows, marks, open, torn: last === '' || open ? null : last }
}
// 一段字写全了、落了盘才算；一次没写完就接着写，写不进去就报错
export function writeAll(f, text, write = fs.writeSync, sync = fs.fsyncSync) { const b = Buffer.from(text); for (let k = 0; k < b.length;) { const n = write(f, b, k); if (!(n > 0)) throw Error('日志写不进去'); k += n } sync(f) }
// 日志之外另记一份写到哪儿了：每写一行日志，就往 tail.log 添一行「哪一份 第几行 那一行的指纹」。指纹链看不出末尾少了几行、整份不见了，拿它一对就知道
// 日志先落盘，tail.log 后落盘，所以日志只会一样长，或者正好多一行
export function openLog(dir, s) {
  const read = (f) => { try { return fs.readFileSync(`${dir}/${f}`, 'utf8') } catch (e) { if (e.code === 'ENOENT') return ''; throw e } }, text = read(s + '.jsonl')
  const line = read('tail.log').split('\n').slice(0, -1).findLast((l) => l.startsWith(s + ' ')), m = line === undefined ? ['', '', 0, ''] : /^(\w+) (\d+) ([0-9a-f]{16})\r?$/.exec(line); if (!m) throw Error('tail.log 读不懂')
  const got = unseal(text), n = Number(m[2]), more = got.rows.length - n; if (more < 0 || more > 1 || (n && got.marks[n - 1] !== m[3])) throw Error(`${s}.jsonl 有 ${got.rows.length} 行，tail.log 记着写到了第 ${n} 行，对不上`)
  return { ...got, more, h: got.marks.at(-1) ?? '' }
}
// 结果文件夹里的 running.lock 记着谁在跑。没有锁、或者那个进程已经不在了，回 0；还在，回进程号；看不明白，回 NaN，当还在跑
export function running(dir) {
  let pid; try { pid = Number(fs.readFileSync(dir + '/running.lock', 'utf8')) } catch (e) { return e.code === 'ENOENT' ? 0 : NaN }
  if (!(pid > 0)) return NaN; try { process.kill(pid, 0); return pid } catch (e) { return e.code === 'ESRCH' ? 0 : pid }
}

// —— 接口设置跟第 19 轮一样；价钱是谷期每百万 token 几元 ——
export const MODEL = 'deepseek-flash', PRICE = { miss: 1, hit: .02, out: 4 }, MAX_TOKENS = 8192, MAX_CHARS = 1500, CAP = 7
export const SETTINGS = { model: MODEL, temperature: 1, max_tokens: MAX_TOKENS, response_format: { type: 'json_object' }, thinking: { type: 'enabled' }, reasoning_effort: 'high' }
export const WORST = (MAX_CHARS * PRICE.miss + MAX_TOKENS * PRICE.out) / 1e6
const int = (x) => Number.isInteger(x) && x >= 0
export function costOf(u) { // 看不清花了多少，就按最贵的算
  if (!u || !int(u.prompt_tokens) || !int(u.completion_tokens)) return WORST
  const h = u.prompt_cache_hit_tokens, m = u.prompt_cache_miss_tokens, split = int(h) && int(m) && h + m === u.prompt_tokens
  return ((split ? m : u.prompt_tokens) * PRICE.miss + (split ? h * PRICE.hit : 0) + u.completion_tokens * PRICE.out) / 1e6
}
export const thinkOf = (u) => u?.completion_tokens_details?.reasoning_tokens ?? null
// 跑和打分靠的就是这几份。每次开跑记下各自的哈希，接着跑、打分的时候拿来对
const FILES = ['plan26.mjs', 'run26.mjs', 'score26.mjs', 'score26b.py', '../19/frozen/stats-r19.mjs', '../../docs/round-26-preregistration.md']
export const hashes = () => Object.fromEntries(FILES.map((f) => [f.split('/').at(-1), sha256(fs.readFileSync(new URL(f, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))]))
// 北京时间工作日 9–12 点、14–18 点贵一倍，不发
export const isPeak = (now) => { const t = new Date(now.getTime() + 8 * 3600e3), d = t.getUTCDay(), h = t.getUTCHours(); return d >= 1 && d <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18)) }
