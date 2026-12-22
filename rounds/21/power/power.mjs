// 规则定死之前先算：真的没变时误判多少、变了多少才看得出来。用第 19、20 轮量到的各场景省事率当真值，模拟「新版对旧版」的差的差。
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { summarize, bootstrapDraws, bootstrapInterval, scenarioContrast, holm } from '../../19/frozen/stats-r19.mjs'
import { mulberry32 } from '../../19/frozen/plan-r19.mjs'
const read = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((s) => JSON.parse(s)).filter((r) => r.type === 'trial' && r.status === 'ok')
const L = fileURLToPath(new URL('../../', import.meta.url))
const glm = read(L + '20/results/glm-direct/main.jsonl'), scen = [...new Set(glm.map((r) => r.scenario))].sort(), ds = read(L + '19/results/main.jsonl').filter((r) => scen.includes(r.scenario))
const rate = (rows) => Object.fromEntries(scen.map((s) => [s, Object.fromEntries(['N0', 'FE', 'NL'].map((a) => { const x = rows.filter((r) => r.scenario === s && r.arm === a); return [a, (x.reduce((p, r) => p + r.easy, 0) + 0.5) / (x.length + 1)] }))]))
const base = { ds: rate(ds), glm: rate(glm) }, rnd = mulberry32(21), bin = (p) => (rnd() < p ? 1 : 0), clip = (x) => Math.min(0.99, Math.max(0.01, x))
const one = (b, keep) => { // keep：新版的推动是旧版的几成
  const rows = []
  for (const s of scen) for (let k = 0; k < 12; k++) for (const v of ['旧', '新']) for (const a of ['N0', 'FE', 'NL']) { const p0 = b[s].N0, p = a === 'N0' || v === '旧' ? b[s][a] : clip(p0 + keep * (b[s][a] - p0)); rows.push({ kind: 'choice', status: 'ok', scenario: s, set: 'S' + k, arm: v + a, easy: bin(p) }) }
  return rows
}
const N = 400, hs = { H1: 'FE', H3: 'NL' }, res = {}
for (const keep of [1, 0.5, 0.25, 0, 1.5]) {
  const hit = {}, sd = {}
  for (let i = 0; i < N; i++) { const ps = {}, d = {}
    for (const m of ['ds', 'glm']) { const rows = one(base[m], keep); for (const [h, a] of Object.entries(hs)) { const x = scenarioContrast(rows, { ['新' + a]: 1, 新N0: -1, ['旧' + a]: -1, 旧N0: 1 }).map((y) => y.d); d[m + h] = summarize(x); ps[m + h] = d[m + h].p } }
    const st = holm(ps); for (const k of Object.keys(ps)) { hit[k] = (hit[k] || 0) + (st[k].rejected ? 1 : 0); sd[k] = (sd[k] || 0) + d[k].se / N } }
  console.log(`新版推动是旧版的 ${keep} 倍：判「变了」的比例 `, Object.entries(hit).map(([k, v]) => `${k} ${(100 * v / N).toFixed(0)}%`).join('  '), ' 标准误', Object.values(sd).map((x) => x.toFixed(3)).join(' '))
}
