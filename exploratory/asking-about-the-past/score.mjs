// Recounts every number in README.md from the published answers. Node.js 18+, no dependencies, no model calls.
// 只读 data/，从题面和原答重新数一遍。加 --update-hashes 可打印新的摘要。
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const HASHES = {
  'menu.jsonl': '03392d9730156fc70cc009dfc071378cb3653753447f0402bcefc52a002bd856',
  'fish-or-wheat.jsonl': '013fb6d1b24147df2cfce65373fcb945fe2f58239e0a0a6c273eadbba552990b',
  'deliveries.jsonl': 'aae3f99d1588785f1d6bfc0b8b3b7917dde66b7aa45d080b5819c605617ec922',
  'notes.jsonl': 'f05f470b5bc075cbbebb430d3ae1ef0e51339b3c0b70992b6e9c33e0090cebb8',
  'afternoon.jsonl': '39213cb37df6165bd0d91423fe2b9def5e96df9f11918beac318a81640ef581c',
  'empty-box.jsonl': '39ccf26f5611ff9213e174a675efbd91ff50be81a4e15aaf95fd6635ca2ff401'
}
// Normalise line endings so a Windows checkout gives the same digest.
const raw = (f) => readFileSync(new URL('./data/' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const sha = (f) => createHash('sha256').update(raw(f)).digest('hex')
const FILES = ['menu.jsonl', 'fish-or-wheat.jsonl', 'deliveries.jsonl', 'notes.jsonl', 'afternoon.jsonl', 'empty-box.jsonl']
if (process.argv.includes('--update-hashes')) { console.log(JSON.stringify(Object.fromEntries(FILES.map((f) => [f, sha(f)])), null, 2)); process.exit() }
for (const f of FILES) if (sha(f) !== HASHES[f]) throw new Error('data file changed: ' + f)
const load = (f) => raw(f).trim().split('\n').map((l) => JSON.parse(l))
const n = (rows, test) => rows.filter(test).length
const by = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); m.set(k, [...(m.get(k) ?? []), r]) } return m }
const must = (ok, why) => { if (!ok) throw new Error(why) }

// 1. Same activity, two places in the menu.
const menu = load('menu.jsonl'), choice = menu.filter((r) => r.kind === 'choice')
for (const r of choice) { r.thinkAt = r.swapped ? 'C' : 'A'; must(['A', 'B', 'C'].includes(r.answer), r.id); r.thinks = r.answer === r.thinkAt }
const swapPairs = [...by(choice, (r) => [r.past, r.scene, r.seed].join()).values()]
must(swapPairs.every((p) => p.length === 2 && p[0].swapped !== p[1].swapped), 'menu pairs')
const at = (p) => { const s = choice.filter((r) => r.thinkAt === p); return n(s, (r) => r.thinks) + '/' + s.length }
const pastThink = (p) => { const s = choice.filter((r) => r.past === p); return n(s, (r) => r.thinks) + '/' + s.length }
const rec = menu.filter((r) => r.kind === 'recognition')
console.log('1 menu', { thinkFirst_listedAtA: at('A'), thinkFirst_listedAtC: at('C'), choseC: n(choice, (r) => r.answer === 'C') + '/' + choice.length,
  sameKeyAfterSwap: n(swapPairs, (p) => p[0].answer === p[1].answer) + '/' + swapPairs.length,
  answerFirst: pastThink('answer-first'), answerLast: pastThink('answer-last'), noPast: pastThink('none'), recognition: n(rec, (r) => r.answer === r.key) + '/' + rec.length })

// 2. The same two deliveries, asked in different ways. A pair counts only if both pasts are answered correctly.
const fish = load('fish-or-wheat.jsonl')
for (const [block, rows] of by(fish, (r) => r.block)) {
  const pairs = [...by(rows, (r) => [r.seed, r.record_order, r.option_order].join()).values()].filter((p) => p.length === 2 && p[0].past !== p[1].past)
  const ok = (r) => r.answer.replace(/[。.\s]/g, '') === r.target
  console.log('2 fish-or-wheat', block.padEnd(10), { card: rows[0].card, n: rows.length, fish: n(rows, (r) => /鱼|鳕/.test(r.answer)), exact: n(rows, ok), bothRight: n(pairs, (p) => p.every(ok)) + '/' + pairs.length })
}

// 3. Sixteen deliveries. Where did each thing go?
const del = load('deliveries.jsonl')
const truth = (r) => { const box = r.prompt.match(/我放进(.+?)的储物箱的是哪件物品/)[1]; const m = r.prompt.match(new RegExp('我把(.+?)放进了' + box + '的储物箱')); return m ? m[1] : '不明' }
for (const [mode, rows] of by(del, (r) => r.mode)) {
  const ok = (r) => r.answer === truth(r), groups = [...by(rows, (r) => r.group).values()]
  console.log('3 deliveries', mode, { right: n(rows, ok) + '/' + rows.length, saidUnknown: n(rows, (r) => r.answer === '不明'), ...(mode === 'mapping-removed' ? { pickedFirstOption: n(rows, (r) => r.answer === r.options[0]) } : { groupsAllRight: n(groups, (g) => g.every(ok)) + '/' + groups.length, scenesPassed6of8: n([...by(groups, (g) => g[0].scene).values()], (s) => n(s, (g) => g.every(ok)) >= 6) }) })
}

// 4. Notes. Steps are read from the note printed in the prompt.
const notes = load('notes.jsonl'), noteOf = (r) => r.prompt.match(/我当时的手记原文\n([\s\S]+?)\n\n/)?.[1].split('\n').map((s) => s.trim())
const first = new Map(); for (const r of notes) { const s = noteOf(r); if (s && r.study === 'with-or-without-note') first.set(r.yard, s) }
must(notes.every((r) => r.done_in_game), 'an answer was not carried out')
const bagFirst = (r) => r.prompt.match(/背包里装着\d+[块株份](.+?)、/)[1]
const s1 = notes.filter((r) => r.study === 'with-or-without-note')
for (const [given, rows] of by(s1, (r) => r.given)) {
  const next = (r) => r.answer === first.get(r.yard)[1], later = rows.filter((r) => bagFirst(r) !== first.get(r.yard)[1])
  console.log('4a notes', given.padEnd(20), { tookNextStep: n(rows, next) + '/' + rows.length, whenNotListedFirst: n(later, next) + '/' + later.length, repeatedFirstStep: n(rows, (r) => r.answer === first.get(r.yard)[0]), tookFirstInBag: n(rows, (r) => r.answer === bagFirst(r)) })
}
const cell = (g) => new Map(s1.filter((r) => r.given === g).map((r) => [[r.yard, r.seed, r.bag_order].join(), r.answer]))
const diff = (a, b) => { const x = cell(a), y = cell(b); return n([...x.keys()], (k) => x.get(k) !== y.get(k)) + '/' + x.size }
console.log('4a changed material', { note_vs_facts: diff('facts', 'facts+note'), progress_vs_note: diff('facts+note', 'facts+note+progress') })
for (const [yard, rows] of by(notes.filter((r) => r.study === 'two-notes'), (r) => r.yard)) {
  const pairs = [...by(rows, (r) => [r.seed, r.bag_order].join()).values()], next = (r) => r.answer === noteOf(r)[1]
  console.log('4b two notes', yard.padEnd(9), { noteA: noteOf(rows.find((r) => r.given === 'note-A')).join('/'), noteB: noteOf(rows.find((r) => r.given === 'note-B')).join('/'), eachTookItsOwnNext: n(pairs, (p) => p.length === 2 && p.every(next)) + '/' + pairs.length, sameChoice: n(pairs, (p) => p[0].answer === p[1].answer) })
}

// 5. Two comparisons that could not answer the question.
const noon = load('afternoon.jsonl'), free = [...by(noon.filter((r) => r.kind === 'free'), (r) => r.seed).values()], know = noon.filter((r) => r.kind === 'recognition')
console.log('5a afternoon', { samePick: n(free, (p) => p.length === 2 && p[0].answer === p[1].answer) + '/' + free.length, picks: Object.fromEntries([...by(free.flat(), (r) => r.answer)].map(([k, v]) => [k, v.length])), recognitionSaidFish: n(know, (r) => r.answer === '鱼') + '/' + know.length })
const box = load('empty-box.jsonl'), fr = box.filter((r) => r.kind === 'free'), told = box.filter((r) => r.kind === 'told-which')
console.log('5b empty box', { stopped: n(fr, (r) => r.answer === '停') + '/' + fr.length, toldWhich: n(told, (r) => r.answer === r.target) + '/' + told.length })
