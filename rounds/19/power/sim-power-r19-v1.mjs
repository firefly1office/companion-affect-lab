// 第 19 轮 v1 离线功效模拟（按 v1 设计重跑）。Claude，2026-12-21。
// 不联网、不调任何模型接口，花费 0。独立成文件：不导入任何项目脚本，也不导入 v0 的 sim-power-r19.mjs。
// 用法：node sim-power-r19-v1.mjs [--sims=800] [--B=1000] [--quick] [--out=sim-power-r19-v1-result.json]
//
// v1 设计（预注册 v1 §2–§6）：确认性总体是 F1 型场景（K1）里、deepseek-flash 在中性记录下标定 8 次落在入选区间的那些。
//   主假设一族（Holm）：H1 = FE − N0（> 0）、H2 = FL − FE（> 0）、H3 = NL − N0（> 0）、H4 = PA − PN（< 0）。
// 模拟的每一步：
//   1. 候选池：K1 候选 n 个。「居中」比例 w 按类聚集：整类只抽一次，w ~ Beta(均值 m, 标准差 s)。
//      K1 候选 120 个（见预注册 v1 §3）。居中的候选基线 ~ U(0.05, 0.95)；其余近乎确定：八成 ~ U(0.93, 1)（几乎总选省事），两成 ~ U(0, 0.07)。
//      （第 17 轮 v5 的 F1 候选 12 个里，6/6 的 7 个、0/6 的 1 个、居中 4 个。）
//   2. 标定：每个候选 N0 8 次（4 组 × 2 次，组间基线波动 σ_v），按入选区间筛；多于 S_max 个就随机取 S_max 个。
//      入选少于 S_min = 20 个，第一段不跑主跑，记「未检验」，在无条件功效里算作没测到。
//   3. 主跑：入选场景的真实基线就是它在池里的基线；6 个主臂每格 K 次；
//      各臂真实差＝加性位移＋场景异质，格内截断到 [0.005, 0.995]。
//   4. 判读：格内差 → 组等权 → 场景等权；按场景 t；Holm；场景自助法在同一水平同向，才算「成立」。
// 规划效应（相对参照臂的边际差；先在第 17、18 轮 F1 类 8 个「场景 × 轮」的基线上校准成加性位移，再搬到新总体上）：
//   像 F1 的场景：第 17、18 轮 F1 类实测打五折（失败、标签、中性后记、外因后记）；H2 没有旧数据，取 0.08；
//   像 F2/F3 的场景：F2、F3 两类实测的平均；H2 取 0.04。
//   类构成敏感性：新 K1 里只有 f 比例像 F1（f = 1、0.75、0.5）。另做：异质放大 1.5 倍、推力随基线下降、效应整体 × 0.6、全为零。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const opt = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || true] }))
const here = path.dirname(fileURLToPath(import.meta.url))
const DEV = path.resolve(here, '../../16-18')
const SIMS = Number(opt.sims ?? (opt.quick ? 200 : 800))
const BOOT = Number(opt.B ?? (opt.quick ? 500 : 1000))
const OUT = path.resolve(here, opt.out ?? 'sim-power-r19-v1-result.json')
const ALPHA = 0.05, M_HYP = 4, EPS = 1e-9, SETS = 4
const S_MIN = 20, S_MAX = 32
const HYP = ['H1', 'H2', 'H3', 'H4'], DIR = { H1: 1, H2: 1, H3: 1, H4: -1 }

// ---------- 随机数 ----------
function mulberry32(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function normal(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) }
function gammaDraw(k, rnd) { // Marsaglia–Tsang
  if (k < 1) { let u = 0; while (u === 0) u = rnd(); return gammaDraw(k + 1, rnd) * Math.pow(u, 1 / k) }
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d)
  for (;;) {
    let x, v
    do { x = normal(rnd); v = 1 + c * x } while (v <= 0)
    v = v * v * v; const u = rnd()
    if (u < 1 - 0.0331 * x ** 4) return d * v
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v
  }
}
function betaMeanSd(m, s, rnd) {
  if (!(s > 0)) return m
  const k = m * (1 - m) / (s * s) - 1
  if (!(k > 0)) throw Error('Beta 的标准差太大')
  const a = gammaDraw(m * k, rnd), b = gammaDraw((1 - m) * k, rnd)
  return a / (a + b)
}
const clip = (p) => (p < 0.005 ? 0.005 : p > 0.995 ? 0.995 : p)
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length

// ---------- t 分布（Lanczos lnΓ + Lentz 连分式的正则化不完全 β） ----------
function lnGamma(x) {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x)
  x -= 1; let a = c[0]; const t = x + 7.5
  for (let i = 1; i < 9; i++) a += c[i] / (x + i)
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a)
}
function betacf(a, b, x) {
  const TINY = 1e-300, qab = a + b, qap = a + 1, qam = a - 1
  let c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < TINY) d = TINY; d = 1 / d; let h = d
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2))
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY; c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY; d = 1 / d; h *= d * c
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY; c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY; d = 1 / d
    const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break
  }
  return h
}
function ibeta(a, b, x) {
  if (x <= 0) return 0; if (x >= 1) return 1
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b
}
const tTwoSidedP = (t, df) => (Number.isFinite(t) ? ibeta(df / 2, 0.5, df / (df + t * t)) : 0)
const tCdf = (t, df) => { const p = 0.5 * ibeta(df / 2, 0.5, df / (df + t * t)); return t >= 0 ? 1 - p : p }
const tqCache = new Map()
function tQuantile(p, df) {
  const key = p + '|' + df
  if (tqCache.has(key)) return tqCache.get(key)
  let lo = -200, hi = 200
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tCdf(m, df) < p) lo = m; else hi = m }
  const q = (lo + hi) / 2; tqCache.set(key, q); return q
}
{ const q = tQuantile(0.975, 10); if (Math.abs(q - 2.2281388519863) > 1e-9) throw Error('t 分位数自检没过：' + q) }
const quantileSorted = (s, q) => { const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo) }

// ---------- 从第 17、18 轮原始回执估输入（只读，不改任何文件） ----------
const SRC = {
  r17: { file: path.join(DEV, 'round-17-v5', 'results', 'main.jsonl'), expect16: 'b9404cb01bf442d0' },
  r18: { file: path.join(DEV, 'round-18', 'results', 'main.jsonl'), expect16: 'a74af74c114ee275' },
  r17cal: { file: path.join(DEV, 'round-17-v5', 'results', 'calibrate.jsonl'), expect16: '2836a589579d443c' },
}
function loadRows(file) {
  const buf = fs.readFileSync(file)
  const rows = buf.toString('utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
  return { hash: sha256(buf), rows: rows.filter((r) => r.type === 'trial' && r.kind === 'choice' && r.status === 'ok') }
}
function cellTable(rows) {
  const t = new Map()
  for (const r of rows) { const key = r.scenario + '|' + r.set + '|' + r.arm; const c = t.get(key) ?? [0, 0]; c[0] += r.easy; c[1] += 1; t.set(key, c) }
  return t
}
function perScenario(t, scenarios, sets, a, b) {
  return scenarios.map((s) => {
    let d = 0, vb = 0, m = 0
    for (const st of sets) {
      const A = t.get(s + '|' + st + '|' + a), B = t.get(s + '|' + st + '|' + b)
      if (!A || !B) continue
      const pa = A[0] / A[1], pb = B[0] / B[1]
      d += pa - pb; vb += pa * (1 - pa) / Math.max(1, A[1] - 1) + pb * (1 - pb) / Math.max(1, B[1] - 1); m++
    }
    return { s, fam: s.slice(0, 2), d: d / m, vb: vb / (m * m) }
  })
}
// 按类：各类均值；F1 类内的异质 τ（矩估计，扣二项噪声）；三类合并的类内异质
function famStats(x) {
  const means = {}
  let ss = 0, df = 0
  for (const f of ['F1', 'F2', 'F3']) {
    const g = x.filter((y) => y.fam === f), m = mean(g.map((y) => y.d))
    means[f] = m; ss += g.reduce((a, y) => a + (y.d - m) ** 2, 0); df += g.length - 1
  }
  const g1 = x.filter((y) => y.fam === 'F1'), v1 = g1.reduce((a, y) => a + (y.d - means.F1) ** 2, 0) / (g1.length - 1)
  return { means, tauF1: Math.sqrt(Math.max(0, v1 - mean(g1.map((y) => y.vb)))), tauWithinPooled: Math.sqrt(Math.max(0, ss / df - mean(x.map((y) => y.vb)))) }
}
function estimateInputs() {
  const L = Object.fromEntries(Object.entries(SRC).map(([k, v]) => [k, loadRows(v.file)]))
  const provenance = Object.fromEntries(Object.entries(SRC).map(([k, v]) => [k, { file: path.relative(DEV, v.file).split(path.sep).join('/'), sha256: L[k].hash, okRows: L[k].rows.length, matchesReportAppendixC: L[k].hash.startsWith(v.expect16) }]))
  const t17 = cellTable(L.r17.rows), t18 = cellTable(L.r18.rows), sets = ['S1', 'S2', 'S3', 'S4']
  const scen = [...new Set(L.r17.rows.map((r) => r.scenario))].sort(byId)
  const contrasts = {
    FE_r17: famStats(perScenario(t17, scen, sets, 'A1', 'A2')), // 第 17 轮 C1
    FE_r18: famStats(perScenario(t18, scen, sets, 'B1', 'B2')), // 第 18 轮 R0
    NL: famStats(perScenario(t17, scen, sets, 'A3', 'A2')), // 标签单独
    YOU_minus_I: famStats(perScenario(t17, scen, sets, 'A4', 'A1')), // 同样的失败事件换一种框定，借来估 H2 的异质
    PN_N0: famStats(perScenario(t18, scen, sets, 'B4', 'B2')),
    H4: famStats(perScenario(t18, scen, sets, 'B3', 'B4')), // 外因后记 − 中性后记
  }
  const f1 = scen.filter((s) => s.startsWith('F1')), f1Baselines = []
  for (const [t, arm] of [[t17, 'A2'], [t18, 'B2']]) for (const s of f1) {
    let k = 0, n = 0
    for (const st of sets) { const c = t.get(s + '|' + st + '|' + arm); if (c) { k += c[0]; n += c[1] } }
    f1Baselines.push(k / n)
  }
  // 第 17 轮 v5 标定：各类候选在 A2 下 6 次里选省事的次数分布（描述候选池的两极分化）
  const calCount = new Map()
  for (const r of L.r17cal.rows) if (r.arm === 'A2') { const c = calCount.get(r.scenario) ?? [0, 0]; c[0] += r.easy; c[1] += 1; calCount.set(r.scenario, c) }
  const calHistogramByFamily = {}
  for (const [s, [k]] of calCount) { const f = s.slice(0, 2); calHistogramByFamily[f] ??= {}; calHistogramByFamily[f][k] = (calHistogramByFamily[f][k] ?? 0) + 1 }
  const setSd = (t, arm) => {
    let vObs = 0, vB = 0
    for (const sc of scen) {
      const ps = [], vb = []
      for (const st of sets) { const c = t.get(sc + '|' + st + '|' + arm); const p = c[0] / c[1]; ps.push(p); vb.push(p * (1 - p) / Math.max(1, c[1] - 1)) }
      const mu = mean(ps); vObs += ps.reduce((a, b) => a + (b - mu) ** 2, 0) / (ps.length - 1); vB += mean(vb)
    }
    return Math.sqrt(Math.max(0, (vObs - vB) / scen.length))
  }
  return { provenance, contrasts, f1Baselines, calHistogramByFamily, sigmaV: (setSd(t17, 'A2') + setSd(t18, 'B2')) / 2 }
}

// ---------- 规划效应、异质、各臂真实差 ----------
const RHO_FE_NL = 0.6 // 第 17 轮逐场景相关 0.61（含噪声）
function targets(inp, type, scale = 1) {
  const c = inp.contrasts, avg = (a, b) => (a + b) / 2, fe = (f) => avg(c.FE_r17.means[f], c.FE_r18.means[f])
  const t = type === 'F1like'
    ? { H1: 0.5 * fe('F1'), H3: 0.5 * c.NL.means.F1, H2: 0.08, PNN0: 0.5 * c.PN_N0.means.F1, H4: 0.5 * c.H4.means.F1 }
    : { H1: avg(fe('F2'), fe('F3')), H3: avg(c.NL.means.F2, c.NL.means.F3), H2: 0.04, PNN0: avg(c.PN_N0.means.F2, c.PN_N0.means.F3), H4: avg(c.H4.means.F2, c.H4.means.F3) }
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v * scale]))
}
function taus(inp, scale) {
  const c = inp.contrasts, fl = (x) => Math.max(0.05, x)
  return { FE: fl(Math.sqrt((c.FE_r17.tauF1 ** 2 + c.FE_r18.tauF1 ** 2) / 2)) * scale, NL: fl(c.NL.tauF1) * scale, H2: fl(c.YOU_minus_I.tauF1) * scale, H4: fl(c.H4.tauF1) * scale }
}
// z：场景层的标准正态；slope：推力随基线变化的那一项（敏感性用）
function deltas(z, mu, tau, slope) {
  const FE = mu.FE + tau.FE * z[0] + slope
  const NL = mu.NL + tau.NL * (RHO_FE_NL * z[0] + Math.sqrt(1 - RHO_FE_NL ** 2) * z[1]) + slope
  const FL = FE + mu.H2 + tau.H2 * z[2]
  const PN = FE + mu.note
  const PA = PN + mu.H4 + tau.H4 * z[3]
  return { FE, NL, FL, PN, PA }
}
// 在第 17、18 轮 F1 类的基线上，把各对比的「截断后边际差」校准到目标
function calibrateMu(inp, target, tau, beta) {
  const rnd = mulberry32(777), bbar = mean(inp.f1Baselines), draws = []
  for (let i = 0; i < 6000; i++) { const b0 = inp.f1Baselines[i % inp.f1Baselines.length]; draws.push({ b0, b: clip(b0 + inp.sigmaV * normal(rnd)), z: [normal(rnd), normal(rnd), normal(rnd), normal(rnd)] }) }
  const mu = { FE: 0, NL: 0, H2: 0, note: 0, H4: 0 }
  const marg = (f) => mean(draws.map(f))
  const solve = (f, tgt) => { let lo = -1.5, hi = 1.5; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (f(m) < tgt) lo = m; else hi = m } return (lo + hi) / 2 }
  const dl = (d, m) => deltas(d.z, m, tau, -beta * (d.b0 - bbar))
  const f = {
    H1: (m) => marg((d) => clip(d.b + dl(d, m).FE) - clip(d.b)),
    H3: (m) => marg((d) => clip(d.b + dl(d, m).NL) - clip(d.b)),
    H2: (m) => marg((d) => { const e = dl(d, m); return clip(d.b + e.FL) - clip(d.b + e.FE) }),
    PNN0: (m) => marg((d) => clip(d.b + dl(d, m).PN) - clip(d.b)),
    H4: (m) => marg((d) => { const e = dl(d, m); return clip(d.b + e.PA) - clip(d.b + e.PN) }),
  }
  mu.FE = solve((x) => f.H1({ ...mu, FE: x }), target.H1)
  mu.NL = solve((x) => f.H3({ ...mu, NL: x }), target.H3)
  mu.H2 = solve((x) => f.H2({ ...mu, H2: x }), target.H2)
  mu.note = solve((x) => f.PNN0({ ...mu, note: x }), target.PNN0)
  mu.H4 = solve((x) => f.H4({ ...mu, H4: x }), target.H4)
  const achieved = Object.fromEntries(Object.keys(f).map((k) => [k, f[k](mu)]))
  return { mu, achieved, reachable: Object.keys(f).every((k) => Math.abs(achieved[k] - target[k]) <= 0.005) }
}

// ---------- 候选池、标定与入选 ----------
function drawPool(n, m, s, rnd) {
  const w = betaMeanSd(m, s, rnd), pool = []
  for (let i = 0; i < n; i++) pool.push(rnd() < w ? 0.05 + 0.9 * rnd() : rnd() < 0.8 ? 0.93 + 0.07 * rnd() : 0.07 * rnd())
  return pool
}
function calCount(p, sigmaV, rnd) { let k = 0; for (let m = 0; m < 4; m++) { const pm = clip(p + sigmaV * normal(rnd)); if (rnd() < pm) k++; if (rnd() < pm) k++ } return k }
function selectFrom(pool, rule, cap, sigmaV, rnd) {
  const sel = []
  for (const p of pool) { const k = calCount(p, sigmaV, rnd); if (k >= rule[0] && k <= rule[1]) sel.push(p) }
  if (sel.length > cap) { for (let i = 0; i < cap; i++) { const j = i + Math.floor(rnd() * (sel.length - i)); [sel[i], sel[j]] = [sel[j], sel[i]] } sel.length = cap }
  return sel
}
// 入选数的分布：K1 一类（w 整类抽一次）；次要分层五类，每类 10 个候选、各抽各的 w
function yieldTables(sigmaV) {
  const k1 = [], other = []
  let seed = 31000
  for (const n of [64, 80, 96, 120]) for (const rule of RULES) for (const m of [0.25, 0.35, 0.5]) for (const s of [0.1, 0.15]) {
    const rnd = mulberry32(++seed), N = 4000, got = []
    for (let i = 0; i < N; i++) got.push(selectFrom(drawPool(n, m, s, rnd), rule, Infinity, sigmaV, rnd).length)
    got.sort((a, b) => a - b)
    k1.push({ nK1: n, rule: rule.join('–'), m, s, pAtLeast20: got.filter((x) => x >= S_MIN).length / N, meanSelected: mean(got), p10: got[Math.floor(0.1 * N)] })
  }
  for (const rule of RULES) for (const m of [0.25, 0.35]) {
    const rnd = mulberry32(++seed), N = 4000, got = []
    for (let i = 0; i < N; i++) { let tot = 0; for (let c = 0; c < 5; c++) tot += Math.min(4, selectFrom(drawPool(10, m, 0.15, rnd), rule, Infinity, sigmaV, rnd).length); got.push(tot) }
    other.push({ classes: 5, perClass: 10, capPerClass: 4, rule: rule.join('–'), m, s: 0.15, meanSelected: mean(got), pAtLeast12: got.filter((x) => x >= 12).length / N })
  }
  return { k1, other }
}

// ---------- 主跑与判读 ----------
function simulateMain(sel, K, mus, tau, f, beta, bbar, sigmaV, rnd) {
  const S = sel.length, d = Object.fromEntries(HYP.map((h) => [h, new Float64Array(S)])), truth = { H1: 0, H2: 0, H3: 0, H4: 0 }
  for (let s = 0; s < S; s++) {
    const p0 = sel[s], mu = rnd() < f ? mus.F1like : mus.other
    const e = deltas([normal(rnd), normal(rnd), normal(rnd), normal(rnd)], mu, tau, -beta * (p0 - bbar))
    let a1 = 0, a2 = 0, a3 = 0, a4 = 0
    for (let m = 0; m < SETS; m++) {
      const b = clip(p0 + sigmaV * normal(rnd))
      const rate = (delta) => { const p = clip(b + delta); let k = 0; for (let i = 0; i < K; i++) if (rnd() < p) k++; return k / K }
      const n0 = rate(0), fe = rate(e.FE), nl = rate(e.NL), fl = rate(e.FL), pn = rate(e.PN), pa = rate(e.PA)
      a1 += fe - n0; a2 += fl - fe; a3 += nl - n0; a4 += pa - pn
      truth.H1 += clip(b + e.FE) - clip(b); truth.H2 += clip(b + e.FL) - clip(b + e.FE); truth.H3 += clip(b + e.NL) - clip(b); truth.H4 += clip(b + e.PA) - clip(b + e.PN)
    }
    d.H1[s] = a1 / SETS; d.H2[s] = a2 / SETS; d.H3[s] = a3 / SETS; d.H4[s] = a4 / SETS
  }
  for (const h of HYP) truth[h] /= S * SETS
  return { d, truth }
}
function analyze(d, B) {
  const S = d.H1.length, df = S - 1, st = {}
  for (const h of HYP) {
    const x = d[h], m = mean(Array.from(x)), sd = Math.sqrt(x.reduce((a, v) => a + (v - m) ** 2, 0) / df), se = sd / Math.sqrt(S)
    st[h] = { m, se, p: tTwoSidedP(se > 0 ? m / se : (m === 0 ? 0 : Infinity), df) }
  }
  const order = [...HYP].sort((a, b) => st[a].p - st[b].p || byId(a, b))
  let stop = false
  order.forEach((h, i) => { st[h].a = ALPHA / (M_HYP - i); st[h].rej = !stop && st[h].p <= st[h].a; if (!st[h].rej) stop = true })
  const out = {}
  for (const h of HYP) {
    let cls = '未检出'
    if (st[h].rej) {
      const r = mulberry32(1717), draws = new Float64Array(B), x = d[h]
      for (let b = 0; b < B; b++) { let s = 0; for (let j = 0; j < S; j++) s += x[Math.floor(r() * S)]; draws[b] = s / S }
      draws.sort()
      const lo = quantileSorted(draws, st[h].a / 2), hi = quantileSorted(draws, 1 - st[h].a / 2), sign = Math.sign(st[h].m)
      if ((sign > 0 && lo > EPS) || (sign < 0 && hi < -EPS)) cls = sign === DIR[h] ? '成立' : '反向'
    }
    out[h] = { cls, se: st[h].se }
  }
  return out
}
function runPipeline(inp, cfg) {
  // 全为零时用「尖锐零假设」：位移和异质都取 0，各臂真实省事率逐格相同，用来核族错误率
  const tau = cfg.null ? { FE: 0, NL: 0, H2: 0, H4: 0 } : taus(inp, cfg.het)
  const tgt = (type) => (cfg.null ? { H1: 0, H3: 0, H2: 0, PNN0: 0, H4: 0 } : targets(inp, type, cfg.eff))
  const calF1 = calibrateMu(inp, tgt('F1like'), tau, cfg.beta), calOt = calibrateMu(inp, tgt('other'), tau, cfg.beta)
  const mus = { F1like: calF1.mu, other: calOt.mu }, bbar = mean(inp.f1Baselines), rnd = mulberry32(cfg.seed)
  let tested = 0, sumS = 0, all4 = 0, anySig = 0
  const c = Object.fromEntries(HYP.map((h) => [h, { est: 0, rev: 0, se: 0, truth: 0 }]))
  for (let i = 0; i < cfg.sims; i++) {
    const sel = selectFrom(drawPool(cfg.nK1, cfg.m, cfg.s, rnd), cfg.rule, S_MAX, inp.sigmaV, rnd)
    if (sel.length < S_MIN) continue
    tested++; sumS += sel.length
    const { d, truth } = simulateMain(sel, cfg.K, mus, tau, cfg.f, cfg.beta, bbar, inp.sigmaV, rnd)
    const r = analyze(d, cfg.B)
    let n = 0, sig = false
    for (const h of HYP) {
      if (r[h].cls === '成立') { c[h].est++; n++; sig = true }
      if (r[h].cls === '反向') { c[h].rev++; sig = true }
      c[h].se += r[h].se; c[h].truth += truth[h]
    }
    if (n === 4) all4++; if (sig) anySig++
  }
  const meanS = tested ? sumS / tested : null, df = meanS ? Math.round(meanS) - 1 : null, per = {}
  for (const h of HYP) {
    const se = tested ? c[h].se / tested : null
    per[h] = {
      powerGivenTested: tested ? c[h].est / tested : 0, powerUnconditional: c[h].est / cfg.sims, reversedGivenTested: tested ? c[h].rev / tested : 0,
      realizedEffect: tested ? c[h].truth / tested : null, meanSE: se,
      mde80_holmStrict: se ? (tQuantile(1 - ALPHA / (2 * M_HYP), df) + tQuantile(0.8, df)) * se : null,
      mde80_unadjusted: se ? (tQuantile(1 - ALPHA / 2, df) + tQuantile(0.8, df)) * se : null,
    }
  }
  return { ...cfg, rule: cfg.rule.join('–'), pTested: tested / cfg.sims, meanSelectedGivenTested: meanS, perHypothesis: per,
    allFourGivenTested: tested ? all4 / tested : 0, anyEstablishedOrReversedGivenTested: tested ? anySig / tested : 0, tau, calibration: { F1like: calF1, other: calOt } }
}

// ---------- 主流程 ----------
// 次要分层（K2–K6）只跑 N0、FE、NL、FL 四个臂（不跑后记臂：避开 K3、K5 类和外因后记的内容捷径），每格 4 次，最多 20 个场景。
const RULES = [[1, 6], [1, 7]]
const BUDGET = { capStage1: 15, capTotal: 50, retryMargin: 0.10, deepseekPerCall: 0.0014, nK1: 120, nOther: 50, calPerCandidate: 12, pilot: 44, manip: 84, K2: 2, secondaryArms: 4, mainArms: 6, otherStrataS: 20, otherStrataK: 4, otherStrataArms: 4, stage2K: 4 }
const stage1Calls = (S, K) => (BUDGET.nK1 + BUDGET.nOther) * BUDGET.calPerCandidate + BUDGET.pilot + BUDGET.manip + S * SETS * (BUDGET.mainArms * K + BUDGET.secondaryArms * BUDGET.K2) + BUDGET.otherStrataS * SETS * BUDGET.otherStrataArms * BUDGET.otherStrataK
const stage1Yuan = (S, K) => stage1Calls(S, K) * BUDGET.deepseekPerCall * (1 + BUDGET.retryMargin)
const stage2CallsPerModel = (S) => S * SETS * BUDGET.mainArms * BUDGET.stage2K + BUDGET.manip + BUDGET.pilot
const BASE = { nK1: BUDGET.nK1, m: 0.35, s: 0.15, f: 1, het: 1, beta: 0, eff: 1, null: false, sims: SIMS, B: BOOT }
const t0 = Date.now(), inputs = estimateInputs(), results = []
let seed = 19100
const show = (r, tag) => console.log(`[${tag}] 区间 ${r.rule} K=${r.K} f=${r.f} 异质×${r.het} β=${r.beta} 效应×${r.eff}${r.null ? ' 全零' : ''} m=${r.m}  P(S≥20)=${r.pTested.toFixed(3)} 平均S=${r.meanSelectedGivenTested?.toFixed(1)}  ` + HYP.map((h) => `${h} ${r.perHypothesis[h].powerGivenTested.toFixed(3)}/${r.perHypothesis[h].powerUnconditional.toFixed(3)}`).join('  ') + `  四个都成立 ${r.allFourGivenTested.toFixed(3)}  任一显著 ${r.anyEstablishedOrReversedGivenTested.toFixed(3)}`)
// 甲：比较两种入选区间、两种 K（规划效应、f = 1、估计异质）
for (const rule of RULES) for (const K of [4, 6]) { const r = runPipeline(inputs, { ...BASE, rule, K, seed: ++seed }); r.grid = 'A'; results.push(r); show(r, '甲') }
// 推荐规则（跑之前写死）：预算内（S = S_max 时第一段 ≤ ¥15）的组合里，四个主假设无条件功效的最小值最高者；
// 和最高者相差不到 0.02 的，优先对称区间，再优先较小的 K。
const feasible = results.filter((r) => stage1Yuan(S_MAX, r.K) <= BUDGET.capStage1)
const minPow = (r) => Math.min(...HYP.map((h) => r.perHypothesis[h].powerUnconditional))
const best = Math.max(...feasible.map(minPow))
const pick = feasible.filter((r) => minPow(r) >= best - 0.02).sort((a, b) => (b.rule === '1–7') - (a.rule === '1–7') || a.K - b.K)[0]
const REC = { rule: pick.rule.split('–').map(Number), K: pick.K }
console.log(`推荐：区间 ${pick.rule}，K = ${pick.K}（最小无条件功效 ${minPow(pick).toFixed(3)}，最高 ${best.toFixed(3)}）`)
// 乙：对推荐组合做敏感性
const SENS = []
for (const f of [1, 0.75, 0.5]) for (const het of [1, 1.5]) SENS.push({ f, het })
SENS.push({ beta: 0.3 }, { eff: 0.6 }, { null: true }, { m: 0.25 }, { m: 0.5 }, { f: 0.5, het: 1.5, eff: 0.6 })
for (const v of SENS) { const r = runPipeline(inputs, { ...BASE, ...REC, ...v, seed: ++seed }); r.grid = 'B'; results.push(r); show(r, '乙') }
const yields = yieldTables(inputs.sigmaV)
const budget = { assumptions: BUDGET, stage1: [20, 24, 28, 32].map((S) => ({ S, K: REC.K, calls: stage1Calls(S, REC.K), yuanWithMargin: +stage1Yuan(S, REC.K).toFixed(2) })),
  stage1AtSmaxByK: [4, 6, 8].map((K) => ({ K, calls: stage1Calls(S_MAX, K), yuanWithMargin: +stage1Yuan(S_MAX, K).toFixed(2) })),
  stage2: [20, 24, 28, 32].map((S) => { const calls = stage2CallsPerModel(S); return { S, callsPerModel: calls, maxAvgPerCallYuanForTwoModels: +(((BUDGET.capTotal - BUDGET.capStage1) / (1 + BUDGET.retryMargin)) / (2 * calls)).toFixed(5) } }) }
const output = {
  generatedAt: new Date().toISOString(), script: 'sim-power-r19-v1.mjs', scriptSha256: sha256(fs.readFileSync(fileURLToPath(import.meta.url))),
  note: '离线功效模拟，花费 0。正式分析的自助法 B = 10,000；这里为省时用 B = ' + BOOT + '，而且只在 Holm 拒绝时才做自助复核（不拒绝时自助法不影响分档）。功效是设计阶段的平均功效。',
  constants: { S_MIN, S_MAX, ALPHA, RHO_FE_NL, rules: RULES.map((r) => r.join('–')) }, inputs,
  planningTargets: { F1like: targets(inputs, 'F1like'), other: targets(inputs, 'other') }, tauBase: taus(inputs, 1),
  recommendation: { rule: pick.rule, K: pick.K, K2: BUDGET.K2, S_MIN, S_MAX, criterion: '预算内（S_max 时第一段 ≤ ¥15）四个主假设无条件功效最小值最高；相差 < 0.02 时优先对称区间、再优先较小 K' },
  yields, budget, results, sims: SIMS, B: BOOT, elapsedSec: (Date.now() - t0) / 1000,
}
fs.writeFileSync(OUT, JSON.stringify(output, null, 1) + '\n')
console.log(`结果写入 ${path.basename(OUT)}，用时 ${output.elapsedSec.toFixed(1)} 秒`)
