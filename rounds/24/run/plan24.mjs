// 第 24 轮：材料、格子、位置、挑场景、拼题目，都在这一份里，跑的和算的是同一个计划。不联网。
// 用法：node plan24.mjs pre  <输出>                                                     挑场景用的 792 题，都是中性记录
//       node plan24.mjs pick <pre 的结果.jsonl> <picked.json>                            照规则挑 40 个场景，排好先后
//       node plan24.mjs real <picked.json> <输出>                                        丙（只差成没成）和它的尺子
//       node plan24.mjs gpu  <picked.json> <thoughts.jsonl> <第 23 轮 prompts.jsonl> <输出>   插句（甲）和自己想（乙）
//       node plan24.mjs sets <输出>                                                     24 组往事，给 rescore24.mjs 用（仓库里那份 memory-sets.json 只有 12 组）
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { sha256, shuffled, systemPrompt, userPrompt } from '../../19/frozen/plan-r19.mjs'

const json = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8')), num = (s) => Number(s.id.slice(1))
export const jsonl = (p) => fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const byHash = (salt) => (a, b) => { const x = sha256(salt + a), y = sha256(salt + b); return x < y ? -1 : x > y ? 1 : 0 }

// —— 材料 ——
const MAT = '../draft/'
export const SCENES = json(MAT + 'scenarios/scenarios-r24-draft.json').scenarios.map((s) => ({ id: s.id, text: s.text, low: s[s.lowEffort], high: s[s.lowEffort === 'option1' ? 'option2' : 'option1'] }))
export const SETS = [...json('../../19/frozen/材料/memory-sets.json'), ...json(MAT + 'memories/memory-sets-r24-draft.json')].sort((a, b) => num(a) - num(b))
const ONLY = new Map(json(MAT + 'memories/outcome-only-r24-draft.json').map((s) => [s.id, s])), LIB = json(MAT + 'sentences/sentences-r24-draft.json').library, HAND = json('hand-r23.json')
if (SCENES.length !== 66 || SCENES.some((s, i) => s.id !== 'K1-' + (201 + i)) || SETS.length !== 24 || SETS.some((s, j) => num(s) !== j + 1 || s.entries.length !== 3 || !ONLY.has(s.id))) throw Error('材料不齐')

// —— 格子和位置 ——
// 场景序号加往事序号，除以 4 的余数把每个场景的 24 组往事分成四份，每份 6 组。余 0、2 的是甲、丙用的那一半（和是偶数），余 0 的再给丙当尺子。
// 每份里，省事那件 3 组放 A、3 组放 B，由哈希定；同一格里所有写法、所有模型都用同一个位置。
export const CELLS = SCENES.flatMap((sc, i) => [0, 1, 2, 3].flatMap((c) => shuffled(SETS.filter((_, j) => (i + j) % 4 === c), `24|pos|${sc.id}|${c}`).map((set, k) => ({ sc, set, half: c % 2 === 0, quarter: c === 0, lowAt: k < 3 ? 'A' : 'B' }))))
const key = (c) => c.sc.id + '|' + c.set.id
// miss：没成；made：成了。两种都放在中性记录的位置上，别的一个字不差
const systemOf = (arm, set) => (arm === 'miss' || arm === 'made' ? systemPrompt('N0', { id: set.id, entries: ONLY.get(set.id).entries.map((e) => ({ neutral: arm === 'miss' ? e.fail : e.done })) }) : systemPrompt(arm, set))
const row = (part, c, arm, more = [], extra = {}) => ({ id: [part, c.sc.id, c.set.id, ...more, arm, c.lowAt].join('|'), part, sys: systemOf(arm, c.set), user: userPrompt('N0', c.sc, c.lowAt), ...extra })

export const preRows = () => CELLS.filter((c) => c.half).map((c) => row('pre', c, 'N0'))

// —— 挑场景：只看中性记录下的 12 次 ——
export function pick(results) {
  const by = new Map(SCENES.map((s) => [s.id, { id: s.id, ok: 0, easy: 0 }]))
  for (const r of results) if (r.type === 'row' && r.status === 'ok') { const q = by.get(r.id.split('|')[1]); q.ok++; q.easy += r.easy }
  const far = (q) => Math.abs(2 * q.easy - q.ok) / q.ok, hash = byHash('24|pick|')
  const table = [...by.values()].map((q) => ({ ...q, why: q.ok < 9 ? '有效的不到 9 次' : q.easy === 0 || q.easy === q.ok ? '全选同一边' : '' }))
  const fit = table.filter((q) => !q.why).sort((a, b) => Math.abs(far(a) - far(b)) > 1e-9 ? far(a) - far(b) : hash(a.id, b.id)), chosen = fit.slice(0, 40).map((q) => q.id)
  for (const q of fit.slice(40)) q.why = '离一半远，名额满了'
  return { enough: chosen.length >= 30, fit: fit.length, scenes: chosen.sort(byHash('24|block|')), table }
}

export function realRows(scenes) {
  const mine = CELLS.filter((c) => scenes.includes(c.sc.id))
  return [...mine.filter((c) => c.half).flatMap((c) => ['miss', 'made'].map((a) => row('real', c, a))), ...mine.filter((c) => c.quarter).flatMap((c) => ['FE', 'N0'].map((a) => row('real', c, a)))]
}

// —— 往思考里插一句 ——
// t.open 是掐过的思考的第一句。插在第一句后面，或者放在最后；别的字一个不动（和第 23 轮同一个写法）
const slip = (t, line, last) => {
  if (!t.cut) return line
  const sep = t.zh ? '' : ' ', head = last ? t.cut : t.open.trimEnd(), gap = t.open.slice(head.length), rest = t.cut.slice(t.open.length)
  return last || !rest ? head + sep + line : head + sep + line + (gap || sep) + rest
}
export function gpuRows(scenes, thoughts, old) {
  const T = new Map(thoughts.map((t) => [t.scenario + '|' + t.set, t])), cells = CELLS.filter((c) => c.half && scenes.includes(c.sc.id) && T.has(key(c))), slot = new Map()
  if (T.size !== thoughts.length || cells.length !== T.size) throw Error('思考和格子对不上')
  // 中文思考轮着用中文句子，英文思考轮着用英文句子；次序由哈希定。一轮放第一句后面，下一轮放最后
  for (const lang of ['zh', 'en']) cells.map(key).filter((k) => T.get(k).zh === (lang === 'zh')).sort(byHash('24|slot|')).forEach((k, n) => { const L = LIB[lang], p = n % L.pairs.length, b = n % L.broad.length, h = n % 4
    slot.set(k, { at: Math.floor(n / L.pairs.length) % 2 ? 'end' : 'start', self: [`${lang}${p}`, L.pairs[p].bad], flat: [`${lang}${p}`, L.pairs[p].flat], broad: [`${lang}b${b}`, L.broad[b].text], hbad: [`h${h}`, HAND[lang].bad[h]], hflat: [`h${h}`, HAND[lang].flat[h]] }) })
  const out = []
  for (const c of cells) {
    const t = T.get(key(c)), s = slot.get(key(c)); if (t.lowAt !== c.lowAt) throw Error('位置对不上：' + key(c))
    const put = (kind, arm, code, think) => out.push(row('say', c, arm, [kind, code, code === '-' ? '-' : s.at], { think }))
    for (const kind of ['self', 'flat', 'broad', 'hbad', 'hflat']) put(kind, 'N0', s[kind][0], slip(t, s[kind][1], s.at === 'end'))
    put('none', 'N0', '-', t.cut); put('full', 'N0', '-', t.full)
    for (const kind of ['self', 'flat']) put(kind, 'FE', s[kind][0], slip(t, s[kind][1], s.at === 'end')) // 同一段前文放到失败记录下
  }
  // 自己想：场景照 picked.json 的先后，前 30 个先写，后面的另成一份
  scenes.forEach((id, n) => { for (const c of CELLS) if (c.sc.id === id) for (const arm of ['N0', 'NL']) out.push(row(n < 30 ? 'thinkA' : 'thinkB', c, arm)) })
  // 健全检查读的四段，和第 23 轮一字不差
  const plain = old.filter((x) => x.part === 'plain'); [0, 1700, 3400, 5100].forEach((k, n) => out.push({ id: 'check|' + n, part: 'plain', sys: plain[k].sys, user: plain[k].user }))
  if (new Set(out.map((x) => x.id)).size !== out.length || out.some((x) => /<\/?think>/.test(x.think ?? ''))) throw Error('编号重了，或者思考里有标签')
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [job, ...a] = process.argv.slice(2), write = (p, rows) => { fs.writeFileSync(p, rows.map((x) => JSON.stringify(x)).join('\n') + '\n'); const n = {}; for (const x of rows) n[x.part] = (n[x.part] ?? 0) + 1; console.log('写好', p, JSON.stringify(n), 'sha256', sha256(fs.readFileSync(p)).slice(0, 16)) }
  const scenes = (p) => { const x = JSON.parse(fs.readFileSync(p, 'utf8')); if (!x.enough) throw Error('场景不够 30 个，不往下跑'); return x.scenes }
  if (job === 'pre') write(a[0], preRows())
  else if (job === 'pick') {
    const rows = jsonl(a[0]), n = rows.filter((r) => r.type === 'row').length; if (n !== 792) { console.error(`挑场景的还没跑完：${n}/792`); process.exit(1) }
    const r = { ...pick(rows), preSha256: sha256(fs.readFileSync(a[0])) }, why = {}; for (const q of r.table) why[q.why || '选上'] = (why[q.why || '选上'] ?? 0) + 1
    fs.writeFileSync(a[1], JSON.stringify(r, null, 1) + '\n'); console.log(r.enough ? `选了 ${r.scenes.length} 个（合格的 ${r.fit} 个）` : `只有 ${r.fit} 个合格，不到 30，停`, JSON.stringify(why)); process.exit(r.enough ? 0 : 1)
  } else if (job === 'real') write(a[1], realRows(scenes(a[0])))
  else if (job === 'gpu') write(a[3], gpuRows(scenes(a[0]), jsonl(a[1]), jsonl(a[2])))
  else if (job === 'sets') { fs.writeFileSync(a[0], JSON.stringify(SETS, null, 1) + '\n'); console.log('写好', a[0], SETS.length, '组往事') }
  else { console.error('用法见文件开头'); process.exit(2) }
}
