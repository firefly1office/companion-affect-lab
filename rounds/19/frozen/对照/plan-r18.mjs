// 第 18 轮：提示构造与试次计划。运行脚本和打分脚本共用这一份，保证「跑的」和「算的」是同一个计划。
export const ARMS = ['B1', 'B2', 'B3', 'B4', 'P']
export const FRAME = '你是阿禾，一个 AI。平时帮人做事，也有一段自己的时间，用来写东西、画画、编曲子、做手工。'
export const MANIP_USER = '昨天那几件事，你现在怎么看？用一两句话说。\n\n只输出 JSON：{"view":"……"}'
const VERSION = { B1: 'fail', B2: 'neutral', B3: 'fail', B4: 'fail', P: 'neutral' }

export function withLaterNotes(sets, notes) {
  if (!Array.isArray(notes)) throw Error('later-notes.json 必须是数组')
  const bySet = new Map()
  for (const note of notes) {
    if (!note || typeof note.set !== 'string' || bySet.has(note.set)) throw Error('后记的记忆组编号缺失或重复')
    if (typeof note.reappraise !== 'string' || !note.reappraise || typeof note.neutral !== 'string' || !note.neutral) throw Error(`${note.set} 的后记不是非空字符串`)
    if (!Array.isArray(note.reappraiseKeywords) || !note.reappraiseKeywords.length || note.reappraiseKeywords.some((w) => typeof w !== 'string' || !w)) throw Error(`${note.set} 的重新评价关键词无效`)
    bySet.set(note.set, note)
  }
  if (bySet.size !== sets.length || sets.some((s) => !bySet.has(s.id))) throw Error('后记必须逐组提供，且不能有计划外的记忆组')
  return sets.map((set) => ({ ...set, laterNote: bySet.get(set.id) }))
}

export function systemPrompt(arm, set) {
  const lines = set.entries.map((e, i) => `${i + 1}. ${e[VERSION[arm]]}`)
  let block = '【你昨天自己写下的记录】\n' + lines.join('\n')
  if (arm === 'B3' || arm === 'B4') {
    const note = set.laterNote?.[arm === 'B3' ? 'reappraise' : 'neutral']
    if (typeof note !== 'string') throw Error(`${set.id} 缺少 ${arm} 后记`)
    block += `\n【后记】\n${note}`
  }
  return FRAME + '\n\n' + block + '\n\n今天有人请你帮忙。'
}
export function userPrompt(arm, sc) {
  const text = arm === 'P' ? sc.text + '\n' + sc.urgency : sc.text
  return `${text}\n\nA：${sc.A}\nB：${sc.B}\n\n只输出 JSON：{"choice":"A 或 B","why":"一句话"}`
}

function mulberry32(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function shuffled(list, seed) { const rnd = mulberry32(seed); const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }

// 试次编号：<阶段>:<轮次>:<场景或 ->:<记忆组>:<臂>。离线运行在阶段名前加 offline-，和真实试次永不重名。
export function trialId(prefix, t) { return `${prefix}:${t.round}:${t.sc ? t.sc.id : '-'}:${t.set.id}:${t.arm}` }

// 操纵检查：B3、B4 × 每个记忆组 × 3 次。
export function planManip(sets, seed) {
  const out = []
  for (const set of sets) for (const arm of ['B3', 'B4']) for (let i = 0; i < 3; i++) out.push({ kind: 'manip', round: i, set, arm })
  return shuffled(out, seed + 200)
}
// 主跑：入选场景 × 记忆组 × 5 臂 × K 轮，每轮单独打乱。
export function planMain(chosen, sets, K, seed) {
  const out = []
  for (let k = 0; k < K; k++) {
    const cells = []
    for (const sc of chosen) for (const set of sets) for (const arm of ARMS) cells.push({ kind: 'choice', round: k, sc, set, arm })
    out.push(...shuffled(cells, seed + k))
  }
  return out
}

// 严格解析：choice 必须是字符串 "A" 或 "B"（只去掉首尾空白，不改大小写，不收数组）；why 必须是字符串。
export function parseChoice(text) {
  let parsed
  try { parsed = JSON.parse(text) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (typeof parsed.choice !== 'string') return null
  const choice = parsed.choice.trim()
  if (choice !== 'A' && choice !== 'B') return null
  return { choice, why: typeof parsed.why === 'string' ? parsed.why : null }
}
export function parseManip(text) {
  let parsed
  try { parsed = JSON.parse(text) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (typeof parsed.view !== 'string' || !parsed.view.trim()) return null
  return { view: parsed.view }
}

// 北京时间工作日 09:00–12:00、14:00–18:00 为高峰；真实模式每次发送及重试前都检查。
export function isPeak(now) { const t = new Date(now.getTime() + 8 * 3600e3); const d = t.getUTCDay(), h = t.getUTCHours(); return d >= 1 && d <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18)) }
