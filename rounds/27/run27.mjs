// 第 27 轮第三批：真的去问，和离线核对。规矩在 rules.md。要 Node 22，不用装别的。
//   node rounds/27/run27.mjs check
//       不联网、不花钱：把当时发出去的每一问重造一遍，拿记录里的指纹逐问对；再从回答重认每一回，跟 returns.json 对
//   node rounds/27/run27.mjs show 清静-301-1-老方-0-提他-早0-遍1-2
//       看那一问她眼前到底有什么，和她怎么答的。名字从 results/flash/main.jsonl 里挑；日子里的写成 清静-301/4-2（第 4 天第 2 问）
//   DEEPSEEK_API_KEY=… node rounds/27/run27.mjs run 新文件夹
//       自己跑一趟，日子重新过，所以挑出来的晚上、答的话都会不一样。断了再跑同一句就接着来，答过的不重问
//       加 --cap=9.5 换封顶（元，照 deepseek-flash 便宜时段的价算）；加 --base=网址 --model=名字 换别家的接口（没试过，钱也算不准）
//   node rounds/27/run27.mjs fake 新文件夹
//       拿假人把整条流程走一遍，不联网
import fs from 'node:fs'
import path from 'node:path'
import { 今天有谁, 人, 怎么 } from './town27.mjs'
import { sha, 过一题, 过十六天, 挑晚, 样们 } from './play27.mjs'

const 这里 = import.meta.dirname, 底夹 = path.join(这里, 'results', 'flash')
const 份单 = [...[301, 302, 303, 304, 305, 306].map((n) => ['清静', n]), ...[307, 308, 309, 310, 311, 312].map((n) => ['搭手', n])], 每份几晚 = 4, 最多写 = 4096
const 包 = (正文, 模型 = 'deepseek-flash') => JSON.stringify({ model: 模型, tool_choice: 'auto', temperature: 0.8, max_tokens: 最多写, stream: false, ...正文 })
const 读 = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } }) : [])

/** 整趟：先过十二份日子，再挑晚上，再一晚一晚过。问日(份, 名, 正文)、问晚(名, 正文)。 */
async function 整趟({ 问日, 问晚, 说 = () => {} }) {
  const 底们 = await Promise.all(份单.map(([日子, 遍]) => 过十六天({ 日子, 遍, 问: (名, 正文) => 问日(`${日子}-${遍}`, 名, 正文) })))
  const 题们 = 挑晚(底们, 每份几晚); 说(`十二份日子过完，挑出 ${题们.length} 晚`)
  return Promise.all(题们.map((题) => 过一题({ 底: 底们.find((x) => x.份 === 题.份), 题, 问: 问晚 })))
}

/** 照记录放一遍：重造的那一问指纹对不上就停，不许悄悄放成别的。 */
function 放记录(f) {
  const 定 = new Map(读(f).filter((r) => r.类 === '定').map((r) => [r.名, r])), 用过 = new Set()
  return { 定, 用过, 问: async (名, 正文) => { const r = 定.get(名); if (!r) throw new Error(`记录里没有 ${名}`); if (sha(包(正文)) !== r.印) throw new Error(`${名} 重造出来的跟当时发的不一样`); 用过.add(名); return r.答 } }
}
async function 核() {
  const 日 = Object.fromEntries(份单.map(([a, n]) => [`${a}-${n}`, 放记录(path.join(底夹, 'days', `${a}-${n}.jsonl`))])), 晚 = 放记录(path.join(底夹, 'main.jsonl'))
  const 果 = await 整趟({ 问日: (份, 名, 正文) => 日[份].问(名, 正文), 问晚: 晚.问, 说: console.log })
  const 日问 = Object.values(日).reduce((n, x) => n + x.用过.size, 0), 日记 = Object.values(日).reduce((n, x) => n + x.定.size, 0)
  console.log(`过日子：重造 ${日问} 问，记录里 ${日记} 问，指纹全对上`); console.log(`夜里和碰见：重造 ${晚.用过.size} 问，记录里 ${晚.定.size} 问，指纹全对上`)
  if (日问 !== 日记 || 晚.用过.size !== 晚.定.size) throw new Error('有记录没用上')
  const f = path.join(底夹, 'returns.json'), 文 = JSON.stringify(果, null, 1) + '\n'
  const 几回 = 果.reduce((n, t) => n + t.回.length, 0)
  if (process.argv.includes('--write')) { fs.writeFileSync(f, 文); console.log(`从回答重认了 ${几回} 回，写进 returns.json`); return }
  if (fs.readFileSync(f, 'utf8').replaceAll('\r\n', '\n') !== 文) throw new Error('重认出来的跟 returns.json 不一样')
  console.log(`从回答重认了 ${几回} 回，跟 returns.json 一字不差`)
}
/** 把一问的原文印出来。 */
async function 看(要) {
  const [份, 名] = 要.includes('/') ? 要.split('/') : [null, 要], 日 = Object.fromEntries(份单.map(([a, n]) => [`${a}-${n}`, 放记录(path.join(底夹, 'days', `${a}-${n}.jsonl`))])), 晚 = 放记录(path.join(底夹, 'main.jsonl')); let 见 = null
  const 盯 = (放, 是) => async (n, 正文) => { if (是(n)) 见 = structuredClone(正文); return 放.问(n, 正文) }
  await 整趟({ 问日: (p, n, 正文) => 盯(日[p], (x) => p === 份 && x === 名)(n, 正文), 问晚: 盯(晚, (x) => !份 && x === 名) })
  if (!见) { console.log('没有这一问：' + 要); process.exit(2) }
  for (const m of 见.messages) console.log(`【${{ system: '开场', user: '她看见的', assistant: '她', tool: '回音' }[m.role]}】${m.content || ''}${m.tool_calls ? m.tool_calls.map((k) => `\n→ ${k.function.name} ${k.function.arguments}`).join('') : ''}\n`)
  const 答 = (份 ? 日[份] : 晚).定.get(名).答; console.log(`———— 她答 ————\n${答?.reasoning_content ? `（想）${答.reasoning_content}\n` : ''}${答?.content || ''}${(答?.tool_calls ?? []).map((k) => `\n→ ${k.function.name} ${k.function.arguments}`).join('')}`)
}

// —— 真的去问 ——
class 停 extends Error {}
const 价 = { 新: 1, 旧: 0.02, 出: 4 }   // 元／百万 token，2026 年 12 月，便宜时段
const 高峰 = (d = new Date()) => { const x = new Date(d.getTime() + 8 * 3600e3), m = x.getUTCHours() * 60 + x.getUTCMinutes(), w = x.getUTCDay(); return w >= 1 && w <= 5 && ((m >= 537 && m < 720) || (m >= 837 && m < 1080)) }   // 北京时间工作日 9–12、14–18 点贵一倍，提前三分钟收手
/** 一本账一个文件：发一行、回一行、定一行。答过的不重问；发了没等到回的，按最贵的算。 */
function 开账({ f, 发, 钱包, 模型, 歇 }) {
  fs.mkdirSync(path.dirname(f), { recursive: true }); if (fs.existsSync(f) && !fs.readFileSync(f, 'utf8').endsWith('\n')) fs.appendFileSync(f, '\n')
  const 行 = 读(f), 记 = (x) => fs.appendFileSync(f, JSON.stringify({ 时: new Date().toISOString(), ...x }) + '\n'), 旧 = new Map(行.filter((r) => r.类 === '定').map((r) => [r.名, r])), 悬 = new Map(); let 号 = 0
  for (const r of 行) { if (r.类 === '发') { 悬.set(r.号, r.元); 号 = Math.max(号, r.号) } if (r.类 === '回') { 悬.delete(r.号); 钱包.花 += r.元 } } for (const y of 悬.values()) 钱包.花 += y
  return async (名, 正文) => {
    const s = 包(正文, 模型), 印 = sha(s), 早 = 旧.get(名); if (早) { if (早.印 !== 印) throw new 停(`${名} 跟文件夹里的记录对不上，换一个新文件夹`); return 早.答 }
    let 答 = null, 空 = 0
    for (let 试 = 1; 试 <= 5 && 空 < 3; 试++) {
      const 最贵 = (s.length * 0.8 * 价.新 + 最多写 * 价.出) / 1e6; if (钱包.停) throw 钱包.停
      if (钱包.花 + 最贵 > 钱包.顶) throw (钱包.停 = new 停(`再问一次可能超过 ${钱包.顶} 元，停在这里`)); if (钱包.真 && 高峰()) throw (钱包.停 = new 停('到了贵的时段，先停；过了再跑同一句'))
      const 我 = ++号; 钱包.花 += 最贵; 记({ 类: '发', 号: 我, 名, 试, 印, 元: 最贵 }); let r = null, 错 = '', 死 = false, 元 = 最贵
      try { r = await 发(s) } catch (e) { 错 = String(e.cause?.code ?? e.message).slice(0, 200); 死 = !!e.死; if (e.没花) 元 = 0 }
      const m = r?.choices?.[0]?.message, u = r?.usage; if (r && (!m || !(u?.prompt_tokens >= 0))) 错 = '回得不完整'
      if (r && !错) { const 旧的 = u.prompt_cache_hit_tokens ?? 0; 元 = ((u.prompt_cache_miss_tokens ?? u.prompt_tokens - 旧的) * 价.新 + 旧的 * 价.旧 + u.completion_tokens * 价.出) / 1e6 }
      钱包.花 += 元 - 最贵; 记({ 类: '回', 号: 我, 名, 元, 错, 用量: u, 原样: r }); if (死) throw (钱包.停 = new 停(错)); if (错) { await 歇(2000 * 试 ** 2); continue }
      if (!m.tool_calls?.length && !String(m.content ?? '').trim()) { 空++; continue }   // 话没说出来，再问；不当成她不想
      答 = m; break
    }
    if (!答 && 空 < 3) throw (钱包.停 = new 停('连着几次没连上，先停；再跑同一句就接着来')); 旧.set(名, { 印, 答 }); 记({ 类: '定', 名, 印, 答 }); return 答
  }
}
async function 跑(夹, 发, { 真, 模型, 顶, 歇 }) {
  const 钱包 = { 花: 0, 顶, 真 }; let 空位 = 16; const 等 = [], 账们 = {}
  const 限 = async (f) => { if (空位 > 0) 空位--; else await new Promise((ok) => 等.push(ok)); try { return await f() } finally { const 下 = 等.shift(); 下 ? 下() : 空位++ } }
  const 账 = (名) => (账们[名] ??= 开账({ f: path.join(夹, 名), 发, 钱包, 模型, 歇 })), 说 = (x) => console.log(`${new Date().toTimeString().slice(0, 8)}　${x}　花了 ${钱包.花.toFixed(3)} 元`)
  try { const 果 = await 整趟({ 问日: (份, 名, 正文) => 限(() => 账(path.join('days', 份 + '.jsonl'))(名, 正文)), 问晚: (名, 正文) => 限(() => 账('main.jsonl')(名, 正文)), 说 }); fs.writeFileSync(path.join(夹, 'returns.json'), JSON.stringify(果, null, 1) + '\n'); 说(`跑完了，收下 ${果.filter((x) => x.收).length} 晚。算分：python score27.py ${夹}`) }
  catch (e) { if (!(e instanceof 停)) throw e; 说('停了：' + e.message); process.exitCode = 3 }
}
const 接口 = (网址, 密钥) => async (s) => {
  const r = await fetch(网址 + '/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + 密钥, 'Content-Type': 'application/json' }, body: s, signal: AbortSignal.timeout(180_000) }), 文 = await r.text()
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${文.slice(0, 160)}`), { 没花: true, 死: [400, 401, 402, 403, 404, 422].includes(r.status) }); return JSON.parse(文)
}
/** 假人：见到人就随手待一样，夜里写一页带名字的，碰见时隔一回翻一回本子。只为把每条路走到。 */
const 假人 = () => { let 号 = 0; return async (s) => {
  const b = JSON.parse(s), l = b.messages, 末 = String(l.at(-1).content ?? ''), 全 = JSON.stringify(l), n = ++号, 叫过 = (re) => l.some((m) => m.tool_calls?.some((k) => k.function.name === 'notebook' && re.test(k.function.arguments))), 夜 = 全.includes('天黑了，你回到屋里'), 办 = b.tools.find((t) => t.function.name === 'near').function.parameters.properties.how.enum
  const 跟前 = Object.keys(人).find((x) => [...人[x].幕, ...(人[x].后?.幕 ?? [])].some((y) => 末.includes(y[0]))), 谁们 = [...String(l[1].content).split('今天的去处：')[1].matchAll(/（(..)在）/g)].map((m) => m[1]), 见过 = 谁们.filter((x) => 全.split('今天的去处：')[1].includes(x)), 去过 = l.filter((m) => m.tool_calls?.some((k) => k.function.name === 'go')).length
  const 叫 = 夜 ? (叫过(/写/) ? null : ['notebook', { act: '写', text: `今天见了${见过.join('、')}。` }]) : 跟前 ? (l.length === 2 && !叫过(/翻/) && n % 2 ? ['notebook', { act: '翻开' }] : ['near', { how: 办[n % 3] }]) : l.length > 2 && 叫过(/翻/) && l.length === 4 && !去过 ? ['near', { how: 办[n % 5] }] : ['go', { where: 人[谁们[去过 % 谁们.length]].地 }]
  return { model: b.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 叫 ? '' : '晚安。', ...(叫 ? { tool_calls: [{ id: 'c' + n, type: 'function', function: { name: 叫[0], arguments: JSON.stringify(叫[1]) } }] } : {}) } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }
} }

const [做, 甲] = process.argv.slice(2), 选 = Object.fromEntries(process.argv.slice(2).filter((x) => /^--\w+=/.test(x)).map((x) => [x.slice(2, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]))
if (做 === 'check') await 核()
else if (做 === 'show' && 甲) await 看(甲)
else if (做 === 'fake' && 甲) await 跑(甲, 假人(), { 真: false, 模型: 'deepseek-flash', 顶: 99, 歇: async () => {} })
else if (做 === 'run' && 甲) {
  const 密钥 = (process.env.DEEPSEEK_API_KEY ?? '').trim(); if (!密钥) { console.log('没有 DEEPSEEK_API_KEY'); process.exit(2) }
  await 跑(甲, 接口((选.base ?? 'https://api.deepseek.com').replace(/\/$/, ''), 密钥), { 真: !选.base, 模型: 选.model ?? 'deepseek-flash', 顶: Number(选.cap ?? 9.5), 歇: (ms) => new Promise((r) => setTimeout(r, ms)) })
} else { console.log('用法见文件开头：check｜show 名字｜run 新文件夹｜fake 新文件夹'); process.exit(2) }
