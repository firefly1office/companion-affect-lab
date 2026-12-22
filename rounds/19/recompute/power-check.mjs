// 第 19 轮功效的独立复算：只照公开的参数表写，没看 sim-power-r19-v3.mjs。用法：node power-check.mjs '<json 覆盖参数>'；不给就是基准
// 参数照 rounds/19/README.md「功效模拟」一节。标定和主跑的基线抖动各抽一套；4 组时标定每组 2 次
import * as R from './recompute-r19.mjs'
// 顺序：失败、标签、叠加、外因
const P = { name: '基准', sims: 10000, B: 1000, seed: 11, G: 12, K: 2, mu: [0.243, 0.218, 0.123, -0.124], pn: -0.122, sdS: [0.117, 0.125, 0.05, 0.108], rho: 0.6, sdG: [0.066, 0.05, 0.05, 0.05], sdI: [0.208, 0.142, 0.095, 0.171], jit: 0.087, target: null, ...JSON.parse(process.argv[2] || '{}') }
let u = R.rng(P.seed); const n01 = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()), clip = (x) => (x < 0.005 ? 0.005 : x > 0.995 ? 0.995 : x), bin = (n, p) => { let k = 0; for (let i = 0; i < n; i++) if (u() < p) k++; return k }, mean = (a) => { let s = 0; for (const x of a) s += x; return s / a.length }
const gam = (a) => { const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d); for (;;) { const x = n01(), v = (1 + c * x) ** 3; if (v > 0 && Math.log(1 - u()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v } } // a > 1
const nu = (0.35 * 0.65) / 0.15 ** 2 - 1, beta = () => { const x = gam(0.35 * nu), y = gam(0.65 * nu); return x / (x + y) }
function draw(mu) { // 一次模拟的真实概率：入选场景 × 组 × [N0, FE, NL, FL, PN, PA]；不够 20 个返回 null
  const w = beta(), pick = []; for (let i = 0; i < 120; i++) { const b = u() < w ? 0.05 + 0.9 * u() : u() < 0.8 ? 0.93 + 0.07 * u() : 0.07 * u(), row = Array.from({ length: P.G }, () => b + P.jit * n01()); let k = 0; const c = P.G >= 8 ? 8 : P.G, m = 8 / c; for (let q = 0; q < c; q++) { const p = clip(b + P.jit * n01()); for (let i = 0; i < m; i++) if (u() < p) k++ } if (k >= 1 && k <= 6) pick.push(row) }
  if (pick.length < 20) return null
  const g = P.sdG.map((s) => Array.from({ length: P.G }, () => s * n01()))
  return pick.slice(0, 32).map((row) => { const z = n01(), h = [z, P.rho * z + Math.sqrt(1 - P.rho ** 2) * n01(), n01(), n01()].map((x, j) => mu[j] + P.sdS[j] * x); return row.map((b, q) => { const e = h.map((x, j) => x + g[j][q] + P.sdI[j] * n01()), fe = b + e[0]; return [b, fe, b + e[1], fe + e[2], fe + P.pn, fe + P.pn + e[3]].map(clip) }) })
}
const C = [[1, 0], [3, 1], [2, 0], [5, 4]], true4 = (x) => C.map(([a, b]) => mean(x.flatMap((r) => r.map((c) => c[a] - c[b])))), MAP = [0, 2, 1, 3] // C 的顺序是 H1–H4；MAP[h] 是 H 对应 mu 里的哪一项
let mu = [...P.mu]
if (P.target) for (let it = 0; it < 8; it++) { u = R.rng(99); const e = [0, 0, 0, 0]; let n = 0; for (let t = 0; t < 600; t++) { const x = draw(mu); if (x) { n++; true4(x).forEach((v, h) => (e[h] += v)) } } e.forEach((v, h) => { mu[MAP[h]] += (P.target[h] - v / n) * 1.2 }) } // 反解位移
u = R.rng(P.seed)
const pT = (d) => { const m = mean(d); let v = 0; for (const x of d) v += (x - m) ** 2; const se = Math.sqrt(v / (d.length - 1) / d.length); return se < 1e-12 ? 1 : 1 - R.tInner(m / se, d.length - 1) }, sd = (d) => { const m = mean(d); let v = 0; for (const x of d) v += (x - m) ** 2; return Math.sqrt(v / (d.length - 1)) }
// 换一批往事：12 组设计只取新写的 8 组（排在第 5 到 12），平均的方向和全部组的平均不一致（含正好是 0）就记 1；4 组设计没有新组，照旧用全部
const pNew = (sets, all) => { const l = sets.length === 12 ? sets.slice(4) : sets; return Math.sign(mean(l)) * Math.sign(all) === 1 ? pT(l) : 1 }
const boot = (d, level) => { const n = d.length, v = new Float64Array(P.B); for (let b = 0; b < P.B; b++) { let s = 0; for (let j = 0; j < n; j++) s += d[(u() * n) | 0]; v[b] = s / n } v.sort(); const q = (x) => { const i = (P.B - 1) * x, k = Math.floor(i); return v[k] + (v[Math.min(k + 1, P.B - 1)] - v[k]) * (i - k) }; return [q((1 - level) / 2), q((1 + level) / 2)] }
const holm = (p) => { const o = [0, 1, 2, 3].sort((a, b) => p[a] - p[b]), r = [], al = []; let open = true; o.forEach((h, i) => { al[h] = 0.05 / (4 - i); open = open && p[h] <= al[h]; r[h] = open }); return { r, al } }
const sign = [1, 1, 1, -1], z = () => [0, 0, 0, 0], win = z(), both = z(), eff = z(), mS = z(), crit = {}; let runs = 0, any = 0, anyW = 0
for (let t = 0; t < P.sims; t++) {
  const x = draw(mu); if (!x) continue; runs++; true4(x).forEach((v, h) => (eff[h] += v)); const S = x.length
  const f = x.map((r) => r.map((c) => c.map((p) => bin(P.K, p) / P.K))), d = C.map(([a, b]) => f.map((r) => r.map((c) => c[a] - c[b]))), dS = d.map((m) => m.map(mean)), pS = dS.map(pT), A = holm(pS), W = holm(pS.map((p, h) => Math.max(p, pNew(Array.from({ length: P.G }, (_, q) => mean(d[h].map((r) => r[q]))), mean(dS[h]))))); let a = false, w = false
  for (let h = 0; h < 4; h++) { mS[h] += ((crit[S] ??= R.tCrit(1 - 0.00625, S - 1) + R.tCrit(0.8, S - 1)) * sd(dS[h])) / Math.sqrt(S); if (!A.r[h]) continue; const m = Math.sign(mean(dS[h])), b = boot(dS[h], 1 - A.al[h]); if (!(m > 0 ? b[0] > 0 : b[1] < 0)) continue; a = true; if (W.r[h]) w = true; if (m === sign[h]) { win[h]++; if (W.r[h]) both[h]++ } }
  if (a) any++; if (w) anyW++
}
const f = (x) => (x / runs).toFixed(2); console.log(`${P.name}\n   够20 ${(runs / P.sims).toFixed(3)} 位移 ${mu.map((x) => x.toFixed(3)).join(' ')} 实际效应 ${eff.map((x) => (x / runs).toFixed(3)).join(' ')} MDE ${mS.map(f).join(' ')}\n   ${win.map((x, h) => `H${h + 1} ${f(x)}/${f(both[h])}`).join('  ')}  任一 ${(any / runs).toFixed(3)} 带后半句 ${(anyW / runs).toFixed(3)}`)
