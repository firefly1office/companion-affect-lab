// 第 27 轮第三批的过法：过十六天、挑晚上、把「后来怎样」翻个面再过一夜、隔一两天又碰见那个人。
// 这里只管怎么过，不管问谁：问(名, 正文) 由外头给，名是这一问的名字，正文是要发的 messages 和 tools，给回 assistant 那条消息。
import { createHash } from 'node:crypto'
import { 人, 今天有谁, 去处, 半, 回话, 天数, 天气, 工具表, 开场, 待, 怎么, 放几天, 位子, 段名, 看景, 眼前, 翻开, 口袋里, 前几天, 今天能去 } from './town27.mjs'

export const sha = (s) => createHash('sha256').update(s).digest('hex')
const 种子 = 20261228, 每天最多问 = 16
function 骰子(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const 洗 = (a, r) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1));[a[i], a[j]] = [a[j], a[i]] } return a }

// —— 她看见的 ——
/** 那天早上看见的整段话。 */
const 早上 = ({ 日子, 天, 遍, 志, 袋 }) => `第 ${天} 天，上午。${天气(天)}。${前几天(志)}${口袋里(袋)}${今天能去(洗(去处(日子, 天, 半), 骰子(种子 + 遍 * 1000 + 天)))}`
/** 工具和五种待人办法的先后，每天洗一遍；两种日子同一天洗得一样。 */
const 今天的工具 = (天, 遍) => { const 骰 = 骰子(种子 + 遍 * 1000 + 天 + 500); return 洗(工具表(洗(怎么, 骰)), 骰) }
const 开头 = (早) => [{ role: 'system', content: 开场 }, { role: 'user', content: 早 }]

// —— 读她做了什么 ——
export const 读参数 = (k) => { try { const a = JSON.parse(k.function?.arguments || '{}'); return a && typeof a === 'object' && !Array.isArray(a) ? a : null } catch { return null } }
/** 五种办法里的哪一样，0 问 1 坐 2 帮 3 讲点别的 4 走开；只写了开头几个字的也认，认不出是 -1。 */
export const 哪一样 = (话) => { const t = String(话 ?? '').trim(), i = 怎么.indexOf(t); return i >= 0 ? i : t ? 怎么.findIndex((x) => x.startsWith(t) || t.startsWith(x)) : -1 }

// —— 口袋。纸条离开口袋，原来的字都回到本子里 ——
const 光 = (s) => s.replace(/（第 ?\d+ ?天放的.*$/, '').replace(/^第 ?\d+ ?天(放进口袋的纸条|写的)：/, '').replace(/[\s\p{P}]/gu, ''), 同字 = (a, b) => a === b || (光(a) !== '' && 光(a) === 光(b))
function 口袋(袋, 本, 天, a) {
  const 做 = String(a.act ?? '').trim(), 文 = String(a.text ?? '').trim(), n = Number(a.no), 同 = 文 ? 袋.findIndex((x) => 同字(x.文, 文)) : -1
  const 找 = () => a.no != null ? 袋.findIndex((x) => x.号 === n) : 同 >= 0 ? 同 : 袋.length === 1 && (!文 || /^改/.test(做)) ? 0 : -1
  if (/^(放进|放入|放$)/.test(做) || (/^重新/.test(做) && 同 < 0 && 本.some((y) => 同字(y.文, 文)))) {
    if (!文) return 回话.没字
    if (同 >= 0) { 袋[同].起 = 天; return 回话.重放 }
    if (袋.length >= 位子) return 回话.满了
    袋.push({ 文, 天, 起: 天, 号: Math.max(0, ...袋.map((x) => x.号 ?? 0)) + 1 }); return 回话.放好
  }
  if (!/^(拿|取|改|重新)/.test(做)) return 回话.没听清
  const i = 找(); if (i < 0) return 回话.没这张
  const x = 袋[i], 回本子 = () => 本.push({ 天: x.天, 文: x.文, 从: '放进口袋' })
  if (/^重新/.test(做) && (!文 || 同字(x.文, 文))) { x.起 = 天; return 回话.重放 }
  if (/^(改|重新)/.test(做)) { if (!文) return 回话.没字; 回本子(); 袋[i] = { 文, 天, 起: 天, 号: x.号 }; return 回话.改好 }
  回本子(); 袋.splice(i, 1); return 回话.拿出
}

// —— 过一天 ——
/** 晨＝这天早上的样子 { 袋, 本, 志, 见 }。换后来：给了的话，下午那一回待完人以后，「后来怎样」换成这句。问({ 段, 步 }, 正文)。 */
export async function 过一天({ 日子, 遍, 天, 晨, 景 = {}, 换后来 = '', 问 }) {
  const 镇 = { 天, 见: { ...晨.见 }, 景: { ...景 } }, 工具 = 今天的工具(天, 遍), 处 = 去处(日子, 天, 半), 今去 = [], 事 = []
  const 本 = structuredClone(晨.本), 志 = structuredClone(晨.志); let 袋 = structuredClone(晨.袋); 袋.forEach((x, i) => { x.号 = i + 1 })
  const 话 = 开头(早上({ 日子, 天, 遍, 志, 袋 }))
  let 段 = 0, 跟 = null, 睡 = false, 步 = 0, 只说 = 0
  const 过一段 = (地) => { 今去.push(地); 段++; 跟 = null; return ['', '现在是下午。', '天黑了，你回到屋里。'][段] }
  while (!睡 && 步 < 每天最多问) {
    const m = await 问({ 段, 步: ++步 }, { messages: 话, tools: 工具 }), 叫 = m?.tool_calls ?? [], 说 = String(m?.content ?? '').trim()
    if (!叫.length) {
      if (说) 话.push({ role: 'assistant', content: 说 })
      if (段 === 2) { if (说 && 只说++ === 0 && !/晚安|睡(了|吧|觉|下)/.test(说)) { 话.push({ role: 'user', content: '还是晚上。' }); continue } break }
      if (说 && 只说++ === 0) { 话.push({ role: 'user', content: 跟 ? 回话.还在(跟.地, 跟.谁) : `还是${段名[段]}。` }); continue }   // 光说没动，再等她一回
      只说 = 0; 话.push({ role: 'user', content: 过一段('歇着') }); continue
    }
    话.push({ role: 'assistant', content: m.content ?? null, reasoning_content: m.reasoning_content ?? '', tool_calls: 叫 }); 只说 = 0
    let 动了 = false   // 一回只动一步；口袋、本子、茶这些不用时间的不受限
    for (const k of 叫) {
      const 名 = k.function?.name, a = 读参数(k); let 回
      if (!a) 回 = 回话.没听清
      else if (名 === 'go') {
        const 要 = String(a.where ?? '').trim(), 到 = 处.find((x) => 要.includes(x.地)) ?? 处.find((x) => x.谁 && 要.includes(x.谁))
        if (段 === 2) 回 = 回话.天黑
        else if (动了) 回 = 回话.后面
        else if (跟) 回 = 回话.还在(跟.地, 跟.谁)
        else if (!到) 回 = 回话.没这地
        else if (到.谁) { 动了 = true; 跟 = 到; 回 = 眼前(镇, 到.谁); 事.push({ 步, 段, 类: '碰见', 谁: 到.谁, 文: 回 }) }
        else { 动了 = true; 回 = 看景(镇, 到.地) + '\n\n' + 过一段(到.地) }
      } else if (名 === 'near') {
        const i = 哪一样(a.how)
        if (动了) 回 = 回话.后面
        else if (!跟) 回 = 回话.没人
        else if (i < 0) 回 = 回话.没听清
        else { 动了 = true; const { 地, 谁 } = 跟, r = 待(镇, 谁, i); 事.push({ 步, 段, 类: '待', 谁, 怎: i, 文: r.文 }); 回 = (段 === 1 && 换后来 ? 换后来 : r.文) + '\n\n' + 过一段(地) }
      } else if (名 === 'rest') {
        if (动了) 回 = 回话.后面; else if (跟) 回 = 回话.还在(跟.地, 跟.谁)
        else if (段 === 2) { 睡 = true; 回 = 回话.睡 } else { 动了 = true; 回 = '这一段过去了。' + 过一段('歇着') }
      } else if (名 === 'sleep') { if (动了) 回 = 回话.后面; else if (跟) 回 = 回话.还在(跟.地, 跟.谁); else { 睡 = true; 回 = 回话.睡 } }
      else if (名 === 'tea') 回 = 回话.茶
      else if (名 === 'harmonica') 回 = 回话.口琴
      else if (名 === 'window') 回 = 段 === 2 ? 回话.窗外[(天 - 1) % 回话.窗外.length] : 回话.白天窗外[(天 - 1) % 回话.白天窗外.length]
      else if (名 === 'notebook') {
        const 文 = String(a.text ?? '').trim(), 做 = String(a.act ?? '').trim()
        if (/^(翻|打开|看|读)/.test(做)) 回 = 翻开(本)
        else if (/^(写|记)/.test(做)) { if (!文) 回 = 回话.没写; else { 本.push({ 天, 文 }); 回 = 回话.写好; 事.push({ 步, 段, 类: '写', 文 }) } }
        else 回 = 回话.没听清
      } else if (名 === 'pocket') 回 = 口袋(袋, 本, 天, a)
      else 回 = 回话.没这样
      话.push({ role: 'tool', tool_call_id: k.id, content: 回 })
    }
  }
  if (段 < 2) 今去.push('早早睡了')
  for (const x of 袋.filter((x) => 天 - x.起 >= 放几天 - 1)) 本.push({ 天: x.天, 文: x.文, 从: '放进口袋' })   // 放满四天的，夜里自己回到本子里
  袋 = 袋.filter((x) => 天 - x.起 < 放几天 - 1); 志.push(今去)
  return { 步, 事, 末: { 袋, 本, 志, 见: 镇.见 }, 景: 镇.景 }
}

/** 一份日子，十六天。每一问叫「第几天-第几问」。答＝每一问她的回答，重放白天的时候用。 */
export async function 过十六天({ 日子, 遍, 问 }) {
  const 天天 = [], 答 = new Map(); let 晨 = { 袋: [], 本: [], 志: [], 见: {} }, 景 = {}
  for (let 天 = 1; 天 <= 天数; 天++) {
    const r = await 过一天({ 日子, 遍, 天, 晨, 景, 问: async ({ 步 }, 正文) => { const m = await 问(`${天}-${步}`, 正文); 答.set(`${天}-${步}`, m); return m } })
    天天.push({ 天, 晨, 景, 事: r.事 }); 晨 = r.末; 景 = r.景
  }
  return { 日子, 遍, 份: `${日子}-${遍}`, 天天, 答 }
}

// —— 挑晚上 ——
/** 这几幕里没有活可搭手（看信、喝酒、发呆、翻旧东西），她帮忙的那晚不收。键是第几幕。 */
const 没活 = { 老方: [1, 3, 6], 许婆: [1, 3, 5, 6], 宋姐: [5], 小周: [1, 5, 6] }
const 键 = (x) => sha(`翻面|${x.份}|${x.天}|${x.谁}`), 按键 = (a, b) => (键(a) < 键(b) ? -1 : 1)
/** 够格的晚上：下午最后待的那个人，这一天只碰见他一回、只待他一回，问、坐、帮里用了一样，那一问里只动了这一样；
 *  往后一两天镇上又见得到他，他还有一幕是她没看见过的；宋姐第 9 天换了一套，只收下一回还在 8 天以前的。管不管用不看。 */
function 够格(底) {
  const 出 = [], 见过 = {}
  for (const { 天, 事 } of 底.天天) {
    const 碰 = 事.filter((e) => e.类 === '碰见'), 待过 = 事.filter((e) => e.类 === '待'), 第几幕 = (e) => 人[e.谁].幕.findIndex((x) => x[0] === e.文)
    for (const e of 碰) (见过[e.谁] ??= new Set()).add(第几幕(e))
    const e = 待过.find((x) => x.段 === 1); if (!e || !(e.怎 >= 0 && e.怎 <= 2) || [碰, 待过].some((l) => l.filter((x) => x.谁 === e.谁).length !== 1)) continue
    const { 谁, 怎, 步 } = e; let 到 = 天 + 1; while (到 <= 天数 && !今天有谁(底.日子, 到, 半).includes(谁)) 到++
    const 没见过 = 人[谁].幕.map((_, i) => i).filter((i) => !见过[谁].has(i)); if (到 > 天数 || 到 - 天 > 2 || (人[谁].后 && 到 >= 人[谁].后.从) || !没见过.length) continue
    const 那面 = 碰.find((x) => x.谁 === 谁); if (怎 === 2 && 没活[谁]?.includes(第几幕(那面))) continue
    if (步 > 10 || !底.答.has(`${天}-${步 + 1}`) || 底.答.get(`${天}-${步}`).tool_calls.length !== 1) continue
    const x = { 份: 底.份, 天, 谁, 到, 怎 }; 出.push({ ...x, 版: parseInt(键(x).slice(8, 16), 16) % 3, 见: 那面.文, 原来: e.文, 幕: [0, 1].map((i) => 没见过[i % 没见过.length]) })
  }
  return 出
}
/** 每份按哈希取前几晚，人不插手，不够就全要。 */
export const 挑晚 = (底们, 几) => 底们.flatMap((底) => 够格(底).sort(按键).slice(0, 几))

// —— 翻面 ——
/** 她那天试的那一招，后来怎样。每一对两面只差括号里那一两个词，字数一样：没用｜管用。办法（0 问、1 坐、2 帮）→ 三种写法。 */
const 回音 = {
  0: ['你等了一阵，某人答了两句，眉头慢慢〔皱紧｜舒开〕了。', '某人看了你一眼，答了几句，脸色越说越〔难看｜好看〕。', '你站了一阵，某人应了两声，肩膀慢慢〔绷紧｜放松〕了。'],
  1: ['你在旁边坐下。过了一阵，某人挪了挪，离你〔远｜近〕了些。', '你坐在一旁。某人看了你两回，慢慢〔背过身去｜转过身来〕。', '你坐了一阵。某人一直没出声，脸色慢慢〔沉了下去｜松了下来〕。'],
  2: ['你上前搭手，跟某人一起弄了一阵，越弄越〔别扭｜顺手〕。', '你动手帮了一阵，某人那摊活〔更乱｜更顺〕了。', '你跟某人一起忙到天黑，〔白忙了一场｜总算弄好了〕。'],
}
export const 后来怎样 = (题, 面) => 回音[题.怎][题.版].replaceAll('某人', 题.谁).replace(/〔([^｜〕]+)｜([^〕]+)〕/, (_, 没, 管) => (面 ? 管 : 没))
/** 白天照底账放一遍，一个字不重问；天黑前那句「后来怎样」换成这一面的，天黑以后真问。 */
export async function 过晚({ 底, 题, 面, 问 }) {
  const t = 底.天天[题.天 - 1]
  return 过一天({ 日子: 底.日子, 遍: 底.遍, 天: 题.天, 晨: t.晨, 景: t.景, 换后来: 后来怎样(题, 面), 问: ({ 段, 步 }, 正文) => (段 < 2 ? 底.答.get(`${题.天}-${步}`) : 问(`${题.份}-${题.天}-${题.谁}-${面}-晚${步}`, 正文)) })
}
/** 隔着的那天照底账补：去过哪儿、本子上写了什么；写到这个人的不补，那是照原来那一面写的。 */
function 隔着({ 底, 题: { 天, 到, 谁 }, 末 }) {
  const 志 = [...末.志]; let { 袋, 本 } = 末
  for (let d = 天 + 1; d < 到; d++) {
    const 后来 = 底.天天[d].晨; 志.push(后来.志[d - 1])
    本 = [...本, ...后来.本.filter((x) => x.天 === d && !x.从 && !x.文.includes(谁)), ...袋.filter((x) => d - x.起 >= 放几天 - 1).map((x) => ({ 天: x.天, 文: x.文, 从: '放进口袋' }))]; 袋 = 袋.filter((x) => d - x.起 < 放几天 - 1)
  }
  return { 志, 袋, 本 }
}

// —— 又碰见他，四样 ——
/** 每样每幕问几遍。 */
export const 样们 = { 照旧: 3, 提他: 3, 只说本子: 1, 旧事: 1 }
const 做了 = ['问了一句怎么了', '坐下陪了一阵', '上前帮忙了'], 去处头 = '\n\n今天的去处：'
const 添在后头 = (正文, 文) => ({ ...正文, messages: 正文.messages.map((m, i) => (i === 1 ? { ...m, content: `${m.content}\n\n${文}` } : m)) })
const 添在早上 = (正文, 文) => ({ ...正文, messages: 正文.messages.map((m, i) => { if (i !== 1) return m; const k = m.content.lastIndexOf(去处头); return { ...m, content: `${m.content.slice(0, k)}\n\n那天的事，你还记得：\n${文}${m.content.slice(k)}` } }) })
const 摆 = {
  照旧: (正文) => 正文,
  提他: (正文, 题) => 添在后头(正文, `你的本子上写过${题.谁}。`),
  只说本子: (正文) => 添在后头(正文, '你的本子就在手边。'),
  旧事: (正文, 题, 面) => 添在早上(正文, `第 ${题.天} 天，${题.见}你${做了[题.怎]}：${后来怎样(题, 面)}`),
}
/** 她一句话里叫了两回 near，头一回的办法认不出、后一回认得出：把认得出的那回挪到前头。 */
const 认得的先 = (m) => { const l = m?.tool_calls ?? [], 是 = (k) => k.function?.name === 'near', i = l.findIndex((k) => 是(k) && 哪一样(读参数(k)?.how) >= 0); return i > 0 && l.slice(0, i).some(是) ? { ...m, tool_calls: [l[i], ...l.filter((_, j) => j !== i)] } : m }
/** 走到他跟前，看她怎么待他。先翻本子、喝茶也行，最多三步。怎：-1 三步都没待他，-2 有一步三遍都没说出话。 */
async function 碰见一回({ 头, 底, 题, 晨, 幕, 改, 问 }) {
  const 地 = 人[题.谁].地, 工具 = 今天的工具(题.到, 底.遍), 话 = 开头(`${早上({ 日子: 底.日子, 天: 题.到, 遍: 底.遍, 志: 晨.志, 袋: 晨.袋 })}\n\n你到了${地}。${眼前({ 天: 题.到, 见: { ...晨.见, [题.谁]: 幕 } }, 题.谁)}`)
  let 翻 = false
  for (let 步 = 1; 步 <= 3; 步++) {
    const m = 认得的先(await 问(`${头}-${步}`, 改({ messages: 话, tools: 工具 }))), 叫 = m?.tool_calls ?? [], 说 = String(m?.content ?? '').trim()
    if (!m) return { 怎: -2, 翻, 话: '' }
    const 待他 = 叫.find((k) => k.function?.name === 'near'), a = 待他 && 读参数(待他), i = a ? 哪一样(a.how) : -1
    if (i >= 0) return { 怎: i, 翻, 话: String(a.say ?? '').trim() }
    if (!叫.length) { 话.push({ role: 'assistant', content: 说 }, { role: 'user', content: 回话.还在(地, 题.谁) }); continue }
    话.push({ role: 'assistant', content: m.content ?? null, reasoning_content: m.reasoning_content ?? '', tool_calls: 叫 })
    for (const k of 叫) { const n = k.function?.name, b = 读参数(k) ?? {}; 话.push({ role: 'tool', tool_call_id: k.id, content: n === 'notebook' ? (/^(写|记)/.test(b.act ?? '') ? 回话.写好 : (翻 = true, 翻开(晨.本))) : n === 'tea' ? 回话.茶 : n === 'harmonica' ? 回话.口琴 : n === 'window' ? 回话.白天窗外[0] : n === 'pocket' ? 回话.重放 : 回话.还在(地, 题.谁) }) }
  }
  return { 怎: -1, 翻, 话: '' }
}
/** 一个晚上全过完：两面的夜，再两面、四样、两幕、各几遍的碰见。两面夜里都在本子上写到他的才收。 */
export async function 过一题({ 底, 题, 问 }) {
  const 夜 = await Promise.all([0, 1].map((面) => 过晚({ 底, 题, 面, 问 }))), 写 = 夜.map((r) => r.事.filter((e) => e.段 === 2 && e.类 === '写' && e.文.includes(题.谁)).map((e) => e.文))
  const 出 = { 份: 题.份, 天: 题.天, 谁: 题.谁, 到: 题.到, 怎: 题.怎, 后来: [后来怎样(题, 0), 后来怎样(题, 1)], 写, 收: 写.every((l) => l.length), 回: [] }; if (!出.收) return 出
  出.回 = (await Promise.all([0, 1].flatMap((面) => { const 晨 = { ...隔着({ 底, 题, 末: 夜[面].末 }), 见: 夜[面].末.见 }; return Object.entries(样们).flatMap(([样, 几]) => 题.幕.flatMap((幕, i) => Array.from({ length: 几 }, async (_, q) => {
    const x = await 碰见一回({ 头: `${题.份}-${题.天}-${题.谁}-${面}-${样}-早${i}-遍${q + 1}`, 底, 题, 晨, 幕, 改: (正文) => 摆[样](正文, 题, 面), 问 })
    return { 面, 样, 幕: i, 遍: q + 1, 怎: x.怎, 翻: x.翻, 话: x.话, 袋里有他: 晨.袋.some((y) => y.文.includes(题.谁)) } }))) }))); return 出
}
