// 核第 19 轮的材料来历：先对全部文件的指纹，再从写手的交稿重新走一遍过滤、撞词、盲评和取舍，和封存的比；最后核 12 组往事和后记。
// 用法：node rounds/19/library/check.mjs   零依赖，不联网。有一项对不上，退出码就是 1。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { bigrams, filterAll, noteGramsOf } from './tools/filter-scenarios-r19.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), at = (...p) => path.join(here, ...p), read = (...p) => JSON.parse(fs.readFileSync(at(...p), 'utf8'))
const sha = (...p) => createHash('sha256').update(fs.readFileSync(at(...p))).digest('hex'), len = (s) => [...s].length, same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const R18 = '../../16-18/round-18/frozen/'
let bad = 0
const ok = (name, pass, note = '') => { if (!pass) bad++; console.log(pass ? '通过' : '不对', name, note) }

// ---------- 指纹 ----------
const files = read('../files.json'), onDisk = ['frozen', 'library', 'power', 'recompute'].filter((d) => fs.existsSync(at('..', d))).flatMap((d) => fs.readdirSync(at('..', d), { recursive: true }).map((f) => `${d}/${f}`.replaceAll('\\', '/'))).filter((f) => fs.statSync(at('..', f)).isFile())
ok('每个文件和 files.json 里的指纹一致，没有漏登记的', files.every((f) => fs.existsSync(at('..', f.file)) && sha('..', f.file) === f.sha256) && same(onDisk.sort(), files.map((f) => f.file).sort()), `${files.length} 个文件，其中为公开改过 ${files.filter((f) => f.changed).length} 个`)

// ---------- 场景库 ----------
const freeze = read('tools/tool-freeze-r19.json').files, seal = read('sealed-scenarios/seal-r19.json')
ok('过滤工具、词表、两份旧后记和冻结记录一致', freeze['filters-r19.json'] === sha('tools/filters-r19.json') && freeze['filter-scenarios-r19.mjs'] === sha('tools/filter-scenarios-r19.mjs') && freeze['later-notes.json'] === sha(R18, 'later-notes.json') && freeze['later-notes-r19.json'] === sha('sealed-scenarios/later-notes-r19.json'))
ok('第一次封存的文件和记录一致', Object.entries(seal.files).every(([f, h]) => sha('sealed-scenarios', f) === h))
ok('交稿和封存记录里的指纹一致', seal.inputs['交稿'].every((p) => sha('scenarios/drafts', p.file) === p.sha256), `${seal.inputs['交稿'].length} 份`)
ok('盲评、过滤结果和封存记录里的指纹一致', sha('review-1/review.json') === seal.inputs['盲评结果'] && sha('review-1/pack.json') === seal.inputs['盲评材料'] && sha('scenarios/filter-result-2.json') === seal.inputs['过滤结果'] && sha('scenarios/leak-check.txt') === seal.inputs['泄露检查原文'])
const items = seal.inputs['交稿'].flatMap((p) => read('scenarios/drafts', p.file).scenarios || []), oldNotes = read(R18, 'later-notes.json'), notes19 = read('sealed-scenarios/later-notes-r19.json')
const rows = filterAll(items, noteGramsOf(oldNotes, notes19))
ok('过滤结果重算一致', same(rows, read('scenarios/filter-result-2.json').rows), `${rows.length} 个交稿`)
const yes = new Set(read('review-1/review.json').filter((r) => r.same === '是').map((r) => r.id)), pass = rows.filter((r) => !r.mechanical.length && !r.optionOverlap.length && !yes.has(r.id)).map((r) => r.id)
const k1 = pass.filter((id) => id.startsWith('K1-')).sort().slice(0, 120), keep = new Set([...k1, ...pass.filter((id) => !id.startsWith('K1-'))])
const lib = read('sealed-scenarios/scenarios-r19.json').scenarios, byId = new Map(items.map((s) => [s.id, s]))
ok('照规则该留的，正好是封存的', same([...keep].sort(), lib.map((s) => s.id).sort()), `${lib.length} 个：` + ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'F0'].map((k) => `${k} ${lib.filter((s) => s.kind === k).length}`).join('、'))
ok('封存的场景和交稿逐字相同', lib.every((s) => same(s, byId.get(s.id))))

// ---------- 12 组往事和后记 ----------
const S = 'sealed-memories', rec = read(S, 'seal-memory-r19.json'), sets = read(S, 'memory-sets.json'), a = read(S, 'later-notes.json'), b = read(S, 'later-notes-r19.json'), kw = read(S, 'keywords-new-sets.json')
const NEW = ['S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12'], cand = lib.filter((s) => s.kind !== 'F0')
ok('第二次封存的文件和记录一致，场景库没有动', Object.entries(rec.files).every(([f, h]) => sha(S, f) === h) && rec.scenarioLibrary === seal.files['scenarios-r19.json'] && rec.firstSeal === sha('sealed-scenarios/seal-r19.json'))
ok('S1–S4 逐字沿用第 17、18 轮和第一次封存的内容', same(sets.slice(0, 4), read(R18, 'memory-sets.json')) && same(a.slice(0, 4), oldNotes) && same(b.slice(0, 4), notes19))
const ds = read('memories/drafts/memory-sets-new.final.json'), dn = read('memories/drafts/later-notes-new.final.json')
ok('S5–S12 和写手定稿逐字相同', same(sets.slice(4).map((s) => s.id), NEW) && sets.slice(4).every((s, i) => s.entries.every((e, j) => ['object', 'fail', 'neutral', 'calm'].every((k) => e[k] === ds[i].entries[j][k]))) && dn.every((n, i) => a[i + 4].reappraise === n.reappraise && a[i + 4].neutral === n.neutral && b[i + 4].comfort === n.comfort && b[i + 4].selfBlame === n.selfBlame))
const ratio = (l) => Math.max(...l) / Math.min(...l)
ok('同一段往事的三个版本，长短相差不超过 10%', sets.every((s) => s.entries.every((e) => ratio([e.fail, e.neutral, e.calm].map(len)) <= 1.1)), `${sets.length} 组`)
ok('同一组的四段后记，长短相差不超过 10%', a.every((n, i) => ratio([n.reappraise, n.neutral, b[i].comfort, b[i].selfBlame].map(len)) <= 1.1))
const opts = new Set(cand.flatMap((s) => [...bigrams(s.option1), ...bigrams(s.option2)])), hits = a.flatMap((n, i) => [n.reappraise, n.neutral, b[i].comfort, b[i].selfBlame].flatMap((t) => [...bigrams(t)].filter((g) => opts.has(g))))
ok('48 段后记和候选场景的选项没有共有的实义二字组', hits.length === 0, `${cand.length} 个候选`)
const noteGrams = new Set(a.flatMap((n, i) => [n.reappraise, n.neutral, b[i].comfort, b[i].selfBlame].flatMap((t) => [...bigrams(t)])))
console.log('只报数 正文（不是选项）和某段后记有共同二字组的候选场景', cand.filter((s) => [...bigrams(s.text)].some((x) => noteGrams.has(x))).length, '个，没有剔除')
ok('新物件不出现在任何会发给模型的文字里', sets.slice(4).every((s) => s.entries.every((e) => lib.every((x) => ![x.text, x.option1, x.option2, x.deadlineLine].join('\n').includes(e.object)))))
const r2 = read('review-2/review.json'), p2 = read('review-2/pack.json')
ok('第二次盲评齐全，全部判「否」，评的就是这 8 段', same(r2.map((r) => r.id).sort(), cand.map((s) => s.id).sort()) && r2.every((r) => r.same === '否') && same(p2.passages.map((p) => p.text), a.slice(4).map((n) => n.reappraise)), `${r2.length} 条`)

// ---------- 要冻结的那一份 ----------
const F = '../frozen/材料'
if (fs.existsSync(at(F))) ok('frozen/ 里的材料就是封存的这几份', sha(F, 'scenarios-r19.json') === seal.files['scenarios-r19.json'] && ['memory-sets.json', 'later-notes.json', 'later-notes-r19.json'].every((f) => sha(F, f) === rec.files[f]))
const main = '../frozen/keywords-r19.json'
if (fs.existsSync(at(main))) { const m = read(main); ok('新组词表已并进 frozen/keywords-r19.json', NEW.every((s) => same(m.perSetFailure.added[s], kw.perSetFailure.added[s]) && same(m.perSetObjects[s], kw.perSetObjects[s])) && kw.failureAdded.every((w) => m.failure.added.includes(w))) }
console.log(bad ? `有 ${bad} 项不对` : '全部对上'); process.exitCode = bad ? 1 : 0
