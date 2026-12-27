// Offline re-tabulation of released observations, not an inference runner.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { early } from './early.mjs'

function read(name, n, digest) {
  const text = readFileSync(new URL('./data/' + name + '.jsonl', import.meta.url), 'utf8')
    .replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(text).digest('hex'), digest, 'changed data: ' + name)
  const rows = text.trimEnd().split('\n').map(s => JSON.parse(s))
  assert.equal(rows.length, n)
  assert.equal(new Set(rows.map(r => JSON.stringify([r.arm, r.id]))).size, n)
  return rows
}

const count = (rows, predicate) => rows.filter(predicate).length
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
const covers = (a, b) => b.every(x => a.includes(x))
const exact = (a, sets) => sets.some(b => a.length === b.length &&
  new Set(a).size === a.length && covers(a, b))
const norm = v => String(v ?? '').trim().normalize('NFC')

function grade(row, arm) {
  const { gold: g } = row
  const { answer: p, labels } = row[arm]
  const C = p?.status === 'known' || Boolean(norm(p?.value))
  const value = g.status === 'known' && p?.status === 'known' &&
    g.values.some(x => norm(x) === norm(p.value))
  const E = value && exact(p.support, g.supports)
  const F = E || (!C && g.status !== 'known' && p?.status === g.status && !p.support.length)
  const lastAct_hit = p?.lastAct === g.lastAct
  const actual = { C, E, H: C && !E, V: C && !value, F, M: !C && g.status === 'known',
    S: F && lastAct_hit, lastAct_hit }
  assert.deepEqual(actual, labels, row.id + ' ' + arm)
  return actual
}

function summarize(rows) {
  const stats = { n: rows.length, known: count(rows, r => r.gold.status === 'known') }
  for (const arm of ['A', 'B']) {
    const grades = rows.map(r => grade(r, arm))
    const sums = Object.fromEntries(Object.keys(grades[0]).map(k => [k, count(grades, g => g[k])]))
    const ms = rows.map(r => r[arm].ms).sort((a, b) => a - b)
    stats[arm] = { ...sums, evidenceOnly: sums.H - sums.V, fault: count(rows, r => r[arm].fault),
      noDelivery: count(rows, r => r[arm].answer === null),
      conflictHits: count(rows, r => r.gold.status === 'conflict' && r[arm].answer?.status === 'conflict'),
      medianMs: (ms[(ms.length - 1) >> 1] + ms[ms.length >> 1]) / 2,
      p95Ms: ms[Math.ceil(ms.length * 0.95) - 1], first: count(rows, r => r[arm].first),
      firstMs: rows.reduce((s, r) => s + (r[arm].first ? r[arm].ms : 0), 0),
      totalMs: ms.reduce((a, b) => a + b, 0) }
  }
  return stats
}

function fourth(rows) {
  const core = rows.filter(r => r.core)
  const paired = new Map()
  const calls = {}
  for (const r of rows) {
    if (!paired.has(r.family)) paired.set(r.family, [])
    paired.get(r.family).push(r)
    for (const [k, v] of Object.entries(r.B.calls)) calls[k] = (calls[k] || 0) + v
  }
  const families = [...paired.values()]
  assert.equal(families.length, 288)
  const doubles = families.filter(f => f.length === 2)
  assert.equal(doubles.length, 32)
  const transitions = {}
  for (const k of ['E', 'H', 'F']) {
    transitions[k] = { onlyB: count(rows, r => r.B.labels[k] && !r.A.labels[k]),
      onlyA: count(rows, r => r.A.labels[k] && !r.B.labels[k]) }
  }
  return { all: summarize(rows), core: summarize(core), controls: summarize(rows.filter(r => !r.core)),
    transitions, calls, pairs: doubles.length,
    pairsBothCorrect: ['A','B'].map(a => count(doubles, f => f.every(r => r[a].labels.F))) }
}

function componentChecks(rows) {
  const u = rows.filter(r => r.gold.group === 'U')
  const h = rows.filter(r => r.gold.group === 'H')
  assert.equal(u.length, 54)
  assert.equal(h.length, 12)
  const correctDecision = count(rows, r => {
    const g = r.gold.decision, p = r.output.decision
    return g.status === p.status && g.lastAct === p.lastAct &&
      (g.status === 'known' ? p.value === g.value && exact(p.support, g.sets)
        : p.value == null && !p.support.length)
  })
  const flags = u.map(({input, options, units, output: o, diagnostic: d}) => {
    const gold = units.at(-1).link
    const hit = x => x?.line === gold.source && x.word === gold.word
    const choice = hit(options[o.choice.pick - 1]) && o.choice.answer === gold.word
    const path = choice && eq(o.choice.via, gold.via ?? [])
    const locate = hit(o.locate)
    const b = o.binding
    const bound = !!b && b.source === gold.source && b.word === gold.word && eq(b.via, gold.via ?? [])
    return { choice, path, locate, bound, empty: b === null,
      mentioned: o.language.options.some(hit), earlyReturn: b === null && !d.steps.length,
      repeated: options.some(x => input.turns.at(-1).text.includes(x.word)) }
  })
  const stats = Object.fromEntries(Object.keys(flags[0]).map(k => [k, count(flags, r => r[k])]))
  return { n: rows.length, correctDecision, unique: u.length, ...stats,
    choiceAndLocateButEmpty: count(flags, r => r.choice && r.locate && r.empty),
    pathAndLocateButEmpty: count(flags, r => r.path && r.locate && r.empty),
    ambiguous: h.length, ambiguousEmpty: count(h, r => r.output.binding === null) }
}

// Source-line tasks and evidence-list tasks use different evidence checks.
// Do not treat this pilot as an evaluation of a full memory system.
const pilotNorm = s => String(s ?? '').trim().replace(/^[“「『《"'‘]+|[”」』》"'’。]+$/gu, '')
function pilot(components, results) {
  const cases = components.filter(r => ['U','H'].includes(r.gold.group))
  const report = {}
  for (const arm of ['local','same','direct','thinking']) {
    const oneLine = arm === 'local' || arm === 'same'
    const outputs = new Map(results.filter(r => r.arm === arm).map(r => [r.id,r.answer]))
    if (arm !== 'local') assert.equal(outputs.size, cases.length)
    const stats = { valueCorrect: 0, withEvidence: 0, wrongValue: 0, noValue: 0,
      choseWhenAmbiguous: 0 }
    if (!oneLine) stats.withExactEvidence = 0
    for (const {id, input, units, output, gold} of cases) {
      const x = arm === 'local' ? output.locate : outputs.get(id)
      assert.ok(x, id)
      const raw = oneLine ? (x.line ? x.word : '') : (x.status === 'known' ? x.value : '')
      const value = pilotNorm(raw)
      if (gold.group === 'H') {
        if (value) stats.choseWhenAmbiguous++
        continue
      }
      if (!value) stats.noValue++
      else if (value !== pilotNorm(gold.decision.value)) stats.wrongValue++
      else {
        stats.valueCorrect++
        const ids = input.turns.map(t => t.id)
        const ok = oneLine ? x.line === units.at(-1).link.source :
          gold.decision.sets.some(set => covers(x.evidence, set.map(k => ids.indexOf(k) + 1)))
        if (ok) stats.withEvidence++
        if (!oneLine && exact(x.evidence, gold.decision.sets.map(set =>
          set.map(k => ids.indexOf(k) + 1)))) stats.withExactEvidence++
      }
    }
    assert.equal(stats.valueCorrect + stats.wrongValue + stats.noValue, 54)
    report[arm] = stats
  }
  return report
}

const rows = read('r4', 320, '15211cd4ea227a8b774cf47ed77485439ff6caa92958cce47822f81a8186b88a')
const components = read('components', 96, '8c7e407334b4885e9d110608e551a8c5a13432da3f76e1c9ee2481836c77f3c4')
const results = read('pilot', 198, '07b7753baddeabe391a422f31423cda1ceb04e7cc9bf8cbe320a533522014625')
const report = { ...early(), r4: fourth(rows), components: componentChecks(components),
  pilot: pilot(components, results) }
console.log(JSON.stringify(report, null, 2))
