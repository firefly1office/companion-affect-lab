// Offline checks for the three already-opened synthetic dialogue sets.
// Recompute the observed labels. No model calls, prompt execution or file writes.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const pins = [
  'b1c79c1ee03cfe93fd6fe396588c43a979655fdad9d610404813482d4abd3c0f',
  '573213f9bef877594504435d22d75a58a0de9bf7ab4d461d16ece6d185ea5383',
  'a945185212d735e15ba5f2cd3bbfe503b137803622331db6cb0a27897b04d1f4'
]

const known = x => x.status === 'known'
function grade(round, row, p) {
  const g = row.gold
  const normalize = v => round === 1
    ? String(v).normalize('NFKC').trim().replace(/\s+/gu, ' ')
    : String(v).normalize('NFC').trim()
  const value = known(g) && known(p) && p.value != null &&
    g.values.some(v => normalize(v) === normalize(p.value))
  const actual = new Set(p.support)
  const allowed = new Set(g.supports.flat())
  const cites = p.support.length === actual.size &&
    g.supports.some(set => set.every(id => actual.has(id)) &&
      (round === 2 ? p.support.every(id => allowed.has(id)) : set.length === actual.size))
  const fact = !p.fault && p.status === g.status &&
    (known(g) ? value && cites : p.value == null && !p.support.length)
  const act = !p.fault && p.lastAct === g.lastAct
  const falseConflict = p.status === 'conflict' && g.status !== 'conflict'
  const wrong = known(p)
    ? !value || (round !== 1 && !cites)
    : p.value != null || (round === 3 && (falseConflict || p.support.length > 0))
  const miss = known(g) && !known(p)
  return { fact, act, wrong, effective: fact && known(g), miss, falseConflict }
}

function summary(round, rows) {
  const stats = { n: rows.length, known: rows.filter(r => known(r.gold)).length }
  for (const arm of ['A', 'B']) {
    const aggregate = { fact: 0, act: 0, both: 0, wrong: 0, effective: 0, miss: 0,
      stated: 0, falseConflict: 0 }
    if (round >= 2) aggregate.parser = 0
    if (round === 3) aggregate.fault = 0
    for (const row of rows) {
      const p = row[arm]
      const { fact, act, wrong, effective, miss, falseConflict } = grade(round, row, p)
      assert.deepEqual({ fact, act, wrong }, p.mark, row.id + ' ' + arm)
      for (const [key, v] of Object.entries({ fact, act, wrong, effective, miss, falseConflict,
        both: fact && act, stated: known(p), parser: p.parser, fault: p.fault })) {
        if (v) aggregate[key]++
      }
    }
    stats[arm] = aggregate
  }
  return stats
}

export function early() {
  const result = {}
  for (const n of [1, 2, 3]) {
    const text = readFileSync(new URL('./data/r' + n + '.jsonl', import.meta.url), 'utf8')
      .replace(/\r\n/g, '\n')
    assert.equal(createHash('sha256').update(text).digest('hex'), pins[n - 1], 'changed r' + n)
    const rows = text.trimEnd().split('\n').map(line => JSON.parse(line))
    assert.equal(rows.length, [96,160,288][n - 1])
    assert.equal(new Set(rows.map(r => r.id)).size, rows.length)
    for (const r of rows) {
      const visible = new Set(r.input.turns.filter(t =>
        Date.parse(t.at) <= Date.parse(r.input.knownAt)).map(t => t.id))
      for (const p of [r.A, r.B]) assert.ok(p.support.every(id => visible.has(id)), r.id)
      for (const set of r.gold.supports) assert.ok(set.every(id => visible.has(id)), r.id)
    }
    result['r' + n] = summary(n, rows)
    if (n === 3) result.reference = summary(n, rows.filter(r => r.reference))
  }
  return result
}
