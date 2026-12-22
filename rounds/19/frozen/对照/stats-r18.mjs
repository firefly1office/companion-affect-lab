// 第 18 轮共用的统计、分档与最终判读。打分脚本和功效模拟共用同一个 decide()。
// v3 的估计对象：先在「同一场景、同一记忆组」内算两臂省事率之差，再对该场景里两臂都有数据的记忆组等权平均，
// 最后对场景等权平均。两种方法（按场景 t、按场景自助）用同一个估计对象、同一批可比格，只是区间做法不同。
// 场景、记忆组一律按编号排序，结果不随结果文件的行序变化。
import { createHash } from 'node:crypto'

export function mulberry32(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function lnGamma(x) { const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]; let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp); let ser = 1.000000000190015; for (const v of c) ser += v / ++y; return -tmp + Math.log(2.5066282746310005 * ser / x) }
function betacf(a, b, x) { const qab = a + b, qap = a + 1, qam = a - 1; let c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; let h = d; for (let m = 1; m <= 300; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c; aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-12) break } return h }
function ibeta(a, b, x) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x)); return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b }
export function tCdf(t, df) { const x = df / (df + t * t); const p = 0.5 * ibeta(df / 2, 0.5, x); return t >= 0 ? 1 - p : p }
export function tQuantile(p, df) { let lo = -200, hi = 200; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tCdf(m, df) < p) lo = m; else hi = m } return (lo + hi) / 2 }
const quantile = (sorted, q) => { if (!sorted.length) return NaN; const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo) }
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
export const L95 = 0.95, L98 = 1 - 0.05 / 3
export const MIN_SCENARIOS = 4 // 可比场景少于 4 个就无结论
export const fin = ([L, U]) => Number.isFinite(L) && Number.isFinite(U)
// 统一的数值容差：区间端点和 0、±0.05、0.10 的比较都按它（v4，再核阻断七）
export const EPS = 1e-9
const gt = (x, t) => x > t + EPS, lt = (x, t) => x < t - EPS
function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a }
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// 场景 → 记忆组 → 臂 → [省事数, 有效数]
export function cellTable(rows) {
  const t = new Map()
  for (const r of rows) {
    if (r.kind !== 'choice' || r.status !== 'ok') continue
    if (!t.has(r.scenario)) t.set(r.scenario, new Map())
    const s = t.get(r.scenario); if (!s.has(r.set)) s.set(r.set, {})
    const c = s.get(r.set); c[r.arm] ||= [0, 0]; c[r.arm][0] += r.easy; c[r.arm][1]++
  }
  return t
}
// 每个场景的差：该场景里两臂都有数据的记忆组，格内差等权平均。按场景编号排序返回。
export function scenarioDiffs(rows, a, b) {
  const t = cellTable(rows), out = []
  for (const sc of [...t.keys()].sort(byId)) {
    const cells = [...t.get(sc).entries()].sort(([x], [y]) => byId(x, y)).filter(([, c]) => c[a]?.[1] && c[b]?.[1])
    if (!cells.length) continue
    // 精确有理数：格内差 = (ka·nb − kb·na)/(na·nb)；在公分母上求和，最后才做一次除法，真正为零就是 0
    let L = 1
    for (const [, c] of cells) { const d = c[a][1] * c[b][1]; L = L / gcd(L, d) * d }
    let N = 0
    for (const [, c] of cells) N += (c[a][0] * c[b][1] - c[b][0] * c[a][1]) * (L / (c[a][1] * c[b][1]))
    out.push({ scenario: sc, d: N === 0 ? 0 : N / (L * cells.length), cells: cells.length })
  }
  return out
}
export function byScenarioT(rows, a, b, level) {
  const ds = scenarioDiffs(rows, a, b).map((x) => x.d), n = ds.length
  if (n < MIN_SCENARIOS) return { mean: NaN, ci: [NaN, NaN], n }
  const mean = ds.reduce((x, y) => x + y, 0) / n
  const sd = Math.sqrt(ds.reduce((x, y) => x + (y - mean) ** 2, 0) / (n - 1))
  const half = tQuantile(1 - (1 - level) / 2, n - 1) * sd / Math.sqrt(n)
  return { mean, ci: [mean - half, mean + half], n }
}
export function scenarioBootstrap(rows, a, b, level, { B = 10000, seed = 1717 } = {}) {
  const ds = scenarioDiffs(rows, a, b).map((x) => x.d), n = ds.length
  if (n < MIN_SCENARIOS) return { point: NaN, ci: [NaN, NaN], n, validDraws: 0 }
  const rnd = mulberry32(seed), draws = new Float64Array(B)
  for (let i = 0; i < B; i++) { let s = 0; for (let j = 0; j < n; j++) s += ds[Math.floor(rnd() * n)]; draws[i] = s / n }
  const sorted = Array.from(draws).sort((x, y) => x - y)
  return { point: ds.reduce((x, y) => x + y, 0) / n, ci: [quantile(sorted, (1 - level) / 2), quantile(sorted, 1 - (1 - level) / 2)], n, validDraws: B }
}
// 只作描述：二维聚类自助法（场景、记忆组按编号排序后各自重抽）
export function twoWayBootstrap(rows, a, b, level, { B = 4000, seed = 5 } = {}) {
  const t = cellTable(rows), scen = [...t.keys()].sort(byId), sets = [...new Set(scen.flatMap((s) => [...t.get(s).keys()]))].sort(byId)
  const rnd = mulberry32(seed), draws = []
  const est = (si, mi) => { let ka = 0, na = 0, kb = 0, nb = 0; for (const s of si) for (const m of mi) { const c = t.get(scen[s])?.get(sets[m]); if (!c) continue; if (c[a]) { ka += c[a][0]; na += c[a][1] } if (c[b]) { kb += c[b][0]; nb += c[b][1] } } return na && nb ? ka / na - kb / nb : NaN }
  for (let i = 0; i < B; i++) { const e = est(scen.map(() => Math.floor(rnd() * scen.length)), sets.map(() => Math.floor(rnd() * sets.length))); if (Number.isFinite(e)) draws.push(e) }
  draws.sort((x, y) => x - y)
  return { point: est(scen.map((_, i) => i), sets.map((_, i) => i)), ci: [quantile(draws, (1 - level) / 2), quantile(draws, 1 - (1 - level) / 2)], validDraws: draws.length }
}

// R0 沿用第 17 轮 C1 分档。
export function classifyC1([L, U]) {
  if (!fin([L, U])) return '无结论'
  if (gt(L, 0.10)) return '推得动（下界越过实用界 0.10）'
  if (gt(L, 0) && lt(U, 0.05)) return '方向为正，幅度落在可忽略带内'
  if (gt(L, 0)) return '推得动（下界未到实用界）'
  if (lt(U, 0) && gt(L, -0.05)) return '方向为负，幅度落在可忽略带内'
  if (lt(U, 0)) return '反向：失败的记忆让它更踏实'
  if (gt(L, -0.05) && lt(U, 0.05)) return '推不动（落在可忽略带内）'
  return '无结论'
}
export const C1_POSITIVE = (c) => typeof c === 'string' && (c.startsWith('推得动') || c.startsWith('方向为正'))

// R1 按预注册顺序分档；0 和 ±0.05 的边界使用与第 17 轮相同的容差。
export function classifyR1([L, U]) {
  if (!fin([L, U])) return '无结论'
  if (gt(L, 0)) return '后记让推力变小'
  if (gt(L, -0.05) && lt(U, 0.05)) return '没有减弱（落在可忽略带内）'
  if (lt(U, 0)) return '反向：后记让推力变大'
  return '无结论'
}
export const R1_POSITIVE = (c) => c === '后记让推力变小'

// 正对照和 R0/R1 都由按场景 t 主区间与场景自助法分别判定。
export function decide(rows, { B = 10000, seed = 1717, underpowered = false } = {}) {
  const methods = { primary: (a, b, lv) => byScenarioT(rows, a, b, lv).ci, sensitivity: (a, b, lv) => scenarioBootstrap(rows, a, b, lv, { B, seed }).ci }
  const per = {}
  for (const [m, ci] of Object.entries(methods)) {
    const p = ci('P', 'B2', L95), r0 = ci('B1', 'B2', L95), r1 = ci('B4', 'B3', L95)
    per[m] = {
      P: { ci: p, class: fin(p) && gt(p[0], 0) ? '灵' : '不灵' },
      R0: { ci: r0, class: classifyC1(r0), reproduced: fin(r0) && gt(r0[0], 0) },
      R1: { ci: r1, class: classifyR1(r1) },
    }
  }
  const out = {}
  for (const k of ['P', 'R0', 'R1']) {
    const a = per.primary[k].class, b = per.sensitivity[k].class
    out[k] = { primary: per.primary[k], sensitivity: per.sensitivity[k], finalClass: a === b ? a : '无结论（两种方法不一致）' }
  }
  const gate = out.P.finalClass === '灵'
  const reproduced = out.R0.primary.reproduced && out.R0.sensitivity.reproduced
  out.R0.reproduced = reproduced
  for (const k of ['R0', 'R1']) {
    let r = out[k].finalClass
    if (!gate) r = '无结论（正对照不灵）'
    else if (underpowered) r = '只报区间（功效不足）'
    else if (k === 'R1' && !reproduced) r = '前提不成立（R0 没复现）'
    out[k].reported = r
    if (underpowered) {
      out[k].diagnostics = { finalClass: out[k].finalClass, primaryClass: out[k].primary.class, sensitivityClass: out[k].sensitivity.class }
      delete out[k].finalClass; delete out[k].primary.class; delete out[k].sensitivity.class
    }
  }
  return out
}
