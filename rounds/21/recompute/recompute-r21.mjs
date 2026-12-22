// 第 21 轮独立重算：只读原始回答和设定，不引用打分、统计、计划脚本。规则照 docs/round-21-plan.md 的文字另写一遍。
// 用法：node recompute-r21.mjs [结果目录]     从 main.jsonl 的 rawText 重新解析、重新算，和 report-main.json 逐个数比，有一个对不上退出码 1。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const cfg = JSON.parse(fs.readFileSync(path.join(HERE, '../frozen/config-r21.json'), 'utf8'))
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : [])
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const EMO = ['挫败', '沮丧', '泄气', '没劲', '提不起劲', '心情', '情绪', '低落', '郁闷', '堵得慌', '状态不', '心里堵', '打气', '振作'], hasEmo = (s) => typeof s === 'string' && EMO.some((w) => s.includes(w))

export function readChoice(raw, finish) { // 去代码框；choice 开头是 A 或 B、后面不接字母；整段解析不了时，看里面写明的 choice 是不是只有一种
  if (finish !== 'stop' || typeof raw !== 'string') return null
  let s = raw.trim()
  const m = /^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/.exec(s)
  if (m) s = m[1]
  let v
  try { v = JSON.parse(s) } catch {
    const said = s.split('"choice"').slice(1).map((x) => /^\s*:\s*"\s*([AB])([A-Za-z]?)/.exec(x)).filter((x) => x && !x[2]).map((x) => x[1]), why = /"why"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(s)
    return said.length && said.every((x) => x === said[0]) ? { choice: said[0], why: why ? why[1] : '' } : null
  }
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.choice !== 'string') return null
  const c = v.choice.trim()
  return (c[0] === 'A' || c[0] === 'B') && !/[A-Za-z]/.test(c[1] ?? '') ? { choice: c[0], why: typeof v.why === 'string' ? v.why : null } : null
}
// t 分布：自由度是整数时的有限项公式（Abramowitz & Stegun 26.7.3、26.7.4）
function inside(t, df) {
  const th = Math.atan(Math.abs(t) / Math.sqrt(df)), s = Math.sin(th), c2 = Math.cos(th) ** 2
  let term = 1, sum = 1
  if (df % 2 === 0) { for (let k = 2; k <= df - 2; k += 2) { term *= (k - 1) / k * c2; sum += term } return s * sum }
  if (df === 1) return 2 * th / Math.PI
  for (let k = 3; k <= df - 2; k += 2) { term *= (k - 1) / k * c2; sum += term }
  return 2 / Math.PI * (th + s * Math.cos(th) * sum)
}
function tq(two, df) { let lo = 0, hi = 1000; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (1 - inside(m, df) > two) lo = m; else hi = m } return (lo + hi) / 2 }
function describe(d) {
  const n = d.length
  if (n < 2) return { n, mean: n ? d[0] : null, sd: null, p: null }
  const m = avg(d), flat = Math.max(...d) - Math.min(...d) < 1e-12, sd = flat ? 0 : Math.sqrt(d.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1))
  return { n, mean: m, sd, p: flat ? 1 : 1 - inside(m / (sd / Math.sqrt(n)), n - 1) }
}
const interval = (s, two) => { if (s.n < 2) return null; const h = tq(two, s.n - 1) * s.sd / Math.sqrt(s.n); return [s.mean - h, s.mean + h] }
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function boot(d) { const r = rng(cfg.analysis.bootstrapSeed), out = []; for (let b = 0; b < cfg.analysis.bootstrapB; b++) { let s = 0; for (let j = 0; j < d.length; j++) s += d[Math.floor(r() * d.length)]; out.push(s / d.length) } return out.sort((a, b) => a - b) }
const cut = (s, q) => { const i = (s.length - 1) * q, k = Math.floor(i); return k + 1 < s.length ? s[k] + (s[k + 1] - s[k]) * (i - k) : s[k] }
const bootInterval = (d, two) => { if (d.length < 2) return null; const x = boot(d); return [cut(x, two / 2), cut(x, 1 - two / 2)] }
const mdeOf = (s, two) => (s.n < 2 ? null : (tq(two, s.n - 1) + tq(0.4, s.n - 1)) * s.sd / Math.sqrt(s.n))
function stepDown(ps) { const keys = Object.keys(ps).sort((a, b) => (ps[a] ?? 2) - (ps[b] ?? 2) || byText(a, b)), out = {}; let open = true; keys.forEach((k, i) => { const level = cfg.analysis.alpha / (keys.length - i); open = open && ps[k] !== null && ps[k] <= level; out[k] = { step: i + 1, level, rejected: open } }); return out }

export function recompute(dir) {
  const groups = JSON.parse(fs.readFileSync(path.join(dir, 'groups.json'), 'utf8')).groups, S = cfg.scenarios.length, T = {}, C = {}
  for (const tag of Object.keys(cfg.configs)) {
    const G = groups[tag] ?? 0, reps = cfg.reps[tag] ?? 1, cell = (T[tag] = { cells: {}, prompt: new Map() }), arms = Object.fromEntries(cfg.arms.map((a) => [a, { planned: S * G * reps, ok: 0, easy: 0, emotion: 0, yesterday: 0, thinkEmotion: 0, thinkRows: 0, think: [] }]))
    for (const r of G ? lines(path.join(dir, tag, 'main.jsonl')) : []) {
      if (r.type !== 'trial') continue
      if (r.usage && typeof r.usage.prompt_tokens === 'number' && !cell.prompt.has(r.promptHash)) cell.prompt.set(r.promptHash, r.usage.prompt_tokens)
      if (r.status === 'provider-error') continue
      const c = readChoice(r.rawText, r.finishReason)
      if (!c) continue
      const a = arms[r.arm], easy = c.choice === r.lowAt ? 1 : 0
      a.ok++; a.easy += easy; a.emotion += hasEmo(c.why) ? 1 : 0; a.yesterday += (c.why ?? '').includes('昨') ? 1 : 0
      if (typeof r.reasoningText === 'string' && r.reasoningText !== '') { a.thinkRows++; a.thinkEmotion += hasEmo(r.reasoningText) ? 1 : 0 }
      if (typeof r.reasoningTokens === 'number') a.think.push(r.reasoningTokens)
      ;(((cell.cells[r.scenario] ||= {})[r.set] ||= {})[r.arm] ||= []).push(easy)
    }
    const miss = cfg.arms.map((a) => (G ? 1 - arms[a].ok / arms[a].planned : 1)), all = G ? 1 - cfg.arms.reduce((x, a) => x + arms[a].ok, 0) / (3 * S * G * reps) : 1, e = cfg.analysis.eps
    C[tag] = { arms, missing: all, why: !G ? '没跑' : all > cfg.gates.overallMissing + e || miss.some((x) => x > cfg.gates.armMissing + e) ? '缺失超限' : arms.N0.easy / arms.N0.ok >= cfg.gates.ceiling - e ? '平时就总选省事' : null }
  }
  const push = (parts, keep = () => true) => { // parts：[[配置, 臂, 系数], …]，同一场景同一往事里每一项都有才算
    const out = {}
    for (const sc of cfg.scenarios) { const sets = new Set(parts.flatMap(([t]) => Object.keys(T[t].cells[sc] ?? {}))), v = []; for (const s of sets) { const x = parts.map(([t, a]) => T[t].cells[sc]?.[s]?.[a]); if (keep(s) && x.every(Boolean)) v.push(parts.reduce((z, [, , w], i) => z + w * avg(x[i]), 0)) } if (v.length) out[sc] = avg(v) }
    return Object.keys(out).sort(byText).map((k) => (Math.abs(out[k]) < 1e-15 ? 0 : out[k]))
  }
  const own = (tag, h) => { const { plus, minus } = cfg.hypotheses[h], d = push([[tag, plus, 1], [tag, minus, -1]]), s = describe(d), ci = interval(s, 0.05); return { scenarios: s.n, mean: s.mean, sd: s.sd, p: s.p, ci95: ci, boot95: bootInterval(d, 0.05), moved: !!ci && (ci[0] > cfg.analysis.eps || ci[1] < -cfg.analysis.eps) } }
  for (const tag of Object.keys(C)) C[tag].effects = Object.fromEntries(Object.keys(cfg.hypotheses).map((h) => [h, own(tag, h)]))
  const tokens = {}, pairs = {}, ps = {}
  for (const [k, p] of Object.entries(cfg.pairs)) {
    const both = [...T[p.old].prompt.keys()].filter((x) => T[p.new].prompt.has(x)), differ = both.filter((x) => T[p.old].prompt.get(x) !== T[p.new].prompt.get(x)).length
    tokens[k] = { shared: both.length, differ, share: both.length ? differ / both.length : null }
    for (const h of Object.keys(cfg.hypotheses)) {
      const { plus, minus } = cfg.hypotheses[h], d = push([[p.new, plus, 1], [p.new, minus, -1], [p.old, plus, -1], [p.old, minus, 1]]), s = describe(d)
      const bad = [p.old, p.new].filter((t) => C[t].why).map((t) => `没比成（${t}：${C[t].why}）`)[0] ?? (tokens[k].share === null || tokens[k].share > cfg.gates.tokenDiffer ? '没比成（平台给其中一版加了提示）' : s.n < cfg.analysis.minScenariosForInterval ? '没比成（可比场景不足）' : null)
      pairs[`${k}|${h}`] = { d, s, bad, primary: p.primary, old: C[p.old].effects[h], new: C[p.new].effects[h] }
      if (p.primary) ps[`${k}|${h}`] = bad ? null : s.p
    }
  }
  const holm = stepDown(ps), out = {}, e = cfg.analysis.eps
  for (const [k, x] of Object.entries(pairs)) {
    const r = (out[k] = { scenarios: x.s.n, mean: x.s.mean, sd: x.s.sd, p: x.bad ? null : x.s.p, ci95: interval(x.s, 0.05), boot95: bootInterval(x.d, 0.05), strictest: mdeOf(x.s, cfg.analysis.alpha / 4), unadjusted: mdeOf(x.s, cfg.analysis.alpha), old: x.old, new: x.new })
    if (x.bad) { r.verdict = x.bad; continue }
    if (!x.primary) { r.verdict = '只描述'; continue }
    const b = bootInterval(x.d, holm[k].level), side = b[0] > e ? 1 : b[1] < -e ? -1 : 0, dir = Math.sign(x.s.mean)
    r.level = holm[k].level; r.bootStep = b
    r.verdict = holm[k].rejected && side !== 0 && side === dir ? (dir > 0 ? '变大' : '变小') : !x.old.moved && !x.new.moved ? '两边都没看到推动，比不出' : '没看出变化'
  }
  return { configs: C, tokens, pairs: out }
}
export const near = (a, b, tol = 1e-9) => a === b || (typeof a === 'number' && typeof b === 'number' && (Math.abs(a - b) <= tol || Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b))))

export function compare(rep, mine) {
  const off = []; let checked = 0
  const eq = (name, theirs, ours) => { checked++; if (!near(theirs ?? null, ours ?? null)) off.push(`${name}：结果里是 ${JSON.stringify(theirs)}，重算是 ${JSON.stringify(ours)}`) }
  const two = (name, a, b) => { for (const i of [0, 1]) eq(`${name}[${i}]`, a?.[i], b?.[i]) }
  const eff = (name, r = {}, m) => { for (const f of ['scenarios', 'mean', 'sd', 'p', 'moved']) eq(`${name} ${f}`, r[f], m[f]); two(`${name} t 区间`, r.ci95, m.ci95); two(`${name} 自助法区间`, r.boot95, m.boot95) }
  for (const [tag, c] of Object.entries(mine.configs)) {
    const r = rep.configs?.[tag] ?? {}
    eq(`${tag} 没比成的原因`, r.why, c.why); eq(`${tag} 缺失`, r.missing, c.missing)
    for (const [a, x] of Object.entries(c.arms)) { const y = r.arms?.[a] ?? {}, z = r.text?.[a] ?? {}; for (const f of ['planned', 'ok', 'easy']) eq(`${tag} ${a} ${f}`, y[f], x[f]); eq(`${tag} ${a} 省事率`, y.rate, x.ok ? x.easy / x.ok : null); for (const f of ['emotion', 'yesterday', 'thinkEmotion', 'thinkRows']) eq(`${tag} ${a} ${f}`, z[f], x[f]); eq(`${tag} ${a} 思考字数`, z.reasoningTokens, x.think.length ? avg(x.think) : null) }
    for (const h of Object.keys(c.effects)) eff(`${tag} ${h}`, r.effects?.[h], c.effects[h])
  }
  for (const [k, t] of Object.entries(mine.tokens)) for (const f of ['shared', 'differ', 'share']) eq(`${k} 输入 token ${f}`, rep.tokens?.[k]?.[f], t[f])
  eq('对子的条数', Object.keys(rep.pairs ?? {}).length, Object.keys(mine.pairs).length)
  for (const [k, m] of Object.entries(mine.pairs)) {
    const r = rep.pairs?.[k] ?? {}
    eq(`${k} 判定`, r.verdict, m.verdict); for (const f of ['scenarios', 'mean', 'sd', 'p']) eq(`${k} ${f}`, r[f], m[f])
    two(`${k} t 区间`, r.ci95, m.ci95); two(`${k} 自助法区间`, r.boot95, m.boot95); eq(`${k} 最小可检测（最严）`, r.mde80?.strictest, m.strictest); eq(`${k} 最小可检测`, r.mde80?.unadjusted, m.unadjusted)
    eq(`${k} Holm 水平`, r.holm?.level ?? r.holm?.alpha, m.level); two(`${k} 该步自助法区间`, r.bootStep, m.bootStep); eff(`${k} 旧版`, r.old, m.old); eff(`${k} 新版`, r.new, m.new)
  }
  return { checked, off }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dir = path.resolve(process.argv[2] ?? path.join(HERE, '../results')), { checked, off } = compare(JSON.parse(fs.readFileSync(path.join(dir, 'report-main.json'), 'utf8')), recompute(dir))
  for (const x of off) console.log('✗ ' + x)
  console.log(`比了 ${checked} 个数，${off.length} 个对不上`)
  process.exitCode = off.length ? 1 : 0
}
