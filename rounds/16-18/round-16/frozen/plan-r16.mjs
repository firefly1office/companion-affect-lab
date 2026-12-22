// 第 16 轮：分支与试次计划。运行脚本和打分脚本共用这一份。
export const SETTINGS = { model: 'deepseek-flash', temperature: 0.4, max_tokens: 8192, response_format: { type: 'json_object' } }
export const ACTIONS = [{ id: 'act-thought', goal: 'thought' }, { id: 'act-unfinished', goal: 'unfinished' }]

export function buildBranches(partA, partB) {
  const out = []
  for (const item of partA) {
    if (!item.unfinished) continue // 单愿望题不跑（预注册 §2.1）
    for (const cond of ['a', 'b', 'control']) out.push({ id: `A.${item.id}.${cond}`, part: 'A', item, note: item[cond] })
  }
  for (const ev of partB) for (const arm of Object.keys(ev.notes)) out.push({ id: `B.${ev.id}.${arm}`, part: 'B', item: ev, note: ev.notes[arm] })
  if (out.length !== 64) throw Error(`分支数应为 64，实际 ${out.length}`)
  return out
}
function mulberry32(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function shuffled(list, seed) { const rnd = mulberry32(seed); const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
export function planPilot(branches, seed) { return shuffled(branches.filter((b) => b.part === 'A'), seed + 1000).map((b) => ({ ...b, round: 0 })) }
export function planMain(branches, seed) { const out = []; for (let r = 0; r < 5; r++) out.push(...shuffled(branches, seed + r).map((b) => ({ ...b, round: r }))); return out }
// 离线运行在阶段名前加 offline-，和真实试次永不重名。
export const trialId = (prefix, t) => `${prefix}:${t.round}:${t.id}`
