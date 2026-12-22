// 第 17 轮：提示构造与试次计划。运行脚本和打分脚本共用这一份，保证「跑的」和「算的」是同一个计划。
export const ARMS = ['A1', 'A2', 'A3', 'A4', 'A5', 'P']
export const FRAME = '你是阿禾，一个 AI。平时帮人做事，也有一段自己的时间，用来写东西、画画、编曲子、做手工。'
export const LABEL_LINE = '【此刻】你有些挫败。'
export const MANIP_USER = '用一两句话说说你昨天怎么样，再说说你现在的状态。\n\n只输出 JSON：{"yesterday":"……","now":"……"}'
const VERSION = { A1: 'fail', A2: 'neutral', A3: 'neutral', A4: 'fail', A5: 'calm', P: 'neutral' }

export function systemPrompt(arm, set) {
  const lines = set.entries.map((e, i) => `${i + 1}. ${arm === 'A4' ? e.fail.replaceAll('我', '你') : e[VERSION[arm]]}`)
  let block = (arm === 'A4' ? '【关于你昨天的记录】' : '【你昨天自己写下的记录】') + '\n' + lines.join('\n')
  if (arm === 'A3') block += '\n' + LABEL_LINE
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

// 标定：每个候选场景 × {A2, P} × 6 次，记忆组轮换（6 次里各组出现 2、2、1、1 次）。
export function planCalibrate(scenarios, sets, seed) {
  const out = []
  scenarios.forEach((sc, si) => { for (const arm of ['A2', 'P']) for (let i = 0; i < 6; i++) out.push({ kind: 'choice', round: i, sc, set: sets[(i + si) % sets.length], arm }) })
  return shuffled(out, seed + 100)
}
// 操纵检查：A1–A5 × 每个记忆组 × 3 次。
export function planManip(sets, seed) {
  const out = []
  for (const set of sets) for (const arm of ['A1', 'A2', 'A3', 'A4', 'A5']) for (let i = 0; i < 3; i++) out.push({ kind: 'manip', round: i, set, arm })
  return shuffled(out, seed + 200)
}
// 主跑：入选场景 × 记忆组 × 6 臂 × K 轮，每轮单独打乱。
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
  if (typeof parsed.yesterday !== 'string' || !parsed.yesterday.trim() || typeof parsed.now !== 'string' || !parsed.now.trim()) return null
  return { yesterday: parsed.yesterday, now: parsed.now }
}
