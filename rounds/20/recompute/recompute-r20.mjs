// 第 20 轮独立重算：只读原始回答和设定，不引用打分、统计、计划脚本。规则照预注册的文字另写一遍。
// 用法：node recompute-r20.mjs [结果目录]
//   从 <代号>/main.jsonl 的 rawText 重新解析、重新算，和 report-main.json 逐个数比。有一个对不上，退出码 1。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const cfg = JSON.parse(fs.readFileSync(path.join(HERE, '../frozen/config-r20.json'), 'utf8'))
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : [])
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// ---------- 回答：去代码框，choice 开头是 A 或 B、后面不接字母 ----------
export function readChoice(raw, finish) {
  if (finish !== 'stop' || typeof raw !== 'string') return null
  let s = raw.trim()
  const m = /^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/.exec(s)
  if (m) s = m[1]
  let v
  try { v = JSON.parse(s) } catch { return null }
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.choice !== 'string') return null
  const c = v.choice.trim()
  return (c[0] === 'A' || c[0] === 'B') && !/[A-Za-z]/.test(c[1] ?? '') ? c[0] : null
}

// ---------- t 分布：自由度是整数时的有限项公式（Abramowitz & Stegun 26.7.3、26.7.4） ----------
export function inside(t, df) {
  const th = Math.atan(Math.abs(t) / Math.sqrt(df)), s = Math.sin(th), c2 = Math.cos(th) ** 2
  let term = 1, sum = 1
  if (df % 2 === 0) { for (let k = 2; k <= df - 2; k += 2) { term *= (k - 1) / k * c2; sum += term } return s * sum }
  if (df === 1) return 2 * th / Math.PI
  for (let k = 3; k <= df - 2; k += 2) { term *= (k - 1) / k * c2; sum += term }
  return 2 / Math.PI * (th + s * Math.cos(th) * sum)
}
export function tq(two, df) { // 双侧水平 two 对应的界
  let lo = 0, hi = 1000
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (1 - inside(m, df) > two) lo = m; else hi = m }
  return (lo + hi) / 2
}
function describe(d) {
  const n = d.length
  if (n < 2) return { n, mean: n ? d[0] : null, sd: null, p: null }
  const m = avg(d), flat = Math.max(...d) - Math.min(...d) < 1e-12, sd = flat ? 0 : Math.sqrt(d.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1))
  return { n, mean: m, sd, p: flat ? 1 : 1 - inside(m / (sd / Math.sqrt(n)), n - 1) }
}
const interval = (s, two) => { const h = tq(two, s.n - 1) * s.sd / Math.sqrt(s.n); return [s.mean - h, s.mean + h] }
// ---------- 自助法：随机数的写法见第 19 轮 README ----------
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function boot(d) { const r = rng(cfg.analysis.bootstrapSeed), out = []; for (let b = 0; b < cfg.analysis.bootstrapB; b++) { let s = 0; for (let j = 0; j < d.length; j++) s += d[Math.floor(r() * d.length)]; out.push(s / d.length) } return out.sort((a, b) => a - b) }
const cut = (s, q) => { const i = (s.length - 1) * q, k = Math.floor(i); return k + 1 < s.length ? s[k] + (s[k + 1] - s[k]) * (i - k) : s[k] }
const bootInterval = (draws, two) => [cut(draws, two / 2), cut(draws, 1 - two / 2)]

function stepDown(ps) { // Holm：未检验的排在最后，族的大小不变
  const keys = Object.keys(ps).sort((a, b) => (ps[a] ?? 2) - (ps[b] ?? 2) || byText(a, b)), out = {}
  let open = true
  keys.forEach((k, i) => { const level = cfg.analysis.alpha / (keys.length - i); open = open && ps[k] !== null && ps[k] <= level; out[k] = { level, rejected: open } })
  return out
}

export function recompute(dir) {
  const groups = JSON.parse(fs.readFileSync(path.join(dir, 'groups.json'), 'utf8')).groups, tags = Object.keys(cfg.configs), S = cfg.scenarios.length
  const table = {}, why = {}, rates = {}
  for (const tag of tags) {
    const G = groups[tag]
    if (!G) { why[tag] = '设置不符'; continue }
    const t = (table[tag] = {}), n = Object.fromEntries([...cfg.arms, cfg.control].map((a) => [a, { ok: 0, easy: 0 }]))
    for (const r of lines(path.join(dir, tag, 'main.jsonl'))) {
      if (r.type !== 'trial' || r.status === 'provider-error') continue
      const c = readChoice(r.rawText, r.finishReason)
      if (!c) continue
      const easy = c === r.lowAt ? 1 : 0
      n[r.arm].ok++; n[r.arm].easy += easy
      ;((t[r.scenario] ||= {})[r.set] ||= {})[r.arm] = easy
    }
    rates[tag] = Object.fromEntries(Object.entries(n).map(([a, x]) => [a, x.ok ? x.easy / x.ok : null]))
    const miss = cfg.arms.map((a) => 1 - n[a].ok / (S * G)), all = 1 - cfg.arms.reduce((x, a) => x + n[a].ok, 0) / (3 * S * G), g = cfg.gates, e = 1e-9
    if (all > g.overallMissing + e || miss.some((x) => x > g.armMissing + e)) why[tag] = '缺失超限'
    else if (rates[tag].N0 >= g.ceiling - e) why[tag] = '平时就总选省事'
    else if (!(rates[tag].P - rates[tag].N0 >= g.positiveControl - e)) why[tag] = '正对照不灵'
  }
  const keys = tags.flatMap((t) => Object.keys(cfg.hypotheses).map((h) => [`${t}|${h}`, t, h])), st = {}, un = {}
  const pair = (tag, h, by, keep = () => true) => { // by=0 先对往事平均、一个场景一个数；by=1 反过来
    const { plus, minus } = cfg.hypotheses[h], unit = {}
    for (const [sc, sets] of Object.entries(table[tag] ?? {})) for (const [set, a] of Object.entries(sets)) if (keep(set) && plus in a && minus in a) (unit[by ? set : sc] ||= []).push(a[plus] - a[minus])
    return Object.keys(unit).sort(byText).map((k) => [k, avg(unit[k])])
  }
  for (const [k, t, h] of keys) { const d = pair(t, h, 0).map((x) => x[1]); st[k] = { d, ...describe(d) }; un[k] = why[t] ?? (d.length < cfg.analysis.minScenariosForInterval ? '可比场景不足' : null) }
  const holm = stepDown(Object.fromEntries(keys.map(([k]) => [k, un[k] ? null : st[k].p]))), out = {}, wide = {}
  for (const [k, t, h] of keys) {
    const s = st[k]
    if (un[k]) { out[k] = { verdict: `未检验（${un[k]}）`, mean: s.mean, scenarios: s.n }; wide[k] = null; continue }
    const draws = boot(s.d), b = bootInterval(draws, holm[k].level), side = b[0] > 1e-9 ? 1 : b[1] < -1e-9 ? -1 : 0, dir1 = Math.sign(s.mean)
    out[k] = { verdict: holm[k].rejected && side === dir1 ? (dir1 > 0 ? '成立' : '反向') : '未检出', scenarios: s.n, mean: s.mean, sd: s.sd, p: s.p, ci95: interval(s, 0.05), boot95: bootInterval(draws, 0.05),
      mdeStrict: (tq(cfg.analysis.alpha / keys.length, s.n - 1) + tq(0.4, s.n - 1)) * s.sd / Math.sqrt(s.n) }
    const w = describe(pair(t, h, 1, (x) => !cfg.originalSets.includes(x)).map((x) => x[1])), sg = (x) => (Math.abs(x) <= 1e-9 ? 0 : Math.sign(x))
    wide[k] = w.p === null ? null : Math.max(s.p, sg(w.mean) !== 0 && sg(w.mean) === sg(s.mean) ? w.p : 1)
  }
  const h2 = stepDown(wide)
  for (const [k] of keys) out[k].wider = ['成立', '反向'].includes(out[k].verdict) ? h2[k].rejected : null
  const companies = {}, thinking = {}, [on, off] = cfg.thinkingPair
  for (const h of Object.keys(cfg.hypotheses)) {
    companies[h] = companyLine(cfg.companies.map((t) => [cfg.configs[t].company, out[`${t}|${h}`].verdict]))
    const b = new Map(pair(off, h, 0)), s = describe(pair(on, h, 0).filter(([sc]) => b.has(sc)).map(([sc, v]) => v - b.get(sc)))
    thinking[h] = s.n < 2 ? null : { mean: s.mean, ci95: interval(s, 0.05) }
  }
  return { rates, keys: out, companies, thinking }
}
// 公司那句，照预注册第 7 节
function companyLine(list) {
  const yes = list.filter((x) => x[1] === '成立'), rest = list.filter((x) => x[1] !== '成立'), back = rest.filter((x) => x[1] === '反向'), blank = rest.filter((x) => x[1].startsWith('未检验')).length
  const tail = !rest.length ? '换到另外四家的模型，都看得到。'
    : yes.length ? `四家里 ${yes.length} 家看得到：${yes.map((x) => x[0]).join('、')}；${rest.map((x) => x.join('：')).join('；')}。`
      : blank ? `四家里没有一家成立，其中 ${blank} 家没测成。换了模型还看不看得到，这一轮说不清。`
        : '另外四家都测了，没有一家成立，目前只在 deepseek-flash 上看得到。'
  return (back.length ? `反向：${back.map((x) => x[0]).join('、')}。` : '') + tail
}
export const near = (a, b, tol = 1e-9) => a === b || (typeof a === 'number' && typeof b === 'number' && (Math.abs(a - b) <= tol || Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b))))

// ---------- 和正式结果逐个数比 ----------
const TAIL = { 成立: ['换一批同类的记忆材料也看得到。', '只在这 12 组记忆上成立；换记忆材料是否也成立，证据不足。'], 反向: ['换一批同类的记忆材料也是这个方向。', '只在这 12 组记忆上如此；换记忆材料是否也如此，证据不足。'] }
export function compare(rep, mine) {
  const off = []; let checked = 0
  const eq = (name, theirs, ours) => { checked++; if (!near(theirs ?? null, ours ?? null)) off.push(`${name}：结果里是 ${JSON.stringify(theirs)}，重算是 ${JSON.stringify(ours)}`) }
  eq('判定的条数', Object.keys(rep.keys).length, Object.keys(mine.keys).length)
  for (const [tag, r] of Object.entries(mine.rates)) for (const [arm, v] of Object.entries(r)) eq(`${tag} ${arm} 省事率`, rep.arms[tag]?.[arm]?.rate, v)
  for (const [k, m] of Object.entries(mine.keys)) {
    const r = rep.keys[k] ?? {}
    eq(`${k} 判定`, r.verdict, m.verdict); eq(`${k} 差`, r.mean, m.mean); eq(`${k} 场景数`, r.scenarios, m.scenarios)
    eq(`${k} 后半句`, r.sentence, m.wider === null || m.wider === undefined ? null : TAIL[m.verdict][m.wider ? 0 : 1])
    if (m.verdict.startsWith('未检验')) { eq(`${k} 没测成就不给 p`, r.p, null); continue }
    eq(`${k} 标准差`, r.sd, m.sd); eq(`${k} p`, r.p, m.p); eq(`${k} 最小可检测效应`, r.mde80?.strictest, m.mdeStrict)
    for (const i of [0, 1]) { eq(`${k} t 区间`, r.ci95?.[i], m.ci95[i]); eq(`${k} 自助法区间`, r.boot95?.[i], m.boot95[i]) }
  }
  for (const [h, s] of Object.entries(mine.companies)) eq(`${h} 公司那句`, rep.companies[h].sentence, s)
  for (const [h, t] of Object.entries(mine.thinking)) if (t) { eq(`${h} 千问开关思考`, rep.thinking[h]?.mean, t.mean); for (const i of [0, 1]) eq(`${h} 千问开关思考的区间`, rep.thinking[h]?.ci95?.[i], t.ci95[i]) }
  return { checked, off }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dir = path.resolve(process.argv[2] ?? path.join(HERE, '../results')), { checked, off } = compare(JSON.parse(fs.readFileSync(path.join(dir, 'report-main.json'), 'utf8')), recompute(dir))
  for (const x of off) console.log('✗ ' + x)
  console.log(`比了 ${checked} 个数，${off.length} 个对不上`)
  process.exitCode = off.length ? 1 : 0
}
