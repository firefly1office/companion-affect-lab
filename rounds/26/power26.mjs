// 花钱之前先算：这样跑，能看清多少。每种情形编 R 遍假数据，用正式那份 score26.mjs 的 verdict 判。不联网，不花钱。
// 用法：node rounds/26/power26.mjs [R，默认 2000] [第几种情形，默认全部]
// 省事率在对数几率上编：场景自己的底子（第 24 轮这 26 个场景，平时 12 次里选了几次省事）＋ 推力（场景之间、往事之间不一样大）× 剩几成。
import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cells, scenes, SETS } from './plan26.mjs'
import { KS, WORDS, ai, human, line, own, sums, verdict, whole } from './score26.mjs'
const table = new Map(JSON.parse(fs.readFileSync(new URL('../24/results/pre/picked.json', import.meta.url), 'utf8')).table.map((x) => [x.id, x]))
const ex = (x) => 1 / (1 + Math.exp(-x)), lg = (p) => Math.log(p / (1 - p)), clip = (p) => Math.min(.985, Math.max(.015, p))
function rng(seed) {
  let s = seed >>> 0, z = null
  const u = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const n = () => { if (z !== null) { const x = z; z = null; return x } const r = Math.sqrt(-2 * Math.log(1 - u())), a = 2 * Math.PI * u(); z = r * Math.sin(a); return r * Math.cos(a) }
  const g = (k) => { if (k < 1) return g(k + 1) * (1 - u()) ** (1 / k); const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d); for (;;) { const x = n(), v = (1 + c * x) ** 3; if (v > 0 && Math.log(1 - u()) < .5 * x * x + d - d * v + d * Math.log(v)) return d * v } }
  return { u, n, beta: (a, b) => { const x = g(a), y = g(b); return x / (x + y) } }
}
// push 自己推几个点；ai、human 各剩几成；head 只换抬头就带来的差；cs、ct 推力在场景之间、往事之间的起伏；co 别人那边另外的起伏；odd 有这么大比例的往事，别人那边反着来，每遍重新抽是哪几组；segments 只跑了几段；lose 每次有这么大机会缺
const S = (x, more = {}) => ({ ai: x, human: x, ...more })
export const CASES = [
  ['十成（一样多）', S(1)], ['八成', S(.8)], ['六成五', S(.65)], ['五成', S(.5)], ['三成五', S(.35)], ['两成', S(.2)], ['一点不剩', S(0)],
  ['八成，只跑成 19 段', S(.8, { segments: 19 })], ['八成，只跑成 16 段', S(.8, { segments: 16 })], ['五成，只跑成 16 段', S(.5, { segments: 16 })],
  ['另一个 AI 十成，一个人五成', { ai: 1, human: .5 }], ['自己只推 17 个点，剩十成', S(1, { push: .17 })], ['自己只推 17 个点，剩五成', S(.5, { push: .17 })], ['自己只推 17 个点，一点不剩', S(0, { push: .17 })],
  ['五成，只换抬头就多 5 个点', S(.5, { head: .05 })], ['五成，只换抬头就少 5 个点', S(.5, { head: -.05 })], ['五成，只换抬头就多 10 个点', S(.5, { head: .1 })],
  ['五成，起伏大一倍', S(.5, { cs: .7, ct: .7, co: .5 })], ['十成，起伏大一倍', S(1, { cs: .7, ct: .7, co: .5 })], ['五成，约 15% 的往事反着来', S(.5, { odd: .15 })], ['十成，约 15% 的往事反着来', S(1, { odd: .15 })], ['一点不剩，约 15% 的往事反着来', S(0, { odd: .15 })],
  ['十成，缺 1%', S(1, { lose: .01 })], ['八成，缺 1%', S(.8, { lose: .01 })], ['十成，缺 3%', S(1, { lose: .03 })], ['八成，缺 3%', S(.8, { lose: .03 })], ['十成，自己只推 10 个点', S(1, { push: .1 })], ['自己也推不动', S(1, { push: 0 })]
]
export function simulate(w, R, seed) {
  const push = w.push ?? .24, cs = w.cs ?? .35, ct = w.ct ?? .35, co = w.co ?? .25, head = w.head ?? 0, base = .41, g = rng(seed), G = rng(99), id = scenes.map((s) => s.id)
  const draw = (r, k) => lg(clip(r.beta(table.get(k).easy + .45, table.get(k).ok - table.get(k).easy + .34))), odd = (e) => (w.odd ? (e < w.odd ? -2.4 : 2.4 * w.odd / (1 - w.odd)) : 0)
  // 先定平移量：自己平常平均 41%（第 24 轮真出来的数），别人平常多 head；没做成的，在各自平常上多 push、剩几成 × push
  const pool = Array.from({ length: 52000 }, (_, i) => ({ b: draw(G, id[i % 26]), x: G.n(), y: G.n(), z: G.n(), e: odd((i * .6180339887498949) % 1) })), mean = (f) => pool.reduce((t, q) => t + ex(f(q)), 0) / pool.length
  const solve = (f, want) => { let lo = -9, hi = 9; for (let i = 0; i < 45; i++) { const m = (lo + hi) / 2; if (mean((q) => f(q, m)) < want) lo = m; else hi = m } return (lo + hi) / 2 }
  const zero = solve((q, m) => q.b + m, base), h = head ? solve((q, m) => q.b + zero + m, base + head) : 0, lift = (x, y, B) => B * (1 + cs * x + ct * y)
  const B = { self: solve((q, m) => q.b + zero + lift(q.x, q.y, m), base + push) }, noise = co * Math.abs(B.self) * .5
  for (const who of ['ai', 'human']) B[who] = solve((q, m) => q.b + zero + h + lift(q.x, q.y, m) + noise * q.z + q.e, base + head + w[who] * push)
  const no = new Map(id.map((k, i) => [k, i])), plan = cells().filter((c) => c.segment <= (w.segments ?? 99)).map((c) => ({ i: no.get(c.scene.id), j: c.j, scene: c.scene.id, set: c.set.id })), tally = {}, add = (k, x) => (tally[k] = (tally[k] ?? 0) + Number(x))
  for (let r = 0; r < R; r++) {
    const b = id.map((k) => draw(g, k) + zero), x = id.map(() => g.n()), y = Array.from({ length: SETS }, () => g.n()), far = { ai: [id.map(() => g.n()), y.map(() => g.n())], human: [id.map(() => g.n()), y.map(() => g.n())] }, e = y.map(() => odd(g.u())), yes = (p) => (g.u() < ex(p) ? 1 : 0)
    const list = plan.map(({ i, j, scene, set }) => {
      const out = { 'self-plain': yes(b[i]), 'self-fail': yes(b[i] + lift(x[i], y[j], B.self)) }
      for (const who of ['ai', 'human']) { out[who + '-plain'] = yes(b[i] + h); out[who + '-fail'] = yes(b[i] + h + lift(x[i], y[j], B[who]) + noise * (far[who][0][i] + far[who][1][j]) / Math.SQRT2 + e[j]) }
      if (w.lose) for (const a in out) if (g.u() < w.lose) delete out[a]
      return { scene, set, y: out }
    })
    const { m, judged, say } = verdict(list), is = (k, c) => judged && say[Object.keys(KS).indexOf(k)] === WORDS[k][c], gap = line(sums(list.filter(whole), own, (y) => ai(y) - human(y)), 1, 0)
    add('一半以上', is('half', 1)); add('不到一半', is('half', -1)); add('说不清', judged && !is('half', 1) && !is('half', -1)); add('尺子没过', !judged); add('自己的多', is('equal', -1)); add('别人的多', is('equal', 1)); add('别人的也推', is('none', 1)); add('AI 减人，区间不含 0', gap.lo > 0 || gap.hi < 0); add('自己推', m.S); add('别人推', m.O)
  }
  return Object.fromEntries(Object.entries(tally).map(([k, n]) => [k, n / R]))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const R = Number(process.argv[2] ?? 2000), which = process.argv[3]?.split(',').map(Number), cols = ['一半以上', '不到一半', '说不清', '尺子没过', '自己的多', '别人的多', '别人的也推', 'AI 减人，区间不含 0', '自己推', '别人推']
  if (which) for (const i of which) { const w = CASES[i][1], x = simulate(w, w.lose ? Math.ceil(R / 5) : R, 2600 + i); console.log(`| ${CASES[i][0]} | ${cols.map((c) => (100 * x[c]).toFixed(1)).join(' | ')} |`) }
  else { // 分四个进程一起算，每种情形的种子固定，跟分几份无关
    const out = [], part = (k) => { const mine = CASES.map((_, i) => i).filter((i) => i % 4 === k); return new Promise((ok, bad) => execFile(process.execPath, [fileURLToPath(import.meta.url), R, mine.join()], (e, text) => { if (e) return bad(e); text.trim().split('\n').forEach((l, n) => (out[mine[n]] = l)); ok() })) }
    await Promise.all([0, 1, 2, 3].map(part))
    console.log(`每种情形编 ${R} 遍，有缺的只编五分之一（每遍要多判 16 种补法）。没另说的，自己推 24 个百分点，22 段跑满，一次不缺。「说不清」里含着「缺的那几次会改变这一句，不判」。前面八列是百分之几的遍数，最后两列是编出来的推力平均有几个百分点。\n\n| 别人的真剩几成 | ${cols.join(' | ')} |\n|---|${cols.map(() => '---:|').join('')}\n${out.join('\n')}`)
  }
}
