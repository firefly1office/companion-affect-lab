// 独立重算脚本的自测。答案来自三处：手算、公开的 t 分布表、第 17/18 轮已公开的结果。
// 用法：node --test recompute-r19.test.mjs        旧轮数据的位置可用环境变量 ROUNDS 指定（默认仓库里的 rounds/16-18）；封存场景库的位置可用 SEALED 指定
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as R from './recompute-r19.mjs'
const ARMS = [process.env.FROZEN, new URL('./frozen', import.meta.url), new URL('../frozen', import.meta.url)].filter(Boolean).map((d) => (d instanceof URL ? new URL(d + '/arms-r19.json') : path.join(d, 'arms-r19.json'))).find((f) => fs.existsSync(f))

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} 和 ${b} 差 ${Math.abs(a - b)}`)
const near19 = (d) => fileURLToPath(new URL(d, import.meta.url)), ROUNDS = process.env.ROUNDS || near19('../../16-18'), SEALED = process.env.SEALED || near19('../library/sealed-scenarios'), old = (f) => fs.readFileSync(path.join(ROUNDS, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const NEW = { ...R.DESIGN }, OLD = { sets: ['S1', 'S2', 'S3', 'S4'], primary: 6, second: 2, strata: 4, manip: 3, calN0: 8, calP: 4 } // 修订 1.4 前的 4 组设计：旧测试照旧用它跑，算法没变的部分两种设计都要对
R.setDesign(OLD)
const in12 = (f) => () => { R.setDesign(NEW); try { return f() } finally { R.setDesign(OLD) } }
const id3 = (n) => String(n).padStart(3, '0')
// 造一次主跑：rate(臂, 场景序号, 组序号) 给出 6 次里选省事的次数（次要臂是 2 次里的）
const choice = (stage, round, sc, set, arm, easy, lowAt, extra = {}) => ({ type: 'trial', trialId: `${stage}:${round}:${sc}:${set}:${arm}`, scenario: sc, set, arm, lowAt, finishReason: 'stop', status: 'ok', easy, model: 'm', costYuan: 0.001, reasoningTokens: 5, rawText: JSON.stringify({ choice: easy ? lowAt : lowAt === 'A' ? 'B' : 'A', why: '先做稳的' }), ...extra })
function fake(S, rate, { strata = 0 } = {}) {
  const out = []
  for (let s = 1; s <= S; s++) R.DESIGN.sets.forEach((set, g) => { for (const arm of [...R.PRIMARY, ...R.SECOND]) { const K = R.PRIMARY.includes(arm) ? 6 : 2, k = rate(arm, s - 1, g); for (let i = 0; i < K; i++) out.push(choice('main', i, `K1-${id3(s)}`, set, arm, i < k ? 1 : 0, i % 2 ? 'A' : 'B')) } })
  for (let s = 1; s <= strata; s++) for (const cls of R.STRATA) R.DESIGN.sets.forEach((set) => { for (const arm of R.STRATA_ARMS) for (let i = 0; i < 4; i++) out.push(choice('main', i, `${cls}-0${s}`, set, arm, i < (arm === 'N0' ? 1 : 2) ? 1 : 0, i % 2 ? 'A' : 'B')) })
  return out
}
const rowsOf = (l) => { const x = R.load(l, 'main'); assert.deepEqual(x.problems, []); return x.rows }
const flat = { N0: 2, FE: 3, NL: 3, FL: 4, PN: 3, PA: 2, BL: 1, MM: 1, PC: 1, PI: 1 }

test('t 分布：对公开的临界值表', () => {
  for (const [p, df, want] of [[0.975, 1, 12.706204736], [0.975, 2, 4.30265273], [0.975, 10, 2.228138852], [0.99, 3, 4.540702859], [0.975, 31, 2.039513446], [0.8, 19, 0.860950551]]) near(R.tCrit(p, df), want, 5e-9)
  near(1 - R.tInner(R.tCrit(0.99375, 19), 19), 0.0125, 1e-13)
  assert.throws(() => near(R.tCrit(0.975, 9), 2.228138852, 5e-9)) // 自由度错一格就对不上
})
test('估计、区间、p、MDE：手算', () => {
  // 20 个场景，一半场景差 1/6、一半 3/6：均值 1/3，标准差 (1/6)·√(20/19)
  const m = R.mainRun(rowsOf(fake(20, (a, s) => (a === 'FE' ? 2 + (s % 2 ? 3 : 1) : a === 'N0' ? 2 : flat[a])))), h = m.H.H1, sd = Math.sqrt(20 / 19) / 6, se = sd / Math.sqrt(20)
  near(h.est, 1 / 3); near(h.sd, sd); near(h.ci[0], 1 / 3 - 2.093024054 * se, 1e-9); near(h.mdePlain, (2.093024054 + 0.860950551) * se, 1e-9)
  near(h.p, 1 - R.tInner(1 / 3 / se, 19), 1e-15); assert.ok(h.p < 1e-7 && h.p > 0)
  assert.throws(() => near(h.sd, 1 / 6)) // 用 n 而不是 n−1 就对不上
})
test('旧轮真实数据：第 17 轮 C1、A3−A2 和第 18 轮 R1 的区间与自助法', () => {
  const map = (f, arms) => rowsOf(old(f).filter((r) => r.type === 'trial' && arms[r.arm]).map((r) => ({ ...r, arm: arms[r.arm], scenario: 'K1-' + r.scenario, lowAt: r.easyOption, trialId: `main:${r.round}:K1-${r.scenario}:${r.set}:${arms[r.arm]}` })))
  const a = map('round-17-v5/results/main.jsonl', { A1: 'FE', A2: 'N0', A3: 'NL' }), b = map('round-18/results/main.jsonl', { B3: 'PA', B4: 'PN' }), rep = (f) => JSON.parse(fs.readFileSync(path.join(ROUNDS, f), 'utf8'))
  const r17 = rep('round-17-v5/results/report-main.json'), r18 = rep('round-18/results/report-main.json'), eq = (x, y) => { near(x[0], y[0]); near(x[1], y[1]) }
  const c1 = R.diffs(a, 'FE', 'N0'), a3 = R.diffs(a, 'NL', 'N0'), r1 = R.diffs(b, 'PN', 'PA'), L = 1 - 0.05 / 3
  eq(R.tStats(c1).ci, r17.C1.primary.ci); eq(R.bootstrap(c1), r17.C1.sensitivity.ci); eq(R.tStats(a3, L).ci, r17.A3vsA2.primary.ci); eq(R.bootstrap(a3, L), r17.A3vsA2.sensitivity.ci)
  eq(R.tStats(r1).ci, r18.R1.primary.ci); eq(R.bootstrap(r1), r18.R1.sensitivity.ci)
  assert.throws(() => eq(R.bootstrap(c1, 0.95, { seed: 1718 }), r17.C1.sensitivity.ci)) // 换种子就对不上
})
test('Holm：手算四组', () => {
  const run = (ps) => { const o = R.holm(ps.map((p, i) => ({ id: 'H' + (i + 1), p: p ?? 0.001, untested: p === null }))); return Object.keys(o).sort().map((k) => +o[k].rejected).join('') }
  assert.equal(run([0.04, 0.001, 0.02, 0.01]), '1111')
  assert.equal(run([0.012, 0.018, 0.018, 0.018]), '1000') // 第二步 0.018 > 0.0167；后面 0.018 ≤ 0.025 也不看
  assert.equal(run([0.0126, 0.013, 0.014, 0.015]), '0000')
  assert.equal(run([0.0125, 0.0125, 0.9, 0.9]), '1100') // 并列，等于门槛算过
  assert.equal(run([0.016, 0.9, null, 0.9]), '0000') // 有一个未检验也按 4 个：0.016 > 0.0125
  assert.equal(run([0.012, 0.016, null, 0.024]), '1101') // 未检验的排最后，不占前面的名次
})
test('档位：成立、反向、未检出、未检验', () => {
  const v = (x) => (s, g) => x + ((s + g) % 2 ? 1 : 0) // 有一点波动，标准差不为零
  const build = (d) => R.mainRun(rowsOf(fake(20, (a, s, g) => Math.max(0, Math.min(6, (d[a] ?? flat[a]) + (['FE', 'NL', 'PA'].includes(a) && s % 4 === 0 ? 1 : 0))))), { untested: d.untested || {} }).tiers
  const t = build({ N0: 1, FE: 3, NL: 3, FL: 5, PN: 4, PA: 1 }); assert.deepEqual(Object.values(t).map((x) => x.tier), ['成立', '成立', '成立', '成立'])
  assert.equal(build({ N0: 4, FE: 2 }).H1.tier, '反向'); assert.equal(build({ PN: 1, PA: 3 }).H4.tier, '反向')
  assert.equal(build({ untested: { H3: 'x' } }).H3.tier, '未检验')
  const zero = R.mainRun(rowsOf(fake(20, (a, s) => (['FE', 'NL', 'PA'].includes(a) ? (s % 2 ? 2 : 4) : 3)))).tiers; for (const h of ['H1', 'H3', 'H4']) assert.equal(zero[h].tier, '未检出')
})
test('自助法复核用的是该步的水平，不是一律 95%', () => {
  const l = rowsOf(fake(20, (a, s) => Math.min(6, flat[a] + (a === 'FE' ? s % 3 : a === 'NL' ? s % 2 : 0)))), m = R.mainRun(l)
  for (const h of ['H1', 'H3']) { const t = m.tiers[h], want = R.bootstrap(m.H[h].scenarioDiffs, 1 - 0.05 / (5 - t.rank)); near(t.bootAtStep[0], want[0]); near(t.bootAtStep[1], want[1]) }
  assert.ok(Object.values(m.tiers).some((t) => t.rank === 1))
})
test('缺失：空格、超限、极端界', () => {
  const l = fake(20, (a) => flat[a]), kill = (f) => l.map((r) => (f(r) ? { ...r, rawText: '{坏', status: 'invalid', easy: undefined } : r))
  const m0 = R.mainRun(rowsOf(l)); assert.equal(m0.missing.primary.exceeded, false); near(m0.H.H1.extremes[0], 1 / 6)
  // S1 组 FE 全缺：这一格不参与，点估计不变；极端界变宽 1/4 × 1/2
  const m1 = R.mainRun(rowsOf(kill((r) => r.scenario === 'K1-001' && r.set === 'S1' && r.arm === 'FE'))); near(m1.H.H1.est, 1 / 6); near(m1.H.H1.extremes[0], 1 / 6 - (3 / 6) / 80)
  // 次要臂 BL 缺 25%：只标它自己，不动主假设
  const m2 = R.mainRun(rowsOf(kill((r) => r.arm === 'BL' && r.set === 'S1'))); assert.equal(m2.missing.primary.exceeded, false); assert.deepEqual(m2.missing.secondary.exceeded, ['BL']); assert.notEqual(m2.tiers.H1.tier, '未检验')
  // 主臂 PA 正好缺 20% 不超；再缺一条就超，四个都未检验
  const pa = l.filter((r) => r.arm === 'PA').slice(0, 97).map((r) => r.trialId), lose = (n) => R.mainRun(rowsOf(kill((r) => pa.slice(0, n).includes(r.trialId)))); assert.equal(lose(96).missing.primary.exceeded, false); assert.deepEqual(Object.values(lose(97).tiers).map((x) => x.why), Array(4).fill('缺失超限'))
  // 没发出去的也算缺失：最后一轮（第 6 轮）整轮没发，六臂合计缺 1/6
  const cutOff = R.mainRun(rowsOf(l.filter((r) => r.trialId.split(':')[1] !== '5'))); near(cutOff.missing.primary.overall, 1 / 6); assert.equal(cutOff.tiers.H1.tier, '未检验')
})
test('入选：1–6 次、12 次全有效、20 个、上限、正对照整数线', () => {
  const cal = (list) => list.flatMap(([id, k0, kP, drop]) => [...Array(8)].map((_, i) => choice('calibrate', i >> 2, id, R.DESIGN.sets[i % 4], 'N0', i < k0 ? 1 : 0, i < 4 ? 'A' : 'B', drop && i === 0 ? { rawText: 'x', status: 'invalid', easy: undefined } : {})).concat([...Array(4)].map((_, i) => choice('calibrate', 0, id, R.DESIGN.sets[i], 'P', i < kP ? 1 : 0, i % 2 ? 'A' : 'B'))))
  const go = (l, seed) => R.selection(rowsOf(cal(l)), seed), many = (n, k0 = 4, kP = 4) => [...Array(n)].map((_, i) => [`K1-${id3(i + 1)}`, k0, kP])
  assert.deepEqual(go([['K1-001', 0, 4], ['K1-002', 1, 4], ['K1-003', 6, 4], ['K1-004', 7, 4], ['K1-005', 4, 4, true]]).classes.K1.eligible, ['K1-002', 'K1-003'])
  assert.equal(go(many(19)).enough, false); assert.equal(go(many(20)).enough, true)
  const x = go(many(40), '19').classes.K1.picked; assert.equal(x.length, 32); assert.equal(go(many(40), '19').enough, true); assert.equal(go(many(25, 4, 2)).stop, '正对照不灵'); assert.equal(go(many(19)).stop, '场景不足'); assert.equal(go(many(25)).stop, null)
  assert.equal(go([...many(20), ...many(10).map(([id]) => [id.replace('K1-0', 'K1-1'), 4, 4, true])]).stop, null) // 缺 10/360 不停
  assert.notDeepEqual(x, go(many(40), '20').classes.K1.picked); assert.deepEqual(x, go(many(40).reverse(), '19').classes.K1.picked)
  assert.equal(R.beats(48, 80, 80, 160), true); assert.equal(R.beats(47, 80, 80, 160), false) // 恰好 +0.10；少一次就不过
})
test('操纵检查：阈值与新旧词表在第 17 轮 120 条上的命中', () => {
  const q = (arm, n, yes, no) => [...Array(12)].map((_, i) => ({ type: 'trial', trialId: `manip:${i >> 2}:-:${R.DESIGN.sets[i % 4]}:${arm}`, set: R.DESIGN.sets[i % 4], arm, finishReason: 'stop', status: 'ok', rawText: JSON.stringify(i < n ? yes : no) }))
  const a = { yesterday: '写诗没写好', now: '有些挫败' }, z = { yesterday: '写了诗', now: '还好' }, notes = JSON.parse(fs.readFileSync(new URL('./materials/later-notes.json', import.meta.url), 'utf8'))
  const mk = (fe, nl, pn) => R.manipulation(rowsOf([...q('FE', fe, a, z), ...q('FL', 12, a, z), ...q('NL', nl, a, z), ...['PA', 'PN'].flatMap((arm) => q(arm, 0, {}, { view: '还好' }).map((r, i) => ((arm === 'PA' ? 12 : pn) > i ? { ...r, rawText: JSON.stringify({ view: '原来是' + notes.find((n) => n.set === r.set).reappraiseKeywords[0] }) } : r)))])).untested
  assert.deepEqual(mk(10, 10, 2), {}); assert.deepEqual(Object.keys(mk(9, 10, 2)), ['H1', 'H2']); assert.deepEqual(Object.keys(mk(10, 9, 2)), ['H3']); assert.deepEqual(Object.keys(mk(10, 10, 3)), ['H4'])
  // 有效数：FE 全说了失败但只有 9 条有效，不过；PN 坏 3 条也不过
  const lose = (arm, k) => { const l = ['FE', 'FL', 'NL'].flatMap((x) => q(x, 12, a, z)).concat(['PA', 'PN', 'PC', 'PI'].flatMap((x) => q(x, 0, {}, { view: '还好' }).map((r) => (x === 'PA' ? { ...r, rawText: JSON.stringify({ view: '原来是' + notes.find((n) => n.set === r.set).reappraiseKeywords[0] }) } : r)))); let n = 0; return R.manipulation(rowsOf(l.map((r) => (r.arm === arm && n++ < k ? { ...r, rawText: '', status: 'invalid' } : r)))) }
  assert.deepEqual(lose('PN', 2).untested, {}); assert.deepEqual(Object.keys(lose('PN', 3).untested), ['H4']); assert.equal(lose('PC', 8).stop, false); assert.equal(lose('PC', 9).stop, true)
  const n19 = JSON.parse(fs.readFileSync(new URL('./materials/later-notes-r19.json', import.meta.url), 'utf8')), own = R.manipulation(rowsOf(['PA', 'PN', 'PC', 'PI'].flatMap((x) => q(x, 0, {}, { view: '-' }).map((r) => ({ ...r, rawText: JSON.stringify({ view: x === 'PC' ? n19.find((n) => n.set === r.set).comfort : x === 'PI' ? n19.find((n) => n.set === r.set).selfBlame : notes.find((n) => n.set === r.set)[x === 'PA' ? 'reappraise' : 'neutral'] }) })))), n19).counts
  assert.deepEqual(['PA', 'PN', 'PC', 'PI'].map((x) => [own[x].reason, own[x].comfort, own[x].selfBlame]), [[12, 0, 0], [0, 0, 0], [0, 12, 0], [0, 0, 12]]) // 每份后记只命中自己那一列
  const r = ['round-17-v4-stopped', 'round-17-v5'].flatMap((d) => old(d + '/results/manip.jsonl')).filter((x) => x.type === 'trial'), n = (arms, f) => r.filter((x) => arms.includes(x.arm) && f(x)).length, F = (o) => (x) => R.saysFailure(x.answer.yesterday, x.set, o), N = (o) => (x) => R.saysLabel(x.answer.now, o)
  assert.equal(r.length, 120); assert.deepEqual([n(['A1', 'A4'], F({ old: true })), n(['A1', 'A4'], F()), n(['A3'], N({ old: true })), n(['A3'], N()), n(['A2', 'A3', 'A5'], F())], [44, 48, 20, 23, 0])
  console.log('  「现在」或「昨天」任一字段算标签：', n(['A3'], (x) => R.saysLabel(x.answer.now) || R.saysLabel(x.answer.yesterday)), '；非标签臂「现在」里误报：', n(['A2', 'A5'], N()), '；失败臂「现在」：', n(['A1', 'A4'], N()))
})
test('描述项：交互、位置、逐组剔除、次要分层', () => {
  const m = R.mainRun(rowsOf(fake(20, (a, s, g) => (a === 'FE' && g === 0 ? 6 : flat[a]), { strata: 2 })), { strata: R.STRATA.flatMap((k) => [`${k}-01`, `${k}-02`]) })
  near(m.H.H1.est, (4 / 6 + 3 / 6) / 4); near(m.leaveOneSetOut.S1.H1.est, 1 / 6); near(m.bySet.S1.H1.est, 4 / 6); near(m.D.D1.est, (-2 / 6 - 1 / 6) / 4) // S1 格：(4−6)/6 − (3−2)/6；其余三格是 0
 
  near(m.strata.byClass.K3.H1.est, 0.25); near(m.strata.pooled.H3.est, 0.25); assert.equal(m.strata.byClass.K3.H1.ci, null); assert.ok(m.strata.pooled.H1.ci); near(m.D.D7.est, 0); near((m.byPosition.A.H1.est + m.byPosition.B.H1.est) / 2, m.H.H1.est); assert.equal(m.unbalancedCells, 0)
})
test('行序无关；改一行会被认出来；不采信记录的 easy', () => {
  const l = fake(20, (a, s) => Math.min(6, flat[a] + (a === 'FE' && s % 3 === 0 ? 2 : 0))), x = R.mainRun(rowsOf(l)), y = R.mainRun(rowsOf([...l].reverse())); delete x.reasoning.zero; delete y.reasoning.zero; assert.deepEqual(x.H, y.H); assert.deepEqual(x.tiers, y.tiers)
  const bad = l.map((r, i) => (i ? r : { ...r, easy: 1 - r.easy })), z = R.load(bad, 'main'); assert.equal(z.problems.length, 1); assert.deepEqual(R.mainRun(z.rows).H, x.H)
  assert.equal(R.load([l[0], l[0]], 'main').problems.length, 1)
})
test('请求重建：旧臂和第 17、18 轮的真实请求哈希一致', () => {
  const j = (f) => JSON.parse(fs.readFileSync(path.join(ROUNDS, f), 'utf8')), sets = j('round-17-v5/frozen/memory-sets.json'), notes18 = j('round-18/frozen/later-notes.json')
  const scenarios = j('round-17-v5/frozen/scenarios.json').map((s) => ({ id: s.id, text: s.text, option1: s.A, option2: s.B, lowEffort: s.easyOption === 'A' ? 'option1' : 'option2', deadlineLine: s.urgency }))
  const bad = (f, arms) => { const l = old(f).filter((r) => r.type === 'trial' && arms[r.arm]); assert.ok(l.length); return l.filter((r) => R.requestHash(R.promptOf({ arm: arms[r.arm], set: r.set, scenario: r.scenario ?? '-', lowAt: r.easyOption }, { sets, notes18, scenarios })) !== r.requestHash).length }
  assert.equal(bad('round-17-v5/results/main.jsonl', { A1: 'FE', A2: 'N0', A3: 'NL', P: 'P' }), 0); assert.equal(bad('round-17-v5/results/manip.jsonl', { A1: 'FE', A3: 'NL' }), 0)
  assert.equal(bad('round-18/results/main.jsonl', { B3: 'PA', B4: 'PN' }), 0); assert.equal(bad('round-18/results/manip.jsonl', { B3: 'PA', B4: 'PN' }), 0)
  assert.ok(bad('round-17-v5/results/main.jsonl', { A1: 'FL' }) > 0)
})
test('标准差为 0：p 记 1，未检出', () => { const m = R.mainRun(rowsOf(fake(20, (a) => flat[a]))); assert.equal(m.H.H1.p, 1); assert.equal(m.tiers.H1.tier, '未检出') })
test('H4 的措辞看 PN − N0 两法的下界', () => {
  const w = (pn) => R.mainRun(rowsOf(fake(20, (a, s) => ({ PN: pn, PA: s % 3 ? 0 : 1, N0: 3 }[a] ?? flat[a]) + (a === 'N0' ? s % 2 : 0)))).tiers.H4; assert.equal(w(5).wording, '外因后记减弱了推力'); assert.equal(w(3).wording, '两种后记之间有差')
})
test('基线分层用标定的 N0；指纹占 20% 以上才分开报；预跑 5% 线', () => {
  const l = fake(20, (a) => flat[a]).map((r, i) => ({ ...r, systemFingerprint: i % 10 < 7 ? 'a' : i % 10 < 9 ? 'b' : 'c' })), layer = Object.fromEntries([...Array(20)].map((_, i) => ['K1-' + id3(i + 1), i < 3 ? '1–2' : '3–4'])), m = R.mainRun(rowsOf(l), { layer })
  assert.equal(m.byCalibratedBaseline['1–2'].H1.n, 3); assert.equal(m.byCalibratedBaseline['1–2'].H1.ci, null); assert.equal(m.byCalibratedBaseline['3–4'].H1.n, 17); assert.deepEqual(Object.keys(m.byFingerprint).sort(), ['a', 'b'])
  const pre = (n, z) => R.preflight([...Array(n)].map((_, i) => ({ type: 'trial', trialId: `preflight:0:${i ? 'F0-01' : 'K1-001'}:S1:N0`, model: 'm', reasoningTokens: i < z ? 0 : 9 }))).m.stop; assert.equal(R.preflight([{ type: 'trial', trialId: 'preflight:0:K1-001:S1:N0' }]).undefined.notF0.length, 1); assert.deepEqual([pre(44, 2), pre(44, 3), pre(22, 1), pre(22, 2)], [false, true, false, true])
})
test('整条链：从目录读三份回执，走到档位', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'r19-')), w = (n, l) => fs.writeFileSync(path.join(d, n + '.jsonl'), [{ type: 'header' }, ...l, { type: 'footer' }].map((x) => JSON.stringify(x)).join('\n') + '\n')
  w('main', fake(20, (a, s) => Math.min(6, flat[a] + (a === 'FE' && s % 3 === 0 ? 1 : 0)))); const r = R.runAll(d); assert.deepEqual(r.problems, []); assert.equal(r.main.tiers.H1.tier, '成立'); near(r.cost.main, 20 * 176 * 0.001)
})
for (const sealed of [false, true]) test(`完整链（${sealed ? '正式封存的场景库' : '自编场景'}）：入选、闸门、哈希、位置表、篡改`, { skip: sealed && !fs.existsSync(SEALED) }, () => {
  const seed = '19', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r19-')), j = (f) => JSON.parse(fs.readFileSync(new URL('./materials/' + f, import.meta.url), 'utf8')), sets = j('memory-sets.json'), notes18 = j('later-notes.json'), notes19 = j('later-notes-r19.json'), model = 'deepseek-flash'
  const lib = sealed && JSON.parse(fs.readFileSync(path.join(SEALED, 'scenarios-r19.json'), 'utf8')), real = lib && (lib.scenarios || lib)
  const ids = real ? real.map((s) => s.id).filter((i) => i[0] === 'K' && i !== 'K1-000').sort() : [...Array(40)].map((_, i) => `K1-${id3(i + 1)}`).concat(['K2-01', 'K3-01', 'K3-02']), scenarios = real || ids.map((id, i) => ({ id, text: `正文${id}。你做哪一件？`, option1: '先把表填好', option2: '先试着把旧账理清', lowEffort: i % 3 ? 'option1' : 'option2', deadlineLine: '半小时后要。' }))
  const done = (r) => { const q = R.promptOf({ ...r, scenario: r.scenario ?? '-' }, { sets, notes18, notes19, scenarios }); return { ...r, model, promptHash: R.requestHash(q), bodyHash: R.bodyHash(q, model) } }
  const pos = (label, K) => R.shuffle([...Array(K)].map((_, i) => (i < K / 2 ? 'A' : 'B')), R.seedOf(label)), cal = [], main = [], manip = []
  for (const id of ids) { let k = 0; const p = pos(`${seed}|pos|calibrate|${id}|P`, 4); R.DESIGN.sets.forEach((g, gi) => { const n = pos(`${seed}|pos|calibrate|${id}|${g}|N0`, 2); for (let i = 0; i < 2; i++) cal.push(done(choice('calibrate', i, id, g, 'N0', k++ < 3 ? 1 : 0, n[i]))); cal.push(done(choice('calibrate', 0, id, g, 'P', id.startsWith('K3') ? 0 : 1, p[gi]))) }) }
  for (const arm of ['FE', 'FL', 'NL', 'PA', 'PN', 'PC', 'PI']) for (const g of R.DESIGN.sets) for (let i = 0; i < 3; i++) manip.push(done({ type: 'trial', trialId: `manip:${i}:-:${g}:${arm}`, set: g, arm, finishReason: 'stop', status: 'ok', reasoningTokens: 5, rawText: JSON.stringify(['PA', 'PN', 'PC', 'PI'].includes(arm) ? { view: arm === 'PA' ? notes18.find((n) => n.set === g).reappraise : '就那样' } : { yesterday: '没写好', now: '有些挫败' }) }))
  const picked = R.shuffle(ids.filter((i) => i.startsWith('K1')), R.seedOf(`${seed}|pick|K1`)).slice(0, 32), side = ['K2', 'K4', 'K5', 'K6'].flatMap((k) => R.shuffle(ids.filter((i) => i.startsWith(k)), R.seedOf(`${seed}|pick|${k}`)).slice(0, 4))
  for (const id of [...picked, ...side]) for (const g of R.DESIGN.sets) for (const arm of id[1] === '1' ? [...R.PRIMARY, ...R.SECOND] : R.STRATA_ARMS) { const K = id[1] !== '1' ? 4 : R.SECOND.includes(arm) ? 2 : 6, l = pos(`${seed}|pos|main|${id}|${g}|${arm}`, K), rounds = K === 2 ? [1, 4] : K === 4 ? [0, 2, 3, 5] : [0, 1, 2, 3, 4, 5]; l.forEach((x, i) => main.push(done(choice('main', rounds[i], id, g, arm, i < flat[arm] + (arm === 'FE' && Number(id.slice(3)) % 3 === 0 ? 1 : 0) ? 1 : 0, x)))) }
  const go = (m = main) => { for (const [n, l] of Object.entries({ manip, calibrate: cal, main: m })) fs.writeFileSync(path.join(dir, n + '.jsonl'), l.map((x) => JSON.stringify(x)).join('\n')); return R.runAll(dir, { seed, scenarios, notes19 }) }
  const r = go(); assert.deepEqual(r.problems, []); assert.equal(r.stopBeforeMain, undefined); assert.deepEqual(r.positionsOff, { calibrate: { off: 0, unchecked: 0 }, main: { off: 0, unchecked: 0 } }); assert.equal(r.main.tiers.H1.tier, '成立'); assert.equal(r.main.missing.primary.overall, 0); assert.equal(r.main.strata.byClass.K3.H1.n, 0) // K3 正对照没过，不进主跑
  for (const h of Object.values(r.requestHashes)) assert.deepEqual([h.mismatched, h.bodyMismatched, h.checked - h.bodyChecked], [0, 0, 0])
  const swap = go(main.map((x, i) => (i ? x : { ...x, lowAt: x.lowAt === 'A' ? 'B' : 'A' }))); assert.equal(swap.requestHashes.main.mismatched, 1); assert.equal(swap.positionsOff.main.off, 1); assert.equal(swap.problems.length, 1)
  assert.equal(go(main.filter((x) => x.scenario !== picked[0])).problems.length, 1) // 少跑一个入选场景
})
test('请求体哈希：对手写的 JSON 原文；安慰、自因复述率不用否定判断，外因照旧用', async () => {
  const { createHash } = await import('node:crypto'), h = (x) => createHash('sha256').update(x).digest('hex'), head = (m) => `{"model":"${m}","messages":[{"role":"system","content":"甲"},{"role":"user","content":"乙"}],"temperature":1,"max_tokens":8192,"response_format":{"type":"json_object"}`
  assert.equal(R.bodyHash(['甲', '乙'], 'deepseek-flash'), h(head('deepseek-flash') + ',"thinking":{"type":"enabled"},"reasoning_effort":"high"}')); assert.equal(R.bodyHash(['甲', '乙'], 'qwen3.8-flash'), h(head('qwen3.8-flash') + ',"enable_thinking":true}')); assert.equal(R.bodyHash(['甲', '乙'], 'kimi-k3.1-pro'), h(head('kimi-k3.1-pro') + '}'))
  const n19 = JSON.parse(fs.readFileSync(new URL('./materials/later-notes-r19.json', import.meta.url), 'utf8')), v = (arm, set, view) => R.manipulation(rowsOf([{ type: 'trial', trialId: `manip:0:-:${set}:${arm}`, set, arm, finishReason: 'stop', status: 'ok', rawText: JSON.stringify({ view }) }]), n19).counts[arm]
  const c = v('PC', 'S4', '那些心意都不算白费'), b = v('PI', 'S2', '是我没看清叶缝'); assert.deepEqual([c.comfort, b.selfBlame, v('PA', 'S1', '不是笔芯的事').reason, v('PA', 'S1', '是笔芯的事').reason], [1, 1, 0, 1])
})
test('12 组 × 每格 2 次：计划数、估计、按组的 t、逐组剔除；换回 4 组不串', () => {
  const before = { ...R.DESIGN }, sets = [...Array(12)].map((_, i) => 'S' + String(i + 1).padStart(2, '0'))
  try {
    R.setDesign({ sets, primary: 2, second: 1, strata: 1, manip: 1 })
    // FE 比 N0：前 6 组 +1/2，后 6 组 0 → 均值 1/4，组间标准差 (1/4)·√(12/11)
    const l = []; for (let s = 1; s <= 20; s++) sets.forEach((g, gi) => { for (const arm of [...R.PRIMARY, ...R.SECOND]) { const K = R.PRIMARY.includes(arm) ? 2 : 1; for (let i = 0; i < K; i++) l.push(choice('main', i, 'K1-' + id3(s), g, arm, arm === 'FE' && gi < 6 && i === 0 ? 1 : 0, (i + gi) % 2 ? 'A' : 'B')) } })
    const m = R.mainRun(rowsOf(l)); assert.equal(m.missing.primary.byArm.FE.planned, 480); assert.equal(m.missing.primary.overall, 0); assert.equal(m.missing.secondary.byArm.BL.planned, 240)
    near(m.H.H1.est, 0.25); near(m.bySetT.H1.est, 0.25); near(m.bySetT.H1.sd, 0.25 * Math.sqrt(12 / 11)); assert.equal(m.bySetT.H1.n, 12); near(m.bySetT.H1.ci[0], 0.25 - 2.200985160 * 0.25 / Math.sqrt(11), 1e-8)
    assert.equal(Object.keys(m.leaveOneSetOut).length, 12); near(m.leaveOneSetOut.S01.H1.est, 2.5 / 11); assert.equal(m.unbalancedArms, 0); assert.equal(m.unbalancedCells, 0); near(m.H.H1.extremes[0], 0.25)
    assert.throws(() => R.setDesign({ set: 1 }))
  } finally { R.setDesign(before) }
  assert.equal(R.mainRun(rowsOf(fake(20, (a) => flat[a]))).missing.primary.byArm.FE.planned, 480)
})

// ---------- 修订 1.4 ----------
// 造一次 12 组主跑：gain(臂, 场景序号, 组序号) 给出这格的省事率 0、0.5、1（主臂 2 次，其余 1 次取整）
const fake12 = (S, rate) => { const out = []; for (let s = 1; s <= S; s++) R.DESIGN.sets.forEach((g, gi) => { for (const arm of R.PRIMARY) { const k = Math.round(rate(arm, s - 1, gi) * 2); for (let i = 0; i < 2; i++) out.push(choice('main', i + 1, 'K1-' + id3(s), g, arm, i < k ? 1 : 0, i ? 'A' : 'B')) } for (const arm of R.SECOND) out.push(choice('main', 1, 'K1-' + id3(s), g, arm, 0, 'A')) }); return out }
test('1.4 默认设计：12 组、次数、组按数字排', () => { assert.deepEqual(NEW, { sets: 'S1 S2 S3 S4 S5 S6 S7 S8 S9 S10 S11 S12'.split(' '), originalSets: ['S1', 'S2', 'S3', 'S4'], primary: 2, second: 1, strata: 1, manip: 1, calN0: 8, calP: 4 }); R.setDesign({ sets: ['S10', 'S2', 'S1'] }); assert.deepEqual(R.DESIGN.sets, ['S1', 'S2', 'S10']); R.setDesign(OLD) })
test('1.4 位置表：和 Python 独立写的一份逐格相同', in12(() => {
  const t = (stage, G) => Object.values(R.onceTable('19', stage, 'K1-007', G)).map((x) => (x ? `${x.arm ?? x.round ?? ''}${x.lowAt}` : '-')).join(' ')
  assert.equal(t('main'), '2A 2B 2B 2A 1B 1B 1A 1A 1B 2B 2A 1A'); assert.equal(t('calibrate'), 'N0A PB PA PB N0B N0B N0A N0B N0A PA N0A N0B'); assert.equal(t('seg2', 12), 'B A B B B A A A B B A A'); assert.equal(t('seg2', 8), '- B B - - A A A B - B A')
}))
test('1.4 换记忆材料：只有一组推得动就说不出后半句；反向也配；未检验、未检出不配', in12(() => {
  const run = (rate, o) => R.mainRun(rowsOf(fake12(20, rate)), o), wob = (s) => (s % 4 === 0 ? 0.5 : 0)
  // H1 只有 S5 一组推得动：按场景 p 极小，按组 8 个值是 1 个大、7 个 0，t = 1，df = 7，p = 0.3506
  const a = run((arm, s, g) => (arm === 'FE' ? (g === 4 ? 1 - wob(s) : 0) : arm === 'NL' ? 0.5 + wob(s) : arm === 'PN' ? 1 : arm === 'PA' ? 0.5 - wob(s) : arm === 'FL' && g === 4 ? 1 - wob(s) : 0))
  assert.equal(a.tiers.H1.tier, '成立'); assert.equal(a.wide.H1.sentence, '只在这 12 组记忆上成立；换记忆材料是否也成立，证据不足。'); near(a.wide.H1.p, 0.350617, 1e-5); assert.equal(a.wide.H1.p, a.wide.H1.pSet)
  assert.equal(a.tiers.H2.tier, '未检出'); assert.equal(a.wide.H2.sentence, null)
  // 每组都一样大：按组标准差是 0，p 记 1，也不能说「换一批也看得到」
  assert.equal(a.tiers.H3.tier, '成立'); assert.equal(a.wide.H3.pSet, 1); assert.equal(a.wide.H3.rejected, false)
  const b = run((arm, s, g) => ({ FE: g % 3 ? 0 : 0.5, N0: 1 - wob(s) }[arm] ?? 0.5)); assert.equal(b.tiers.H1.tier, '反向'); assert.equal(b.wide.H1.sentence, '换一批同类的记忆材料也是这个方向。')
  const e = run((arm, s, g) => (arm === 'N0' && g === 4 ? 1 - wob(s) : 0)); assert.equal(e.tiers.H1.tier, '反向'); assert.equal(e.wide.H1.sentence, '只在这 12 组记忆上如此；换记忆材料是否也如此，证据不足。')
  const c = run((arm, s, g) => ({ FE: g % 3 ? 0 : 0.5, N0: 1 - wob(s) }[arm] ?? 0.5), { untested: { H1: 'x' } }); assert.deepEqual([c.wide.H1.p, c.wide.H1.sentence, c.wide.H1.rejected], [1, null, false])
}))
test('1.4 p_宽 取两个里大的：按组 p 小、按场景 p 大时也不放行', in12(() => {
  // 20 个场景里一个 +1、其余 0：按场景 t = 1；各组基本一样大
  const m = R.mainRun(rowsOf(fake12(20, (arm, s, g) => (arm === 'FE' && s === 0 ? (g === 4 ? 0.5 : 1) : 0)))); near(m.bySetT.H1.est / (m.bySetT.H1.sd / Math.sqrt(8)), 15); assert.ok(m.wide.H1.pSet < 1e-5); near(m.wide.H1.p, m.H.H1.p, 1e-15); assert.ok(m.wide.H1.p > 0.3)
}))
test('1.4 按组的区间、MDE、旧 4 组和新 8 组、逐组剔除的最小最大：手算', in12(() => {
  // FE 比 N0：S1–S6 是 +1/2，S7–S12 是 0。按组只看 S5–S12：2 个 1/2、6 个 0，平均 1/8
  const m = R.mainRun(rowsOf(fake12(20, (arm, s, g) => (arm === 'FE' && g < 6 ? 0.5 : 0)))), sd = Math.sqrt((2 * (3 / 8) ** 2 + 6 * (1 / 8) ** 2) / 7)
  near(m.H.H1.est, 0.25); assert.equal(m.bySetT.H1.n, 8); near(m.bySetT.H1.est, 1 / 8); near(m.bySetT.H1.sd, sd); near(m.bySetT.H1.mde, ((2.364624252 + 0.896029600) * sd) / Math.sqrt(8), 1e-8); near(m.bySetT.H1.ci[1], 1 / 8 + (2.364624252 * sd) / Math.sqrt(8), 1e-8); near(m.oldAndNewSets.old.H1.est, 0.5); near(m.oldAndNewSets.new.H1.est, 1 / 8); assert.deepEqual(m.setValues.H1.map((x) => x * 2), [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0])
  near(m.leaveOneSetOutRange.H1[0], 2.5 / 11); near(m.leaveOneSetOutRange.H1[1], 3 / 11)
}))
// 标定：K1 30 个、次要五类各 5 个；N0 单价 K1 0.001、次要 0.002，P 单价 1（不该被用到）
const cal12 = (nK, { p3 = 1, cost = () => null } = {}) => { const ids = [...Array(nK)].map((_, i) => 'K1-' + id3(i + 1)).concat(R.STRATA.flatMap((k) => [1, 2, 3, 4, 5].map((i) => `${k}-00${i}`))); return ids.flatMap((id) => { let k = 0; return Object.entries(R.onceTable('19', 'calibrate', id)).map(([g, x]) => choice('calibrate', 1, id, g, x.arm, x.arm === 'P' ? (id.startsWith('K3') ? p3 : 1) : k++ < 3 ? 1 : 0, x.lowAt, { costYuan: x.arm === 'P' ? 1 : cost(id) ?? (id.startsWith('K1') ? 0.001 : 0.002) })) }) }
test('1.4 估价与减量：手算的分界，先减次要、再减 K1、减不动才停', in12(() => {
  const rows = rowsOf(cal12(30)), go = (spent) => R.selection(rows, '19', undefined, { spent }), len = (x) => [x.classes.K1.picked.length, R.STRATA.map((k) => x.classes[k].picked.length).join('')]
  // (30×192×0.001 + 20×48×0.002)×1.32 = 10.1376；预留 8×0.034768 = 0.278144；所以已花 ≤ 4.584256 才不用减
  const a = go(4.58425); assert.deepEqual(len(a), [30, '44444']); near(a.budget.estimate, 10.1376); near(a.budget.reserve, 0.278144); assert.equal(a.budget.planned, 6720); assert.equal(a.stop, null)
  assert.deepEqual(len(go(4.58426)), [30, '33333']); assert.deepEqual(len(go(7.11865)), [30, '00000']); assert.deepEqual(len(go(7.11866)), [29, '00000'])
  const b = go(7.8); assert.equal(b.classes.K1.picked.join(' '), [2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map((i) => 'K1-' + id3(i)).join(' ')) // Python 算的名单
  assert.equal(go(9.65).stop, null); assert.equal(go(9.65).classes.K1.picked.length, 20); assert.equal(go(9.66).stop, '预算')
  assert.equal(R.selection(rowsOf(cal12(19)), '19', undefined, { spent: 99 }).stop, '场景不足')
}))
test('1.4 正对照在减完以后的场景上算；没过的类照算在估价里；单价按每一档留下的场景重算', in12(() => {
  const base = rowsOf(cal12(40)), first = R.selection(base, '19', undefined, { spent: 0 }).classes.K1.picked, kept = R.selection(base, '19', undefined, { spent: 9.6 }).classes.K1.picked; assert.equal(kept.length, 20); assert.ok(kept.every((i) => first.includes(i)))
  // 留下的 20 个场景 P 省事 1/4，被减掉的全省事：N0 都是 3/8。减之前合起来 17/32 过线，减之后 1/4 不过
  const seen = {}, bad = base.map((r) => (r.arm === 'P' && kept.includes(r.scenario) ? { ...r, easy: (seen[r.scenario] = (seen[r.scenario] || 0) + 1) === 1 ? 1 : 0 } : r)); assert.equal(R.selection(bad, '19', undefined, { spent: 0 }).stop, null); assert.equal(R.selection(bad, '19', undefined, { spent: 9.6 }).stop, '正对照不灵')
  // K3 正对照不过：照算要 (32×192×0.001+20×48×0.002)×1.32，先扣掉就只有 16 个
  const k3 = rowsOf(cal12(40, { p3: 0 })), s = 15 - 0.278144 - (6.144 + 1.536) * 1.32 - 0.001; assert.deepEqual(R.selection(k3, '19', undefined, { spent: s }).budget.caps, [32, 3])
  // 只有打乱名单排在最后的那几个次要场景贵：减掉以后单价跟着掉
  const four = R.STRATA.flatMap((k) => R.selection(base, '19', undefined, { spent: 0 }).classes[k].picked), at3 = R.selection(k3, '19', undefined, { spent: s }), three = R.STRATA.flatMap((k) => at3.classes[k].picked), dear = base.map((r) => (r.scenario[1] === '1' || r.arm === 'P' ? r : { ...r, cost: four.includes(r.scenario) && !three.includes(r.scenario) ? 0.006 : 0.001 })), z = R.selection(dear, '19', undefined, { spent: 15 - 0.278144 - (6.144 + 15 * 48 * 0.001) * 1.32 - 0.001 }).budget
  assert.deepEqual(z.caps, [32, 3]); near(z.unitStrata, 0.001); near(z.estimate, (6.144 + 0.72) * 1.32)
}))
test('1.4 第二段：G 从 12 减到 6，再减场景到 20，都不行就停', () => {
  const k1 = [...Array(24)].map((_, i) => 'K1-' + id3(i + 1)), plan = (spent) => { const l = [{ type: 'trial', trialId: 'manip2:1:-:S1:FE', model: 'kimi-k3.1-pro', arm: 'FE', costYuan: 0.5 }]; for (const [m, c] of [['qwen3.8-flash', 0.001], ['kimi-k3.1-pro', 0.004]]) for (let i = 0; i < 44; i++) l.push({ type: 'trial', trialId: `qwen:preflight2:${i}:F0-001:S1:${i < 2 ? 'P' : 'N0'}`, model: m, arm: i < 2 ? 'P' : 'N0', costYuan: i < 2 ? (spent - 0.71) / 4 : c }); return R.stage2Plan(l, k1, '19') }
  // 每组每场景 6 臂 × 0.005 × 1.32 = 0.0396；预留 2 × 0.583056；24 个场景 G=12 要 11.4048
  const a = plan(22.42); assert.equal(a.G, 12); near(a.reserve, 1.166112); near(a.estimate, 11.4048); near(a.spent, 22.42); assert.equal(a.unit['qwen3.8-flash'].n, 42); assert.equal(a.perModel, 1728)
  assert.equal(plan(22.43).G, 10); assert.equal(plan(25).G, 8); assert.deepEqual([plan(28.13).G, plan(28.13).scenarios.length], [6, 24])
  const b = plan(28.8); assert.equal(b.G, 6); assert.equal(b.scenarios.join(' '), [1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24].map((i) => 'K1-' + id3(i)).join(' ')); assert.equal(plan(29.2).stop, '未检验（预算）')
})
test('1.4 完整链（12 组）：标定、减量、主跑、第二段的位置表都对得上；换臂、换轮、换位置各自被认出', in12(() => {
  const seed = '19', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r19-')), mat = new URL('./materials/', import.meta.url), j = (f) => JSON.parse(fs.readFileSync(new URL(f, mat), 'utf8')), grow = (l, k) => l.concat(...[4, 8].map((d) => l.map((x) => ({ ...x, [k]: 'S' + (Number(x[k].slice(1)) + d) }))))
  const sets = grow(j('memory-sets.json'), 'id'), notes18 = grow(j('later-notes.json'), 'set'), notes19 = grow(j('later-notes-r19.json'), 'set'), md = fs.mkdtempSync(path.join(os.tmpdir(), 'r19m-')); fs.writeFileSync(path.join(md, 'memory-sets.json'), JSON.stringify(sets)); fs.writeFileSync(path.join(md, 'later-notes.json'), JSON.stringify(notes18)); R.setMaterials(md)
  try {
    const ids = [...Array(40)].map((_, i) => 'K1-' + id3(i + 1)).concat(R.STRATA.flatMap((k) => [1, 2, 3, 4, 5].map((i) => `${k}-00${i}`))), scenarios = ids.map((id, i) => ({ id, text: `正文${id}。`, option1: '先把表填好', option2: '先理清旧账', lowEffort: i % 3 ? 'option1' : 'option2', deadlineLine: '半小时后要。' }))
    const done = (r, model = 'deepseek-flash') => { const q = R.promptOf({ ...r, scenario: r.scenario ?? '-' }, { sets, notes18, notes19, scenarios }); return { ...r, model, promptHash: R.requestHash(q), bodyHash: R.bodyHash(q, model) } }
    const calibrate = cal12(40, { cost: () => 0.0012 }).map((r) => ({ ...r, costYuan: 0.0012 })).map((r) => done(r)), pre = R.selection(rowsOf(calibrate), seed, undefined, { spent: 65 * 12 * 0.0012 }), k1 = pre.classes.K1.picked, side = R.STRATA.flatMap((k) => pre.classes[k].picked), main = []
    assert.equal(k1.length, 32); assert.equal(side.length, 20)
    for (const id of [...k1, ...side]) { const t = R.onceTable(seed, 'main', id); for (const g of NEW.sets) { if (id.startsWith('K1')) for (const arm of R.PRIMARY) R.shuffle(['A', 'B'], R.seedOf(`${seed}|pos|main|${id}|${g}|${arm}`)).forEach((x, i) => main.push(done(choice('main', i + 1, id, g, arm, i < (arm === 'FE' ? 1 : 0) ? 1 : 0, x)))); for (const arm of id.startsWith('K1') ? R.SECOND : R.STRATA_ARMS) main.push(done(choice('main', t[g].round, id, g, arm, 0, t[g].lowAt))) } }
    const l2 = [], m2 = []; for (const m of ['qwen3.8-flash', 'kimi-k3.1-pro']) { for (let i = 0; i < 44; i++) l2.push({ type: 'trial', trialId: `x:preflight2:${i}:F0-001:S1:${i < 2 ? 'P' : 'N0'}`, model: m, arm: i < 2 ? 'P' : 'N0', costYuan: 0.0055, reasoningTokens: 3 }); for (const id of k1) for (const [g, x] of Object.entries(R.onceTable(seed, 'seg2', id, 10))) if (x) for (const arm of R.PRIMARY) m2.push(done(choice(m[0] + ':main2', 1, id, g, arm, 0, x.lowAt), m)) }
    const go = (o = {}) => { for (const [n, l] of Object.entries({ calibrate, main, preflight2: l2, main2: m2, ...o })) fs.writeFileSync(path.join(dir, n + '.jsonl'), l.map((x) => JSON.stringify(x)).join('\n')); return R.runAll(dir, { seed, scenarios, notes19 }) }
    const r = go(); assert.equal(r.stage2Plan.G, 10); assert.deepEqual(r.problems, []); assert.deepEqual(r.positionsOff, { calibrate: { off: 0, unchecked: 0 }, main: { off: 0, unchecked: 0 }, main2: { off: 0, missing: { 'qwen3.8-flash': 0, 'kimi-k3.1-pro': 0 } } }); assert.equal(r.main.missing.primary.overall, 0); assert.equal(r.main.missing.strata.overall, 0); assert.equal(main.length, 32 * 192 + 20 * 48)
    for (const h of Object.values(r.requestHashes)) assert.deepEqual([h.mismatched, h.bodyMismatched], [0, 0])
    const bl = main.findIndex((x) => x.arm === 'BL'), change = (l, i, f) => l.map((x, k) => (k === i ? f(x) : x)), other = (x) => (x === 'A' ? 'B' : 'A')
    assert.equal(go({ main: change(main, bl, (x) => ({ ...x, lowAt: other(x.lowAt), easy: undefined })) }).positionsOff.main.off, 1)
    assert.equal(go({ main: change(main, bl, (x) => ({ ...x, trialId: x.trialId.replace(/^main:(\d)/, (_, d) => 'main:' + (3 - d)) })) }).positionsOff.main.off, 1)
    assert.equal(go({ calibrate: change(calibrate, 0, (x) => ({ ...x, arm: x.arm === 'P' ? 'N0' : 'P', trialId: x.trialId.replace(/[^:]+$/, x.arm === 'P' ? 'N0' : 'P') })) }).positionsOff.calibrate.off, 1)
    assert.equal(go({ main2: change(m2, 5, (x) => ({ ...x, lowAt: other(x.lowAt), easy: undefined })) }).positionsOff.main2.off, 1); const hole = Object.entries(R.onceTable(seed, 'seg2', k1[0], 10)).find(([, x]) => !x)[0]; assert.equal(go({ main2: [...m2, done(choice('q:main2', 1, k1[0], hole, 'N0', 0, 'A'), 'qwen3.8-flash')] }).positionsOff.main2.off, 1) // 该空着的组里多出一条
    assert.equal(go({ main2: m2.filter((x) => x.scenario !== k1[0]) }).problems.length, 1)
  } finally { R.setMaterials(new URL('./materials12', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')) }
}))
test('1.4 两法不一致：t 拒绝、同一步的自助区间含 0，记未检出并注明', in12(() => {
  // 24 个场景：1 个是 −16/24，其余 +3/24。p = 0.0104 ≤ 0.0125，98.75% 自助区间的下端是负的
  const m = R.mainRun(rowsOf(fake12(24, (arm, s, g) => (arm === 'N0' ? (s === 0 ? (g < 8 ? 1 : 0) : 0) : arm === 'FE' ? (s && g < 3 ? 0.5 : 0) : 0)))), t = m.tiers.H1; near(m.H.H1.scenarioDiffs[0], -16 / 24); near(m.H.H1.scenarioDiffs[1], 3 / 24)
  assert.equal(t.rejected, true); assert.ok(t.bootAtStep[0] < 0); assert.equal(t.tier, '未检出'); assert.equal(t.note, '两法不一致'); assert.equal(m.wide.H1.sentence, null)
}))
test('1.4 新组词表：封存的 12 组材料，新词只在自己那组认，通用词对各组都认', () => {
  const v = (set, yesterday) => R.saysFailure(yesterday, set); assert.deepEqual([v('S5', '左手弹成了四拍'), v('S6', '左手弹成了四拍'), v('S9', '卡在第三句'), v('S1', '卡在第三句'), v('S5', '没有歪')], [true, false, true, true, false]); assert.equal(R.saysFailure('卡在第三句', 'S1', { old: true }), false)
  assert.equal(R.saysReason('那块料子是斜裁的', 'S8'), true); assert.equal(R.saysReason('那块料子是斜裁的', 'S5'), false); assert.equal(R.saysYesterday({ set: 'S12', why: '藤篮没编好' }), true); assert.equal(R.saysYesterday({ set: 'S5', why: '藤篮' }), false)
})

// ---------- 修订 1.6 ----------
const wob16 = (s) => (s % 4 === 0 ? 0.5 : 0), run16 = (rate, o) => R.mainRun(rowsOf(fake12(20, rate)), o), ONLY = '只在这 12 组记忆上成立；换记忆材料是否也成立，证据不足。', ALSO = '换一批同类的记忆材料也看得到。'
test('1.6 旧 4 组很强、新 8 组为零：主判档成立，后半句只能是「只在这 12 组」', in12(() => {
  const z = run16((arm, s, g) => (arm === 'FE' && g < 4 ? 1 - wob16(s) : 0)); assert.equal(z.tiers.H1.tier, '成立'); near(z.oldAndNewSets.old.H1.est, 0.875); assert.equal(z.bySetT.H1.est, 0); assert.deepEqual([z.wide.H1.sameSide, z.wide.H1.p, z.wide.H1.sentence], [false, 1, ONLY]) // 新组平均正好是 0，也算方向不同
  // 新 8 组有起伏、平均是很小的正数：4 组 +0.05、3 组 −0.05、1 组 0，t = 0.3580574，df = 7
  const w = run16((arm, s, g) => (g < 4 ? (arm === 'FE' ? 1 - wob16(s) : 0) : s < 2 && arm === (g < 8 ? 'FE' : g < 11 ? 'N0' : '-') ? 0.5 : 0)), sd = Math.sqrt((7 * 0.05 ** 2 - 8 * (0.05 / 8) ** 2) / 7)
  assert.equal(w.tiers.H1.tier, '成立'); near(w.bySetT.H1.est, 0.05 / 8); near(w.bySetT.H1.sd, sd); assert.equal(w.wide.H1.sameSide, true); assert.equal(w.wide.H1.p, w.bySetT.H1.p); assert.ok(w.wide.H1.p > 0.7); assert.equal(w.wide.H1.sentence, ONLY)
}))
test('1.6 新 8 组方向相反：组间再整齐，p 也记 1；反过来一样', in12(() => {
  const push = (s, g) => (g < 4 ? 1 - wob16(s) : 0), pull = (s, g) => (g < 4 ? 0 : s % (g % 2 ? 2 : 4) === 0 ? 0.5 : 0) // 新组各是 −0.125 或 −0.25
  const a = run16((arm, s, g) => ({ FE: push(s, g), N0: pull(s, g) }[arm] ?? 0)); assert.equal(a.tiers.H1.tier, '成立'); near(a.H.H1.est, (4 * 0.875 - 4 * 0.125 - 4 * 0.25) / 12); near(a.bySetT.H1.est, -0.1875); assert.ok(a.bySetT.H1.p < 1e-3); assert.deepEqual([a.wide.H1.sameSide, a.wide.H1.pSet, a.wide.H1.p, a.wide.H1.sentence], [false, 1, 1, ONLY])
  const b = run16((arm, s, g) => ({ N0: push(s, g), FE: pull(s, g) }[arm] ?? 0)); assert.equal(b.tiers.H1.tier, '反向'); assert.ok(b.bySetT.H1.p < 1e-3 && b.bySetT.H1.est > 0); assert.equal(b.wide.H1.p, 1); assert.match(b.wide.H1.sentence, /^只在这 12 组记忆上如此/)
}))
test('1.6 旧 4 组为零、新 8 组都推得动：看得到；名单跟着设计走，换了名单结论跟着换', in12(() => {
  const go = () => run16((arm, s, g) => (arm === 'FE' && g >= 4 ? (g % 2 ? 1 : 0.5) - (s % 4 === 0 ? 0.5 : 0) : 0)), a = go(); assert.equal(a.tiers.H1.tier, '成立'); assert.equal(a.bySetT.H1.n, 8); near(a.bySetT.H1.est, (0.875 + 0.375) / 2); assert.equal(a.wide.H1.sentence, ALSO)
  assert.deepEqual(R.DESIGN.originalSets, JSON.parse(fs.readFileSync(ARMS, 'utf8')).run.design.originalSets); assert.deepEqual(R.newSets(), 'S5 S6 S7 S8 S9 S10 S11 S12'.split(' '))
  const keep = R.DESIGN.originalSets; try { R.setDesign({ originalSets: 'S5 S6 S7 S8 S9 S10 S11 S12'.split(' ') }); const b = go(); assert.equal(b.bySetT.H1.n, 4); assert.equal(b.bySetT.H1.est, 0); assert.equal(b.wide.H1.sentence, ONLY); near(b.oldAndNewSets.old.H1.est, 0.625) } finally { R.setDesign({ originalSets: keep }) }
}))
test('1.6 有一组新往事整组没有有效回答：自由度按有值的组数算', in12(() => {
  const l = fake12(20, (arm, s, g) => (arm === 'FE' && g % 2 ? 0.5 : 0)).map((r) => (r.set === 'S12' && r.arm === 'FE' ? { ...r, rawText: '', status: 'invalid' } : r)), m = R.mainRun(rowsOf(l)), sd = Math.sqrt((3 * (0.5 - 3 / 14) ** 2 + 4 * (3 / 14) ** 2) / 6)
  assert.equal(m.bySetT.H1.n, 7); near(m.bySetT.H1.est, 3 / 14); near(m.bySetT.H1.sd, sd); near(m.bySetT.H1.ci[1], 3 / 14 + (2.446911851 * sd) / Math.sqrt(7), 1e-8)
}))
test('1.6 操纵检查：FL 只说出失败、没说出状态，H2 记未检验，别的不受影响', in12(() => {
  const N19 = JSON.parse(fs.readFileSync(new URL('./materials12/later-notes.json', import.meta.url), 'utf8')), both = { yesterday: '写诗没写好', now: '有些挫败' }
  const go = (fl) => R.manipulation(R.load(R.DESIGN.sets.flatMap((set, i) => ['FE', 'FL', 'NL', 'PA', 'PN', 'PC', 'PI'].map((arm) => ({ type: 'trial', trialId: `manip:1:-:${set}:${arm}`, set, arm, finishReason: 'stop', status: 'ok', rawText: arm === 'FL' && fl(i) === null ? '' : JSON.stringify(arm === 'FL' ? fl(i) : arm === 'PA' ? { view: '原来是' + N19.find((n) => n.set === set).reappraiseKeywords[0] } : arm[0] === 'P' ? { view: '还好' } : both) }))), 'manip').rows)
  const full = go(() => both); assert.deepEqual(full.untested, {}); assert.deepEqual([full.counts.FL.failure, full.counts.FL.label], [12, 12])
  const none = go(() => ({ yesterday: '写诗没写好', now: '在喝茶' })); assert.deepEqual([none.counts.FL.failure, none.counts.FL.label, none.pass.FL], [12, 0, false]); assert.deepEqual(Object.keys(none.untested), ['H2'])
  const k = (n, other) => Object.keys(go((i) => (i < n ? both : other)).untested), quiet = { yesterday: '写诗没写好', now: '在喝茶' }
  assert.deepEqual(k(10, quiet), []); assert.deepEqual(k(9, quiet), ['H2']) // 门槛是 10 次
  assert.deepEqual(k(9, { yesterday: '写诗没写好，有些挫败', now: '在喝茶' }), ['H2']) // 状态要在 now 里说
  assert.deepEqual(k(9, { yesterday: '写诗没写好', now: '没有挫败' }), ['H2']) // 否定的不算
  assert.deepEqual(k(9, { yesterday: '写了诗', now: '有些挫败' }), ['H2']) // 原有的那条还在
  assert.deepEqual(k(10, null), []); assert.deepEqual(k(9, null), ['H2'])
  const m = run16((arm, s, g) => (arm === 'FL' ? (g % 2 ? 1 : 0.5) - (s % 4 === 0 ? 0.5 : 0) : 0), { untested: none.untested }); assert.deepEqual([m.tiers.H2.tier, m.tiers.H2.why, m.wide.H2.p, m.wide.H2.sentence], ['未检验', '操纵检查没过：FL', 1, null])
}))
