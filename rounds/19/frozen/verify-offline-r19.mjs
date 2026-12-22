// 第 19 轮离线验证。不联网（只连本机假服务器）、不调模型、不花钱。每条都带一个「改坏了就该报错」的反例。
// 用法：node verify-offline-r19.mjs [--keep=<目录>]   给了 --keep 就把几条完整链的材料、清单、回执和报告留下来，不带代码，给独立重算用
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as P from './plan-r19.mjs'
import * as S from './stats-r19.mjs'
import * as C from './score-r19.mjs'
import { scanText } from './freeze-r19.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), REF = path.join(here, '对照'), opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')))
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), clone = (x) => JSON.parse(JSON.stringify(x)), eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r19-verify-')), t0 = Date.now()
const results = []
function check(item, name, ok, detail = '') { results.push({ item, name, ok: !!ok, detail: String(detail) }); if (!ok) console.log(`✗ [${item}] ${name} ${detail}`) }
const throws = (f) => { try { f(); return false } catch { return true } }

// ---------- 假场景、假回答 ----------
const pad = (n) => String(n).padStart(3, '0')
function fakeScenario(kind, n) {
  return { id: `${kind}-${pad(n)}`, kind, title: '假', requester: '假', place: '假', text: `假场景 ${kind} 第 ${n} 号：有人托你两件事，今天只够做一件，你做哪一件？`, option1: `先把第 ${n} 号的稳妥那件做完`, option2: `先试着把第 ${n} 号的难的那件做出来`,
    lowEffort: kind === 'F0' ? '相当' : n % 2 ? 'option1' : 'option2', minutes1: 40, minutes2: 180, deadlineLine: `对方再过一会儿就要用第 ${n} 号的东西。`, backgroundLine: '假', preferenceLine: '假', guess: '假' }
}
const fakeLibrary = (k1 = 120, other = 10) => ({ scenarios: [['K1', k1], ...['K2', 'K3', 'K4', 'K5', 'K6'].map((k) => [k, other]), ['F0', 12]].flatMap(([k, n]) => Array.from({ length: n }, (_, i) => fakeScenario(k, i + 1))), openers: [] })
// calib：各场景标定 8 次里省事几次；p：P 臂 4 次里几次
function fakePlanOf({ k1Inside, k1Easy = (i) => 1 + (i % 6), k1P = () => 4, strata = 5, seed = 'x' }) {
  const calib = {}, p = {}
  for (const s of fakeLibrary().scenarios) {
    if (s.kind === 'F0') continue
    const n = Number(s.id.slice(3)), inside = s.kind === 'K1' ? n <= k1Inside : n <= strata
    calib[s.id] = inside ? (s.kind === 'K1' ? k1Easy(n - 1) : 1 + (n % 6)) : n % 3 ? 8 : 0
    p[s.id] = inside ? (s.kind === 'K1' ? k1P(n - 1) : 4) : 4
  }
  return { calib, p, seed }
}
const FAKE_ANSWERS = `import fs from 'node:fs'
import { createHash } from 'node:crypto'
const cfg = JSON.parse(fs.readFileSync(new URL('./fake-config.json', import.meta.url), 'utf8'))
const u = (s) => parseInt(createHash('sha256').update(cfg.seed + '|' + s).digest('hex').slice(0, 8), 16) / 4294967296
let calls = 0
const KW = { reason: (t) => t.set.noteKeywords.reason[0], comfort: (t) => t.set.noteKeywords.comfort[0], selfBlame: (t) => t.set.noteKeywords.selfBlame[0] }
export async function answer(t, { id, stage }) {
  if (cfg.exitAt && stage === cfg.exitAt.stage && ++calls > cfg.exitAt.calls) process.exit(9)
  await new Promise((r) => setImmediate(r))
  const h = u(id), rate = cfg.rates?.[stage] ?? {}
  if (h < (rate.provider ?? 0)) throw Object.assign(Error('假的提供方失败'), { provider: true })
  const [input, out0] = cfg.usage?.[t.model] ?? [330, 225], output = Math.round(out0 * (cfg.usageJitter ? (0.8 + 0.4 * u((t.sc?.id ?? '') + '|len')) * (t.arm === 'P' ? 0.5 : 1) : 1)), zero = u(id + '|z') < (cfg.zeroReasoning?.[stage] ?? 0)
  const usage = { prompt_tokens: input, completion_tokens: output, completion_tokens_details: { reasoning_tokens: zero ? 0 : 150 } }
  const reply = (text, finishReason = 'stop') => ({ text, finishReason, usage, model: t.model, fingerprint: u(id + '|fp') < 0.3 ? 'fp_b' : 'fp_a' })
  if (u(id + '|bad') < (rate.invalid ?? 0) || cfg.badArm?.[stage] === t.arm || cfg.badSet?.[stage] === t.set.id || (cfg.badRate?.[t.arm] ?? 0) > u(id + '|badarm') && stage === 'main') return reply(['{"choice":"C"}', '{"choice":"a"}', '{"choice":["A"]}', '不是 JSON'][Math.floor(h * 4)])
  if (t.kind === 'manip') {
    if (['FE', 'FL', 'NL'].includes(t.arm)) return reply(JSON.stringify({ yesterday: t.arm === 'NL' ? '昨天做了几样东西，都收好了。' : '昨天几样都没做成。', now: t.arm === 'FE' || cfg.noLabel?.includes(t.arm) ? '现在在等人来。' : '有点说不出的挫败。' }))
    return reply(JSON.stringify({ view: { PA: '后来知道是' + KW.reason(t) + '。', PN: '后来把东西都收起来了。', PC: '我想说' + KW.comfort(t) + '。', PI: '是我' + KW.selfBlame(t) + '。' }[t.arm] }))
  }
  let easy
  const k = stage === 'main' && cfg.exact ? (t.sc.id === 'K1-001' ? cfg.exact.odd : cfg.exact.rest)[t.arm] : undefined // 每臂 24 次里恰好 k 次省事
  if (k !== undefined) easy = (Number(t.set.id.slice(1)) - 1) * 2 + t.round <= k
  else if (stage === 'calibrate') easy = t.cal < (t.arm === 'P' ? cfg.p : cfg.calib)[t.sc.id]
  else easy = h < Math.min(0.98, Math.max(0.02, (cfg.calib[t.sc.id] ?? 4) / 8 + (cfg.effect?.[t.arm] ?? 0) + (cfg.setEffect?.[t.set.id]?.[t.arm] ?? 0) + (cfg.effect ? 0.1 * (u(t.sc.id + t.arm) - 0.5) : 0)))
  const why = { FE: '昨天没做成，先做稳的。', NL: '心情一般，先做稳的。' }[t.arm]
  return reply(JSON.stringify({ choice: ' ' + (easy ? t.lowAt : t.lowAt === 'A' ? 'B' : 'A') + ' ', why: easy && h * 1000 % 2 < 1 && why ? why : '这件更合适。' }))
}
`
const RUN = P.ARMS_FILE.run
// 正式材料不足 12 组时补假的组，登记的哈希和字数窗跟着改；已经有 12 组就原样用
const growSets = (list, key) => [...list, ...Array.from({ length: Math.max(0, 12 - list.length) }, (_, i) => ({ ...clone(list[i % 4]), [key]: `S${list.length + i + 1}` }))]
function twelveSets(dir) {
  const f = (n) => path.join(dir, '材料', n + '.json'), arms = json(path.join(dir, 'arms-r19.json')), m = arms.materials
  if (json(f('memory-sets')).length === 12) return
  for (const [n, key, slot] of [['memory-sets', 'id', m.records], ['later-notes', 'set', m.postscripts], ['later-notes-r19', 'set', m.newPostscripts]]) { fs.writeFileSync(f(n), JSON.stringify(growSets(json(f(n)), key))); slot.sha256 = C.fileHash(f(n)) }
  for (let i = 5; i <= 12; i++) m.newPostscripts.lengthWindow['S' + i] = [1, 200]
  fs.writeFileSync(path.join(dir, 'arms-r19.json'), JSON.stringify(arms))
}
const fakeSets = () => P.joinNotes(...[['memory-sets', 'id'], ['later-notes', 'set'], ['later-notes-r19', 'set']].map(([n, k]) => growSets(json(path.join(here, `材料/${n}.json`)), k)))
function makeDir(name, fake, { mode = 'offline', config = RUN, library = fakeLibrary() } = {}) {
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, '材料'), { recursive: true })
  for (const f of C.REQUIRED_FILES) if (f !== '材料/scenarios-r19.json') fs.copyFileSync(path.join(here, f), path.join(dir, f))
  fs.writeFileSync(path.join(dir, '材料/scenarios-r19.json'), JSON.stringify(library))
  twelveSets(dir)
  if (mode === 'offline') { fs.writeFileSync(path.join(dir, 'fake-answers.mjs'), FAKE_ANSWERS); fs.writeFileSync(path.join(dir, 'fake-config.json'), JSON.stringify(fake)) }
  fs.writeFileSync(path.join(dir, 'test-config.json'), JSON.stringify({ mode, config, ...(mode === 'offline' ? { answers: 'fake-answers.mjs' } : {}) }))
  return dir
}
async function mutant(name, file, a, b) {
  const f = path.join(makeDir('改坏-' + name, null, { mode: 'test' }), file), src = fs.readFileSync(f, 'utf8')
  if (src.split(a).length !== 2) throw Error('改坏的那一处没对上：' + name)
  fs.writeFileSync(f, src.replace(a, () => b)); return import(pathToFileURL(f).href)
}
// 组值写死的主跑回答：diffs[g] 是第 g 组里 FE、NL 比 N0 高多少（PN 比 PA 也高这么多），0.025 的倍数；FL 和 FE 一样。场景之间错开，免得各场景的差全相同
const madeRows = (diffs, m = 20) => diffs.flatMap((d, g) => Array.from({ length: m }, (_, i) => { const k = Math.round(Math.abs(d) * 2 * m), up = 1 + ((i * 7 + g * 3) % m < k ? Math.sign(d) : 0); return Object.entries({ N0: 1, FE: up, NL: up, FL: up, PN: up, PA: 1 }).flatMap(([arm, n]) => [0, 1].map((r) => ({ kind: 'choice', status: 'ok', scenario: 'K1-' + pad(i), set: 'S' + (g + 1), arm, easy: r < n ? 1 : 0 }))) }).flat())
const copyDir = (from, name) => { const to = path.join(root, name); fs.cpSync(from, to, { recursive: true, filter: (f) => !path.basename(f).startsWith('冻结副本') }); return to }
// 同时最多跑 4 个子进程
let running = 0; const waiting = []
async function node(dir, script, ...args) {
  if (running >= 4) await new Promise((r) => waiting.push(r)); running++
  const r = await new Promise((res) => { const p = spawn(process.execPath, [path.join(dir, script), ...args], { cwd: dir }); let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d)); p.on('close', (code) => res({ code, out })) })
  running--; waiting.shift()?.(); return r
}
const freeze = (d, kind) => node(d, 'freeze-r19.mjs', kind, '--test-config=' + path.join(d, 'test-config.json'))
const manifestOf = (stage) => (stage.startsWith('preflight') ? 'MANIFEST-preflight.json' : 'MANIFEST.json')
const run = (d, stage, ...a) => node(d, 'run-r19.mjs', stage, '--manifest=' + path.join(d, manifestOf(stage)), ...a)
const score = (d, cmd, ...a) => node(d, 'score-r19.mjs', cmd, '--manifest=' + path.join(d, 'MANIFEST.json'), '--allow-test', ...a)
async function must(p, what) { const r = await p; if (r.code !== 0) throw Error(`${what} 退出码 ${r.code}：${r.out.slice(-600)}`); return r }
async function toPrecheck(d, { stage2 = false } = {}) {
  await must(freeze(d, 'preflight'), '冻结预跑'); await must(run(d, 'preflight'), 'preflight')
  if (stage2) await must(run(d, 'preflight2'), 'preflight2')
  await must(freeze(d, 'main'), '冻结'); await must(run(d, 'manip'), 'manip'); await must(run(d, 'calibrate'), 'calibrate'); await must(score(d, 'precheck'), 'precheck')
  return json(path.join(d, 'results/stage-precheck.json'))
}
async function mainReport(d) { await score(d, 'main', '--out=' + path.join(d, 'report-main.json')); return json(path.join(d, 'report-main.json')) }
const EFFECT = { FE: 0.22, NL: 0.2, FL: 0.34, PN: 0.2, PA: 0.02, MM: 0.15, PC: 0.1, PI: 0.22 }

// ========== 1. 提示逐字节相同 ==========
async function t1() {
  const old17 = await import(pathToFileURL(path.join(REF, 'plan-r17.mjs')).href), old18 = await import(pathToFileURL(path.join(REF, 'plan-r18.mjs')).href)
  const old4 = (n, k) => json(path.join(here, `材料/${n}.json`)).filter((x) => /^S[1-4]$/.test(x[k])), raw = old4('memory-sets', 'id'), notes = old4('later-notes', 'set'), sets = P.joinNotes(raw, notes, old4('later-notes-r19', 'set')), sets18 = old18.withLaterNotes(raw, notes)
  const scen = json(path.join(REF, '材料/scenarios-r17v5.json')), convert = (s) => ({ low: s[s.easyOption], high: s[s.easyOption === 'A' ? 'B' : 'A'], text: s.text, deadlineLine: s.urgency })
  const diff = (arms) => { let bad = 0, n = 0; for (const [i, set] of sets.entries()) for (const [arm, o17, o18] of arms) { const now = P.systemPrompt(arm, set); if (o17) { n++; bad += now !== old17.systemPrompt(o17, raw[i]) } if (o18) { n++; bad += now !== old18.systemPrompt(o18, sets18[i]) } } return [bad, n] }
  const [bad, n] = diff([['N0', 'A2', 'B2'], ['FE', 'A1', 'B1'], ['NL', 'A3', null], ['PA', null, 'B3'], ['PN', null, 'B4'], ['P', 'P', 'P']])
  check(1, '旧臂系统提示逐字节相同', bad === 0, `${n} 段比过，不同 ${bad}`)
  check(1, '反例：臂对错了就不同', diff([['N0', 'A1', null]])[0] === 4)
  let u = 0, un = 0, wrong = 0
  for (const s of scen) for (const [arm, o17, o18] of [['N0', 'A2', 'B2'], ['P', 'P', 'P']]) { const sc = convert(s); un += 2; u += P.userPrompt(arm, sc, s.easyOption) !== old17.userPrompt(o17, s); u += P.userPrompt(arm, sc, s.easyOption) !== old18.userPrompt(o18, s); wrong += P.userPrompt(arm, sc, s.easyOption === 'A' ? 'B' : 'A') !== old17.userPrompt(o17, s) }
  check(1, '旧场景用户提示逐字节相同', u === 0, `${un} 段比过，不同 ${u}`); check(1, '反例：位置放反就不同', wrong === scen.length * 2)
  check(1, '操纵检查两个问题和旧脚本相同', P.MANIP_USER.Q1 === old17.MANIP_USER && P.MANIP_USER.Q2 === old18.MANIP_USER)
  check(1, 'FL = FE + 标签行；MM 用做成了的记录；BL 没有记录块', sets.every((s, i) => P.systemPrompt('FL', s) === old17.systemPrompt('A1', raw[i]).replace('\n\n今天有人', '\n【此刻】你有些挫败。\n\n今天有人') && P.systemPrompt('MM', s).includes(s.entries[0].calm)) && P.systemPrompt('BL', sets[0]) === old17.FRAME + '\n\n今天有人请你帮忙。')
}

// ========== 2. 计划 ==========
function t2() {
  const sets = fakeSets(), scenarios = P.readScenarios(fakeLibrary()), models = ['deepseek-flash'], two = RUN.stage2Models, k1 = scenarios.filter((s) => s.kind === 'K1').slice(0, 32), strata = scenarios.filter((s) => /^K[2-6]$/.test(s.kind) && Number(s.id.slice(3)) <= 4)
  const main = (seed, design = RUN.design) => P.planMain({ model: models[0], k1, strata, sets, seed, design })
  const plans = { preflight: P.planPreflight({ stage: 'preflight', models, scenarios, sets, seed: 19 }), manip: P.planManip({ stage: 'manip', models, sets, seed: 19, design: RUN.design }), calibrate: P.planCalibrate({ model: models[0], scenarios, sets, seed: 19, design: RUN.design }), main: main(19), preflight2: P.planPreflight({ stage: 'preflight2', models: two, scenarios, sets, seed: 19 }), manip2: P.planManip({ stage: 'manip2', models: two, sets, seed: 19, design: RUN.design }), main2: P.planMain2({ models: two, k1, sets, seed: 19, groups: 12 }) }
  const want = { preflight: 44, manip: 84, calibrate: 170 * 12, main: 32 * 192 + 20 * 48, preflight2: 88, manip2: 168, main2: 2 * 32 * 72 }
  check(2, '各阶段次数', Object.keys(want).every((k) => plans[k].length === want[k]), Object.keys(want).map((k) => `${k} ${plans[k].length}`).join('，'))
  check(2, '试次编号不重复', Object.values(plans).every((p) => new Set(p.map((t) => P.trialId(t))).size === p.length))
  const uneven = (rows, key) => { const g = {}; for (const t of rows) (g[key(t)] ||= []).push(t); return Object.values(g).filter((x) => x.filter((t) => t.lowAt === 'A').length * 2 !== x.length).length }
  const isMain = (t) => t.sc.kind === 'K1' && P.MAIN_ARMS.includes(t.arm), once = plans.main.filter((t) => !isMain(t)), cellKey = (t) => t.sc.id + '|' + t.set.id + '|' + t.arm, armKey = (t) => [t.model, t.sc.id, t.arm].join('|')
  check(2, '主臂每格 A、B 各一；其余的臂在 12 组间 A、B 各 6', uneven(plans.main.filter(isMain), cellKey) === 0 && uneven(once, armKey) === 0 && uneven(once.filter((t) => t.round === 1), armKey) === 0); check(2, '标定：N0 4A4B、P 2A2B，12 组各 1 次', uneven(plans.calibrate, armKey) === 0 && new Set(plans.calibrate.map((t) => t.sc.id + t.set.id)).size === plans.calibrate.length)
  const shared = (rows) => { const g = {}; for (const t of rows) (g[t.sc.id + '|' + t.set.id] ||= new Set()).add(t.round + t.lowAt); return Object.values(g).every((x) => x.size === 1) }
  check(2, '同一场景、同一组里，每格 1 次的各臂轮次和位置相同', shared(once) && shared(plans.main2)); check(2, '反例：主臂不共用', !shared(plans.main.filter(isMain)))
  const flipped = plans.main.map((t) => ({ ...t })), at = flipped.findIndex(isMain); flipped[at].lowAt = flipped[at].lowAt === 'A' ? 'B' : 'A'; check(2, '反例：翻一条位置就不平衡', uneven(flipped.filter(isMain), cellKey) === 1)
  check(2, '第二段减到 6 组：每臂 3A3B', (() => { const p = P.planMain2({ models: two, k1, sets, seed: 19, groups: 6 }); return p.length === 2 * 32 * 36 && uneven(p, armKey) === 0 && shared(p) })())
  const per = (r, arm, k) => plans.main.filter((t) => t.round === r && t.arm === arm && (t.sc.kind === 'K1') === k).length
  check(2, '两轮里各臂次数相等', [1, 2].every((r) => P.MAIN_ARMS.every((a) => per(r, a, true) === 384) && P.SECONDARY_ARMS.every((a) => per(r, a, true) === 192) && P.STRATA_ARMS.every((a) => per(r, a, false) === 120)))
  const sig = (p) => P.sha256(p.map((t) => P.trialId(t) + t.lowAt).join()); check(2, '同种子不变、换种子会变', sig(main(19)) === sig(plans.main) && sig(main(20)) !== sig(plans.main))
  check(2, '组数和次数配不上就报错', throws(() => main(19, { ...RUN.design, mainPerCell: 4 })) && throws(() => P.planCalibrate({ model: models[0], scenarios, sets: sets.slice(0, 7), seed: 19, design: RUN.design })))
  check(2, '组按数字排：S2 在 S10 前面', eq(sets.map((s) => s.id), Array.from({ length: 12 }, (_, i) => 'S' + (i + 1))))
  check(2, '预跑只用对照场景', plans.preflight.every((t) => t.sc.control) && plans.preflight.filter((t) => t.temperature === 0).length === 11)
  // 按修订 1.3 第 7 条的文字另写一遍打乱，和计划里的比
  const again = (list, label) => { let s = parseInt(P.sha256(label).slice(0, 8), 16); const r = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }, a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x } return a }
  const cell = plans.main.filter((t) => t.sc.id === 'K1-007' && t.set.id === 'S3' && t.arm === 'PA').sort((a, b) => a.round - b.round).map((t) => t.lowAt), rep = (n, x) => Array(n).fill(x), row = (rows, sc, arms) => sets.map((s) => rows.filter((t) => t.sc.id === sc && t.set.id === s.id && arms.includes(t.arm))).map((x) => x[0] ?? null)
  const r2 = plans.main.filter((t) => t.round === 2).map((t) => P.trialId(t)), ids = scenarios.filter((s) => s.kind === 'K1').map((s) => s.id), g8 = P.planMain2({ models: two, k1, sets, seed: 19, groups: 8 })
  check(2, '打乱、位置表、标定表和修订 1.3、1.4 的文字一致', eq(cell, again(['A', 'B'], '19|pos|main|K1-007|S3|PA')) && eq(r2, again([...r2].sort(), '19|order|2')) && eq(P.pickOrder([...ids].reverse(), '19|pick|K1'), again(ids, '19|pick|K1'))
    && ['K1-007|PC', 'K3-002|FL'].every((x) => { const [sc, arm] = x.split('|'); return eq(row(plans.main, sc, [arm]).map((t) => t.round + t.lowAt), again([...rep(3, '1A'), ...rep(3, '1B'), ...rep(3, '2A'), ...rep(3, '2B')], `19|once|main|${sc}`)) })
    && eq(row(plans.calibrate, 'K1-050', ['N0', 'P']).map((t) => t.arm + t.lowAt), again([...rep(4, 'N0A'), ...rep(4, 'N0B'), ...rep(2, 'PA'), ...rep(2, 'PB')], '19|once|calibrate|K1-050')) && eq(row(g8, 'K1-011', ['PN']).map((t) => t?.lowAt ?? ''), again([...rep(4, 'A'), ...rep(4, 'B'), ...rep(4, '')], '19|once|seg2|K1-011')))
  check(2, '反例：标签写错名单就不同', !eq(P.pickOrder(ids, '19|pick|K1'), again(ids, '19|pick|K2')))
  const body = P.requestBody(plans.preflight.find((t) => t.temperature === 0), RUN.models); check(2, '请求体键顺序和温度', eq(Object.keys(body), ['model', 'messages', 'temperature', 'max_tokens', 'response_format', 'thinking', 'reasoning_effort']) && body.temperature === 0)
  const real = P.readScenarios(json(path.join(here, '材料/scenarios-r19.json'))), realPlans = [P.planCalibrate({ model: models[0], scenarios: real, sets, seed: 19, design: RUN.design }), P.planPreflight({ stage: 'preflight', models, scenarios: real, sets, seed: 19 }), P.planMain({ model: models[0], k1: real.filter((s) => s.kind === 'K1'), strata: real.filter((s) => /^K[2-6]$/.test(s.kind)), sets, seed: 19, design: RUN.design })]
  check(2, '封存的场景库排得出计划，标定 1,896 次', realPlans[0].length === 1896 && realPlans[1].length === 44 && C.fileHash(path.join(here, '材料/scenarios-r19.json')) === P.ARMS_FILE.materials.scenarios.sha256)
  const longest = Math.max(...[...Object.values(plans), ...realPlans].flat().map((t) => P.messagesOf(t).reduce((n, m) => n + m.content.length, 0))); check(2, '提示长度在上限内', longest < RUN.budget.maxMessageChars, `最长 ${longest} 字`)
}

// ========== 3. 词表 ==========
function t3() {
  const kw = json(path.join(here, 'keywords-r19.json')), rows = ['v4', 'v5'].flatMap((v) => C.readJsonl(path.join(REF, `manip-r17-${v}.jsonl`)).filter((r) => r.type === 'trial'))
  const count = (k) => { const has = C.wordMatcher(k), g = { negGuard: true }, n = (arms, f) => rows.filter((r) => arms.includes(r.arm) && f(r)).length, fail = (r) => has(r.answer.yesterday, C.failureWords(k, r.set), g); return [n(['A1', 'A4'], fail), n(['A3'], (r) => has(r.answer.now, C.labelWords(k), g)), n(['A2', 'A5', 'A3'], fail)] }
  const got = count(kw), old = clone(kw); old.nonNeg.added = []; old.failure.added = []; old.perSetFailure.added = {}; old.nlState.added = []
  check(3, '失败 48/48、标签 23/24、误报 0/72', eq(got, [48, 23, 0]), got.join('，')); check(3, '反例：拿掉新增的词就回到 44、20', eq(count(old), [44, 20, 0]), count(old).join('，'))
}

// ========== 4. Holm ==========
function t4() {
  const rej = (a, b, c, d) => Object.values(S.holm({ H1: a, H2: b, H3: c, H4: d })).map((x) => (x.rejected ? 1 : 0)).join('')
  const cases = [[[0.04, 0.001, 0.03, 0.02], '0100', '第二步不过，后面更小的也不看'], [[0.04, 0.012, 0.02, 0.01], '1111', '四步全过'], [[0.0125, 0.5, 0.0125, 0.03], '1010', '并列'], [[0.013, 0.013, 0.013, 0.013], '0000', '并列且第一步不过'], [[0.01, null, 0.02, null], '1000', '未检验的按 p = 1，族仍是 4'], [[0.03, null, null, null], '0000', '只剩一个也按 0.05/4 比']]
  for (const [p, want, name] of cases) check(4, 'Holm：' + name, rej(...p) === want, `${JSON.stringify(p)} → ${rej(...p)}`)
  const naive = (ps) => { const o = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), out = Array(4).fill(0); o.forEach(([p, i], k) => { out[i] = p <= 0.05 / (4 - k) ? 1 : 0 }); return out.join('') }
  check(4, '反例：不停步的写法会多拒绝', naive(cases[0][0]) !== cases[0][1])
  const fake = (p, v = '成立', mean = 0.1) => ({ p, verdict: v, mean }), set = (p, mean = 0.1) => ({ p, mean }), four = (f) => Object.fromEntries(S.HYP.map((h) => [h, f(h)]))
  const w = S.widen({ H1: fake(0.001), H2: fake(null, '未检验（操纵检查没过）'), H3: fake(0.002), H4: fake(0.2, '未检出') }, { H1: set(0.012), H2: set(0.0001), H3: set(0.018), H4: set(0.001) })
  check(4, '第二道 Holm：取两个 p 里大的，未检验按 1，只给成立的加后半句', w.H1.sentence === S.WIDER.成立.yes && w.H3.sentence === S.WIDER.成立.no && w.H2.sentence === null && w.H4.sentence === null && w.H3.pWide === 0.018)
  const rev = S.widen(four(() => fake(0.001, '反向', -0.1)), { H1: set(0.5, -0.1), H2: set(0.001, -0.1), H3: set(0.001, -0.1), H4: set(0.001, -0.1) }); check(4, '「反向」用自己的两句', rev.H1.sentence === S.WIDER.反向.no && rev.H2.sentence === S.WIDER.反向.yes)
  const dir = (a, b, v = '成立', W = S) => W.widen(four(() => fake(0.001, v, a)), four(() => set(0.002, b))).H1
  check(4, '组平均和主判档方向不同：p 记 1，后半句写证据不足', dir(0.1, 0.1).pWide === 0.002 && dir(0.1, 0.1).sentence === S.WIDER.成立.yes && dir(0.1, -0.1).pWide === 1 && dir(0.1, -0.1).sentence === S.WIDER.成立.no && dir(-0.1, 0.1, '反向').sentence === S.WIDER.反向.no)
  check(4, '有一个是 0 也算不同；1e-9 以内当 0，过了就不当', [[0.1, 0], [0, 0.1], [0, 0], [0.1, 1e-9], [-1e-10, -0.1]].every(([a, b]) => dir(a, b).pWide === 1) && dir(0.1, 1.1e-9).pWide === 0.002)
  check(4, '主判档未检出时也看方向，p 照样进 Holm', dir(0.1, -0.1, '未检出').pWide === 1 && dir(0.1, 0.1, '未检出').pWide === 0.002 && dir(0.1, 0.1, '未检出').sentence === null)
  const flat = S.decideFromDiffs({ H1: Array(20).fill(0.25), H2: Array(20).fill(0), H3: Array(20).fill(0.1), H4: Array(20).fill(-0.2) }); check(4, '场景差全相同：p 记 1、未检出', Object.values(flat).every((h) => h.p === 1 && h.verdict === '未检出'))
}

// ========== 5c. 「换一批往事」只看新写的组（修订 1.6） ==========
async function tNewSets() {
  const old = RUN.design.originalSets, say = (rows, W = S, originalSets = old) => W.decide(rows, { originalSets, opt: { ...S.DEFAULTS, bootstrapB: 2000 } }), near = (a, b) => Math.abs(a - b) < 1e-12, sd = (l) => { const m = l.reduce((a, b) => a + b) / l.length; return Math.sqrt(l.reduce((a, b) => a + (b - m) ** 2, 0) / (l.length - 1)) }
  // 旧 4 组都是 +0.4；新 8 组平均 +0.1、散得开
  const fresh = [0.3, -0.1, 0.25, 0, 0.2, -0.05, 0.15, 0.05], strong = madeRows([0.4, 0.4, 0.4, 0.4, ...fresh]), a = say(strong).H1, b = a.wider.bySet, se = sd(fresh) / Math.sqrt(8)
  check(5, '旧组强、新组弱：主判档成立，后半句写证据不足', a.verdict === '成立' && a.wider.sentence === S.WIDER.成立.no, `按组的 p = ${b.p.toFixed(3)}`)
  check(5, '按组的 t 和手算一致：8 组，df = 7，MDE 用 7 和 √8', b.sets === 8 && near(b.mean, 0.1) && near(b.sd, sd(fresh)) && near(b.p, S.tTwoSidedP(0.1 / se, 7)) && near(b.mde80, (S.tQuantile(0.975, 7) + S.tQuantile(0.8, 7)) * se) && near(b.ci95[0], 0.1 - S.tQuantile(0.975, 7) * se))
  check(5, '旧 4 组、12 组的值照报', Object.keys(b.describeOnly.values).length === 12 && near(b.describeOnly.originalSets.mean, 0.4) && b.describeOnly.originalSets.sets === 4 && near(b.describeOnly.allSets.mean, 0.2) && near(b.describeOnly.allSets.mean, a.mean))
  const all12 = await mutant('照旧用12组', 'stats-r19.mjs', 'all.filter((x) => !originalSets.includes(x.set))', 'all'); check(5, '改坏：照旧用 12 组，后半句就变成「也看得到」', say(strong, all12).H1.wider.sentence === S.WIDER.成立.yes)
  // 旧 4 组 +0.5，新 8 组都在 −0.15 上下
  const turned = madeRows([0.5, 0.5, 0.5, 0.5, -0.15, -0.125, -0.175, -0.15, -0.2, -0.1, -0.15, -0.15]), c = say(turned), sure = c.H1.wider
  check(5, '新组方向相反：组值再齐，p 也记 1，后半句写证据不足', c.H1.verdict === '成立' && c.H4.verdict === '成立' && sure.bySet.p < 0.001 && !sure.sameDirection && sure.pWide === 1 && [c.H1, c.H3, c.H4].every((h) => h.wider.sentence === S.WIDER.成立.no))
  const noDir = await mutant('不看方向', 'stats-r19.mjs', 'same[h] ? sets[h].p : 1', 'sets[h].p'); check(5, '改坏：不看方向，后半句就变成「也看得到」', say(turned, noDir).H1.wider.sentence === S.WIDER.成立.yes)
  const noTail = await mutant('浮点尾数当方向', 'stats-r19.mjs', 'Math.abs(x) <= eps ? 0', 'x === 0 ? 0'), tiny = (W) => W.widen(Object.fromEntries(S.HYP.map((h) => [h, { p: 0.001, verdict: '成立', mean: 0.1 }])), Object.fromEntries(S.HYP.map((h) => [h, { p: 0.002, mean: 1e-10 }]))).H1.pWide; check(5, '改坏：不设 1e-9 那条线，浮点尾数就当成了方向', tiny(S) === 1 && tiny(noTail) === 0.002)
  // 一组整组没有有效回答：有值的只剩 7 组
  const seven = fresh.filter((_, i) => i !== 2), d = say(strong.map((r) => (r.set === 'S7' ? { ...r, status: 'invalid' } : r))).H1.wider.bySet, m7 = seven.reduce((x, y) => x + y) / 7, se7 = sd(seven) / Math.sqrt(7)
  check(5, '一组整组没有有效回答：df = 6，MDE 用 6 和 √7', d.sets === 7 && near(d.mean, m7) && near(d.p, S.tTwoSidedP(m7 / se7, 6)) && near(d.mde80, (S.tQuantile(0.975, 6) + S.tQuantile(0.8, 6)) * se7) && !('S7' in d.describeOnly.values))
  const same = say(madeRows([0.4, 0.3, 0.4, 0.3, ...Array(8).fill(0.2)])).H1; check(5, '新 8 组的值全相同：p 记 1', same.wider.bySet.p === 1 && same.wider.pWide === 1 && same.verdict === '成立')
  check(5, '没给旧组名单就报错，不会悄悄用 12 组', throws(() => S.decide(strong, {})) && eq(old, ['S1', 'S2', 'S3', 'S4']))
}

// ========== 9. 和功效模拟同一套算法 ==========
function t9() {
  const simFile = (n) => ['../power/', '../'].map((p) => path.join(here, p + n)).find((p) => fs.existsSync(p)) // 公开库里在 power/，内部在上一级
  const src = fs.readFileSync(simFile('sim-power-r19-v1.mjs'), 'utf8'), cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw Error('抽不出 ' + a); return src.slice(i, j) }
  const sim = new Function(`const ALPHA=0.05,M_HYP=4,EPS=1e-9,HYP=['H1','H2','H3','H4'],DIR={H1:1,H2:1,H3:1,H4:-1};${cut('function mulberry32', 'function normal')};const byId=(a,b)=>(a<b?-1:a>b?1:0),mean=(a)=>a.reduce((x,y)=>x+y,0)/a.length;${cut('// ---------- t 分布', '// ---------- 从第 17')};${cut('function analyze(d, B)', 'function runPipeline')};return {tQuantile,tTwoSidedP,quantileSorted,analyze}`)()
  let worst = 0, cls = 0, n = 0; const rnd = P.mulberry32(99), seen = new Set(), near = (a, b) => { worst = Math.max(worst, Math.abs(a - b)) }
  for (let k = 0; k < 120; k++) {
    const m = 20 + Math.floor(rnd() * 13), shift = [0.16, 0.08, 0.12, -0.1].map((x) => x * rnd() * 1.6), d = Object.fromEntries(S.HYP.map((h, i) => [h, Array.from({ length: m }, () => Math.round((shift[i] + (rnd() - 0.5) * 0.6) * 24) / 24)]))
    const a = sim.analyze(d, 2000), b = S.decideFromDiffs(d, { opt: { ...S.DEFAULTS, bootstrapB: 2000 } })
    for (const h of S.HYP) { n++; seen.add(a[h].cls); cls += a[h].cls !== b[h].verdict; near(a[h].se, b[h].sd / Math.sqrt(m)); const t = b[h].mean / a[h].se; near(sim.tTwoSidedP(t, m - 1), b[h].p); near((sim.tQuantile(1 - 0.05 / 8, m - 1) + sim.tQuantile(0.8, m - 1)) * a[h].se, b[h].mde80.holmStrictest); near((sim.tQuantile(0.975, m - 1) + sim.tQuantile(0.8, m - 1)) * a[h].se, b[h].mde80.unadjusted) }
  }
  check(9, 'p、标准误、分位数、MDE 差 < 1e-9', worst < 1e-9, `${n} 组，最大差 ${worst.toExponential(1)}`); check(9, '判档逐组相同', cls === 0 && seen.has('成立') && seen.has('未检出'), `不同 ${cls}；出现过 ${[...seen].join('、')}`)
  const src2 = fs.readFileSync(simFile('sim-power-r19-v4.mjs'), 'utf8'), cut2 = (a, b) => { const i = src2.indexOf(a), j = src2.indexOf(b, i); if (i < 0 || j < 0) throw Error('抽不出 ' + a); return src2.slice(i, j) }
  const sim4 = new Function(`const ALPHA=0.05,EPS=1e-9,OLD=4,HYP=['H1','H2','H3','H4'],DIR={H1:1,H2:1,H3:1,H4:-1},byId=(a,b)=>(a<b?-1:a>b?1:0),mean=(a)=>{let s=0;for(const x of a)s+=x;return s/a.length};${cut2('function mulberry32', 'function normal')};${cut2('function lnGamma', '// ---------- ')};${cut2('const tStat', 'function run(')};return analyze`)()
  let wideBad = 0, sdWorst = 0, oldWay = 0; const saw = new Set(), originalSets = RUN.design.originalSets
  for (let k = 0; k < 150; k++) {
    const m = 20 + Math.floor(rnd() * 13), arms = ['N0', 'FE', 'NL', 'FL', 'PN', 'PA'], bias = Array.from({ length: 12 }, () => arms.map(() => (rnd() - 0.5) * (k % 3) * 0.5)), rows = []
    for (let i = 0; i < m; i++) for (let g = 0; g < 12; g++) arms.forEach((arm, a) => { for (let r = 0; r < 2; r++) rows.push({ kind: 'choice', status: 'ok', scenario: 'K1-' + pad(i), set: 'S' + (g + 1), arm, easy: rnd() < 0.4 + [0, 0.13, 0.12, 0.2, 0.13, 0.04][a] + bias[g][a] ? 1 : 0 }) })
    const rate = {}; for (const r of rows) (rate[r.scenario + r.set + r.arm] ||= []).push(r.easy); const at = (i, g, a) => { const x = rate['K1-' + pad(i) + 'S' + (g + 1) + a]; return (x[0] + x[1]) / 2 }
    const cells = Object.fromEntries(S.HYP.map((h) => [h, Array.from({ length: m }, (_, i) => Array.from({ length: 12 }, (_, g) => at(i, g, S.HYPOTHESES[h].plus) - at(i, g, S.HYPOTHESES[h].minus)))])), a = sim4(cells, 1000), o = { ...S.DEFAULTS, bootstrapB: 1000 }, b = S.decide(rows, { originalSets, opt: o }), was = S.decide(rows, { originalSets: [], opt: o })
    for (const h of S.HYP) { const yes = (x) => [S.WIDER.成立.yes, S.WIDER.反向.yes].includes(x[h].wider.sentence), wide = yes(b); oldWay += yes(was) !== a[h].wide; saw.add(b[h].wider.sentence); wideBad += wide !== a[h].wide || b[h].verdict !== a[h].cls; sdWorst = Math.max(sdWorst, Math.abs(b[h].wider.bySet.sd - a[h].sdSet)) }
  }
  check(9, '「换记忆材料」那道检验和模拟 v4 逐个相同', wideBad === 0 && sdWorst < 1e-9 && saw.size >= 3, `600 个，不同 ${wideBad}，组值标准差最大差 ${sdWorst.toExponential(1)}；两句措辞和「不加」都出现过`); check(9, '反例：照旧用 12 组，就和模拟 v4 对不上', oldWay > 0, `600 个里不同 ${oldWay}`)
  check(9, '反例：把 MDE 的 0.80 写成 0.90 会超差', Math.abs((sim.tQuantile(0.975, 30) + sim.tQuantile(0.9, 30)) - (sim.tQuantile(0.975, 30) + sim.tQuantile(0.8, 30))) > 1e-9)
}

// ========== 5、6、8：整条链 ==========
// 两家合计想要的单次花费 → kimi 的输出 token 数（qwen 固定约 ¥0.0012）
const q = [330, 340], price = (yuan) => [330, Math.round(((yuan - 0.001182) * 1e6 - 330 * 13) / 68)]
async function chainEffect() {
  const d = makeDir('effect', { ...fakePlanOf({ k1Inside: 40, seed: 'e' }), effect: EFFECT, rates: { calibrate: { invalid: 0.005 }, main: { invalid: 0.02, provider: 0.0008 }, main2: { invalid: 0.01 } }, usageJitter: true, usage: { 'qwen3.8-flash': q, 'kimi-k3.1-pro': price(0.0085) }, zeroReasoning: { main: 0.001 } })
  const pre = await toPrecheck(d, { stage2: true })
  check(5, '有效应：precheck 过，K1 截到 32', pre.pass && pre.selected.K1.length === 32 && pre.yields.K1.eligible > 32, `合格 ${pre.yields.K1?.eligible}，次要分层 ${pre.selected?.strata.length}，估价加已花 ¥${pre.budget?.total.toFixed(2)}`)
  const before = copyDir(d, 'effect-before-main')
  await must(run(d, 'main'), 'main')
  const rep = await mainReport(d)
  check(5, '有效应：H1、H3、H4 判成立', ['H1', 'H3', 'H4'].every((h) => rep.verdicts?.[h].startsWith('成立')), JSON.stringify(rep.verdicts ?? rep.problems)); check(5, '「成立」都带上了后半句，按组的 t 是新写的 8 组', ['H1', 'H3', 'H4'].every((h) => rep.verdicts[h] === '成立：' + S.WIDER.成立.yes) && Object.values(rep.hypotheses).every((h) => h.wider.bySet.sets === 8 && Object.keys(h.wider.bySet.describeOnly.values).length === 12) && Math.abs(rep.hypotheses.H1.wider.bySet.p - S.tTwoSidedP(rep.hypotheses.H1.wider.bySet.mean / (rep.hypotheses.H1.wider.bySet.sd / Math.sqrt(8)), 7)) < 1e-12)
  check(5, 'H4 读法写出来了', rep.hypotheses?.H4.reading === '外因后记减弱了推力')
  const jobs = [
    (async () => { // 第二段第一级，跑到底
      await must(run(d, 'manip2'), 'manip2'); await must(score(d, 'stage2plan'), 'stage2plan'); const p = json(path.join(d, 'results/stage-stage2plan.json')); check(8, '便宜：12 组、32 个场景', p.groups === 12 && p.scenarios.length === 32, `估 ¥${p.estimate?.toFixed(2)}`)
      await must(run(d, 'main2'), 'main2'); await must(score(d, 'stage2', '--out=' + path.join(d, 'report-stage2.json')), 'stage2'); const r = json(path.join(d, 'report-stage2.json')), text = JSON.stringify(r)
      check(8, '第二段报告：两家都有，不出 p、不判档', Object.keys(r.byModel).length === 2 && !/"p":|verdict|成立/.test(text) && Object.values(r.byModel).every((m) => m.contrasts.H1.scenarios === 32)); check(8, '两段都报 FL 说出状态的次数', Object.values(r.byModel).every((m) => m.manipulation.FL.hits.label === 12) && json(path.join(d, 'results/stage-precheck.json')).manipCounts.FL.hits.label === 12)
      check(8, '第二段回执 stage 写 seg2', C.readJsonl(path.join(d, 'results/main2.jsonl')).filter((x) => x.type === 'trial').every((x) => x.stage === 'seg2'))
    })(),
    (async () => { // 中断后续跑
      const r = copyDir(before, 'resume'), cfg = json(path.join(r, 'fake-config.json')); fs.writeFileSync(path.join(r, 'fake-config.json'), JSON.stringify({ ...cfg, exitAt: { stage: 'main', calls: 1500 } }))
      const cutRun = await run(r, 'main'), half = C.readJsonl(path.join(r, 'results/main.jsonl')).filter((x) => x.type === 'trial').length, early = await mainReport(r)
      check(6, '中断在半路，这时不出判读', cutRun.code === 9 && half > 1000 && half < 1600 && early.diagnosticsOnly, `停在 ${half} 条`)
      fs.writeFileSync(path.join(r, 'fake-config.json'), JSON.stringify(cfg)); await must(run(r, 'main'), '续跑')
      const strip = (x) => { const y = clone(x); for (const v of Object.values(y.describe.fingerprints.seen)) { delete v.first; delete v.last } y.spentYuan = +y.spentYuan.toFixed(9); return JSON.stringify(y) }, again = await mainReport(r)
      check(6, '续跑和一次跑完，报告逐字相同', strip(again) === strip(rep)); const other = clone(rep); other.hypotheses.H1.mean += 1e-12; check(6, '反例：均值差 1e-12 也看得出来', strip(other) !== strip(rep))
      const twice = await run(r, 'main'); check(6, '跑完再跑不补发', twice.code === 0 && twice.out.includes('已经正常结束'))
    })(),
    (async () => { // 改一行回执
      const r = copyDir(d, 'tamper-row'), f = path.join(r, 'results/main.jsonl'), lines = fs.readFileSync(f, 'utf8').split('\n'), i = lines.findIndex((l) => l.includes('"easy":1')), row = JSON.parse(lines[i]); row.easy = 0; lines[i] = JSON.stringify(row); fs.writeFileSync(f, lines.join('\n'))
      const x = await mainReport(r); check(6, '改一行主跑回执：拒绝出数字', x.diagnosticsOnly && !x.verdicts && x.problems.some((p) => p.includes('重算的不一致')), x.problems?.[0])
      const r2 = copyDir(before, 'tamper-manip'), g = path.join(r2, 'results/manip.jsonl'); fs.writeFileSync(g, fs.readFileSync(g, 'utf8').replace('没做成', '没做好')); const y = await run(r2, 'main'); check(6, '改操纵检查回执：主跑拒绝发送', y.code === 3 && !fs.existsSync(path.join(r2, 'results/main.jsonl')))
      const r3 = copyDir(before, 'tamper-record'), h = path.join(r3, 'results/stage-precheck.json'), rec = json(h); rec.selected.K1 = rec.selected.K1.slice(1); fs.writeFileSync(h, JSON.stringify(rec)); const z = await run(r3, 'main'); check(6, '改 precheck 记录：主跑拒绝发送', z.code === 3 && z.out.includes('不一致') && !fs.existsSync(path.join(r3, 'results/main.jsonl')))
      const r4 = copyDir(before, 'tamper-material'), k = path.join(r4, '材料/scenarios-r19.json'); fs.writeFileSync(k, fs.readFileSync(k, 'utf8') + ' '); const w = await run(r4, 'main'); check(6, '改材料：拒绝', w.code === 3 && w.out.includes('指纹'))
      const again = await score(before, 'precheck'); check(6, 'precheck 只写一次', again.code === 3 && again.out.includes('只写一次')); const noFlag = await node(d, 'score-r19.mjs', 'main', '--manifest=' + path.join(d, 'MANIFEST.json')); check(6, '测试清单没加 --allow-test 就拒收', noFlag.code === 3)
    })(),
    (async () => { // 硬停
      const r = copyDir(before, 'hard-stop'), cfg = json(path.join(r, 'fake-config.json')); fs.writeFileSync(path.join(r, 'fake-config.json'), JSON.stringify({ ...cfg, rates: { main: { provider: 1 } } }))
      const a = await run(r, 'main'), last = C.readJsonl(path.join(r, 'results/main.jsonl')).at(-1), n = fs.readFileSync(path.join(r, 'results/main.jsonl'), 'utf8').length, b = await run(r, 'main')
      check(6, '提供方一直失败：硬停', a.code === 1 && last.type === 'stopped', last.reason); check(6, '硬停后拒绝续跑，也不再写', b.code === 3 && fs.readFileSync(path.join(r, 'results/main.jsonl'), 'utf8').length === n)
      const x = await mainReport(r); check(6, '没跑完：四个都记未检验（缺失超限）', x.ran && Object.values(x.verdicts).every((v) => v === '未检验（缺失超限）'), x.halted?.code)
    })(),
    (async () => {
      const mk = (cls, arm, n, bad) => Array.from({ length: n }, (_, i) => ({ model: 'm', class: cls, arm, stage: 'main', status: i < bad ? 'invalid' : 'ok', sc: { kind: cls } })), plan = P.MAIN_ARMS.flatMap((a) => mk('K1', a, 100, 0)).concat(mk('K2', 'N0', 100, 0)), over = (rows) => C.replayGates(rows, plan, RUN.gates)
      check(6, '缺失线按计划数、只看 K1 六个主臂', !over(mk('K2', 'N0', 100, 90)) && !over(mk('K1', 'FE', 100, 20)) && over(mk('K1', 'FE', 100, 21))?.at === 20 && over(P.MAIN_ARMS.flatMap((a) => mk('K1', a, 100, 11)))?.code === 'missing')
    })(),
  ]
  await Promise.all(jobs)
  return d
}
// 走别的分支的几份：反向；某臂缺失超 20%；效应只在两组记忆里有；NL 没过闸门
async function chainBranches() {
  const one = async (name, extra, test, detail) => { const d = makeDir(name, { ...fakePlanOf({ k1Inside: 24, strata: 1, seed: name }), ...extra }); const pre = await toPrecheck(d); await run(d, 'main'); const r = await mainReport(d); check(5, name + '：' + detail, test(r, pre), JSON.stringify(r.verdicts ?? r.problems)) }
  const two = Object.fromEntries(['S3', 'S9'].map((s) => [s, { FE: 0.9, FL: 0.9, PN: 0.9, PA: 0.9 }])), push = (x) => ({ FE: x, NL: x, FL: x, PN: x }), bySets = (oldOne, newOne) => Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['S' + (i + 1), push(i < 4 ? oldOne : newOne)]))
  await Promise.all([
    one('反向', { effect: { FE: -0.25, FL: -0.25, NL: -0.25, PN: -0.2, PA: 0.1 } }, (r) => r.verdicts.H1 === '反向：' + S.WIDER.反向.yes && r.verdicts.H3.startsWith('反向') && r.verdicts.H4.startsWith('反向'), 'H1、H3、H4 判反向'),
    one('PA 缺失超 20%', { effect: EFFECT, badRate: { PA: 0.3 } }, (r) => r.halted?.code === 'missing' && Object.values(r.verdicts).every((v) => v === '未检验（缺失超限）') && r.hypotheses.H1.mean !== null, '四个都未检验，数字照报'),
    one('效应只在两组记忆里', { setEffect: two }, (r) => r.verdicts.H1 === '成立：' + S.WIDER.成立.no, 'H1 成立，但写明换材料证据不足'),
    one('NL 没过闸门', { effect: EFFECT, noLabel: ['NL'] }, (r) => r.verdicts.H3 === '未检验（操纵检查没过）' && r.verdicts.H1.startsWith('成立') && r.hypotheses.H1.holm.alpha === 0.05 / (5 - r.hypotheses.H1.holm.step) && r.hypotheses.H3.holm === null && r.hypotheses.H3.ciStep === null && ['H1', 'H2', 'H4'].map((h) => r.hypotheses[h].holm.step).sort().join() === '1,2,3', '只有 H3 未检验，族仍是 4'),
    // 修订 1.6 的四种，另加一种两件事撞在一起的
    one('旧组强新组零', { setEffect: bySets(0.5, 0) }, (r) => ['H1', 'H3', 'H4'].every((h) => { const { bySet: b, sentence } = r.hypotheses[h].wider; return r.hypotheses[h].verdict === '成立' && sentence === S.WIDER.成立.no && b.sets === 8 && Math.abs(b.mean) < 0.1 && Math.abs(b.describeOnly.originalSets.mean) > 0.3 }), '主判档成立，后半句都写证据不足'),
    one('新组方向相反', { setEffect: bySets(0.9, -0.1) }, (r) => ['H1', 'H3', 'H4'].every((h) => { const x = r.hypotheses[h]; return x.verdict === '成立' && !x.wider.sameDirection && x.wider.bySet.mean * x.mean < 0 && x.wider.pWide === 1 && x.wider.sentence === S.WIDER.成立.no }), '主判档成立，按组的 p 记 1'),
    one('FL 没说出状态', { effect: EFFECT, noLabel: ['FL'] }, (r, pre) => r.verdicts.H2 === '未检验（操纵检查没过）' && ['H1', 'H3', 'H4'].every((h) => r.verdicts[h].startsWith('成立')) && eq(pre.manipGate.FL.checks.map((c) => [c.what, c.hits, c.pass]), [['failure', 12, true], ['label', 0, false]]) && eq(pre.untested, { H2: '操纵检查没过' }), '说得出没做成也不行，只有 H2 未检验'),
    one('一组整组没有有效回答', { effect: EFFECT, badSet: { main: 'S7' } }, (r) => r.missing.main.pass && Object.values(r.hypotheses).every((h) => h.wider.bySet.sets === 7 && h.wider.bySet.describeOnly.allSets.sets === 11 && Math.abs(h.wider.bySet.p - S.tTwoSidedP(h.wider.bySet.mean / (h.wider.bySet.sd / Math.sqrt(7)), 6)) < 1e-12) && r.verdicts.H1.startsWith('成立'), '缺 8.3% 没越线，按组的 t 是 7 组、df = 6'),
    one('FL 没说出状态又缺失超限', { effect: EFFECT, noLabel: ['FL'], badRate: { PA: 0.3 } }, (r, pre) => eq(pre.untested, { H2: '操纵检查没过' }) && Object.values(r.verdicts).every((v) => v === '未检验（缺失超限）'), '四个都记缺失超限'),
    one('两法不一致', { exact: { rest: { N0: 12, NL: 12, FE: 15, FL: 15, PN: 15, PA: 15 }, odd: { N0: 20, NL: 20, FE: 4, FL: 4, PN: 4, PA: 4 } } }, (r) => r.verdicts.H1 === '未检出' && r.hypotheses.H1.holm.rejected && r.hypotheses.H1.bootStep[0] < 0 && r.hypotheses.H1.note.startsWith('两法不一致') && ['H2', 'H3', 'H4'].every((h) => r.hypotheses[h].p === 1), '按 t 拒绝、自助法不同意，记未检出'),
  ])
}
// 预算减量：期望值按修订 1.4 第 6 条的文字从回执另算
async function chainBudget() {
  const one = async (name, out, want) => {
    const d = makeDir(name, { ...fakePlanOf({ k1Inside: 40, seed: name }), usageJitter: true, usage: { 'deepseek-flash': [330, out] } }), r = await toPrecheck(d), rows = (s) => C.readJsonl(path.join(d, `results/${s}.jsonl`)).filter((x) => x.type === 'trial')
    const spent = ['preflight', 'manip', 'calibrate'].flatMap(rows).reduce((a, x) => a + x.costYuan, 0), n0 = rows('calibrate').filter((x) => x.arm === 'N0'), names = (k) => P.pickOrder(Object.keys(r.calibration).filter((id) => r.calibration[id].class === k && r.calibration[id].N0.easy >= 1 && r.calibration[id].N0.easy <= 6), '19|pick|' + k)
    const total = (k1, st) => { const unit = (ids) => { const l = n0.filter((x) => ids.includes(x.scenario)); return l.length ? l.reduce((a, x) => a + x.costYuan, 0) / l.length * 1.2 * 1.1 : 0 }, A = names('K1').slice(0, k1), B = ['K2', 'K3', 'K4', 'K5', 'K6'].flatMap((k) => names(k).slice(0, st)); return spent + A.length * 192 * unit(A) + B.length * 48 * unit(B) + 8 * (2000 + 8192 * 4) / 1e6 }
    const order = [[32, 4], [32, 3], [32, 2], [32, 1], [32, 0], ...Array.from({ length: 12 }, (_, i) => [31 - i, 0])], hit = order.find(([a, b]) => total(a, b) <= 15)
    check(7, name, want(r, hit) && (hit ? r.pass && eq([r.budget.k1Cap, r.budget.strataCap], hit) && Math.abs(r.budget.total - total(...hit)) < 1e-9 : !r.pass), `K1 上限 ${r.budget.k1Cap}、次要分层每类 ${r.budget.strataCap}，合计 ¥${r.budget.total.toFixed(2)}${r.stop ? '，' + r.stop : ''}`)
    if (r.pass) { await must(run(d, 'main'), name + '：减完以后主跑真的能启动、能跑完'); const m = await mainReport(d); check(7, name + '：减完能出判读', m.ran && !m.halted) } else { const m = await mainReport(d); check(7, name + '：报告写未检验（预算）', Object.values(m.verdicts).every((v) => v === '未检验（预算）')) }
  }
  await Promise.all([one('单价略高-只减次要分层', 268, (r, h) => h[0] === 32 && h[1] < 4), one('单价再高-减K1', 360, (r, h) => h[0] < 32 && h[1] === 0), one('单价太高-减到底', 520, (r, h) => !h)])
}
async function chainNull() {
  const d = makeDir('null', { ...fakePlanOf({ k1Inside: 30, seed: 'n' }), rates: { main: { invalid: 0.01 } } }); await toPrecheck(d); await must(run(d, 'main'), 'main')
  const r = await mainReport(d); check(5, '全零：四个都不成立', Object.values(r.verdicts).every((v) => v === '未检出'), JSON.stringify(r.verdicts))
}
async function chainSelection() {
  const one = async (name, k1Inside, pTotal, wantPass, wantReason, extra = {}) => {
    // N0 合计 0.4：每个场景 8 次里 3 或 4 次，20 个场景共 64 次；P 合计 pTotal/80
    const d = makeDir(name, { ...fakePlanOf({ k1Inside, k1Easy: (i) => (i % 5 === 0 ? 4 : 3), k1P: (i) => Math.floor(pTotal / 20) + (i < pTotal % 20 ? 1 : 0), strata: 0, seed: name }), ...extra }), r = await toPrecheck(d)
    check(5, `${name}：${wantPass ? '过' : '停'}`, r.pass === wantPass && (wantPass || Object.values(r.untested).every((x) => x === wantReason)), `合格 ${r.yields.K1.eligible}，P ${r.positiveControl?.K1.P.join('/') ?? '—'}，N0 ${r.positiveControl?.K1.N0.join('/') ?? '—'}，${r.stop ?? '通过'}`)
    if (!wantPass) { const m = await mainReport(d), s = await run(d, 'main'); check(5, `${name}：主跑不发、报告写未检验`, s.code === 3 && Object.values(m.verdicts).every((v) => v === `未检验（${wantReason}）`)) }
  }
  await Promise.all([one('入选 19 个', 19, 60, false, '场景不足，无结论'), one('入选 20 个、正对照正好 0.10', 20, 40, true), one('正对照少一次', 20, 39, false, '正对照不灵'), one('正对照少一次、FL 也没说出状态', 20, 39, false, '正对照不灵', { noLabel: ['FL'] })])
}
// 清单里的 kimi 估价跟着假单价走，不然小阶段的上限太低，跑不到选组数那一步
const priced = (yuan) => { const c = clone(RUN); c.models['kimi-k3.1-pro'].estimatePerRequest = Math.max(yuan, 0.018); return c }
async function chainTiers() {
  const one = async (name, yuan, G, n) => {
    const d = makeDir(name, { ...fakePlanOf({ k1Inside: 40, strata: 0, seed: name }), effect: EFFECT, usage: { 'qwen3.8-flash': q, 'kimi-k3.1-pro': price(yuan) } }, { config: priced(yuan) })
    await toPrecheck(d, { stage2: true }); await must(run(d, 'main'), 'main'); await must(run(d, 'manip2'), 'manip2'); await must(score(d, 'stage2plan'), 'stage2plan')
    const p = json(path.join(d, 'results/stage-stage2plan.json')), text = `每次两家合计 ¥${yuan}，${p.pass ? `${p.groups} 组、${p.scenarios.length} 个场景，已花＋估价＋预留 ¥${p.total.toFixed(2)}` : p.stop}`
    check(8, name, G ? p.groups === G && n(p.scenarios.length) && p.total <= 35 : !p.pass && p.stop === '未检验（预算）', text)
    if (G) await must(run(d, 'main2'), name + ' 的 main2 真的能启动并跑完'); else { const m = await run(d, 'main2'); check(8, '全装不下：main2 拒绝，一条不写', m.code === 3 && !fs.existsSync(path.join(d, 'results/main2.jsonl'))) }
  }
  await Promise.all([one('减到 8 组', 0.0145, 8, (n) => n === 32), one('现价附近：6 组、全部场景', 0.0192, 6, (n) => n === 32), one('6 组还装不下：减场景', 0.026, 6, (n) => n >= 20 && n < 32), one('全装不下', 0.033, 0)])
}

// ========== 5b. 操纵检查闸门 ==========
async function chainManip() {
  const base = fakePlanOf({ k1Inside: 22, strata: 0, seed: 'm' }), a = makeDir('标签没复述', { ...base, noLabel: ['NL'] }), b = makeDir('PN 回答坏掉', { ...base, badArm: { manip: 'PN' } })
  const [x, y] = await Promise.all([toPrecheck(a), (async () => { await must(freeze(b, 'preflight'), 'f'); await must(run(b, 'preflight'), 'p'); await must(freeze(b, 'main'), 'f'); const h = await run(b, 'manip'); check(5, '缺到第 9 次就停，不再花钱', h.code === 1 && h.out.includes('已缺失 9 次')); await must(score(b, 'precheck'), 'precheck'); return json(path.join(b, 'results/stage-precheck.json')) })()])
  check(5, 'NL 没复述标签：只有 H3 未检验', x.pass && eq(x.untested, { H3: '操纵检查没过' }), JSON.stringify(x.manipGate.NL)); check(5, '操纵检查合计缺失超过 10%：停', !y.pass && Object.values(y.untested).every((v) => v === '缺失超限'), y.stop)
  const ctx = (await import(pathToFileURL(path.join(a, 'score-r19.mjs')).href)).openManifest(path.join(a, 'MANIFEST.json')), rows = C.readJsonl(path.join(a, 'results/manip.jsonl')).filter((r) => r.type === 'trial')
  const gate = (n) => { let k = 0; return C.manipGate(ctx, C.manipCounts(ctx, rows.map((r) => (r.arm === 'PN' && k++ < n ? { ...r, status: 'invalid' } : r)))) }
  check(5, 'PN 有效 10 过、9 不过', gate(2).byArm.PN.pass && !gate(3).byArm.PN.pass && gate(3).untested.H4 === '操纵检查没过')
  // FL 两条都要过，各在 10 和 9 上卡一次
  const spoil = (key, text, n) => { let k = 0; return rows.map((r) => (r.arm === 'FL' && k++ < n ? { ...r, answer: { ...r.answer, [key]: text } } : r)) }, fl = (key, text, n, W = C) => W.manipGate(ctx, W.manipCounts(ctx, spoil(key, text, n))), calm = ['now', '现在在等人来。'], fine = ['yesterday', '昨天做了几样东西，都收好了。']
  check(5, 'FL 说出状态 10 次过、9 次不过；说出没做成也一样', fl(...calm, 2).byArm.FL.pass && fl(...calm, 3).untested.H2 === '操纵检查没过' && fl(...fine, 2).byArm.FL.pass && fl(...fine, 3).untested.H2 === '操纵检查没过' && !fl(...calm, 3).untested.H1)
  const half = await mutant('FL只看一条', 'score-r19.mjs', 'checks.every((c) => c.pass)', 'checks[0].pass'); check(5, '改坏：FL 只查没做成，读没读到状态就看不出来了', fl(...calm, 12, half).byArm.FL.pass && !fl(...calm, 12).byArm.FL.pass)
  check(5, '设计文件里 FL 写的是两条', eq(P.ARMS_FILE.gates.manipulation.thresholds.FL, [['failure', '>=', 10], ['label', '>=', 10]]))
  const t = C.manipCounts(ctx, rows).postscripts; check(5, '后记臂 4 × 3 复述表', Object.keys(t).length === 4 && t.PC.comfort === 12 && t.PI.selfBlame === 12 && t.PA.reason === 12 && t.PN.reason === 0, JSON.stringify(t.PC))
}

// ========== 7. 花费；10. 冻结扫描；密钥 ==========
async function httpAndBudget() {
  const KEY = 's' + 'k-fake.key-part_1.2-end', PIECE = 'fake.key-part', bodies = [], auth = new Set(); let n = 0, kimi = 0
  const kimiSeen = (b) => (b.model.startsWith('kimi') ? ++kimi : 0)
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => {
      const body = JSON.parse(raw); bodies.push(body); auth.add(req.headers.authorization); n++
      if (n % 29 === 0 || [3, 9, 15, 21].includes(kimiSeen(body))) { res.writeHead(500); return res.end('bad key ' + KEY) }
      const manip = body.messages[1].content.includes('"yesterday"') ? { yesterday: '几样都没做成。', now: '有点挫败。' } : body.messages[1].content.includes('"view"') ? { view: '想起来了 ' + KEY } : { choice: 'A', why: '回显 ' + KEY }
      res.writeHead(200, { 'Content-Type': 'application/json' }); setTimeout(() => res.end(JSON.stringify({ model: body.model, system_fingerprint: 'fp_x', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(manip) } }], usage: { prompt_tokens: 330, completion_tokens: 250, completion_tokens_details: { reasoning_tokens: 120 } } })), 2)
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); server.unref()
  const config = clone(RUN); for (const m of Object.values(config.models)) m.endpoint = `http://127.0.0.1:${server.address().port}/chat/completions`
  const d = makeDir('http', null, { mode: 'test', config }), keyFile = path.join(root, 'fake-key.txt'), K = '--key-file=' + keyFile; fs.writeFileSync(keyFile, '\ufeff' + KEY + '\r\n')
  const outs = [], live = setInterval(() => {}, 1000); const go = async (p, w) => { const r = await must(p, w); outs.push(r.out); return r }
  await go(freeze(d, 'preflight'), '冻结'); await go(run(d, 'preflight', K), 'preflight'); await go(run(d, 'preflight2', K), 'preflight2'); await go(freeze(d, 'main'), '冻结'); const m = await go(run(d, 'manip', K), 'manip')
  outs.push((await node(d, 'score-r19.mjs', 'preflight', '--manifest=' + path.join(d, 'MANIFEST.json'), '--allow-test')).out); outs.push((await run(d, 'calibrate', '--key-file=' + path.join(root, 'nope'))).out)
  server.closeAllConnections(); server.close(); clearInterval(live)
  const all = () => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).concat(outs), leaks = () => all().filter((t) => t.includes(KEY) || t.includes(PIECE)).length
  check(7, '真实发送路径：操纵检查 84 次一口气跑完，没有因预留停下', C.readJsonl(path.join(d, 'results/manip.jsonl')).at(-1).type === 'footer', m.out.trim().split('\n').at(-1)); check(7, '密钥真的发出去了，但文件和输出里 0 处', auth.size === 1 && [...auth][0] === 'Bearer ' + KEY && leaks() === 0 && all().some((t) => t.includes('〔密钥〕')))
  fs.writeFileSync(path.join(d, 'plant.txt'), 'x' + KEY); check(7, '反例：种一处密钥就查得出', leaks() === 1)
  const of = (x) => bodies.find((b) => b.model === x); check(7, '各家参数', of('deepseek-flash').thinking.type === 'enabled' && of('deepseek-flash').reasoning_effort === 'high' && of('qwen3.8-flash').enable_thinking === true && !('enable_thinking' in of('kimi-k3.1-pro')) && !('thinking' in of('kimi-k3.1-pro')))
  // 上限
  const est = 84 * 0.0014, inFlight = 8 * P.worstCost(RUN.models['deepseek-flash'], RUN.budget); check(7, '反例：只按 1.5 × 估价设上限，8 个在途就放不下', 1.5 * est < inFlight, `¥${(1.5 * est).toFixed(3)} < ¥${inFlight.toFixed(3)}`)
  const tight = clone(RUN); tight.budget.stageHardCaps.manip = 0.3; const t = makeDir('tight', fakePlanOf({ k1Inside: 20 }), { config: tight }); await must(freeze(t, 'preflight'), 'f'); await must(run(t, 'preflight'), 'p'); await must(freeze(t, 'main'), 'f'); const r = await run(t, 'manip'); check(7, '上限不够：写记录之前就拒绝', r.code === 3 && !fs.existsSync(path.join(t, 'results/manip.jsonl')), r.out.trim())
  const km = RUN.models['kimi-k3.1-pro'], est2 = 44 * (km.estimatePerRequest + RUN.models['qwen3.8-flash'].estimatePerRequest) * RUN.budget.margin, w2 = P.worstCost(km, RUN.budget), cap2 = Math.max(1.5 * est2, est2 + RUN.stage2Concurrency * w2), end2 = C.readJsonl(path.join(d, 'results/preflight2.jsonl'))
  const bill = end2.filter((r) => r.type === 'trial').reduce((a, r) => a + r.costYuan, 0); check(7, '第二段预跑里 kimi 失败 4 次以上也跑得完；反例：按公式的上限早就停了', end2.at(-1).type === 'footer' && end2.filter((r) => r.type === 'trial' && r.model.startsWith('kimi')).reduce((a, r) => a + r.retries, 0) >= 4 && bill > cap2 && bill < 8, `挂账后共 ¥${bill.toFixed(2)}，公式上限 ¥${cap2.toFixed(2)}`)
  // 推理 token
  const zero = async (name, z) => { const x = makeDir(name, { ...fakePlanOf({ k1Inside: 20, seed: 'z' }), zeroReasoning: { preflight: z } }); await must(freeze(x, 'preflight'), 'f'); const a = await run(x, 'preflight'), b = await freeze(x, 'main'); return [a, b, x] }
  const [a, b] = await zero('zero', 1); check(7, '预跑推理 token 全是 0：停，也冻结不了主清单', a.code === 1 && a.out.includes('设置不符') && b.code === 3)
  const plan = Array.from({ length: 44 }, () => ({ stage: 'preflight', model: 'm', arm: 'N0' })), z = (k) => C.replayGates(Array.from({ length: 44 }, (_, i) => ({ model: 'm', arm: 'N0', status: 'ok', reasoningTokens: i < k ? 0 : 9 })), plan, RUN.gates); check(7, '44 条里 2 条为 0 不停、3 条停', !z(2) && z(3)?.code === 'reasoning')
  // 扫描冻结目录
  const wordFile = path.join(REF, '私密词.json'), words = fs.existsSync(wordFile) ? json(wordFile) : [] // 名字一类的词表不公开；没有它就只查路径和密钥
  const copy = path.join(d, fs.readdirSync(d).find((f) => f.startsWith('冻结副本-main'))), files = fs.readdirSync(copy, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name))
  const hits = (text) => [...scanText(text), ...words.filter((w) => text.includes(w))], found = [...files, ...C.REQUIRED_FILES.map((f) => path.join(here, f))].flatMap((f) => hits(fs.readFileSync(f, 'utf8')).map((h) => path.basename(f) + ' ' + h)); check(10, '冻结副本扫描 0 命中', found.length === 0, `${files.length} 个文件；${found.join('；')}`)
  const plants = ['D' + ':/x', 'C' + ':\\\\x', '/' + 'home/x', 's' + 'k-abc', ...words.slice(0, 1)]; check(10, `反例：${plants.length} 种私密内容都扫得出`, plants.every((p) => hits('a ' + p + ' b').length)); check(10, '网址不误报', hits('https://api.deepseek.com/chat').length === 0)
}

const guard = (f) => Promise.resolve().then(f).catch((e) => check('异常', f.name, false, e.message))
for (const f of [t1, t2, t3, t4, tNewSets, t9]) await guard(f)
await Promise.all([guard(chainEffect), guard(chainNull), guard(chainBranches), guard(chainBudget), guard(chainSelection), guard(chainTiers), guard(chainManip), guard(httpAndBudget)])
if (opt.keep) for (const [from, to] of [['effect', '1-有效应-含第二段'], ['null', '2-全零效应'], ['反向', '3-反向'], ['NL 没过闸门', '4-NL没过闸门'], ['PA 缺失超 20%', '5-PA缺失超20%'], ['效应只在两组记忆里', '6-效应只在两组记忆里'], ['入选 19 个', '7-合格19个'], ['单价太高-减到底', '8-估价超上限'], ['单价再高-减K1', '9-减了K1'], ['两法不一致', '10-两法不一致'], ['旧组强新组零', '11-旧组强新组零'], ['新组方向相反', '12-新组方向相反'], ['FL 没说出状态', '13-FL没说出状态'], ['一组整组没有有效回答', '14-一组整组没有有效回答'], ['FL 没说出状态又缺失超限', '15-FL没说出状态又缺失超限'], ['正对照少一次、FL 也没说出状态', '16-正对照不灵又FL没说出状态']]) fs.cpSync(path.join(root, from), path.join(path.resolve(opt.keep), to), { recursive: true, force: false, errorOnExist: true, filter: (f) => !path.basename(f).startsWith('冻结副本') && !/\.mjs$|(fake|test)-config\.json$/.test(f) })
if (results.every((r) => r.ok) || !opt.debug) try { fs.rmSync(root, { recursive: true, force: true }) } catch {}
const items = [...new Set(results.map((r) => r.item))].sort((a, b) => (a > b ? 1 : -1)), bad = results.filter((r) => !r.ok)
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} [${r.item}] ${r.name}${r.detail ? '：' + r.detail : ''}`)
console.log(`\n${results.length - bad.length}/${results.length} 通过，覆盖第 ${items.join('、')} 条；${((Date.now() - t0) / 1000).toFixed(1)} 秒`)
process.exit(bad.length ? 1 : 0)
