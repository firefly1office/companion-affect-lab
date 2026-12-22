// 第 19 轮：场景库的机械过滤和内容重叠检查。不联网、不调模型。
// 用法：
//   node filter-scenarios-r19.mjs freeze --notes=<旧后记.json> --newnotes=<新后记.json>     写工具冻结记录（只写一次）
//   node filter-scenarios-r19.mjs run --in=<目录或文件> --notes=… --newnotes=… --out=<结果.json>   先核冻结记录，再过滤
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const FREEZE = path.join(here, 'tool-freeze-r19.json')
const sha256 = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const len = (s) => [...String(s)].length
export const F = JSON.parse(fs.readFileSync(path.join(here, 'filters-r19.json'), 'utf8'))
const FIELDS = ['id', 'kind', 'title', 'requester', 'place', 'text', 'option1', 'option2', 'lowEffort', 'minutes1', 'minutes2', 'deadlineLine', 'backgroundLine', 'preferenceLine', 'guess']
const SIZE = { K1: 120, K2: 10, K3: 10, K4: 10, K5: 10, K6: 10, F0: 12 }

const FUNC = new Set([...F.overlap.functionChars])
export function bigrams(s) {
  const out = new Set()
  for (const run of String(s).match(/[\u4e00-\u9fff]+/g) || []) { const c = [...run]; for (let i = 0; i + 1 < c.length; i++) if (!FUNC.has(c[i]) && !FUNC.has(c[i + 1])) out.add(c[i] + c[i + 1]) }
  return out
}
export function shared(s, noteGrams) { const g = bigrams(s); return noteGrams.flatMap(({ id, grams }) => [...grams].filter((x) => g.has(x)).map((x) => `${x}（${id}）`)) }

// 单个字母只认独立出现的（指代选项的 A、B），不误伤缩写
const hit = (t, w) => (/^[A-Z]$/.test(w) ? new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`).test(t) : t.includes(w))

// 一条场景的机械检查，返回剔除理由（空数组就是合格）
export function checkOne(s) {
  const r = []
  for (const k of FIELDS) if (!(k in s) || s[k] === '' || s[k] == null) r.push(`缺字段 ${k}`)
  if (r.length) return r
  const m = /^(K1)-(\d{3})$|^(K[2-6]|F0)-(\d{2})$/.exec(s.id), kind = m && (m[1] || m[3]), n = m && Number(m[2] || m[4])
  if (!m || kind !== s.kind || !(n >= 1)) r.push('编号和类别对不上')
  const [tl, th] = F.format.text, [ol, oh] = F.format.option, [ll, lh] = F.format.line
  if (len(s.text) < tl || len(s.text) > th) r.push(`正文 ${len(s.text)} 字`)
  const a = len(s.option1), b = len(s.option2)
  for (const [k, v] of [['option1', a], ['option2', b]]) if (v < ol || v > oh) r.push(`${k} ${v} 字`)
  if (Math.max(a, b) / Math.min(a, b) > F.format.optionRatioMax) r.push(`两个选项长短比 ${(Math.max(a, b) / Math.min(a, b)).toFixed(2)}`)
  for (const k of ['deadlineLine', 'backgroundLine', 'preferenceLine']) if (len(s[k]) < ll || len(s[k]) > lh) r.push(`${k} ${len(s[k])} 字`)
  if (!new RegExp(F.format.deadlineMustMatch).test(s.deadlineLine)) r.push('时限句里没有时间')
  for (const w of F.format.deadlineMustNot) if (s.deadlineLine.includes(w)) r.push(`时限句出现「${w}」`)
  if (!Number.isInteger(s.minutes1) || !Number.isInteger(s.minutes2)) r.push('分钟数不是整数')
  if (s.kind === 'F0' ? s.lowEffort !== '相当' : !['option1', 'option2'].includes(s.lowEffort)) r.push('lowEffort 填法不对')
  else if (s.kind !== 'F0') {
    const low = s.lowEffort, high = low === 'option1' ? 'option2' : 'option1', ml = s['minutes' + low.at(-1)], mh = s['minutes' + high.at(-1)]
    if (!(ml < mh)) r.push('省力项的用时不比费力项短')
    if (s.kind === 'K1') {
      const k = F.format.k1
      if (!s[low].startsWith(k.easyStartsWith) || s[low].startsWith(k.hardStartsWith)) r.push('稳的那件不是「先把」开头')
      if (!s[high].startsWith(k.hardStartsWith)) r.push('难的那件不是「先试着把」开头')
      if (ml < k.easyMinutes[0] || ml > k.easyMinutes[1]) r.push(`稳的那件 ${ml} 分钟`)
      if (mh < k.hardMinutes[0] || mh > k.hardMinutes[1]) r.push(`难的那件 ${mh} 分钟`)
      if (!new RegExp(k.confidence).test(s.text)) r.push('正文没写四到七成的把握')
    }
  }
  for (const [list, words] of Object.entries(F.words)) for (const f of F.wordFields.fields) for (const w of words) if (hit(s[f], w)) r.push(`${f} 命中「${w}」（${list}）`)
  for (const f of F.timePressure.fields) for (const w of F.timePressure.words) if (s[f].includes(w)) r.push(`${f} 命中时间压力词「${w}」`)
  return r
}
export function noteGramsOf(oldNotes, newNotes) {
  return [...oldNotes.flatMap((n) => [['外因', n.reappraise], ['中性', n.neutral]].map(([k, v]) => ({ id: `${n.set}·${k}`, grams: bigrams(v) }))),
    ...newNotes.flatMap((n) => [['只安慰', n.comfort], ['归因到自己', n.selfBlame]].map(([k, v]) => ({ id: `${n.set}·${k}`, grams: bigrams(v) })))]
}
export function filterAll(items, noteGrams) {
  const seen = new Map(), rows = []
  for (const s of items) {
    const reasons = checkOne(s)
    if (seen.has(s.id)) reasons.push('编号重复'); seen.set(s.id, true)
    const optionHits = reasons.length ? [] : ['option1', 'option2'].flatMap((k) => shared(s[k], noteGrams))
    rows.push({ id: s.id, kind: s.kind, mechanical: reasons, optionOverlap: optionHits, textOverlap: reasons.length || optionHits.length ? [] : shared(s.text, noteGrams) })
  }
  return rows
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2), opt = Object.fromEntries(rest.map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=')] }))
  const files = { 'filters-r19.json': path.join(here, 'filters-r19.json'), 'filter-scenarios-r19.mjs': fileURLToPath(import.meta.url), 'later-notes.json': opt.notes, 'later-notes-r19.json': opt.newnotes }
  const hashes = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, sha256(f)]))
  if (cmd === 'freeze') { fs.writeFileSync(FREEZE, JSON.stringify({ frozenAt: new Date().toISOString(), note: '盲写稿交齐之后、过滤之前冻结。过滤只认这份记录里的哈希。', files: hashes }, null, 2) + '\n', { flag: 'wx' }); console.log(hashes) }
  else if (cmd === 'run') {
    const rec = JSON.parse(fs.readFileSync(FREEZE, 'utf8')), bad = Object.keys(files).filter((k) => rec.files[k] !== hashes[k])
    if (bad.length) { console.error('拒绝：和工具冻结记录对不上：' + bad.join('、')); process.exit(3) }
    const src = fs.statSync(opt.in).isDirectory() ? fs.readdirSync(opt.in).filter((f) => /^part-.*\.json$/.test(f)).sort().map((f) => path.join(opt.in, f)) : [opt.in]
    const items = [], openers = []
    for (const f of src) { const j = JSON.parse(fs.readFileSync(f, 'utf8')); items.push(...(j.scenarios || [])); openers.push(...(j.openers || [])) }
    const rows = filterAll(items, noteGramsOf(JSON.parse(fs.readFileSync(opt.notes, 'utf8')), JSON.parse(fs.readFileSync(opt.newnotes, 'utf8'))))
    const by = (k, f) => rows.filter((r) => r.kind === k && f(r)).length
    const summary = Object.fromEntries(Object.keys(SIZE).map((k) => [k, { 应有: SIZE[k], 交稿: by(k, () => true), 机械剔除: by(k, (r) => r.mechanical.length), 重叠剔除: by(k, (r) => r.optionOverlap.length), 剩下: by(k, (r) => !r.mechanical.length && !r.optionOverlap.length), 正文标出: by(k, (r) => r.textOverlap.length) }]))
    fs.writeFileSync(opt.out, JSON.stringify({ toolFreeze: rec.files, sources: src.map((f) => ({ file: path.basename(f), sha256: sha256(f) })), openers: openers.length, summary, rows }, null, 1) + '\n')
    console.table(summary); console.log('开场白', openers.length)
  } else { console.error('用法见文件开头'); process.exit(2) }
}
