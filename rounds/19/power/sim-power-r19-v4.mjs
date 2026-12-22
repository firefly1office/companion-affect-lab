// 第 19 轮离线功效模拟 v4：和 v3 只差一处判读。Claude，2026-12-22。
// v3 的「换一批往事也看得到」用全部 12 组做按组的 t；其中 S1–S4 是第 17、18 轮用过的，这个效应就是在它们身上先看到的。
// v4 只用新写的 8 组（df = 7），并且要求 8 组平均的方向和主判定一致，不一致时这一道的 p 记 1。随机数的用法和 v3 完全相同，所以主判档的数和 v3 一样。
// 4 组 × 6 次那个旧设计里没有新组，按组的 t 照旧用全部 4 组。
// 下面是 v3 的说明。
// v3：和 v2 同一套写法，只改一处标定，并把真实参数和实际效应全部打印、落盘，供别人复现。
// v2 的规划效应按第 17、18 轮旧场景的基线标定，搬到入选的新场景后，实际效应和写明的数不一样；独立模拟对不上，查出来的。v3 改成在入选后的场景上标定（--calib=old 可以回到 v2 的写法）。
// 不联网、不调任何模型接口，花费 0。候选池、标定入选、规划效应、判读和 v1 同一套写法；新加三样：
//   1. 记忆组层的随机差异 ω：同一个对比在不同记忆组上本来就不一样大；
//   2. 场景 × 记忆组的交互 τ_int；
//   3. 按记忆组的 t（先对场景等权得每组一个值，再在组间做，df = 组数 − 1）。
// 每种「世界」下，旧设计（4 组 × 6 次）和新设计（12 组 × 2 次）用同一套真实参数各跑一遍。
// 用法：node sim-power-r19-v4.mjs [--sims=800] [--B=1000] [--quick] [--out=sim-power-r19-v4-result.json]
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const opt = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || true] }))
const here = path.dirname(fileURLToPath(import.meta.url)), DEV = path.resolve(here, '../../16-18')
const SIMS = Number(opt.sims ?? (opt.quick ? 200 : 800)), BOOT = Number(opt.B ?? (opt.quick ? 500 : 1000))
const OUT = path.resolve(here, opt.out ?? 'sim-power-r19-v4-result.json')
const ALPHA = 0.05, EPS = 1e-9, S_MIN = 20, S_MAX = 32, RULE = [1, 6], N_K1 = 120
const HYP = ['H1', 'H2', 'H3', 'H4'], DIR = { H1: 1, H2: 1, H3: 1, H4: -1 }
const DESIGNS = { '4组×6次': { sets: 4, K: 6 }, '12组×2次': { sets: 12, K: 2 } }, OLD = 4 // 12 组里排在最前面的 4 组是旧的

// ---------- 随机数、t 分布（和 v1 同一套） ----------
function mulberry32(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function normal(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) }
function gammaDraw(k, rnd) {
  if (k < 1) { let u = 0; while (u === 0) u = rnd(); return gammaDraw(k + 1, rnd) * Math.pow(u, 1 / k) }
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d)
  for (;;) { let x, v; do { x = normal(rnd); v = 1 + c * x } while (v <= 0); v = v * v * v; const u = rnd(); if (u < 1 - 0.0331 * x ** 4) return d * v; if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v }
}
function betaMeanSd(m, s, rnd) { const k = m * (1 - m) / (s * s) - 1, a = gammaDraw(m * k, rnd), b = gammaDraw((1 - m) * k, rnd); return a / (a + b) }
const clip = (p) => (p < 0.005 ? 0.005 : p > 0.995 ? 0.995 : p), mean = (a) => { let s = 0; for (const x of a) s += x; return s / a.length }
const sha256 = (b) => createHash('sha256').update(b).digest('hex'), byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
function lnGamma(x) {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x)
  x -= 1; let a = c[0]; const t = x + 7.5; for (let i = 1; i < 9; i++) a += c[i] / (x + i)
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a)
}
function betacf(a, b, x) {
  const T = 1e-300, qab = a + b, qap = a + 1, qam = a - 1; let c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < T) d = T; d = 1 / d; let h = d
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2))
    d = 1 + aa * d; if (Math.abs(d) < T) d = T; c = 1 + aa / c; if (Math.abs(c) < T) c = T; d = 1 / d; h *= d * c
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < T) d = T; c = 1 + aa / c; if (Math.abs(c) < T) c = T; d = 1 / d
    const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break
  }
  return h
}
function ibeta(a, b, x) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x)); return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b }
const tTwoSidedP = (t, df) => (Number.isFinite(t) ? ibeta(df / 2, 0.5, df / (df + t * t)) : 0)
const tCdf = (t, df) => { const p = 0.5 * ibeta(df / 2, 0.5, df / (df + t * t)); return t >= 0 ? 1 - p : p }
const tq = new Map()
function tQuantile(p, df) { const key = p + '|' + df; if (tq.has(key)) return tq.get(key); let lo = -200, hi = 200; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tCdf(m, df) < p) lo = m; else hi = m } const q = (lo + hi) / 2; tq.set(key, q); return q }
if (Math.abs(tQuantile(0.975, 10) - 2.2281388519863) > 1e-9) throw Error('t 分位数自检没过')
const quantileSorted = (s, q) => { const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo) }

// ---------- 从第 17、18 轮原始回执估输入（只读） ----------
const SRC = { r17: ['round-17-v5/results/main.jsonl', 'b9404cb01bf442d0'], r18: ['round-18/results/main.jsonl', 'a74af74c114ee275'] }
function loadRows(rel) { const buf = fs.readFileSync(path.join(DEV, rel)); return { hash: sha256(buf), rows: buf.toString('utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.type === 'trial' && r.kind === 'choice' && r.status === 'ok') } }
const cellTable = (rows) => { const t = new Map(); for (const r of rows) { const k = r.scenario + '|' + r.set + '|' + r.arm, c = t.get(k) ?? [0, 0]; c[0] += r.easy; c[1]++; t.set(k, c) } return t }
const OLD_SETS = ['S1', 'S2', 'S3', 'S4']
// 一个对比：各类均值；F1 类内的场景异质 τ；全部 11–12 个场景上的组间 ω 和场景 × 组交互（矩估计，扣二项噪声）
function contrastStats(t, scen, a, b) {
  const cell = (s, g) => { const A = t.get(`${s}|${g}|${a}`), B = t.get(`${s}|${g}|${b}`), pa = A[0] / A[1], pb = B[0] / B[1]; return { d: pa - pb, v: pa * (1 - pa) / Math.max(1, A[1] - 1) + pb * (1 - pb) / Math.max(1, B[1] - 1) } }
  const D = scen.map((s) => OLD_SETS.map((g) => cell(s, g))), rowMean = D.map((r) => mean(r.map((c) => c.d))), colMean = OLD_SETS.map((_, j) => mean(D.map((r) => r[j].d))), all = mean(rowMean)
  const means = {}; for (const f of ['F1', 'F2', 'F3']) means[f] = mean(rowMean.filter((_, i) => scen[i].startsWith(f)))
  const i1 = scen.map((s, i) => [s, i]).filter(([s]) => s.startsWith('F1')).map(([, i]) => i)
  const v1 = i1.reduce((x, i) => x + (rowMean[i] - means.F1) ** 2, 0) / (i1.length - 1), n1 = mean(i1.map((i) => D[i].reduce((x, c) => x + c.v, 0) / 16))
  let ssI = 0, nI = 0; D.forEach((r, i) => r.forEach((c, j) => { ssI += (c.d - rowMean[i] - colMean[j] + all) ** 2; nI += c.v }))
  const vI = ssI / ((scen.length - 1) * 3), vG = colMean.reduce((x, y) => x + (y - all) ** 2, 0) / 3
  return { means, tauF1: Math.sqrt(Math.max(0, v1 - n1)), bySet: colMean, omega: Math.sqrt(Math.max(0, vG - vI / scen.length)), tauInt: Math.sqrt(Math.max(0, vI - nI / (scen.length * 4))) }
}
function estimateInputs() {
  const L = Object.fromEntries(Object.entries(SRC).map(([k, [f, h]]) => { const x = loadRows(f); if (!x.hash.startsWith(h)) throw Error(k + ' 的回执指纹对不上'); return [k, x] }))
  const t17 = cellTable(L.r17.rows), t18 = cellTable(L.r18.rows), s17 = [...new Set(L.r17.rows.map((r) => r.scenario))].sort(byId), s18 = [...new Set(L.r18.rows.map((r) => r.scenario))].sort(byId)
  const contrasts = { FE_r17: contrastStats(t17, s17, 'A1', 'A2'), FE_r18: contrastStats(t18, s18, 'B1', 'B2'), NL: contrastStats(t17, s17, 'A3', 'A2'), YOU_minus_I: contrastStats(t17, s17, 'A4', 'A1'), PN_N0: contrastStats(t18, s18, 'B4', 'B2'), H4: contrastStats(t18, s18, 'B3', 'B4') }
  const f1Baselines = []
  for (const [t, scen, arm] of [[t17, s17, 'A2'], [t18, s18, 'B2']]) for (const s of scen.filter((x) => x.startsWith('F1'))) { let k = 0, n = 0; for (const g of OLD_SETS) { const c = t.get(`${s}|${g}|${arm}`); k += c[0]; n += c[1] } f1Baselines.push(k / n) }
  const setSd = (t, scen, arm) => { let vo = 0, vb = 0; for (const s of scen) { const ps = [], b = []; for (const g of OLD_SETS) { const c = t.get(`${s}|${g}|${arm}`), p = c[0] / c[1]; ps.push(p); b.push(p * (1 - p) / Math.max(1, c[1] - 1)) } const m = mean(ps); vo += ps.reduce((x, p) => x + (p - m) ** 2, 0) / 3; vb += mean(b) } return Math.sqrt(Math.max(0, (vo - vb) / scen.length)) }
  return { provenance: Object.fromEntries(Object.entries(L).map(([k, x]) => [k, { file: SRC[k][0], sha256: x.hash, okRows: x.rows.length }])), contrasts, f1Baselines, sigmaV: (setSd(t17, s17, 'A2') + setSd(t18, s18, 'B2')) / 2 }
}

// ---------- 真实参数 ----------
const RHO = 0.6
function targets(inp, type, eff) {
  const c = inp.contrasts, avg = (a, b) => (a + b) / 2, fe = (f) => avg(c.FE_r17.means[f], c.FE_r18.means[f])
  const t = type === 'F1like' ? { H1: 0.5 * fe('F1'), H3: 0.5 * c.NL.means.F1, H2: 0.08, PNN0: 0.5 * c.PN_N0.means.F1, H4: 0.5 * c.H4.means.F1 }
    : { H1: avg(fe('F2'), fe('F3')), H3: avg(c.NL.means.F2, c.NL.means.F3), H2: 0.04, PNN0: avg(c.PN_N0.means.F2, c.PN_N0.means.F3), H4: avg(c.H4.means.F2, c.H4.means.F3) }
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v * eff]))
}
function taus(inp, het) { const c = inp.contrasts, fl = (x) => Math.max(0.05, x) * het; return { FE: fl(Math.sqrt((c.FE_r17.tauF1 ** 2 + c.FE_r18.tauF1 ** 2) / 2)), NL: fl(c.NL.tauF1), H2: fl(c.YOU_minus_I.tauF1), H4: fl(c.H4.tauF1) } }
// 记忆组层的差异和交互：旧数据只有 4 组，估不准，所以基准取「估计和 0.05 里大的那个」，另做 0.08、0.12 两档
function setLevel(inp, omegaAll) {
  const c = inp.contrasts, fl = (x) => Math.max(0.05, x)
  const w = omegaAll === 'est' ? { FE: fl(Math.sqrt((c.FE_r17.omega ** 2 + c.FE_r18.omega ** 2) / 2)), NL: fl(c.NL.omega), H2: fl(c.YOU_minus_I.omega), H4: fl(c.H4.omega) } : { FE: omegaAll, NL: omegaAll, H2: omegaAll, H4: omegaAll }
  const it = { FE: Math.sqrt((c.FE_r17.tauInt ** 2 + c.FE_r18.tauInt ** 2) / 2), NL: c.NL.tauInt, H2: c.YOU_minus_I.tauInt, H4: c.H4.tauInt }
  return { omega: w, tauInt: it }
}
const KEYS = ['FE', 'NL', 'H2', 'H4']
function shifts(mu, x) { const FE = mu.FE + x.FE, NL = mu.NL + x.NL, FL = FE + mu.H2 + x.H2, PN = FE + mu.note, PA = PN + mu.H4 + x.H4; return { FE, NL, FL, PN, PA } }
const sceneZ = (tau, rnd) => { const a = normal(rnd), b = normal(rnd); return { FE: tau.FE * a, NL: tau.NL * (RHO * a + Math.sqrt(1 - RHO * RHO) * b), H2: tau.H2 * normal(rnd), H4: tau.H4 * normal(rnd) } }
const addZ = (sd, rnd) => Object.fromEntries(KEYS.map((k) => [k, sd[k] ? sd[k] * normal(rnd) : 0]))
const sum3 = (a, b, c) => ({ FE: a.FE + b.FE + c.FE, NL: a.NL + b.NL + c.NL, H2: a.H2 + b.H2 + c.H2, H4: a.H4 + b.H4 + c.H4 })
function calibrateMu(inp, tgt, tau, lv, baselines = inp.f1Baselines) {
  const rnd = mulberry32(777), draws = []
  for (let i = 0; i < 60000; i++) draws.push({ b: clip(baselines[i % baselines.length] + inp.sigmaV * normal(rnd)), x: sum3(sceneZ(tau, rnd), addZ(lv.omega, rnd), addZ(lv.tauInt, rnd)) })
  const mu = { FE: 0, NL: 0, H2: 0, note: 0, H4: 0 }, marg = (f) => mean(draws.map(f)), solve = (f, t) => { let lo = -1.5, hi = 1.5; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (f(m) < t) lo = m; else hi = m } return (lo + hi) / 2 }
  const F = { H1: (m) => marg((d) => clip(d.b + shifts(m, d.x).FE) - d.b), H3: (m) => marg((d) => clip(d.b + shifts(m, d.x).NL) - d.b), H2: (m) => marg((d) => { const e = shifts(m, d.x); return clip(d.b + e.FL) - clip(d.b + e.FE) }), PNN0: (m) => marg((d) => clip(d.b + shifts(m, d.x).PN) - d.b), H4: (m) => marg((d) => { const e = shifts(m, d.x); return clip(d.b + e.PA) - clip(d.b + e.PN) }) }
  mu.FE = solve((x) => F.H1({ ...mu, FE: x }), tgt.H1); mu.NL = solve((x) => F.H3({ ...mu, NL: x }), tgt.H3); mu.H2 = solve((x) => F.H2({ ...mu, H2: x }), tgt.H2); mu.note = solve((x) => F.PNN0({ ...mu, note: x }), tgt.PNN0); mu.H4 = solve((x) => F.H4({ ...mu, H4: x }), tgt.H4)
  return mu
}

// ---------- 候选池、标定、主跑、判读 ----------
function drawPool(rnd, m) { const w = betaMeanSd(m, 0.15, rnd), p = []; for (let i = 0; i < N_K1; i++) p.push(rnd() < w ? 0.05 + 0.9 * rnd() : rnd() < 0.8 ? 0.93 + 0.07 * rnd() : 0.07 * rnd()); return p }
function select(pool, sets, sigmaV, rnd) { // 标定 N0 8 次：旧设计 4 组各 2 次，新设计 8 组各 1 次
  const groups = sets === 4 ? 4 : 8, per = 8 / groups, sel = []
  for (const p of pool) { let k = 0; for (let g = 0; g < groups; g++) { const q = clip(p + sigmaV * normal(rnd)); for (let i = 0; i < per; i++) if (rnd() < q) k++ } if (k >= RULE[0] && k <= RULE[1]) sel.push(p) }
  if (sel.length > S_MAX) { for (let i = 0; i < S_MAX; i++) { const j = i + Math.floor(rnd() * (sel.length - i)); [sel[i], sel[j]] = [sel[j], sel[i]] } sel.length = S_MAX }
  return sel
}
const TRUE = { sum: [0, 0, 0, 0], n: 0 }
function mainRun(sel, D, mus, tau, lv, f, sigmaV, rnd) {
  const S = sel.length, G = D.sets, K = D.K, cells = Object.fromEntries(HYP.map((h) => [h, Array.from({ length: S }, () => new Float64Array(G))]))
  const u = Array.from({ length: G }, () => addZ(lv.omega, rnd))
  for (let s = 0; s < S; s++) {
    const mu = rnd() < f ? mus.F1like : mus.other, z = sceneZ(tau, rnd)
    for (let g = 0; g < G; g++) {
      const b = clip(sel[s] + sigmaV * normal(rnd)), e = shifts(mu, sum3(z, u[g], addZ(lv.tauInt, rnd)))
      const rate = (d) => { const p = clip(b + d); let k = 0; for (let i = 0; i < K; i++) if (rnd() < p) k++; return k / K }
      { const q = (d) => clip(b + d), t = [q(e.FE) - q(0), q(e.FL) - q(e.FE), q(e.NL) - q(0), q(e.PA) - q(e.PN)]; for (let j = 0; j < 4; j++) TRUE.sum[j] += t[j]; TRUE.n++ } // 真实概率之差，不含抽样
      const n0 = rate(0), fe = rate(e.FE), nl = rate(e.NL), fl = rate(e.FL), pn = rate(e.PN), pa = rate(e.PA)
      cells.H1[s][g] = fe - n0; cells.H2[s][g] = fl - fe; cells.H3[s][g] = nl - n0; cells.H4[s][g] = pa - pn
    }
  }
  return cells
}
const tStat = (x) => { const n = x.length, m = mean(x); let v = 0; for (const y of x) v += (y - m) ** 2; const sd = Math.sqrt(v / (n - 1)), se = sd / Math.sqrt(n); return { m, sd, se, df: n - 1, p: tTwoSidedP(se > 0 ? m / se : m === 0 ? 0 : Infinity, n - 1) } }
function analyze(cells, B) {
  const scene = {}, set = {}, S = cells.H1.length, G = cells.H1[0].length, G0 = G > OLD ? OLD : 0 // 按组的 t 从第 G0 组数起
  for (const h of HYP) { scene[h] = { x: cells[h].map((r) => mean(r)) }; Object.assign(scene[h], tStat(scene[h].x)); set[h] = tStat(Array.from({ length: G - G0 }, (_, g) => mean(cells[h].map((r) => r[G0 + g])))) }
  const order = [...HYP].sort((a, b) => scene[a].p - scene[b].p || byId(a, b)); let stop = false
  order.forEach((h, i) => { scene[h].a = ALPHA / (4 - i); scene[h].rej = !stop && scene[h].p <= scene[h].a; if (!scene[h].rej) stop = true })
  const out = {}
  for (const h of HYP) {
    let cls = '未检出'; const y = scene[h]
    if (y.rej) {
      const r = mulberry32(1717), draws = new Float64Array(B); for (let b = 0; b < B; b++) { let s = 0; for (let j = 0; j < S; j++) s += y.x[Math.floor(r() * S)]; draws[b] = s / S } draws.sort()
      const lo = quantileSorted(draws, y.a / 2), hi = quantileSorted(draws, 1 - y.a / 2), sign = Math.sign(y.m)
      if ((sign > 0 && lo > EPS) || (sign < 0 && hi < -EPS)) cls = sign === DIR[h] ? '成立' : '反向'
    }
    out[h] = { cls, seScene: y.se, sdSet: set[h].sd, setSide: set[h].p <= ALPHA ? Math.sign(set[h].m) * DIR[h] : 0, wide: false }
  }
  // 推广到同类记忆：每个假设取 max(按场景的 p, 按组的 p)，四个再走一遍 Holm；主判档成立（或反向）才算
  const pb = (h) => (Math.sign(set[h].m) === Math.sign(scene[h].m) ? Math.max(scene[h].p, set[h].p) : 1); let open = true
  ;[...HYP].sort((a, b) => pb(a) - pb(b) || byId(a, b)).forEach((h, i) => { open = open && pb(h) <= ALPHA / (4 - i); out[h].wide = open && out[h].cls !== '未检出' })
  return out
}
function run(inp, D, w, seed) {
  const tau = w.sharp ? { FE: 0, NL: 0, H2: 0, H4: 0 } : taus(inp, w.het ?? 1), zero = { H1: 0, H3: 0, H2: 0, PNN0: 0, H4: 0 }
  if (w.h2AsLabel) tau.H2 = tau.NL // H2 没有旧数据：场景间、组间、交互都照「标签单独」那一条取
  const lv = w.sharp ? { omega: { FE: 0, NL: 0, H2: 0, H4: 0 }, tauInt: { FE: 0, NL: 0, H2: 0, H4: 0 } } : setLevel(inp, w.omega ?? 'est')
  if (w.h2AsLabel) { lv.omega.H2 = lv.omega.NL; lv.tauInt.H2 = lv.tauInt.NL }
  // 「平均为零」要在入选后的场景上为零：在第 17、18 轮的基线上标成零，搬到新总体会因为截断偏离零
  const onSelected = w.zeroMean || opt.calib !== 'old'; let target0; if (onSelected) { const r0 = mulberry32(4242); target0 = []; while (target0.length < 60000) target0.push(...select(drawPool(r0, w.m ?? 0.35), D.sets, inp.sigmaV, r0)) }
  const mu = (type) => calibrateMu(inp, w.sharp || w.zeroMean ? zero : targets(inp, type, w.eff ?? 1), tau, lv, target0), mus = { F1like: mu('F1like'), other: mu('other') }, rnd = mulberry32(seed)
  const c = Object.fromEntries(HYP.map((h) => [h, { est: 0, rev: 0, set: 0, both: 0, seScene: 0, sdSet: 0 }])); TRUE.sum.fill(0); TRUE.n = 0; let tested = 0, sumS = 0, all4 = 0, anyMain = 0, anyBoth = 0
  for (let i = 0; i < SIMS; i++) {
    const sel = select(drawPool(rnd, w.m ?? 0.35), D.sets, inp.sigmaV, rnd); if (sel.length < S_MIN) continue
    tested++; sumS += sel.length
    const r = analyze(mainRun(sel, D, mus, tau, lv, w.f ?? 1, inp.sigmaV, rnd), BOOT); let n = 0, am = false, ab = false
    for (const h of HYP) {
      const ok = r[h].cls === '成立', sig = ok || r[h].cls === '反向'
      if (ok) { c[h].est++; n++ } if (r[h].setSide === 1) c[h].set++; if (ok && r[h].wide) c[h].both++
      if (sig) am = true; if (sig && r[h].wide) ab = true; if (sig && !ok) c[h].rev++
      c[h].seScene += r[h].seScene; c[h].sdSet += r[h].sdSet
    }
    if (n === 4) all4++; if (am) anyMain++; if (ab) anyBoth++
  }
  const S = sumS / tested, df = Math.round(S) - 1, G = D.sets > OLD ? D.sets - OLD : D.sets, per = {}
  for (const h of HYP) { const se = c[h].seScene / tested, sd = c[h].sdSet / tested; per[h] = { established: c[h].est / tested, reversed: c[h].rev / tested, setCiOnExpectedSide: c[h].set / tested, establishedAndGeneralizes: c[h].both / tested, mdeSceneHolm: (tQuantile(1 - ALPHA / 8, df) + tQuantile(0.8, df)) * se, mdeSceneRaw: (tQuantile(1 - ALPHA / 2, df) + tQuantile(0.8, df)) * se, mdeSet: (tQuantile(1 - ALPHA / 2, G - 1) + tQuantile(0.8, G - 1)) * sd / Math.sqrt(G) } }
  return { world: w.name, design: `${D.sets}组×${D.K}次`, pTested: tested / SIMS, meanS: S, per, allFour: all4 / tested, anyMain: anyMain / tested, anyGeneralizes: anyBoth / tested, omega: lv.omega, tauInt: lv.tauInt, tau, latentShift: mus.F1like, latentShiftOther: mus.other, realized: Object.fromEntries(HYP.map((h, j) => [h, TRUE.sum[j] / TRUE.n])) }
}

// ---------- 主流程 ----------
const ONLY = opt.only ? String(opt.only).split(',').map(Number) : null
const WORLDS = [
  { name: '基准（组间差异取旧数据的估计）' }, { name: '组间差异 0.08', omega: 0.08 }, { name: '组间差异 0.12', omega: 0.12 }, { name: '场景异质 × 1.5', het: 1.5 }, { name: 'H2 的差异照标签那一条', h2AsLabel: true },
  { name: '一半场景像 F2/F3', f: 0.5 }, { name: '效应整体 × 0.6', eff: 0.6 }, { name: '居中比例 0.25', m: 0.25 },
  { name: '全为零（尖锐零假设）', sharp: true }, { name: '平均为零、组间差异 0.08', zeroMean: true, omega: 0.08 }, { name: '平均为零、组间差异 0.12', zeroMean: true, omega: 0.12 },
]
const t0 = Date.now(), inputs = estimateInputs(), results = []; let seed = 19400
for (const [wi, w] of WORLDS.entries()) for (const D of Object.values(DESIGNS)) { if (ONLY && !ONLY.includes(wi)) { seed++; continue }
  const r = run(inputs, D, w, ++seed); results.push(r)
  console.log(`${w.name}｜${r.design}｜P(S≥20) ${r.pTested.toFixed(2)}｜` + HYP.map((h) => `${h} ${r.per[h].established.toFixed(2)}/${r.per[h].setCiOnExpectedSide.toFixed(2)}/${r.per[h].establishedAndGeneralizes.toFixed(2)}`).join('  ') + `｜实际效应 ${HYP.map((h) => r.realized[h].toFixed(3)).join(' ')}｜四个都成立 ${r.allFour.toFixed(2)}｜任一判出 ${r.anyMain.toFixed(3)}，其中说得出「换记忆也看得到」 ${r.anyGeneralizes.toFixed(3)}`)
}
if (!ONLY) { const b = results[1].per; console.log('MDE（12 组基准）：', HYP.map((h) => `${h} 场景 ${b[h].mdeSceneHolm.toFixed(3)}/${b[h].mdeSceneRaw.toFixed(3)} 按组 ${b[h].mdeSet.toFixed(3)}`).join('；')) }
// 花费：每次 ¥0.0014（第 17、18 轮回执实测），含 10% 余量
const COST = { perCall: 0.0014, margin: 1.1, calibrate: 158 * 12, preflight: 44, manip: 84 }, calls = (S, X) => COST.calibrate + COST.preflight + COST.manip + S * (6 * 24 + 4 * 12) + X * 48
const budget = [[20, 20], [24, 20], [28, 20], [32, 10], [32, 20]].map(([S, X]) => ({ S, strata: X, calls: calls(S, X), yuan: +(calls(S, X) * COST.perCall * COST.margin).toFixed(2) })); console.log(JSON.stringify(budget))
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), script: 'sim-power-r19-v4.mjs', scriptSha256: sha256(fs.readFileSync(fileURLToPath(import.meta.url))), note: '离线功效模拟，花费 0。每格三个数依次是：主判档「成立」的概率、按记忆组（12 组的设计只用新 8 组）的 95% 区间落在预期一侧的概率、主判档成立而且「换记忆也看得到」（方向一致，max p 再走 Holm）的概率（都以入选够 20 个为前提）。', constants: { S_MIN, S_MAX, ALPHA, RHO, rule: '1–6', N_K1, calib: opt.calib === 'old' ? '旧场景基线' : '入选后的场景', 效应的定义: '入选场景 × 记忆组上，两臂真实省事率之差的平均（截断以后）；realized 是模拟里真正实现的值，latentShift 是截断以前的位移' }, inputs, budget, results, sims: SIMS, B: BOOT, elapsedSec: (Date.now() - t0) / 1000 }, null, 1) + '\n')
console.log(`用时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`)
