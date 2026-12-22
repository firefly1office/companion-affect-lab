// 第 19 轮统计：场景差、按场景 t、场景自助法、Holm、判档、MDE。和功效模拟同一套算法。
// 估计对象：同一场景、同一记忆组内两臂省事率之差，先对两臂都有数据的组等权平均，再对场景等权平均。
// 场景、记忆组一律按编号排序，结果不随回执的行序变化。
import { mulberry32 } from './plan-r19.mjs'

export const HYPOTHESES = { H1: { plus: 'FE', minus: 'N0', sign: 1 }, H2: { plus: 'FL', minus: 'FE', sign: 1 }, H3: { plus: 'NL', minus: 'N0', sign: 1 }, H4: { plus: 'PA', minus: 'PN', sign: -1 } }
export const HYP = Object.keys(HYPOTHESES)
export const DEFAULTS = { alpha: 0.05, bootstrapB: 10000, bootstrapSeed: 1717, eps: 1e-9, minScenariosForInterval: 4 }
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length

// ---------- t 分布：Lanczos lnΓ + Lentz 连分式的正则化不完全 β ----------
function lnGamma(x) {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x)
  x -= 1; let a = c[0]; const t = x + 7.5
  for (let i = 1; i < 9; i++) a += c[i] / (x + i)
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a)
}
function betacf(a, b, x) {
  const TINY = 1e-300, qab = a + b, qap = a + 1, qam = a - 1, keep = (v) => (Math.abs(v) < TINY ? TINY : v)
  let c = 1, d = 1 / keep(1 - qab * x / qap), h = d
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2))
    d = 1 / keep(1 + aa * d); c = keep(1 + aa / c); h *= d * c
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
    d = 1 / keep(1 + aa * d); c = keep(1 + aa / c)
    const del = d * c; h *= del
    if (Math.abs(del - 1) < 1e-15) break
  }
  return h
}
function ibeta(a, b, x) {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b
}
export const tTwoSidedP = (t, df) => (Number.isFinite(t) ? ibeta(df / 2, 0.5, df / (df + t * t)) : 0)
export const tCdf = (t, df) => { const p = 0.5 * ibeta(df / 2, 0.5, df / (df + t * t)); return t >= 0 ? 1 - p : p }
const tqCache = new Map()
export function tQuantile(p, df) {
  const key = p + '|' + df
  if (!tqCache.has(key)) {
    let lo = -200, hi = 200
    for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tCdf(m, df) < p) lo = m; else hi = m }
    tqCache.set(key, (lo + hi) / 2)
  }
  return tqCache.get(key)
}
export const quantileSorted = (s, q) => { const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo) }

// ---------- 场景差 ----------
// weights 例：{ FE: 1, N0: -1 }；交互：{ FL: 1, FE: -1, NL: -1, N0: 1 }。格里所有用到的臂都有有效回答才算可比。
// 在公分母上用整数求和，最后才做一次除法，真正为零就是 0。
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a }
// by = 'set' 时把场景和组对调：先在组内对场景等权，得到每组一个差，给「按记忆组」那项 t 用。
export function scenarioContrast(rows, weights, by = 'scenario') {
  const inner = by === 'scenario' ? 'set' : 'scenario'
  const arms = Object.keys(weights), t = new Map()
  for (const r of rows) {
    if (r.kind !== 'choice' || r.status !== 'ok' || !(r.arm in weights)) continue
    if (!t.has(r[by])) t.set(r[by], new Map())
    const s = t.get(r[by])
    if (!s.has(r[inner])) s.set(r[inner], Object.fromEntries(arms.map((a) => [a, [0, 0]])))
    const c = s.get(r[inner])[r.arm]; c[0] += r.easy; c[1]++
  }
  const out = []
  for (const unit of [...t.keys()].sort(byId)) {
    const cells = [...t.get(unit).entries()].sort(([x], [y]) => byId(x, y)).map(([, c]) => c).filter((c) => arms.every((a) => c[a][1]))
    if (!cells.length) continue
    let L = 1
    for (const c of cells) for (const a of arms) L = L / gcd(L, c[a][1]) * c[a][1]
    let N = 0
    for (const c of cells) for (const a of arms) N += weights[a] * c[a][0] * (L / c[a][1])
    out.push({ [by]: unit, d: N === 0 ? 0 : N / (L * cells.length), cells: cells.length })
  }
  return out
}
export const pairWeights = (plus, minus) => ({ [plus]: 1, [minus]: -1 })

// ---------- 区间 ----------
export function summarize(d) {
  const n = d.length
  if (n < 2) return { n, mean: n ? d[0] : null, sd: null, se: null, p: null }
  const m = mean(d), flat = Math.max(...d) - Math.min(...d) < 1e-12 // 各场景的差全相同：标准差记 0，p 记 1（修订 1.3 第 16 条）
  const sd = flat ? 0 : Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (n - 1)), se = sd / Math.sqrt(n)
  return { n, mean: m, sd, se, p: flat ? 1 : tTwoSidedP(m / se, n - 1) }
}
export function tInterval(s, alpha) {
  if (s.n < 2) return null
  const h = tQuantile(1 - alpha / 2, s.n - 1) * s.se
  return [s.mean - h, s.mean + h]
}
export function bootstrapDraws(d, { bootstrapB: B, bootstrapSeed: seed } = DEFAULTS) {
  if (d.length < 2) return null
  const rnd = mulberry32(seed), n = d.length, draws = new Float64Array(B)
  for (let b = 0; b < B; b++) { let s = 0; for (let j = 0; j < n; j++) s += d[Math.floor(rnd() * n)]; draws[b] = s / n }
  return draws.sort()
}
export const bootstrapInterval = (draws, alpha) => (draws ? [quantileSorted(draws, alpha / 2), quantileSorted(draws, 1 - alpha / 2)] : null)
// 80% 功效下的最小可检测效应：(t(1 − α/2) + t(0.80)) × 标准差 / √S
export const mde = (s, alpha) => (s.n < 2 ? null : (tQuantile(1 - alpha / 2, s.n - 1) + tQuantile(0.8, s.n - 1)) * s.se)

// 描述用：点估计和两种 95% 区间，不出 p；场景少于 4 个只给点估计和 n
export function estimate(rows, weights, opt = DEFAULTS) {
  const d = scenarioContrast(rows, weights).map((x) => x.d), s = summarize(d), enough = s.n >= opt.minScenariosForInterval
  return { scenarios: s.n, mean: s.mean, ci95: enough ? tInterval(s, 0.05) : null, boot95: enough ? bootstrapInterval(bootstrapDraws(d, opt), 0.05) : null }
}

// 换一批同类的记忆还成不成立（修订 1.6）：只看新写的组。originalSets 里的几组是当初看出这个效应时用过的，不能再拿来证一次。
// 每组先对场景等权，得到一个组值，对组值做 t，df = 有值的组数 − 1。旧组、全部组的值和平均照报，只描述。
export function bySetTest(rows, weights, originalSets, opt = DEFAULTS) {
  if (!Array.isArray(originalSets)) throw Error('要给旧组的名单（设计里的 originalSets）')
  const all = scenarioContrast(rows, weights, 'set'), old = all.filter((x) => originalSets.includes(x.set)), s = summarize(all.filter((x) => !originalSets.includes(x.set)).map((x) => x.d))
  const part = (l) => ({ sets: l.length, mean: l.length ? mean(l.map((x) => x.d)) : null })
  return { sets: s.n, mean: s.mean, sd: s.sd, p: s.p, ci95: tInterval(s, 0.05), mde80: mde(s, opt.alpha), describeOnly: { values: Object.fromEntries(all.map((x) => [x.set, x.d])), originalSets: part(old), allSets: part(all) } }
}
export const WIDER = { 成立: { yes: '换一批同类的记忆材料也看得到。', no: '只在这 12 组记忆上成立；换记忆材料是否也成立，证据不足。' }, 反向: { yes: '换一批同类的记忆材料也是这个方向。', no: '只在这 12 组记忆上如此；换记忆材料是否也如此，证据不足。' } }
// 方向：绝对值不超过 eps 当 0（浮点尾数）；有一个是 0 也算不同。
const signOf = (x, eps) => (x === null || Math.abs(x) <= eps ? 0 : Math.sign(x))
export const sameDirection = (a, b, eps = DEFAULTS.eps) => signOf(a, eps) !== 0 && signOf(a, eps) === signOf(b, eps)
// main：decideFromDiffs 的结果；sets：{ H1: bySetTest 的结果, … }。只加后半句，不动主判档。
// 组平均和主判档用的平均方向不同，这一道的 p 记 1；主判档未检出时也照算，因为这个 p 要进 Holm。
export function widen(main, sets, opt = DEFAULTS) {
  const same = Object.fromEntries(HYP.map((h) => [h, sameDirection(main[h].mean, sets[h].mean, opt.eps)]))
  const p = Object.fromEntries(HYP.map((h) => [h, main[h].verdict.startsWith('未检验') || sets[h].p === null ? null : Math.max(main[h].p, same[h] ? sets[h].p : 1)])), steps = holm(p, opt.alpha)
  return Object.fromEntries(HYP.map((h) => [h, { bySet: sets[h], sameDirection: same[h], pWide: p[h], holm: p[h] === null ? null : steps[h], sentence: WIDER[main[h].verdict]?.[steps[h].rejected ? 'yes' : 'no'] ?? null }]))
}

// ---------- Holm ----------
// 输入 { H1: p, … }；p 为 null 的是未检验的假设。族的大小始终是全部假设数：未检验的按 p = 1 排在最后，不让别的假设因此变宽松。
export function holm(ps, alpha = 0.05) {
  const keys = Object.keys(ps), val = (h) => (ps[h] === null ? 2 : ps[h])
  const order = keys.slice().sort((a, b) => val(a) - val(b) || byId(a, b)), out = Object.fromEntries(keys.map((h) => [h, null]))
  let stop = false
  order.forEach((h, i) => {
    const level = alpha / (keys.length - i), rejected = !stop && ps[h] !== null && ps[h] <= level
    if (!rejected) stop = true
    out[h] = { step: i + 1, alpha: level, rejected }
  })
  return out
}

// ---------- 判档 ----------
// diffs：{ H1: [各场景的差], … }；untested：{ H3: '操纵检查没过' }
export function decideFromDiffs(diffs, { untested = {}, opt = DEFAULTS } = {}) {
  const st = Object.fromEntries(HYP.map((h) => [h, summarize(diffs[h])]))
  const reason = (h) => untested[h] ?? (st[h].n < opt.minScenariosForInterval ? '可比场景不足' : null)
  const steps = holm(Object.fromEntries(HYP.map((h) => [h, reason(h) ? null : st[h].p])), opt.alpha), out = {}
  for (const h of HYP) {
    const s = st[h], { step, alpha, rejected } = steps[h], draws = bootstrapDraws(diffs[h], opt), boot = bootstrapInterval(draws, alpha), dir = Math.sign(s.mean ?? 0)
    const bootSide = boot && boot[0] > opt.eps ? 1 : boot && boot[1] < -opt.eps ? -1 : 0
    let verdict = '未检出', note = null
    if (reason(h)) verdict = `未检验（${reason(h)}）`
    else if (rejected && bootSide === dir) verdict = dir === HYPOTHESES[h].sign ? '成立' : '反向'
    else if (rejected) note = '两法不一致：按场景 t 拒绝，自助法在同一水平的区间含 0'
    else if (s.sd === 0) note = '各场景的差全相同，p 记 1'
    else if (bootSide) note = '两法不一致：按场景 t 没拒绝，自助法在同一水平的区间不含 0'
    out[h] = { contrast: `${HYPOTHESES[h].plus} − ${HYPOTHESES[h].minus}`, expected: HYPOTHESES[h].sign > 0 ? '> 0' : '< 0', verdict, note, scenarios: s.n, mean: s.mean, sd: s.sd, p: s.p,
      holm: reason(h) ? null : { step, alpha, rejected }, ci95: tInterval(s, 0.05), boot95: bootstrapInterval(draws, 0.05), ciStep: reason(h) ? null : tInterval(s, alpha), bootStep: reason(h) ? null : boot, // 未检验的没有「该步水平」可言
      mde80: { holmStrictest: mde(s, opt.alpha / HYP.length), unadjusted: mde(s, opt.alpha) } }
  }
  return out
}
export function decide(rows, { originalSets, untested = {}, opt = DEFAULTS } = {}) {
  const out = decideFromDiffs(Object.fromEntries(HYP.map((h) => [h, scenarioContrast(rows, pairWeights(HYPOTHESES[h].plus, HYPOTHESES[h].minus)).map((x) => x.d)])), { untested, opt })
  const wide = widen(out, Object.fromEntries(HYP.map((h) => [h, bySetTest(rows, pairWeights(HYPOTHESES[h].plus, HYPOTHESES[h].minus), originalSets, opt)])), opt)
  for (const h of HYP) out[h].wider = wide[h]
  if (out.H4.verdict === '成立') {
    const pre = estimate(rows, pairWeights('PN', 'N0'), opt)
    out.H4.premise = { contrast: 'PN − N0', ...pre }
    out.H4.reading = pre.ci95 && pre.ci95[0] > opt.eps && pre.boot95[0] > opt.eps ? /* 两法的下界都要大于 0 */ '外因后记减弱了推力' : '两种后记之间有差'
  }
  return out
}
