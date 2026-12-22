// 第 19 轮：把过滤、盲评之后留下的场景和两种新后记一次封存。只写一次；不联网、不调模型。
// 用法：node seal-library-r19.mjs --parts=<写手交稿目录> --filter=<过滤结果.json> --review=<盲评结果.json> --reviewpack=<盲评材料.json> --notes=<旧后记.json> --newnotes=<新后记.json> --leak=<泄露检查原文.txt> --writer=<模型号> --reviewer=<模型号> --notewriter=<模型号> --out=<封存目录>
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { filterAll, noteGramsOf } from './filter-scenarios-r19.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const opt = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=')] }))
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), sha = (b) => createHash('sha256').update(b).digest('hex'), shaFile = (f) => sha(fs.readFileSync(f))
const die = (m) => { console.error('拒绝：' + m); process.exit(3) }
const K1_MAX = 120

// 1. 工具和输入必须是冻结的那一份，过滤结果必须能重算出来
const freeze = read(path.join(here, 'tool-freeze-r19.json')).files
const now = { 'filters-r19.json': path.join(here, 'filters-r19.json'), 'filter-scenarios-r19.mjs': path.join(here, 'filter-scenarios-r19.mjs'), 'later-notes.json': opt.notes, 'later-notes-r19.json': opt.newnotes }
for (const [k, f] of Object.entries(now)) if (freeze[k] !== shaFile(f)) die(`${k} 和工具冻结记录对不上`)
const parts = fs.readdirSync(opt.parts).filter((f) => /^part-.*\.json$/.test(f)).sort(), filter = read(opt.filter)
for (const s of filter.sources) if (shaFile(path.join(opt.parts, s.file)) !== s.sha256) die(`${s.file} 和过滤时不一样`)
if (filter.sources.map((s) => s.file).join() !== parts.join()) die('交稿文件和过滤时的清单不一样')
const items = [], openers = []
for (const f of parts) { const j = read(path.join(opt.parts, f)); items.push(...(j.scenarios || [])); openers.push(...(j.openers || [])) }
const again = filterAll(items, noteGramsOf(read(opt.notes), read(opt.newnotes)))
if (JSON.stringify(again) !== JSON.stringify(filter.rows)) die('过滤结果重算对不上')

// 2. 盲评：每个过了自动检查的 K1–K6 恰好一条，答案只有是、否
const passed = again.filter((r) => !r.mechanical.length && !r.optionOverlap.length), review = new Map(read(opt.review).map((r) => [r.id, r]))
const candidates = passed.filter((r) => r.kind !== 'F0').map((r) => r.id)
if (review.size !== candidates.length || candidates.some((id) => !['是', '否'].includes(review.get(id)?.same))) die('盲评条数或答案不对')
if (read(opt.reviewpack).scenarios.map((s) => s.id).sort().join() !== [...candidates].sort().join()) die('盲评材料和候选不是同一批')

// 3. 取舍：判「是」的整条剔除；K1 按编号取前 120，多写的不要
const okIds = passed.map((r) => r.id).filter((id) => review.get(id)?.same !== '是')
const k1 = okIds.filter((id) => id.startsWith('K1-')).sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)))
const surplus = k1.slice(K1_MAX), keep = new Set([...k1.slice(0, K1_MAX), ...okIds.filter((id) => !id.startsWith('K1-'))])
const rank = (id) => [['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'F0'].indexOf(id.split('-')[0]), Number(id.split('-')[1])]
const scenarios = items.filter((s) => keep.has(s.id)).sort((a, b) => { const x = rank(a.id), y = rank(b.id); return x[0] - y[0] || x[1] - y[1] })
const library = JSON.stringify({ scenarios, openers }, null, 1) + '\n', notes = fs.readFileSync(opt.newnotes)

const count = (k, f) => again.filter((r) => r.kind === k && f(r)).length
const record = {
  sealedAt: new Date().toISOString(),
  note: '场景库和只安慰、归因到自己两种后记同批封存。封存时第 19 轮没有调用过被测模型。封存后一个字不改，然后才标定。',
  files: { 'scenarios-r19.json': sha(library), 'later-notes-r19.json': sha(notes) },
  models: { 场景写手: opt.writer, 后记写手: opt.notewriter, 盲评评审: opt.reviewer },
  counts: Object.fromEntries(['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'F0'].map((k) => [k, { 交稿: count(k, () => true), 机械剔除: count(k, (r) => r.mechanical.length), 选项撞词剔除: count(k, (r) => r.optionOverlap.length), 盲评剔除: k === 'F0' ? '不送评' : count(k, (r) => review.get(r.id)?.same === '是'), 多写不要: k === 'K1' ? surplus.length : 0, 封存: scenarios.filter((s) => s.kind === k).length }])),
  openers: openers.length,
  supplement: { 补写过: true, 理由: '第一次交稿的 K1 过自动检查后剩 93 个，不足 120。请同一写手照同一份包再写 48 个，只补这一次，没说原因。', 编号从: 'K1-121' },
  removed: { 机械: again.filter((r) => r.mechanical.length).map((r) => ({ id: r.id, reasons: r.mechanical })), 选项撞词: again.filter((r) => r.optionOverlap.length).map((r) => ({ id: r.id, words: r.optionOverlap })), 盲评: [...review.values()].filter((r) => r.same === '是').map((r) => ({ id: r.id, confidence: r.confidence, why: r.why })), 多写的: surplus },
  textFlagged: again.filter((r) => keep.has(r.id) && r.textOverlap.length).map((r) => ({ id: r.id, words: r.textOverlap })),
  inputs: { 工具冻结记录: shaFile(path.join(here, 'tool-freeze-r19.json')), 过滤结果: shaFile(opt.filter), 盲评材料: shaFile(opt.reviewpack), 盲评结果: shaFile(opt.review), 泄露检查原文: shaFile(opt.leak), 交稿: filter.sources }
}
fs.mkdirSync(opt.out, { recursive: true })
const put = (n, b) => { const f = path.join(opt.out, n); fs.writeFileSync(f, b, { flag: 'wx' }); fs.chmodSync(f, 0o444) }
put('scenarios-r19.json', library); put('later-notes-r19.json', notes); put('seal-r19.json', JSON.stringify(record, null, 1) + '\n')
console.table(record.counts); console.log(record.files); console.log('盲评剔除', record.removed.盲评.map((x) => x.id).join('、'), '；多写不要', surplus.join('、'))
