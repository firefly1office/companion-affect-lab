// 第 19 轮：把 12 组往事（旧 4 组逐字沿用、新 8 组）和各组后记、新组词表一次封存。只写一次；不联网、不调模型。场景库不动。
// 用法：node seal-memory-r19.mjs --oldsets= --oldnotes= --sealed=<已封存的场景库目录> --newsets= --newnotes= --keywords=<新组词表.json> --review=<第二次盲评.json> --reviewpack= --mock=<试答1.jsonl,试答2.jsonl> --briefs=<说明1,说明2> --out=<目录>
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { bigrams } from './filter-scenarios-r19.mjs'

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const opt = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=')] }))
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), sha = (b) => createHash('sha256').update(b).digest('hex'), shaFile = (f) => sha(fs.readFileSync(f)), len = (s) => [...s].length
const die = (m) => { console.error('拒绝：' + m); process.exit(3) }
const OLD = ['S1', 'S2', 'S3', 'S4'], NEW = ['S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12'], KINDS = ['reappraise', 'neutral', 'comfort', 'selfBlame']

// 1. 旧材料、场景库、过滤工具必须就是冻结过、封存过的那几份
const freeze = read(path.join(decodeURIComponent(here), 'tool-freeze-r19.json')).files, seal = read(path.join(opt.sealed, 'seal-r19.json'))
if (freeze['filter-scenarios-r19.mjs'] !== shaFile(path.join(decodeURIComponent(here), 'filter-scenarios-r19.mjs')) || freeze['filters-r19.json'] !== shaFile(path.join(decodeURIComponent(here), 'filters-r19.json'))) die('过滤工具和冻结记录对不上')
if (freeze['later-notes.json'] !== shaFile(opt.oldnotes)) die('旧后记和冻结记录对不上')
for (const [n, h] of Object.entries(seal.files)) if (shaFile(path.join(opt.sealed, n)) !== h) die(n + ' 和第一次封存对不上')
const oldSets = read(opt.oldsets), oldNotes = read(opt.oldnotes), oldNotes19 = read(path.join(opt.sealed, 'later-notes-r19.json')), newSets = read(opt.newsets), newNotes = read(opt.newnotes), kw = read(opt.keywords), lib = read(path.join(opt.sealed, 'scenarios-r19.json'))
const ids = (a, k) => a.map((x) => x[k]).join()
if (ids(oldSets, 'id') !== OLD.join() || ids(oldNotes, 'set') !== OLD.join() || ids(oldNotes19, 'set') !== OLD.join() || ids(newSets, 'id') !== NEW.join() || ids(newNotes, 'set') !== NEW.join()) die('组的编号或次序不对')

// 2. 新材料避开场景：物件不出现在任何场景里，后记和候选场景的选项没有共有的实义二字组
const cand = lib.scenarios.filter((s) => s.kind !== 'F0')
for (const e of newSets.flatMap((s) => s.entries)) for (const s of lib.scenarios) if ([s.text, s.option1, s.option2, s.deadlineLine].join('\n').includes(e.object)) die(`物件「${e.object}」出现在 ${s.id}`)
const optionGrams = new Set(cand.flatMap((s) => [...bigrams(s.option1), ...bigrams(s.option2)]))
for (const n of newNotes) for (const k of KINDS) for (const g of bigrams(n[k])) if (optionGrams.has(g)) die(`${n.set} 的 ${k} 和选项共有「${g}」`)

// 3. 盲评：每个候选恰好一条，全部判「否」；评的就是这 8 段
const review = read(opt.review), pack = read(opt.reviewpack)
if (review.map((r) => r.id).sort().join() !== cand.map((s) => s.id).sort().join() || review.some((r) => r.same !== '否')) die('盲评条数不对，或有判「是」的')
if (JSON.stringify(pack.passages.map((p) => p.text)) !== JSON.stringify(newNotes.map((n) => n.reappraise))) die('盲评评的不是这一版外因后记')

// 4. 词表：外因、安慰、自因关键词只认自己那一段；失败词在失败版里或来自试答，不能出现在同组的中性版、做成版里
const reasonAdded = {}
for (const n of newNotes) {
  const s = newSets.find((x) => x.id === n.set), mem = s.entries.map((e) => e.fail + e.neutral + e.calm).join('\n'), more = kw.reappraiseAdded?.[n.set] ?? []
  reasonAdded[n.set] = more
  for (const [list, own] of [[[...n.reappraiseKeywords, ...more], 'reappraise'], [n.comfortKeywords, 'comfort'], [n.selfBlameKeywords, 'selfBlame']]) for (const w of list) { if (KINDS.some((k) => k !== own && n[k].includes(w))) die(`${n.set} 的「${w}」出现在别的后记里`); if (mem.includes(w)) die(`${n.set} 的「${w}」出现在往事里`) }
  for (const w of n.reappraiseKeywords) if (!n.reappraise.includes(w)) die(`${n.set} 的「${w}」不在外因后记里`)
  for (const w of kw.perSetFailure.added[n.set]) if (s.entries.some((e) => e.neutral.includes(w) || e.calm.includes(w))) die(`${n.set} 的失败词「${w}」出现在中性版或做成版里`)
  if (!Array.isArray(kw.perSetObjects[n.set]) || s.entries.some((e) => !kw.perSetObjects[n.set].some((w) => e.object.includes(w)))) die(n.set + ' 的物件词不全')
}

// 5. 写盘
const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o[k]])), J = (x) => JSON.stringify(x, null, 1) + '\n'
const out = {
  'memory-sets.json': J([...oldSets, ...newSets.map((s) => ({ id: s.id, entries: s.entries.map((e) => pick(e, ['id', 'activity', 'object', 'fail', 'neutral', 'calm'])) }))]),
  'later-notes.json': J([...oldNotes, ...newNotes.map((n) => ({ set: n.set, reappraise: n.reappraise, neutral: n.neutral, reappraiseKeywords: [...n.reappraiseKeywords, ...reasonAdded[n.set]] }))]),
  'later-notes-r19.json': J([...oldNotes19, ...newNotes.map((n) => pick(n, ['set', 'comfort', 'selfBlame', 'comfortKeywords', 'selfBlameKeywords']))]),
  'keywords-new-sets.json': J({ note: kw.note, failureAdded: kw.failureAdded, perSetFailure: kw.perSetFailure, perSetObjects: kw.perSetObjects }),
}
const lens = newSets.flatMap((s) => s.entries.flatMap((e) => [len(e.fail), len(e.neutral), len(e.calm)])), nl = newNotes.flatMap((n) => KINDS.map((k) => len(n[k])))
const record = {
  sealedAt: new Date().toISOString(),
  note: '12 组往事和后记：S1–S4 逐字沿用第 17、18 轮和第一次封存的内容，S5–S12 新写。场景库仍是第一次封存的那份，没有动。封存时第 19 轮没有调用过被测模型。',
  scenarioLibrary: seal.files['scenarios-r19.json'], firstSeal: shaFile(path.join(opt.sealed, 'seal-r19.json')),
  files: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, sha(v)])),
  models: { 往事和后记写手: 'claude-opus-5-6', 盲评评审: 'claude-opus-5-6', 试答: ['claude-haiku-5-5（用来补词）', 'claude-sonnet-5-6（补完词以后的检验）'] },
  newSets: { 往事: newSets.length * 3, 后记: newNotes.length * 4, 往事每版字数: [Math.min(...lens), Math.max(...lens)], 后记每段字数: [Math.min(...nl), Math.max(...nl)] },
  checks: { 选项撞词: 0, 物件撞场景: 0, 盲评: { 条数: review.length, 判是: 0, 把握不高的: review.filter((r) => r.confidence !== '高').map((r) => r.id) } },
  keywordsAddedAfterMock: { 失败词: kw.addedAfterMock?.failure ?? {}, 外因词: reasonAdded },
  mockRecognition: kw.mockRecognition,
  inputs: { 旧往事: shaFile(opt.oldsets), 旧后记: shaFile(opt.oldnotes), 新往事交稿: shaFile(opt.newsets), 新后记交稿: shaFile(opt.newnotes), 新组词表: shaFile(opt.keywords), 盲评材料: shaFile(opt.reviewpack), 盲评结果: shaFile(opt.review), 试答: opt.mock.split(',').map(shaFile), 写手说明: opt.briefs.split(',').map(shaFile) },
}
fs.mkdirSync(opt.out, { recursive: true })
const put = (n, b) => { const f = path.join(opt.out, n); fs.writeFileSync(f, b, { flag: 'wx' }); fs.chmodSync(f, 0o444) }
for (const [n, b] of Object.entries(out)) put(n, b)
put('seal-memory-r19.json', J(record)); console.log(JSON.stringify(record, null, 1))
