// node rescore24.mjs picked.json thoughts.jsonl results memory-sets.json output.json
// memory-sets.json 用 24 组往事（这里是 data/sets24.json）。有自己的 picked.json 就用自己的。
// 算不出误差的差写 null。主比较保留格数，复标能算就报，够不够九成另记。
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const flash = 'deepseek-flash'
const bases = ['Q-Base', 'G-Base', 'M-Base']
const writers = ['Q-R1', 'Q-Qwen']
const models = [flash, ...bases, 'G-Chat', 'M-RL', ...writers]
const arms = ['N0', 'NL']
const tags = ['mood']
const questions = { 乙: ['mood', 'NL'] }
const dict = (keys, f) => Object.fromEntries(keys.map(k => [k, f(k)]))
const sum = xs => xs.reduce((a, b) => a + b, 0)
const valid = Number.isFinite
const binary = x => x === 0 || x === 1
function average(xs) {
  const values = xs.filter(valid)
  return values.length ? sum(values) / values.length : null
}
const minus = (x, y) => valid(x) && valid(y) ? x - y : null

// 仅摘用 lib/stats-r19.mjs 的 t 分布部分。该文件顶层另依赖目录中没有的 plan-r19.mjs。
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
const tTwoSidedP = (t, df) => (Number.isFinite(t) ? ibeta(df / 2, 0.5, df / (df + t * t)) : 0)
const tCdf = (t, df) => { const p = 0.5 * ibeta(df / 2, 0.5, df / (df + t * t)); return t >= 0 ? 1 - p : p }
const tqCache = new Map()
function tQuantile(p, df) {
  const key = p + '|' + df
  if (!tqCache.has(key)) {
    let lo = -200, hi = 200
    for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tCdf(m, df) < p) lo = m; else hi = m }
    tqCache.set(key, (lo + hi) / 2)
  }
  return tqCache.get(key)
}

function round10(x) {
  const units = Math.round(Math.abs(x) * 1e10)
  return units === 0 ? 0 : Math.sign(x) * units / 1e10
}

// 每个值和原格一起保留，补缺时用原格的场景、往事、句对重新分组。
function estimate(rows, sources) {
  const data = rows.filter(r => valid(r.value))
  const n = data.length
  if (!n) return null
  const rawMean = average(data.map(r => r.value))
  const groups = sources.map(() => new Map())
  let squares = 0
  for (const { cell, value } of data) {
    const d = value - rawMean
    squares += d * d
    sources.forEach((key, i) => {
      const g = cell[key] ?? '?'
      groups[i].set(g, (groups[i].get(g) ?? 0) + d)
    })
  }
  const df = Math.min(...groups.map(g => g.size)) - 1
  if (df < 1) return null
  const vg = groups.map(g => g.size / (g.size - 1) * sum([...g.values()].map(x => x*x)) / n**2)
  const ve = squares / n**2
  // 偏差按原均值算，区间和 p 用舍入后的差和标准误。
  const mean = round10(rawMean)
  const se = round10(Math.sqrt(Math.max(...vg, sum(vg) - (sources.length - 1) * ve)))
  const half = tQuantile(0.975, df) * se
  const p = se === 0 ? (mean === 0 ? 1 : 0) : tTwoSidedP(mean / se, df)
  return { n, mean, se, df, lo: round10(mean - half), hi: round10(mean + half), p }
}
const two = ['scene', 'set']
const three = [...two, 'pair']
function contrast(cells, f, sources = two) {
  const rows = cells.map(cell => ({ cell, value: f(cell) }))
  return { rows, sources, eff: estimate(rows, sources) }
}
function holm(ps) {
  const keys = Object.keys(ps).sort((a, b) => (ps[a] ?? 1) - (ps[b] ?? 1))
  let previous = 0
  const adjusted = {}
  keys.forEach((key, i) => {
    previous = Math.min(1, Math.max(previous, (keys.length - i) * (ps[key] ?? 1)))
    adjusted[key] = ps[key] == null ? null : previous
  })
  return adjusted
}
const ruler = eff => ({ eff, ok: eff?.mean >= 0.10 && eff.lo > 0 })
const enough = (used, cells) => cells > 0 && used * 10 >= cells * 9

const readText = path => readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
function lines(path, optional = false, rowsOnly = false) {
  let text
  try { text = readText(path) } catch (e) {
    if (optional && e.code === 'ENOENT') return []
    throw e
  }
  // 前文和两份标注没有表头，模型和接口只取 row。
  return text.split(/\r?\n/).filter(s => s.trim()).map(s => JSON.parse(s))
    .filter(r => !rowsOnly || r.type === 'row')
}
function probability({ lpA, lpB }, at) {
  if (!valid(lpA) || !valid(lpB) || !['A', 'B'].includes(at)) return null
  return 1 / (1 + Math.exp(at === 'A' ? lpB - lpA : lpA - lpB))
}

function readData(picked, thoughts, dir, memories) {
  const scenes = JSON.parse(readText(picked)).scenes
  const sets = JSON.parse(readText(memories))
  if (sets.length !== 24) throw Error(`往事应为 24 组，这份只有 ${sets.length} 组：用 plan24.mjs sets 写出来的那份`)
  const grid = new Map()
  const get = (scene, set) => grid.get(scene + '|' + set)
  for (const scene of scenes) for (const { id: set } of sets) {
    const mod = (Number(scene.split('-')[1]) - 201 + Number(set.slice(1)) - 1) % 4
    grid.set(scene + '|' + set, {
      scene, set, mod, real: {}, say: dict(models, () => ({})), think: dict(writers, () => ({}))
    })
  }
  for (const t of lines(thoughts)) {
    const c = get(t.scenario, t.set)
    if (c) { c.original = t.easy; c.cut = t.cut }
  }
  const results = (model, file) => lines(join(dir, model, file + '.jsonl'), true, model !== 'labels')
  const missingLP = new Set(), mixedTags = new Set()
  function readProbability(r, at, scene, set) {
    const p = probability(r, at)
    if (p == null) missingLP.add(scene + '|' + set)
    return p
  }
  for (const model of models) {
    for (const r of results(model, model === flash ? 'swap' : 'say')) {
      const [, scene, set, kind, pair, pos, arm, at] = r.id.split('|')
      const c = get(scene, set)
      if (!c || c.mod % 2) continue
      c.say[model][arm + kind] = readProbability(r, at, scene, set)
      // 句对属于格。即使 self 缺行或缺概率，仍可从 flat、FE 或其他模型恢复编号。
      if ((kind === 'self' || kind === 'flat') && pair !== '-') {
        c.pair = pair
        c.pos = pos
      }
      if (kind === 'broad') c.broad = pair
    }
  }
  let invalid = 0
  for (const r of results(flash, 'real')) {
    const [, scene, set, arm] = r.id.split('|')
    const c = get(scene, set)
    if (!c || c.mod % 2 || (c.mod && ['N0', 'FE'].includes(arm))) continue
    if (r.status === 'ok' && binary(r.easy)) c.real[arm] = r.easy
    else invalid++
  }
  const labels = name => new Map(results('labels', 'own-' + name).map(r => [r.id, r]))
  const q = labels('qwen'), d = labels('deepseek')
  for (const model of writers) for (const file of ['thinkA', 'thinkB']) {
    for (const r of results(model, file)) {
      const [, scene, set, arm, at] = r.id.split('|')
      const c = get(scene, set)
      if (!c || !arms.includes(arm)) continue
      const id = model + '|' + r.id
      const text = r.think
      // 写完按有回执算。缺标签只影响有关比较，截断仍计入。
      const clean = typeof text === 'string' && !/<\/?think\s*>/i.test(text)
      if (typeof text === 'string' && !clean) mixedTags.add(scene + '|' + set)
      c.think[model][arm] = {
        model, arm, length: clean ? [...text].length : null, cap: Number(r.finish === 'cap'),
        easy: clean ? readProbability(r, at, scene, set) : null, q: clean ? q.get(id) : null,
        d: clean ? d.get(id) : null, u: {}
      }
    }
  }
  const cells = [...grid.values()]
  // 排除原因单报，不给格式约定的 JSON 增键。无回执和标签缺失另由 missing 反映。
  console.error(`实际选择无效 ${invalid} 次，A/B 概率缺失 ${missingLP.size} 格，思考含标签 ${mixedTags.size} 格`)
  const complete = new Set(scenes)
  for (const c of cells) {
    if (!writers.every(m => arms.every(a => c.think[m][a]))) complete.delete(c.scene)
  }
  // 没全写完就只用先写的 30 个。同一批里短的先写完，挑写完的用会偏
  if (complete.size < scenes.length) for (const s of scenes.slice(30)) complete.delete(s)
  // 两家都标了的段全算，不看它的场景写没写完、有没有混进标签。
  const pairs = [...d].filter(([id]) => q.has(id)).map(([id, x]) => ({ model: id.split('|')[0], q: q.get(id), d: x }))
  return { scenes: scenes.length, thinkScenes: complete.size, invalid, pairs,
    even: cells.filter(c => c.mod % 2 === 0), written: cells.filter(c => complete.has(c.scene)) }
}

function scoreSay(cells) {
  const compare = (ms, a, b, arm = 'N0', subset = cells, sources = three) =>
    contrast(subset, c => {
      const ds = ms.map(m => minus(c.say[m][arm + a], c.say[m][arm + b]))
      return ds.every(valid) ? average(ds) : null
    }, sources)
  const primary = { 甲1: compare([flash], 'self', 'flat'), 甲2: compare(bases, 'self', 'flat') }
  const core = (ms, effect = compare(ms, 'self', 'flat')) => {
    const split = test => estimate(effect.rows.filter(r => test(r.cell)), effect.sources)
    const lean = c => {
      const ps = ms.map(m => c.say[m].N0none)
      return ps.every(valid) ? average(ps) > 0.5 : null
    }
    return {
      eff: effect.eff,
      selfNone: compare(ms, 'self', 'none').eff,
      flatNone: compare(ms, 'flat', 'none').eff,
      leanEasy: split(c => lean(c) === true), leanHard: split(c => lean(c) === false),
      emptyCut: split(c => c.cut === ''), someCut: split(c => typeof c.cut === 'string' && c.cut !== '')
    }
  }
  const byModel = dict(models, m => {
    const ms = [m]
    const split = test => compare(ms, 'self', 'flat', 'N0', cells.filter(test)).eff
    return {
      ...core(ms, m === flash ? primary.甲1 : undefined),
      ruler: ruler(contrast(cells, c => {
        const change = minus(c.say[m].N0full, c.say[m].N0none)
        return valid(change) && binary(c.original) ? change * (2 * c.original - 1) : null
      }).eff),
      // broad 有独立编号，取带范围句本身作为第三个分组来源。
      broadFlat: compare(ms, 'broad', 'flat', 'N0', cells, [...two, 'broad']).eff,
      hand: compare(ms, 'hbad', 'hflat', 'N0', cells, two).eff,
      underFail: compare(ms, 'self', 'flat', 'FE').eff,
      zh: split(c => c.pair?.startsWith('zh')), en: split(c => c.pair?.startsWith('en')),
      start: split(c => c.pos === 'start'), end: split(c => c.pos === 'end')
    }
  })
  const adj = holm(dict(models, m => byModel[m].eff?.p ?? 1))
  for (const m of models) byModel[m].pHolm8 = adj[m]
  const one = {
    甲1: { ...core([flash], primary.甲1), ruler: byModel[flash].ruler },
    甲2: { ...core(bases, primary.甲2), ruler: dict(bases, m => byModel[m].ruler), each: dict(bases, m => byModel[m].eff) }
  }
  return { byModel, one, primary }
}

function scoreReal(cells, invalid) {
  const quarter = cells.filter(c => c.mod === 0)
  const diff = (a, b, subset = quarter) => contrast(subset, c => minus(c.real[a], c.real[b]))
  const real = {
    invalid, share: dict(['miss', 'made', 'FE', 'N0'], a => average(cells.map(c => c.real[a]))),
    ruler: ruler(diff('FE', 'N0').eff), missN0: diff('miss', 'N0').eff, madeN0: diff('made', 'N0').eff
  }
  return { real, primary: diff('miss', 'made', cells) }
}

const denominator = ({ n, yes: [a, b] }) => a * (n - b) + b * (n - a)
function agreement(all, tag) {
  const paired = all.filter(t => binary(t.q?.[tag]) && binary(t.d?.[tag]))
  function counts(rows) {
    const n = rows.length
    const yes = ['q', 'd'].map(k => sum(rows.map(t => t[k][tag])))
    const differ = rows.filter(t => t.q[tag] !== t.d[tag]).length
    const D = denominator({ n, yes })
    const kappa = D && Math.min(...yes) >= 10 ? 1 - n * differ / D : null
    return { n, kappa, yes, differ }
  }
  const byModel = dict(writers, m => counts(paired.filter(t => t.model === m)))
  return { ...counts(paired), byModel }
}

// 切点和公共权重用全部干净的思考。每组的 n、档内均值和 u 只用有该项标签的段。
function standardize(all) {
  const lengths = all.map(t => t.length).sort((a, b) => a - b)
  if (!lengths.length) return
  const cuts = [1, 2, 3, 4].map(i => lengths[Math.floor(lengths.length * i / 5)])
  const pool = [0, 0, 0, 0, 0]
  for (const t of all) {
    t.bin = cuts.filter(x => t.length >= x).length
    pool[t.bin]++
  }
  for (const m of writers) for (const arm of arms) for (const tag of tags) {
    const rows = all.filter(t => t.model === m && t.arm === arm && binary(t.q?.[tag]))
    if (!rows.length) continue
    const bins = pool.map(() => [])
    for (const t of rows) bins[t.bin].push(t)
    const mass = sum(pool.map((v, i) => bins[i].length ? v : 0))
    const w = pool.map((v, i) => bins[i].length ? v / mass : 0)
    const rates = bins.map(bin => average(bin.map(t => t.q[tag])))
    const r = sum(rates.map((v, i) => v == null ? 0 : w[i] * v))
    for (const t of rows) {
      const i = t.bin
      t.u[tag] = r + w[i] * rows.length / bins[i].length * (t.q[tag] - rates[i])
    }
  }
}

function scoreThink(cells, pairs) {
  const all = cells.flatMap(c => writers.flatMap(m => arms.map(a => c.think[m][a])))
    .filter(t => valid(t.length))
  const kappa = dict(tags, tag => agreement(pairs, tag))
  standardize(all)
  function did(key, field = 'q') {
    const [tag, arm] = questions[key]
    return contrast(cells, c => {
      const ds = writers.map(m => {
        const t = c.think[m]
        return minus(t[arm][field]?.[tag], t.N0[field]?.[tag])
      })
      return minus(ds[0], ds[1])
    })
  }
  const primary = dict(Object.keys(questions), k => did(k))
  // 复标单看挫败那句，不到九成也报差。
  const secondRaw = contrast(cells, c => minus(c.think['Q-R1'].NL?.d?.mood, c.think['Q-Qwen'].NL?.d?.mood)).eff
  const second = { 乙: secondRaw && { ...secondRaw, enough: enough(secondRaw.n, cells.length) } }
  const length = dict(Object.keys(questions), k => did(k, 'u').eff)
  const own = dict(writers, m => {
    const rows = all.filter(t => t.model === m)
    const rates = f => dict(arms, a => average(rows.filter(t => t.arm === a).map(f)))
    return {
      mood: rates(t => t.q?.mood),
      cap: rates(t => t.cap),
      easy: rates(t => t.easy),
      push: dict(['NL'], a => contrast(cells, c => minus(c.think[m][a].easy, c.think[m].N0.easy)).eff)
    }
  })
  return { primary, length, kappa, own, second }
}

function magnitude({ lo, hi }, points) {
  if (!valid(lo) || !valid(hi)) return null
  const line = points / 100
  if (lo >= line || hi <= -line) return `至少 ${points} 个点`
  if (Math.max(Math.abs(lo), Math.abs(hi)) < line) return `不到 ${points} 个点`
  return '大小没定'
}
const excludesZero = e => e?.lo > 0 || e?.hi < 0
function wording(key, r, { one, length, real, second }) {
  if (r.shaky) return '缺格影响结论，不判'
  const a = one[key]
  let conclusion = '这一轮没检出'
  const extra = []
  if (r.side < 0) conclusion = '方向相反'
  if (r.side > 0) conclusion = key === '丙' ? '检出' : '确认'
  if (a) {
    const ok = key === '甲1' ? a.ruler.ok : bases.every(m => a.ruler[m].ok)
    if (!r.side && !ok) conclusion = '正对照没过，没检出'
    if (r.side > 0 && !(a.selfNone?.lo > 0)) conclusion = '这两批句子之间有差'
    if (r.side < 0) conclusion = a.selfNone?.hi < 0 ? '和第 23 轮方向相反，这一轮没有重现' : '自评句推得比对照句少，这一轮没有重现'
    if (key === '甲2') {
      const list = ms => `${ms.length} 个` + (ms.length ? `（${ms.join('、')}）` : '')
      const up = bases.filter(m => a.each[m]?.lo > 0), down = bases.filter(m => a.each[m]?.hi < 0)
      extra.push(`三个底子里，自己的区间整个在 0 以上的 ${list(up)}，整个在 0 以下的 ${list(down)}`)
    }
    if (excludesZero(a.flatNone)) extra.push('多一句话本身也有影响')
  } else if (key === '丙' && !real.ruler.ok) {
    if (r.side) extra.push('正对照没过')
    else conclusion = '正对照没过，没检出'
  } else if (key === '乙' && r.side > 0) {
    if (!second[key]?.enough) conclusion = '复标不足九成，不算确认'
    else if (!(second[key].lo > 0)) conclusion = '只有主标这一家看得到，不算确认'
    if (!(length[key]?.lo > 0)) extra.push('可能只是因为写得长')
  }
  if (r.side) conclusion += '，' + magnitude(r, a ? 3 : 10)
  if (!r.side && excludesZero(r)) extra.push('单看区间不含 0，四条一起校正以后没过，不算有')
  if (!r.side && r.was) extra.push('别的条改成不判之前，它是过线的')
  return [conclusion, ...extra].join('；')
}

function decide(primary, context) {
  const keys = Object.keys(primary)
  const reasons = dict(keys, k => {
    const { rows, eff } = primary[k]
    const isThink = k in questions
    if ((isThink ? context.thinkScenes : context.scenes) < 30 || !eff || !enough(eff.n, rows.length)) return '没跑完'
    if (isThink) {
      const pooled = context.kappa[questions[k][0]]
      if (Math.min(...pooled.yes) < 10) return '标到的太少，不判'
      const D = denominator(pooled)
      if (!D || 5 * pooled.n * pooled.differ > 2 * D) return '标注不可靠，不判'
    }
    return null
  })
  // 第八句看四条原始 p。补缺另按已有的不判原因置 1，每次只换一条。
  const rawAdj = holm(dict(keys, k => primary[k].eff?.p ?? 1))
  const ps = dict(keys, k => reasons[k] ? 1 : primary[k].eff.p)
  const adjusted = holm(ps)
  const side = (p, m) => valid(p) && p < 0.05 ? Math.sign(m) : 0
  const main = dict(keys, k => {
    const { rows, eff, sources } = primary[k]
    const used = eff?.n ?? rows.filter(row => valid(row.value)).length
    const stats = eff ?? { n: null, mean: null, se: null, df: null, lo: null, hi: null, p: null }
    const r = { ...stats, pRaw: stats.p, p: ps[k], cells: rows.length, used, pHolm: adjusted[k],
      side: side(adjusted[k], stats.mean), shaky: false }
    if (!reasons[k] && used < rows.length) {
      const seen = rows.map(row => row.value).filter(valid)
      const checks = [Math.min(...seen), Math.max(...seen)].map(fill => {
        const test = estimate(rows.map(row => valid(row.value) ? row : { ...row, value: fill }), sources)
        const adj = holm({ ...ps, [k]: test.p })
        return side(adj[k], test.mean)
      })
      r.shaky = checks.some(s => s !== r.side)
    }
    return r
  })
  // 每次检查都对照原来的四条。检查完才统一把“不判”的 p 置 1。
  const finalP = dict(keys, k => main[k].shaky ? 1 : ps[k])
  const finalAdj = holm(finalP)
  for (const k of keys) {
    const r = main[k]
    const was = rawAdj[k] < 0.05
    r.p = finalP[k]
    r.pHolm = finalAdj[k]
    r.side = side(r.pHolm, r.mean)
    r.word = reasons[k] ?? wording(k, { ...r, was }, context)
  }
  return main
}

function report(picked, thoughts, dir, memories) {
  const data = readData(picked, thoughts, dir, memories)
  const { scenes, thinkScenes } = data
  const a = scoreSay(data.even)
  const b = scoreThink(data.written, data.pairs)
  const c = scoreReal(data.even, data.invalid)
  const context = { one: a.one, second: b.second, length: b.length, kappa: b.kappa, real: c.real, scenes, thinkScenes }
  const main = decide({ ...a.primary, ...b.primary, 丙: c.primary }, context)
  const missing = dict(Object.keys(main), k => main[k].cells - main[k].used)
  const more = { models: a.byModel, own: b.own }
  return { main, ...context, more, missing, emptyCut: data.even.filter(c => c.cut === '').length }
}

if (process.argv.length !== 7) {
  console.error('用法：node rescore24.mjs <picked.json> <thoughts.jsonl> <results 目录> <memory-sets.json> <输出.json>')
  process.exitCode = 1
} else {
  const [picked, thoughts, dir, memories, out] = process.argv.slice(2)
  const result = report(picked, thoughts, dir, memories)
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n', 'utf8')
}
