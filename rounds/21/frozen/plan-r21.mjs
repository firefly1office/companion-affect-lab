// 第 21 轮：材料、位置表、各阶段计划、严格解析和文件工具。从第 20 轮的 plan-r20.mjs 改来，改动见 docs/round-21-plan.md。
import fs from 'node:fs'
import {
  sha256, shuffled, joinNotes, readScenarios, requestBody, hashesOf, judgeResponse,
  costOf, worstCost, reasoningOf
} from '../../19/frozen/plan-r19.mjs'

export const CONFIG = JSON.parse(fs.readFileSync(new URL('./config-r21.json', import.meta.url), 'utf8'))
export const TAGS = Object.keys(CONFIG.configs)
export const STAGES = ['probe', 'manip', 'main']

const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const material = (name) => JSON.parse(fs.readFileSync(new URL(`../../19/frozen/材料/${name}`, import.meta.url), 'utf8'))

export function loadMaterials() {
  const sets = joinNotes(material('memory-sets.json'), material('later-notes.json'), material('later-notes-r19.json'))
  const all = readScenarios(material('scenarios-r19.json'))
  const byScenarioId = new Map(all.map((s) => [s.id, s]))
  for (const id of CONFIG.scenarios) if (!byScenarioId.has(id)) throw Error('缺少场景：' + id)
  const wanted = new Set(CONFIG.scenarios)
  const scenarios = all.filter((s) => wanted.has(s.id)).sort((a, b) => byId(a.id, b.id))
  if (scenarios.length !== CONFIG.scenarios.length) throw Error('场景编号重复')
  const others = all.filter((s) => s.kind === 'K1' && !s.control && !wanted.has(s.id)).sort((a, b) => byId(a.id, b.id)) // 预跑用：和主跑同类、但主跑不用的场景
  return { sets, scenarios, others }
}

export function cellTable(sc, sets) {
  const ordered = shuffled(sets, `${CONFIG.seed}|sets|${sc.id}`)
  const out = []
  for (let k = 0; k < ordered.length / 2; k++) {
    const pos = shuffled(['A', 'B'], `${CONFIG.seed}|pos|${sc.id}|${k}`)
    out.push({ set: ordered[2 * k], lowAt: pos[0] }, { set: ordered[2 * k + 1], lowAt: pos[1] })
  }
  return out
}

export function trialId(t) {
  return `r${CONFIG.round}:${t.model}:${t.stage}:${t.sc ? t.sc.id : '-'}:${t.set.id}:${t.arm}:${t.round}`
}

export function metaOf(t) {
  return {
    stage: t.stage,
    model: t.model,
    kind: t.kind,
    round: t.round,
    scenario: t.sc ? t.sc.id : null,
    class: t.sc ? t.sc.kind : null,
    set: t.set.id,
    arm: t.arm,
    lowAt: t.lowAt
  }
}

export function bodyOf(t) {
  return requestBody(t, CONFIG.configs)
}

// 整段不是合法 JSON 时（少写右括号、后面接着自言自语）：里面写明的 "choice" 只有一种就认，有两种不同的就算无效
function salvage(t, s) {
  if (t.kind !== 'choice') return s
  const said = [...s.matchAll(/"choice"\s*:\s*"\s*([AB])(?![A-Za-z])/g)].map((m) => m[1])
  if (new Set(said).size !== 1) return s
  return JSON.stringify({ choice: said[0], why: /"why"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(s)?.[1] ?? '' })
}

export function judge(t, text, finishReason) {
  let s = String(text).trim()
  const fence = /^```([A-Za-z]*)[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/.exec(s)
  if (fence && (fence[1] === '' || fence[1].toLowerCase() === 'json')) s = fence[2].trim()
  let v
  try { v = JSON.parse(s) } catch { return judgeResponse(t, salvage(t, s), finishReason) }
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.choice === 'string') {
    const hit = /^[AB](?![A-Za-z])/.exec(v.choice.trim())
    if (hit) {
      v.choice = hit[0]
      s = JSON.stringify(v)
    }
  }
  return judgeResponse(t, s, finishReason)
}

function ordered(list, stage, tag) {
  const sorted = list.slice().sort((a, b) => byId(trialId(a), trialId(b)))
  return shuffled(sorted, `${CONFIG.seed}|order|${stage}|${tag}`)
}

export function planProbe(mat) {
  if (mat.others.length < CONFIG.probe.arms.length * CONFIG.probe.perArm) throw Error('预跑用的场景不够')
  const pool = shuffled(mat.others, `${CONFIG.seed}|probe`)
  const out = {}
  for (const tag of TAGS) {
    const list = []
    CONFIG.probe.arms.forEach((arm, i) => {
      for (let r = 0; r < CONFIG.probe.perArm; r++) {
        list.push({
          stage: 'probe', model: tag, kind: 'choice', round: r + 1,
          sc: pool[i * CONFIG.probe.perArm + r],
          set: mat.sets[(CONFIG.probe.perArm * i + r) % mat.sets.length],
          arm, lowAt: r % 2 ? 'B' : 'A'
        })
      }
    })
    out[tag] = ordered(list, 'probe', tag)
  }
  return out
}

export function planManip(mat) {
  const out = {}
  for (const tag of TAGS) {
    const list = []
    for (const arm of CONFIG.manip.arms) {
      for (const set of mat.sets) {
        list.push({ stage: 'manip', model: tag, kind: 'manip', round: 1, sc: null, set, arm, lowAt: null })
      }
    }
    out[tag] = ordered(list, 'manip', tag)
  }
  return out
}

export function planMain(mat, groups) {
  const out = {}
  for (const [tag, G] of Object.entries(groups)) {
    if (!TAGS.includes(tag)) throw Error('没有这个配置代号：' + tag)
    if (!Number.isInteger(G) || G < 1 || G > mat.sets.length) throw Error('组数无效：' + tag)
    const list = []
    for (const sc of mat.scenarios) {
      for (const cell of cellTable(sc, mat.sets).slice(0, G)) {
        for (let r = 1; r <= (CONFIG.reps[tag] ?? 1); r++) { // 第二遍把两件事的位置对调
          const lowAt = r % 2 ? cell.lowAt : cell.lowAt === 'A' ? 'B' : 'A'
          for (const arm of CONFIG.arms) list.push({ stage: 'main', model: tag, kind: 'choice', round: r, sc, set: cell.set, arm, lowAt })
        }
      }
    }
    out[tag] = ordered(list, 'main', tag)
  }
  return out
}

const FILES = [
  '21/frozen/config-r21.json',
  '21/frozen/plan-r21.mjs',
  '21/frozen/run-r21.mjs',
  '21/frozen/score-r21.mjs',
  '19/frozen/plan-r19.mjs',
  '19/frozen/stats-r19.mjs',
  '19/frozen/score-r19.mjs',
  '19/frozen/arms-r19.json',
  '19/frozen/keywords-r19.json',
  '19/frozen/材料/memory-sets.json',
  '19/frozen/材料/later-notes.json',
  '19/frozen/材料/later-notes-r19.json',
  '19/frozen/材料/scenarios-r19.json'
]

export function codeFiles() {
  const root = new URL('../../', import.meta.url)
  return Object.fromEntries(FILES.map((rel) => [rel, textHash(fs.readFileSync(new URL(rel, root), 'utf8'))]))
}

// 换行写成 LF 还是 CRLF，算同一份
export const textHash = (s) => sha256(s.replace(/\r\n/g, '\n'))

export function codeHash() {
  return sha256(JSON.stringify(codeFiles()))
}

// 现在这一版，或者设定里登记过的早先版本（预跑、操纵检查的记录可以是早先版本留下的，主跑不行）
export const knownHash = (h) => h === codeHash() || Object.hasOwn(CONFIG.earlierVersions, h ?? '')

export function resultFile(dir, tag, stage) {
  return `${dir}/${tag}/${stage}.jsonl`
}

export function readJsonl(file) {
  if (!fs.existsSync(file)) return []
  const text = fs.readFileSync(file, 'utf8')
  if (text === '') return []
  const lines = text.split(/\r?\n/)
  if (lines[lines.length - 1] === '') lines.pop()
  return lines.map((line, i) => {
    try { return JSON.parse(line) }
    catch { throw Error(`${file} 第 ${i + 1} 行不是完整 JSON`) }
  })
}

export function spentTotal(dir) {
  if (!fs.existsSync(dir)) return 0
  let sum = 0
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    const sub = `${dir}/${d.name}`
    for (const f of fs.readdirSync(sub, { withFileTypes: true })) {
      if (!f.isFile() || !f.name.endsWith('.jsonl')) continue
      for (const row of readJsonl(`${sub}/${f.name}`)) {
        if (row?.type === 'trial' && typeof row.costYuan === 'number') sum += row.costYuan
      }
    }
  }
  return sum
}

export { costOf, worstCost, reasoningOf, hashesOf }
