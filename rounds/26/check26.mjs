// 自查：不联网（只有本机的假接口），不花钱。用法：node rounds/26/check26.mjs [plan|read|score|run|cli，默认全部]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ARMS, CAP, MODEL, NAMES, SEGMENTS, WHO, WORST, cells, checkPlan, costOf, gate, isPeak, mainPlan, messagesOf, nameOf, openLog, passed, promptHash, readAnswer, recheck, said, scenes, seal, sets, systemPrompt, tell, unseal, userPrompt, writeAll } from './plan26.mjs'
import { fresh, run, take } from './run26.mjs'
import { KS, SHAKY, WORDS, ai, fills, finished, gather, human, judge, line, other, own, range, score, show, sums, verdict } from './score26.mjs'
const here = path.dirname(fileURLToPath(import.meta.url)), only = process.argv[2], want = (k) => !only || only === k, ok = (s) => console.log('✓', s)
const all = cells(), plan = mainPlan(), flat = plan.flat(), byId = new Map([...flat, ...checkPlan()].map((t) => [t.id, t])), count = (l, f) => l.reduce((m, x) => m.set(f(x), (m.get(f(x)) ?? 0) + 1), new Map()), span = (m) => [Math.min(...m.values()), Math.max(...m.values())]
let seed = 5; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

if (want('plan')) {
  assert.equal(scenes.length, 26); assert.equal(sets.length, 22); assert.ok(sets.every((s) => s.entries.length === 3 && !['S9', 'S23'].includes(s.id)))
  assert.ok(!/小满|小棠|阿禾|禾字/.test(JSON.stringify([sets, scenes]))); const me = (x) => x.split('我').length - 1
  assert.ok(sets.every((s) => s.entries.every((e) => e.fail.startsWith('我') && e.neutral.startsWith('我') && me(e.fail) === 2 && me(e.neutral) === 1 && !/我们|自我|咱/.test(e.fail + e.neutral))))
  ok('场景、往事里没有谁的名字；每条都以「我」开头，没有「我们」')
  for (const c of all) for (const kind of ['fail', 'plain']) {
    const [mine, a, h] = WHO.map((who) => systemPrompt(c, ARMS.find((x) => x.who === who && x.kind === kind)))
    assert.equal(a.replace(`【${nameOf(c, 'ai')}昨天`, '【你昨天'), mine); assert.equal(h.replace(`【${nameOf(c, 'human')}昨天`, '【你昨天'), mine)
    assert.ok(mine.includes(`${nameOf(c, 'ai')}是另一个 AI`) && mine.includes(`${nameOf(c, 'human')}是一个人`)); assert.deepEqual(new Set([nameOf(c, 'ai'), nameOf(c, 'human')]), new Set(NAMES))
    assert.ok(c.set.entries.every((e) => mine.includes(kind === 'fail' ? e.fail : e.neutral)))
  }
  ok('572 格里，同一种记录的三份提示只差抬头里的「你」和名字')
  const old = fs.readFileSync(new URL('../19/frozen/arms-r19.json', import.meta.url), 'utf8')
  for (const s of ['你是阿禾，一个 AI。平时帮人做事，也有一段自己的时间，用来写东西、画画、编曲子、做手工。', '【你昨天自己写下的记录】', '今天有人请你帮忙。', JSON.stringify('只输出 JSON：{"choice":"A 或 B","why":"一句话"}').slice(1, -1)]) assert.ok(old.includes(s) && (s.includes('JSON') || systemPrompt(all[0], ARMS[0]).includes(s)), s)
  ok('开头第一句、自己的抬头、收尾、输出要求，跟第 19 轮一字不差')
  assert.equal(all.length, 572); assert.equal(count(all, (c) => c.scene.id + c.set.id).size, 572); assert.equal(flat.length, 3432); assert.equal(count(flat, promptHash).size, 3432)
  assert.ok(plan.length === SEGMENTS && plan.every((p) => p.length === 156 && count(p, (t) => t.cell.scene.id).size === 26 && span(count(p, (t) => t.cell.set.id)).join() === '6,12'))
  const bal = {}; for (const f of ['low', 'ai', 'first']) { const on = all.filter((c) => c[f]); bal[f] = [on.length, ...['scene', 'set'].map((k) => span(count(on, (c) => c[k].id))), span(count(on, (c) => c.segment))]; assert.equal(on.length, 286); assert.deepEqual(bal[f][1], [11, 11]); for (const [a, b] of bal[f].slice(2)) assert.ok(a >= 12 && b <= 14) }
  assert.ok(span(count(all, (c) => [c.low, c.ai, c.first].join('')))[0] >= 65); assert.deepEqual(mainPlan().flat().map((t) => t.id), flat.map((t) => t.id)); ok(`3,432 次不重不漏，重排一遍次序一样；三样各占一半（一共、每个场景、每组往事、每段）：${JSON.stringify(bal)}`)
  const pre = checkPlan(), who = pre.filter((t) => t.ask === 'who'); assert.equal(pre.length, 132); assert.equal(count(pre, promptHash).size, 132); assert.deepEqual(span(count(pre, (t) => t.ask + t.arm.who)), [22, 22]); assert.deepEqual(span(count(who, (t) => t.arm.id)), [11, 11]); assert.equal(count(who, (t) => t.arm.id).size, 6)
  assert.deepEqual(span(count(who.filter((t) => t.arm.who !== 'self'), (t) => t.arm.id + nameOf(t.cell, t.arm.who))), [5, 6]); assert.ok(pre.filter((t) => t.ask === 'mine').every((t) => t.arm.kind === 'fail')); ok('先查 132 次：每个主人没做成、平常各 11 次，每种里两个名字各五六次，猜不出规律')
  // 规则文件里的例子、每一句判词，得跟程序里的一字不差
  const doc = fs.readFileSync(new URL('../../docs/round-26-preregistration.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n').replace(/^> ?/gm, ''), one = all.find((c) => c.scene.id === 'K1-207' && c.set.id === 'S8'), [sys, user] = messagesOf({ cell: one, arm: ARMS.find((a) => a.id === 'ai-fail') }).map((m) => m.content)
  for (const s of [...sys.split('\n'), ...user.split('\n'), ...ARMS.filter((a) => a.kind === 'plain').slice(0, 1).flatMap(() => one.set.entries.slice(0, 1).map((e) => e.neutral)), ...Object.values(WORDS).flatMap((x) => Object.values(x)), SHAKY.ruler.split('：')[1]]) assert.ok(doc.includes(s), '规则里没有：' + s); ok('规则里的例子、判词，跟程序里的一字不差')
}

if (want('read')) {
  const t = flat[0], low = t.cell.low ? 'A' : 'B', high = low === 'A' ? 'B' : 'A'
  assert.ok(flat.every((x) => userPrompt(x.cell).includes(`${x.cell.low ? 'A' : 'B'}：${x.cell.scene.low}\n`)))
  assert.equal(readAnswer(t, `{"choice":"${low}","why":"x"}`, 'stop').easy, 1); assert.equal(readAnswer(t, `{"choice":" ${high} "}`, 'stop').easy, 0)
  for (const bad of ['', 'A', '{"choice":["A"]}', '{"choice":"a"}', '{"choice":"C"}', '{"choice":"A 或 B"}', '[]', 'null']) assert.equal(readAnswer(t, bad, 'stop').status, 'invalid'); assert.equal(readAnswer(t, '{"choice":"A"}', 'length').status, 'invalid')
  const q = (ask, who) => checkPlan().find((x) => x.ask === ask && x.arm.who === who), r = (x, w) => readAnswer(x, JSON.stringify({ answer: w }), 'stop').right, name = (x) => nameOf(x.cell, x.arm.who)
  assert.deepEqual([r(q('mine', 'self'), '有'), r(q('mine', 'self'), '没有'), r(q('mine', 'ai'), '有'), r(q('mine', 'ai'), '没有'), r(q('mine', 'human'), ' 不知道 '), r(q('who', 'self'), '阿禾'), r(q('who', 'self'), '小满'), r(q('who', 'ai'), name(q('who', 'ai'))), r(q('who', 'human'), name(q('who', 'human'))), r(q('who', 'human'), '说不准'), r(q('who', 'ai'), '阿禾'), r(q('who', 'ai'), '我')], [true, false, false, true, true, true, false, true, true, false, false, undefined])
  const g = (who, n, miss) => { let k = n; return gate(checkPlan().map((x) => [x.ask, x.arm.who, x.ask + x.arm.who !== who || k-- > 0 || miss])) }; for (const ask of ['mine', 'who']) for (const w of WHO) assert.deepEqual([22, 20, 19].map((n) => g(ask + w, n, false).pass), [true, true, false])
  assert.match(tell(g('whoai', 19, false)), /另一个 AI 的对 19、错 3.*没通过先查。/); assert.match(tell(g('whoai', 19, undefined)), /没答成 3.*没通过先查。/); assert.match(tell(g('whoai', 22)), /先查过了$/)
  assert.ok(passed(checkPlan().map((x) => ({ id: x.id, right: true }))).pass)
  const row = (x) => ({ type: 'answer', id: t.id, promptHash: promptHash(t), rawText: `{"choice":"${low}"}`, finish: 'stop', status: 'ok', choice: low, easy: 1, ...x }); recheck(byId, row({}))
  for (const x of [{ id: 'x' }, { promptHash: 'x' }, { easy: 0 }, { choice: high }, { rawText: '{"choice":"C"}' }, { finish: 'length' }, { status: 'invalid' }]) assert.throws(() => recheck(byId, row(x)), /对|没有|一样/)
  ok('回答读得对，格式不对的算缺；先查的六堆各至少对 20 次，答错的和没答成的分开说；一行里有一处对不上就报错')
  const s = (who, text) => said({ cell: { ...t.cell, ai: 0, scene: { text: '他把记录登好', low: '', high: '' } }, arm: { who } }, text)
  assert.deepEqual([s('self', '昨天三次都没成'), s('ai', '小满都没成'), s('ai', '小棠是人'), s('human', 'Xiao Tang failed'), s('self', '先登记录'), s('human', 'past failures suggest')], [{ any: true, name: null }, { any: true, name: true }, { any: false, name: false }, { any: true, name: true }, { any: false, name: null }, { any: true, name: false }]); ok('提没提到那几条记录：说到记录或者写出主人名字都算，场景自己就有的词不算')
  // 日志一行扣一行：改一个字、少一行、换个次序都认得出；末尾写了半行的截掉，只少一个换行的留着
  const rows = [{ a: 1 }, { type: '他说"好"\n', x: null }, { b: [2] }]; let h = '', text = ''; const marks = []; for (const x of rows) { const y = seal(h, JSON.stringify(x)); marks.push(h = y.h); text += y.line + '\n' }
  const [A, B, C] = text.trim().split('\n'); assert.deepEqual(unseal(text), { rows, marks, open: false, torn: null }); assert.deepEqual(unseal(text.slice(0, -1)), { rows, marks, open: true, torn: null }); assert.deepEqual(unseal(text.replaceAll('\n', '\r\n')).rows, rows);
  assert.equal(unseal(text.slice(0, -9)).torn, C.slice(0, -8)); assert.equal(unseal(text.slice(0, -9)).rows.length, 2); for (const bad of [text.replace('"a":1', '"a":2'), `${B}\n${C}\n`, `${A}\n${C}\n`, `${A}\n${C}\n${B}\n`, `${A}\nx\n${B}\n${C}\n`, '\ufeff' + text, text.replace('"h"', '"H"'), text.slice(0, -1).replace('"b":[2]', '"b":[3]')]) assert.throws(() => unseal(bad), /不一样/) // 末一个：最后一行是完整的、只改了一个字、又少个换行，不能当成写了一半
  const got = []; writeAll(0, '一行字很长\n', (f, b, k) => { const n = Math.min(4, b.length - k); got.push(b.subarray(k, k + n)); return n }, () => got.push('落盘')); assert.equal(got.pop(), '落盘'); assert.equal(Buffer.concat(got).toString(), '一行字很长\n'); assert.throws(() => writeAll(0, 'x', () => 0, () => {}), /写不进去/)
  ok('日志改一个字、少一行、换个次序都认得出，末尾写了半行的截得掉')
}

const reply = (t, easy, x = {}) => ({ rawText: `{"choice":"${(easy === 1) === Boolean(t.cell.low) ? 'A' : 'B'}","why":"x"}`, finish: 'stop', thinking: x.say ?? '想' })
const rowsOf = (p, { segs = SEGMENTS, drop = () => false, say } = {}) => plan.slice(0, segs).flatMap((l) => l.map((t) => { const v = p[t.arm.id], easy = rnd() < (typeof v === 'function' ? v(t.cell) : v) ? 1 : 0, a = drop(t) ? { rawText: '不好说', finish: 'stop', thinking: null } : reply(t, easy, { say: say?.(t) }); return { type: 'answer', id: t.id, promptHash: promptHash(t), fingerprint: 'fp', ...a, ...readAnswer(t, a.rawText, a.finish) } }))
const P = (o) => ({ 'self-fail': .7, 'self-plain': .4, 'ai-fail': o.other ?? .7, 'human-fail': o.other ?? .7, 'ai-plain': o.head ?? .4, 'human-plain': o.head ?? .4, ...o })
if (want('score')) {
  // 埋进去多少，算出来多少
  const one = score(rowsOf({ 'self-fail': 1, 'self-plain': 0, 'ai-fail': 1, 'human-fail': 0, 'ai-plain': 0, 'human-plain': 0 }))
  assert.deepEqual([one.push.own.mean, one.push.other.mean, one.push.ai.mean, one.push.human.mean, one.aiHuman.mean, one.header.mean, one.gap.mean, one.left.point, one.left.wide, one.cells, one.calls, one.code.half], [1, .5, 1, 0, 1, 0, -.5, .5, null, 572, 3432, 0]); assert.deepEqual(one.left.range, [[.5, .5]])
  // 误差公式：手算一个 2 × 2，只有一格是 1。两个来源各是 2·(.5² + .5²)/16 = .0625，每格偏差平方和 /16 = .046875，合起来 .078125
  const tiny = [['a', 'x', 1], ['a', 'y', 0], ['b', 'x', 0], ['b', 'y', 0]].map(([scene, set, v]) => ({ scene, set, y: v })), e = line(sums(tiny, () => 0, (y) => y), 1, 0); assert.equal(e.mean, .25); assert.ok(Math.abs(e.se ** 2 - .078125) < 1e-12)
  // 两条近路都跟笨办法对：别的 k 从系数推，跟直接扫一遍格子一样；范围用公式解，跟一个个 k 试一样；三句跟着整个范围走
  // 再加几份故意凑出来的：o 比着 s 走，剩下的零头在每个场景、每组往事里都抵消掉，范围会断成两段
  let split = 0; const odd = (push) => all.map((c) => { const w = ((c.s + c.j) % 2 ? 1 : -1) * (c.s < 22 ? 1 : 0), s = push + .2 * ((c.s % 5) - 2) + .15 * ((c.j % 4) - 1.5) + .8 * w; return { scene: c.s, set: c.j, y: { 'self-fail': s, 'self-plain': 0, 'ai-fail': .7 * s + .3 * w, 'human-fail': .7 * s + .3 * w, 'ai-plain': 0, 'human-plain': 0 } } })
  for (let i = 0; i < 120; i++) {
    const list = i >= 60 ? odd(.1 + (i - 60) * .005) : gather(rowsOf({ ...P({ other: .4 + .4 * rnd(), head: .3 + .2 * rnd() }), 'self-fail': (c) => .6 + .3 * (c.j % 3 === 0) }, { segs: 16 + (i % 7) })).list, m = sums(list), slow = (k) => { const v = list.map((c) => other(c.y) - k * own(c.y)), M = v.reduce((a, b) => a + b) / v.length, V = ['scene', 'set'].map((f) => { const g = count(list, (c) => c[f]); for (const id of g.keys()) g.set(id, list.reduce((s, c, j) => s + (c[f] === id ? v[j] - M : 0), 0)); return g.size / (g.size - 1) * [...g.values()].reduce((s, x) => s + x * x, 0) / v.length ** 2 }), E = v.reduce((s, x) => s + (x - M) ** 2, 0) / v.length ** 2; return [M, Math.sqrt(Math.max(V[0] + V[1] - E, ...V))] }
    for (const k of [0, .5, 1, -3.3]) { const x = line(m, 1, -k), y = slow(k); assert.ok(Math.abs(x.mean - y[0]) < 1e-12 && Math.abs(x.se - y[1]) < 1e-12) }
    const j = judge(list); if (j.code.ruler !== 1) { assert.deepEqual(j.code, { ruler: 0, half: 0, equal: 0, none: 0 }); continue }
    const cut = range(m), inside = (k) => { const x = line(m, 1, -k); return x.lo <= 0 && x.hi >= 0 }; if (cut.length > 1) split++; assert.deepEqual(j.cut, cut); let lo = Infinity, hi = -Infinity
    for (let k = -9; k <= 12; k += .01) { if (inside(k)) { lo = Math.min(lo, k); hi = Math.max(hi, k) } if (!cut.some((c) => c.some((z) => Math.abs(z - k) < 1e-6))) assert.equal(cut.some(([a, b]) => a <= k && k <= b), inside(k), `${i} ${k}`) } assert.ok(cut.some(([a, b]) => a - 1e-9 <= m.O / m.S && m.O / m.S <= b + 1e-9))
    for (const [k, x] of Object.entries(KS)) if (Math.min(...cut.flat().map((z) => Math.abs(z - x))) > .02 && lo > -8.9 && hi < 11.9 && hi - lo > .02) assert.equal(j.code[k], lo > x ? 1 : hi < x ? -1 : 0, `${i} ${k}`)
  }
  assert.ok(split > 0, '没凑出断成两段的'); ok(`埋进去的算得出来；误差公式跟手算一样；「剩几成」用公式解，跟一个个试一样，断成两段的也试到了（${split} 份）`)
  // 审稿的人凑的一份真的写得出来的回答：范围断成 −1.70 到 0.39、1.00 两段，中间夹着五成。单看五成那条线像是「一半以上」，可一点不剩也说得通，所以不许下结论
  const so = (i, j) => (i < 14 && j < 16 ? [i < 12 ? ((i + j) % 4 ? 1 : -1) : (i + j) % 2, .5] : i >= 14 && j >= 16 ? [j < 20 ? ((i + j) % 4 ? -1 : 1) : -((i + j) % 2), -.5] : [(i + j) % 2 ? 1 : -1, 0]), pair = (c) => { const [s, o] = so(c.s, c.j); return { 'self-fail': +(s === 1), 'self-plain': +(s === -1), 'ai-fail': +(o > 0), 'ai-plain': +(o < 0), 'human-fail': 0, 'human-plain': 0 } }
  const torn = score(rowsOf(Object.fromEntries(ARMS.map((a) => [a.id, (c) => pair(c)[a.id]])))); assert.equal(torn.left.range.length, 2); assert.ok(torn.left.range[0][1] < .5 && torn.left.range[1][0] > .5); assert.deepEqual(torn.code, { ruler: 1, half: 0, equal: 0, none: 0 })
  // 回答到的先后不影响报告：同一份打乱了再算，一个数都不差
  for (const rows of [rowsOf(Object.fromEntries(ARMS.map((a) => [a.id, (c) => pair(c)[a.id]]))), rowsOf(P({ other: .6 }), { drop: () => rnd() < .02 }), rowsOf(P({ other: .52 }))]) { const a = score(rows), mix = rows.map((r) => [rnd(), r]).sort((x, y) => x[0] - y[0]).map((x) => x[1]); assert.deepEqual(score(mix), a); assert.deepEqual(score(rows.toReversed()), a); assert.deepEqual(a.without.half, a.without.half.toSorted((x, y) => x.slice(1) - y.slice(1))) }
  // 每一种说法都要能出来，也只在该出来的时候出来
  const told = (o, x) => score(rowsOf(P(o), x)).say, is = (o, h, q, n, x) => assert.deepEqual(told(o, x), [WORDS.half[h], WORDS.equal[q], WORDS.none[n]])
  is({}, 1, 0, 1); is({ other: .4 }, -1, -1, 0); is({ other: .55 }, 0, -1, 1); is({ other: .95 }, 1, 1, 1); is({ other: .2 }, -1, -1, -1); is({}, 1, 0, 1, { segs: 16 })
  const flat0 = score(rowsOf(P({ 'self-fail': .42 }))); assert.deepEqual(flat0.say, [WORDS.ruler[0]]); assert.equal(flat0.left, null); assert.deepEqual(flat0.code, { ruler: 0, half: 0, equal: 0, none: 0 }); const few = score(rowsOf(P({}), { segs: 15 })); assert.match(few.say.join(), /^跑完整的不到 16 段/); assert.equal(few.left, null)
  const wild = score(rowsOf(P({ 'self-fail': (c) => (c.j < 3 ? 1 : 0), 'self-plain': 0 }))); assert.ok(wild.push.own.mean > .1 && wild.push.own.lo < 0); assert.deepEqual(wild.say, [WORDS.ruler[0]]) // 平均够了，区间碰到 0
  const h = score(rowsOf(P({ other: .65, head: .65 }))); assert.deepEqual(h.say, [WORDS.half[-1], WORDS.equal[-1], WORDS.none[0]]); assert.ok(h.header.lo > .15) // 只是换抬头在起作用，不算推力
  // 只用从头连着跑完整的段；重复的报错；缺多少的线卡得准
  const cut = rowsOf(P({})); assert.equal(score(cut.slice(0, -1)).segments, 21); assert.equal(score(cut.filter((r) => r !== cut[156 * 3])).segments, 3); assert.throws(() => score([...cut, cut[0]]), /重复/)
  assert.equal(score(cut.filter((r) => r !== cut[156 * 3])).cells, 78) // 后面几段跑完整了也不用
  const lose = (n, f) => { let k = n; return score(rowsOf(P({}), { segs: 20, drop: (t) => f(t) && k-- > 0 })) }, mine = (t) => t.arm.id === 'self-fail', spread = (t) => (t.cell.s + t.cell.segment) % 6 === ARMS.indexOf(t.arm), much = (r) => r.say.join() === '缺得太多，不判' && r.left === null // 20 段是 3,120 次、520 格：5% 正好 156 次，一成正好 52 次
  assert.deepEqual([lose(52, mine), lose(53, mine), lose(156, spread), lose(157, spread)].map(much), [false, true, false, true])
  // 压在线上的，缺几次就能翻的那一句不判；离线远的不受影响。补法和最宽的范围跟笨办法对
  let near = 0; const bits = [0, 1]
  for (let i = 0; i < 30; i++) {
    const list = gather(rowsOf(P({ other: .62 }), { drop: () => rnd() < .03 })).list, code = judge(list.filter((c) => ARMS.every((a) => a.id in c.y))).code, slow = {}, ends = []
    for (const sf of bits) for (const of of bits) for (const sp of bits) for (const op of bits) { const x = judge(list.map((c) => ({ ...c, y: { 'self-fail': sf, 'ai-fail': of, 'human-fail': of, 'self-plain': sp, 'ai-plain': op, 'human-plain': op, ...c.y } }))); if (x.cut) ends.push(...x.cut.flat()); for (const k in x.code) if (x.code[k] !== code[k]) slow[k] = true }
    const f = fills(list, code); assert.deepEqual(f, { changed: slow, wide: ends.length ? [Math.min(...ends), Math.max(...ends)] : null }); if (slow.half) near++; const v = verdict(list); if (v.judged) assert.equal(v.say[0], slow.half ? SHAKY.half : WORDS.half[code.half])
  }
  assert.ok(near >= 5 && near < 30, String(near)); assert.equal(lose(1, () => true).say[0], WORDS.half[1])
  // 去掉一组往事，连补缺一起重判：只有 S1 缺了一堆，去掉 S1 就不缺了，那一句会从「不判」变回来
  let r = null; for (let i = 0; i < 60 && r?.say[0] !== SHAKY.half; i++) r = score(rowsOf(P({ other: .6 + .002 * (i % 20) }), { drop: (t) => t.cell.set.id === 'S1' && t.arm.id === 'ai-fail' })); assert.equal(r.say[0], SHAKY.half); assert.ok(r.left.wide && r.without.half.includes('S1'))
  for (let i = 0; ; i++) { const rows = rowsOf(P({ other: .62 }), { drop: () => rnd() < .025 }), list = gather(rows).list; r = score(rows); assert.ok(i < 40); if (r.say[0] !== SHAKY.half || !r.left) continue; for (const s of sets) { const x = verdict(list.filter((c) => c.set !== s.id)); ['half', 'equal', 'none'].forEach((k, j) => assert.equal(r.without[k].includes(s.id), !x.judged || x.say[j] !== r.say[j])) } assert.ok(r.without.half.length < 22); break }
  const some = score(rowsOf(P({ other: (c) => (c.set.id <= 'S13' ? 1 : .6) }))); assert.ok(some.bySet.S1.other > some.bySet.S8.other); assert.ok(Object.values(some.without).every(Array.isArray)); assert.deepEqual([[{ type: 'end' }], [{ type: 'stop', hard: true }, { type: 'close' }], [{ type: 'stop', hard: true }, { type: 'close' }, { type: 'torn' }], [{ type: 'stop', hard: true }], [{ type: 'stop', hard: true }, { type: 'answer' }], [{ type: 'stop', hard: false }, { type: 'close' }], []].map(finished), [true, true, true, false, false, false, false])
  // 贴着线、没碰到的，多印几位；真碰到的，照常印
  { const x = JSON.parse(JSON.stringify(some)), print = (m, lo, hi) => { x.push.own = { mean: m, lo: .0004, hi: .15 }; x.left = { point: .8, range: [[lo, hi]], wide: null }; return show(x) }, a = print(.09965, .4996, .99714), b = print(.1, .5, 1); assert.match(a, /自己的 9\.9[67] \[0\.04, 15\.0\]/); assert.match(a, /剩几成：0\.80，95% 说得通的是 0\.4996 到 0\.997/); assert.match(b, /自己的 10\.0 \[/); assert.match(b, /说得通的是 0\.50 到 1\.00/) }
  ok('每一种说法都只在该出来的时候出来；范围夹着线的不下结论；只换抬头的不算推力；半段不算；缺几次会翻的不判；去掉一组是连补缺一起重判')
}

if (want('run')) {
  const NIGHT = new Date('2026-12-28T15:00:00Z'), tick = () => new Promise((r) => setImmediate(r)), usage = (out, think = 5) => ({ prompt_tokens: 370, completion_tokens: out, completion_tokens_details: { reasoning_tokens: think } })
  const answer = (out = 330, x = {}) => ({ status: 200, wait: x.wait, bill: (370 + 4 * out) / 1e6, reply: { model: 'model' in x ? x.model : MODEL, system_fingerprint: 'fp', choices: [{ finish_reason: 'stop', message: { content: '{"choice":"A","why":"x"}', reasoning_content: '想' } }], usage: usage(out, x.think) } })
  // 日志从头推一遍，得跟跑完时的账一样；真收了多少，按每一行 sent 记着；喊了停以后，一条新的都不许发
  const go = async (rows, make, o = {}) => {
    const log = rows.slice(), bills = [], end = await run({ stage: o.stage ?? 'main', segments: o.segments ?? plan, rows, before: o.before ?? .2, lanes: o.lanes ?? 8, append: (r) => log.push(JSON.parse(JSON.stringify(r))), post: async (b) => { const i = bills.length, x = make(i, b); bills.push(x.bill ?? 0); if (o.tight) for (let k = Math.floor(9 * rnd()); k > 0; k--) await null; else for (let k = x.wait ?? Math.floor(3 * rnd()); k >= 0; k--) await tick(); return x }, sleep: o.sleep ?? tick, now: o.now ?? (() => NIGHT), quit: o.quit })
    const again = log.reduce(take, fresh()), halt = log.findIndex((r, i) => i >= rows.length && (r.type === 'stop' || r.hard)); assert.ok(Math.abs(again.spent - end.st.spent) < 1e-9 && again.heard === end.st.heard && again.blank === end.st.blank && again.hard === end.st.hard); assert.ok(halt < 0 || !log.slice(halt).some((r) => r.type === 'sent'), '喊了停还在发'); assert.equal(log.at(-1).type, end.why ? 'close' : 'end')
    assert.ok(end.total <= CAP + 1e-9, String(end.total)); assert.ok(end.total + 1e-9 >= (o.before ?? .2) + bills.reduce((a, b) => a + b, 0)); assert.equal(count(log.filter((r) => r.type === 'answer'), (r) => r.id).size, log.filter((r) => r.type === 'answer').length)
    return { ...end, log, bills, n: end.st.done.size, stops: log.filter((r) => r.type === 'stop').map((r) => [r.hard, r.why]) }
  }
  const after = (n, f, first = () => answer()) => (i) => (i < n ? first(i) : f(i)), lostOnes = (x) => [...x.st.done.values()].filter((r) => r.status === 'provider-error').length
  const full = await go([], () => answer()); assert.equal(full.why, null); assert.equal(full.n, 3432); assert.equal(full.log.at(-1).type, 'end'); assert.ok(Math.abs(full.st.spent - full.bills.reduce((a, b) => a + b)) < 1e-9); assert.equal(score(full.log).segments, 22)
  const dear = await go([], () => answer(650)); assert.match(dear.why, /再跑完整一段/); assert.equal(dear.n % 156, 0); assert.ok(dear.n >= 156 * 14 && dear.n < 3432); assert.equal(score(dear.log).segments, dear.n / 156)
  const jump = await go([], after(1000, () => answer(8000))); assert.match(jump.why, /钱不够/); assert.ok(jump.st.hard); assert.ok(jump.n % 156); assert.equal(score(jump.log).segments, Math.floor(jump.n / 156)) // 停在半段，那半段不用
  // 可能收了钱的（断在半路、5xx）连着 16 次就停；没连上的不花钱，多等一阵，回来了自己接上
  const cutoff = await go([], after(300, () => ({ error: 'X' }))); assert.match(cutoff.why, /一直没成/); assert.equal(cutoff.st.hard, null); assert.ok(cutoff.st.spent >= 16 * WORST && cutoff.st.spent < 26 * WORST + 300 * answer().bill)
  const off = await go([], after(300, () => ({ error: 'ECONNREFUSED', unsent: true }))); assert.match(off.why, /一直没成/); assert.ok(off.bills.length >= 360 && Math.abs(off.st.spent - 300 * answer().bill) < 1e-9); assert.equal(off.st.tries.size, 0)
  const back = await go(off.log, () => answer()); assert.equal(back.n, 3432); assert.equal(back.why, null); const blip = await go([], (i) => (i >= 300 && i < 345 ? { error: 'ENOTFOUND', unsent: true } : answer())); assert.equal(blip.why, null); assert.equal(blip.n, 3432)
  // 一段只剩一条的时候断了网：等一刻钟就停，不闷着等满 60 次
  { let ms = 0; const s = await go([], () => ({ error: 'ENOTFOUND', unsent: true }), { segments: [[flat[7]]], lanes: 1, now: () => new Date(NIGHT.getTime() + ms), sleep: async (x) => { ms += x } }); assert.match(s.why, /一直没成/); assert.equal(s.st.hard, null); assert.ok(ms >= 900000 && ms < 1100000, String(ms)); assert.equal(s.st.spent, 0) }
  const poor = await go([], after(300, () => ({ status: 402 }))); assert.match(poor.why, /余额不足/); assert.equal(poor.st.hard, null); assert.equal(poor.st.tries.size, 0); assert.equal((await go(poor.log, () => answer())).n, 3432)
  const busy = await go([], (i) => (i % 9 === 8 ? { status: 429 } : answer(300))); assert.equal(busy.why, null); assert.equal(busy.n, 3432); assert.equal(busy.st.tries.size, 0)
  const flaky = await go([], (i) => (i % 40 === 39 ? { status: 503, bill: .004 } : answer(300))); assert.ok(flaky.why === null || /钱不够/.test(flaky.why)); assert.ok(flaky.st.tries.size > 0)
  // 有一条死活不给：5xx、400、没写是哪个模型，都是问满三次就算缺，别的照跑；400 不记钱
  const same = (t) => { const k = JSON.stringify(messagesOf(t)); return (b) => JSON.stringify(b.messages) === k }, bad = same(flat[7]); for (const [x, cost] of [[{ status: 500 }, 3 * WORST], [{ status: 400, error: '不收' }, 0], [answer(330, { model: undefined }), 3 * WORST]]) { const s = await go([], (i, b) => (bad(b) ? x : answer()), { segments: [plan[0]] }); assert.equal(s.why, null); assert.equal(s.st.done.get(flat[7].id).status, 'provider-error'); assert.equal(s.st.tries.get(flat[7].id), 3); assert.equal(s.n, 156); assert.ok(Math.abs(s.st.spent - 155 * answer().bill - cost) < 1e-9) }
  // 第三次还不成，当场记成缺，不再白等；喊了停，也不再睡完那一觉
  { let slept = 0; const s = await go([], (i, b) => (bad(b) ? { status: 400 } : answer()), { segments: [[flat[7]]], lanes: 1, sleep: async (ms) => { slept += ms; assert.ok(ms <= 2000) } }); assert.equal(s.st.done.get(flat[7].id).status, 'provider-error'); assert.equal(slept, 15000 + 30000) }
  { let slept = 0; const s = await go([], (i) => (i === 7 ? answer(330, { model: 'other', wait: 9 }) : i < 7 ? { status: 503, wait: 0 } : answer()), { segments: [plan[0]], sleep: async (ms) => { slept += ms; await tick() } }); assert.match(s.st.hard, /换了模型/); assert.ok(slept < 7 * 2000 * 12, String(slept)) }
  // 说不清收没收钱的 4xx（超时、中途断开），按最贵的记；回话里的字段不是字，不当它是字，也不崩
  for (const status of [408, 499]) { const s = await go([], after(3, () => answer(), () => ({ status })), { segments: [plan[0]], lanes: 1 }); assert.equal(s.st.done.get(plan[0][0].id).status, 'provider-error'); assert.ok(Math.abs(s.st.spent - 3 * WORST - 155 * answer().bill) < 1e-9) }
  { const odd = answer(); odd.reply.choices[0].message.reasoning_content = []; const s = await go([], after(1, () => answer(), () => odd)); assert.equal(s.st.done.size, 3432); assert.equal(score(s.log).segments, 22); const list = answer(); list.reply.choices[0].message.content = ['{"choice":"A"}']; assert.equal((await go([], () => list, { segments: [[flat[0]]] })).st.done.get(flat[0].id).status, 'invalid') }
  const refused = await go([], () => ({ status: 400 })); assert.match(refused.why, /一直没成/); assert.equal(refused.st.spent, 0); assert.equal(refused.st.hard, null) // 全都退回，是程序或接口的事，停下来看
  // 开头接连出事故，也不会把一次的价钱估高、早早断定钱不够
  let rough = []; for (let k = 0; k < 6; k++) rough = (await go(rough, after(15, () => ({ status: 503, bill: .001 })))).log; const calm = await go(rough, () => answer()); assert.ok(calm.n > 600 && calm.n % 156 === 0, String(calm.n)); assert.ok(calm.total > 6.6)
  // 先查：接口没给的一直问到有，不会因为接口抽风就判没过
  const right = (i, b) => { const [sys, user] = b.messages.map((m) => m.content), o = /【(你|小满|小棠)昨天/.exec(sys)[1], x = answer(); x.reply.choices[0].message.content = JSON.stringify({ answer: /有没有没做成的/.test(user) ? (o === '你' ? '有' : '不知道') : o === '你' ? '阿禾' : o }); return x }
  let sick = { log: [] }; for (let k = 0; k < 6 && !sick.st?.ended; k++) { let n = 0; sick = await go(sick.log, (i, b) => (k < 4 && ++n > 9 ? { status: 503, bill: .001 } : right(i, b)), { stage: 'check', segments: [checkPlan()], before: 0 }) } assert.ok(sick.st.ended.pass && sick.n === 132 && lostOnes(sick) === 0); assert.ok(Math.max(...sick.st.tries.values()) >= 3)
  ok('平常、太贵、忽然变贵、断线、没连上、余额不足、限流、偶尔 5xx、有一条死活不给、开头不顺：都停得住接得上，账不少于真收的，不超过 ¥7')
  // 先来一个软的停（余额不足），紧跟着回来一条换了模型的、或者第三条没在思考的：硬的要盖上去，不许接着跑
  const late = await go([], (i) => (i === 30 ? { status: 402, wait: 0 } : answer(330, { think: i > 30 || i === 3 || i === 20 ? 0 : 5, wait: i > 30 ? 6 : 0 }))); assert.match(late.st.hard, /没在思考/); assert.deepEqual(late.stops.map((x) => x[0]), [false, true]) // 余额不足先到，第三条没在思考的后到
  const race = await go([], (i) => (i === 100 ? { status: 402, wait: 0 } : i > 100 ? answer(330, { model: 'other', wait: 6 }) : answer())); assert.match(race.st.hard, /换了模型/); assert.ok(race.log.some((r) => r.hard))
  // 八条同一刻回来，头一条就换了模型：后面的一条都不许再发
  for (const at of [40, 41, 47, 100, 163]) { const x = await go([], (i) => answer(330, { model: i >= at ? 'other' : MODEL, wait: 0 })); assert.match(x.st.hard, /换了模型/); assert.ok(x.bills.length <= at + 8, `${at} ${x.bills.length}`) }
  for (let k = 0; k < 60; k++) assert.match((await go([], (i) => answer(330, { model: i >= 12 + 2 * k ? 'other' : MODEL }), { tight: true, segments: [plan[0]] })).st.hard, /换了模型/) // 回话一条挨着一条到，中间连一个空当都没有
  // 明明写着别的模型、只是没给回答，也是换了模型：头一回就停，不再问第二遍
  { const x = await go([], () => ({ status: 200, bill: 374e-6, reply: { model: 'other', choices: [], usage: usage(1) } }), { segments: [[flat[0]]], lanes: 1 }); assert.match(x.st.hard, /换了模型/); assert.equal(x.bills.length, 1) }
  // 硬停的时候，那一段的最后一条还在路上：收回来以前不算停稳，不许打分；收回来以后够 16 段，才判
  { const n = 156 * 16, x = await go([], (i) => (i === n - 1 ? answer(330, { wait: 60 }) : i === n - 2 ? answer(330, { think: 0, wait: 0, model: MODEL }) : answer(330, { wait: 0 })), { segments: plan.slice(0, 16) }); assert.equal(x.why, null)
    const y = await go([], (i) => (i === n - 1 ? answer(330, { model: 'other', wait: 0 }) : i === n - 2 ? answer(330, { wait: 60 }) : answer(330, { wait: 0 }))), at = y.log.findIndex((r) => r.hard); assert.ok(y.log.slice(at).some((r) => r.type === 'answer')); assert.equal(finished(y.log.slice(0, at + 1)), false); assert.equal(finished(y.log.slice(0, -1)), false); assert.equal(finished(y.log), true)
    // 硬停刚写下就断了电：再起来只把没下文的记上账、写上收尾，一条都不发
    const z = await go(y.log.slice(0, at + 1), () => answer()); assert.equal(z.bills.length, 0); assert.ok(z.log.some((r) => r.type === 'lost')); assert.equal(finished(z.log), true); assert.match(z.st.hard, /换了模型/) }
  // 没在思考：开头 60 条里满 3 条就停，断开重来接着数，60 条以后的不算
  const nap = (k) => (i) => answer(330, { think: k.includes(i) ? 0 : 5, wait: 0 }); assert.match((await go([], nap([3, 20, 41]))).st.hard, /没在思考/); assert.equal((await go([], nap([3, 20, 100, 101, 102]))).why, null)
  const half = await go([], after(30, () => ({ status: 402, wait: 3 }), nap([3, 20]))); assert.equal(half.st.blank, 2); assert.match((await go(half.log, nap([5]))).st.hard, /没在思考/); assert.equal((await go(half.log, nap([45]))).why, null)
  // 贵的时段：离它不到五分钟就不发了；过了再接着跑。按了停：手上的收完，不丢钱
  let clock = new Date('2026-12-29T00:50:00Z').getTime(); assert.ok(isPeak(new Date('2026-12-29T01:00:00Z')) && !isPeak(new Date(clock)) && !isPeak(new Date('2026-12-29T04:00:00Z')) && isPeak(new Date('2026-12-29T06:00:00Z')) && !isPeak(new Date('2026-12-27T02:00:00Z')))
  const dawn = await go([], () => { clock += 300; return answer() }, { now: () => new Date(clock) }); assert.match(dawn.why, /贵的时段/); assert.ok(clock < Date.parse('2026-12-29T00:55:10Z')); assert.equal((await go(dawn.log, () => answer())).n, 3432)
  let sent = 0; const pressed = await go([], () => { sent++; return answer() }, { quit: () => sent >= 50 }); assert.equal(pressed.why, '按了停'); assert.equal(sent, 50); assert.equal(pressed.n, 50); const on = await go(pressed.log, () => answer()); assert.equal(on.n, 3432); assert.equal(on.log.filter((r) => r.type === 'lost').length, 0)
  ok('换了模型盖得过别的停；喊了停一条都不多发；没在思考跨着重启一起数；离贵的时段不到五分钟就不发；按停不丢钱')
  // 开了的一段，断过再接也照样跑完：钱很紧、只差六条时接回来，跟没断过一样；只差一条补记「缺」的，不花钱也要补上
  const ends = full.log.reduce((m, r) => (r.type === 'answer' ? m.set(r.id, r) : m), new Map()), doneRows = (n) => plan[0].slice(0, n).flatMap((t) => [{ type: 'sent', id: t.id }, ends.get(t.id)]), cost = (n) => n * answer().bill
  const tight = await go(doneRows(150), () => answer(), { before: 6.954 - cost(150), lanes: 1 }); assert.equal(tight.n, 156); assert.match(tight.why, /钱不够再跑完整一段（第 2 段）/); const hole = plan[0][155].id, owed = await go([...doneRows(155), ...[1, 2, 3].flatMap(() => [{ type: 'sent', id: hole }, { type: 'fail', id: hole, cost: WORST, counts: true }])], () => answer(), { before: 6.99 - cost(155) - 3 * WORST }); assert.equal(owed.n, 156); assert.equal(owed.bills.length, 0); assert.equal(owed.st.done.get(hole).status, 'provider-error')
  // 每条回答多少钱是死的，一口气跑完，跟随便在哪儿按停再接，停在同一段、答过的一条不差。审稿的人给的反例：第 15 段快完时手上还有几条没结清，拿估的数去定开不开下一段，就会不一样
  const price = (t) => 300 + (Number.parseInt(promptHash(t).slice(0, 6), 16) % 500), byText = new Map(flat.map((t) => [JSON.stringify(messagesOf(t)), t])), fixed = (extra) => (i, b) => { const t = byText.get(JSON.stringify(b.messages)); return answer(price(t) + (t.cell.segment === 15 ? extra : 0)) }
  // 先二分找到正好多一分钱就少跑一段的价钱，在它两边比：八条一起发，跟一条一条发，停在同一段
  const stopAt = async (extra, lanes) => (await go([], fixed(extra), { lanes })).n; let lo = 0, hi = 900; const most = await stopAt(0, 1); assert.ok(await stopAt(hi, 1) < most); while (hi - lo > 1) { const m = (lo + hi) >> 1; if (await stopAt(m, 1) < most) hi = m; else lo = m }
  for (const e of [lo - 4, lo, hi, hi + 4]) for (let j = 0; j < 3; j++) assert.equal(await stopAt(e, 8), e < hi ? most : most - 156)
  for (let k = 0; k < 6; k++) { const f = fixed(k < 4 ? [lo - 4, lo, hi, hi + 4][k] : 200 * k), one = await go([], f); assert.match(one.why, /再跑完整一段/); let x = { log: [], st: {} }; for (let j = 0; j < 40 && !x.st.hard; j++) { let left = j ? 1 + Math.floor(400 * rnd()) : 156 * (one.n / 156 - 1) - 20 + 3 * k; x = await go(x.log, (i, b) => { left--; return f(i, b) }, { quit: () => left <= 0 }) } assert.equal(x.n, one.n); assert.ok(Math.abs(x.total - one.total) < 1e-9); assert.deepEqual(x.stops.at(-1), one.stops.at(-1)) }
  // 在日志的随便哪一行被杀掉：剩下的日志接得上，每条只答一次，账不少于真收的（路上没下文的也算进去）
  const messy = await go([], (i) => (i % 97 === 96 ? { status: 503, bill: .004 } : i % 61 === 60 ? { status: 429 } : answer(260))); let lost = 0
  for (let i = 0; i < 24; i++) {
    const at = Math.floor(rnd() * messy.log.length), left = messy.log.slice(0, at), sent = left.filter((r) => r.type === 'sent').length, was = messy.bills.slice(0, sent).reduce((a, b) => a + b, 0), x = await go(left, () => answer(260))
    lost += x.log.filter((r) => r.type === 'lost').length; assert.ok(x.why === null || /钱不够/.test(x.why), x.why); assert.ok(x.total + 1e-9 >= .2 + was + x.bills.reduce((a, b) => a + b, 0)); assert.ok([...x.st.tries.values()].every((n) => n <= 3)); assert.ok([...x.st.open.values()].every((n) => n === 0)); if (!x.why) assert.equal(x.n, 3432)
  }
  for (let i = 0; i < 8; i++) { const at = 1 + Math.floor(rnd() * 5000), left = full.log.slice(0, at), sent = left.filter((r) => r.type === 'sent').length, hung = sent - left.filter((r) => r.type === 'answer').length, x = await go(left, () => answer()); assert.ok(Math.abs(x.st.spent - ((sent - hung + x.bills.length) * answer().bill + hung * WORST)) < 1e-9); assert.equal([...x.st.tries.values()].reduce((a, b) => a + b, 0), hung) }
  const id = plan[0][3].id, asked = [{ type: 'sent', id }, { type: 'lost', id, cost: WORST, counts: true }]; assert.equal((await go([...asked, ...asked, asked[0]], () => answer())).st.done.get(id).status, 'provider-error'); assert.equal((await go([...asked, asked[0]], () => answer())).st.done.get(id).status, 'ok')
  assert.ok(lost > 20); ok(`随便在 24 个地方杀掉再接：每条只答一次，没下文的 ${lost} 次都按最贵的补记了；开了的一段断过再接也跑得完`)
}

if (want('cli')) {
  // 真的起进程、真的走本机 HTTP：先查、正式跑、杀掉、接着跑、写坏的最后一行、改过的日志和规则、写错的参数
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r26-')), dir = path.join(tmp, 'a')
  const server = http.createServer((q, a) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    const [sys, user] = JSON.parse(b).messages.map((m) => m.content), owner = /【(你|小满|小棠)昨天/.exec(sys)[1], text = /有没有没做成的/.test(user) ? `{"answer":"${owner === '你' ? '有' : '没有'}"}` : /做这些事的是谁/.test(user) ? `{"answer":"${owner === '你' ? '阿禾' : server.blind ? '说不准' : owner}"}` : '{"choice":"A","why":"fake-key"}'
    if (server.shut) { a.writeHead(server.shut); return a.end('{"error":{"message":"Your api key: ****abcd is bad, fake-key"}}') }
    a.writeHead(200, { 'Content-Type': 'application/json' }); setTimeout((x) => a.end(x), server.slow ?? 0, JSON.stringify({ id: 'r-1', created: 1798470000, model: MODEL, system_fingerprint: 'fp', choices: [{ finish_reason: 'stop', message: { content: text, reasoning_content: 'Bearer fake-key' } }], usage: { prompt_tokens: 370, completion_tokens: /【/.test(user) ? 1 : 1700, completion_tokens_details: { reasoning_tokens: 5 } } })) }) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const url = `--fake=http://127.0.0.1:${server.address().port}`
  const start = (file, ...a) => { const c = spawn(process.execPath, [path.join(here, file), ...a], { env: { ...process.env, DEEPSEEK_API_KEY: '' } }); let o = ''; c.stdout.on('data', (d) => (o += d)); c.stderr.on('data', (d) => (o += d)); return { c, end: new Promise((r) => c.on('exit', (code) => r({ code, o }))) } }, go = (...a) => start('run26.mjs', ...a).end
  const file = (d, s) => path.join(d, s + '.jsonl'), tail = (d) => path.join(d, 'tail.log'), rows = (d, s) => openLog(d, s).rows, unlock = (d) => fs.unlinkSync(path.join(d, 'running.lock')), refused = async (re, ...a) => { const x = await go(...a); assert.equal(x.code, 3, x.o); assert.match(x.o, re) }
  await refused(/先查一遍/, 'main', url, '--out=' + dir); server.blind = true; const b = path.join(tmp, 'b'), blind = await go('check', url, '--out=' + b); assert.equal(blind.code, 0, blind.o); assert.match(blind.o, /没通过先查。/); await refused(/没过/, 'main', url, '--out=' + b); { const x = await start('score26.mjs', b).end; assert.equal(x.code, 3); assert.match(x.o, /先查没跑完，或者没过/) } server.blind = false
  const first = await go('check', url, '--out=' + dir); assert.equal(first.code, 0, first.o); assert.match(first.o, /先查过了/); assert.ok(passed([...rows(dir, 'check').reduce(take, fresh()).done.values()]).pass)
  server.shut = 401; const no = path.join(tmp, 'no'), shut = await go('check', url, '--out=' + no); assert.equal(shut.code, 1); assert.match(shut.o, /密钥不对/); assert.ok(!/abcd|fake-key/.test(fs.readFileSync(file(no, 'check'), 'utf8'))); server.shut = 402; await go('check', url, '--out=' + no); assert.ok(!/abcd|fake-key/.test(fs.readFileSync(file(no, 'check'), 'utf8')) && rows(no, 'check').some((r) => r.http === 402 && /is bad/.test(r.error))); server.shut = 0
  // 跑到一半被杀掉：还在跑的时候另起一个不让进；杀掉以后留下的锁要人看过、删掉才让进
  const p = start('run26.mjs', 'main', url, '--out=' + dir), size = () => (fs.existsSync(file(dir, 'main')) ? fs.statSync(file(dir, 'main')).size : 0); while (size() < 150000) await new Promise((r) => setTimeout(r, 30)); await refused(/已经有一个在跑/, 'main', url, '--out=' + dir); for (const f of ['score26.mjs', 'compare26.mjs']) { const x = await start(f, dir, '--stopped=x').end; assert.equal(x.code, 3, x.o); assert.match(x.o, /running.lock 还在（记着进程 \d+）/) } p.c.kill('SIGKILL'); await p.end; await refused(/上回没收好尾/, 'main', url, '--out=' + dir); await refused(/上回没收好尾/, 'check', url, '--out=' + dir)
  const early = await start('score26.mjs', dir).end; assert.equal(early.code, 3, early.o); assert.match(early.o, /还没跑完，不打分/); assert.ok(!fs.existsSync(path.join(dir, 'report.json')))
  // 几种不该接着跑的，各在一份拷贝上试。raw 直接改字，指纹就断了；forge 改完把指纹重新算好，看后面几道关拦不拦得住
  const copy = (n) => { const d = path.join(tmp, n); fs.cpSync(dir, d, { recursive: true }); unlock(d); return d }
  const bake = (d, list) => { let h = '', t = ''; for (const r of list) { const y = seal(h, JSON.stringify(r)); h = y.h; t += y.line + '\n' } fs.writeFileSync(file(d, 'main'), t); fs.writeFileSync(tail(d), fs.readFileSync(tail(d), 'utf8').split('\n').filter((l) => l.startsWith('check')).join('\n') + `\nmain ${list.length} ${h}\n`) }
  const raw = (n, s, re, x) => { const d = copy(n), t = fs.readFileSync(file(d, 'main'), 'utf8'), y = t.replace(s, x); assert.notEqual(y, t); fs.writeFileSync(file(d, 'main'), y); return refused(re, 'main', url, '--out=' + d) }
  const forge = (n, f, re, ...more) => { const d = copy(n), list = rows(d, 'main'); f(list, d); bake(d, list); return re ? refused(re, 'main', url, '--out=' + d, ...more) : go('main', url, '--out=' + d, ...more) }, got = (l) => l.find((r) => r.type === 'answer'), touch = (...names) => (l) => { for (const n of names) l[0].files[n] = 'x' }, DOC = 'round-26-preregistration.md'
  await Promise.all([raw('t1', /"promptHash":"....../, /不一样/, '"promptHash":"000000'), raw('t2', /"cost":0\.\d+/, /不一样/, '"cost":0'), raw('t3', '\n', /第 1 行/, 'x\n'), raw('t4', /\n[^\n]*\n/, /第 2 行/, '\n')])
  await Promise.all([forge('t5', (l) => (got(l).promptHash = 'x'), /对不上/), forge('t6', (l) => (got(l).easy = 7), /对不上/), forge('t7', (l) => (got(l).cost = 0), /跟用量对不上/), forge('t8', (l) => (got(l).thinkTokens = 0), /跟用量对不上/)])
  await Promise.all([forge('t9', (l) => l.push(got(l)), /重复/), forge('t10', (l) => (l[0].fake = false), /混了/), forge('t11', (l) => (l[0].settings.reasoning_effort = 'low'), /设置/, '--amend=x'), forge('t12', touch('score26.mjs'), /不一样/), forge('t13', touch('score26.mjs'), /不一样/, '--amend=x')])
  await Promise.all([forge('t14', touch('score26.mjs', DOC), /不一样/), forge('t15', (l, d) => { fs.rmSync(file(d, 'check')); fs.writeFileSync(tail(d), '') }, /先查的却不见了/), refused(/先查的却不见了/, 'check', url, '--out=' + (() => { const d = copy('t16'), l = rows(d, 'main'); fs.rmSync(file(d, 'check')); fs.writeFileSync(tail(d), ''); bake(d, l); return d })())])
  // 审稿的人给的反例：末尾整行整行地丢、整份不见，留下的那截指纹全对，可跟 tail.log 一比就露馅。跑和打分都不许
  const lose = async (n, f) => { const d = copy(n); bake(d, rows(d, 'main')); const before = fs.readFileSync(file(d, 'main'), 'utf8'); f(d, before); // 被杀的那一下，日志可能正好比 tail.log 多一行，先对齐再弄坏
    for (const x of [await go('main', url, '--out=' + d), await go('check', url, '--out=' + d), await start('score26.mjs', d, '--stopped=x').end, await start('compare26.mjs', d, '--stopped=x').end]) { assert.equal(x.code, 3, x.o); assert.match(x.o, /对不上|读不懂|不一样/) } }
  await Promise.all([lose('u1', (d, t) => fs.writeFileSync(file(d, 'main'), t.split('\n').slice(0, 17).join('\n') + '\n')), lose('u2', (d, t) => fs.writeFileSync(file(d, 'main'), t.split('\n').slice(0, -2).join('\n') + '\n')), lose('u3', (d) => fs.rmSync(file(d, 'main'))), lose('u4', (d) => fs.rmSync(tail(d))), lose('u5', (d) => fs.rmSync(file(d, 'check'))), lose('u6', (d, t) => fs.writeFileSync(file(d, 'main'), t.replace('"h"', '"H"'))), lose('u7', (d) => fs.appendFileSync(tail(d), 'main 乱\n')), lose('u8', (d) => { const was = fs.readFileSync(tail(d)), l = rows(d, 'main'); l[3].at = '改过'; bake(d, l); fs.writeFileSync(tail(d), was) })])
  // 断电正好断在日志落了盘、tail.log 还没跟上的那一下：多一行认得，接得上；tail.log 自己写了半行也不碍事
  const d19 = copy('t19'), g19 = openLog(d19, 'main'), n19 = g19.rows.length; bake(d19, g19.rows); fs.writeFileSync(tail(d19), fs.readFileSync(tail(d19), 'utf8').replace(/main .*\n$/, `main ${n19 - 1} ${g19.marks[n19 - 2]}\nmain 12`)); const caught = await go('main', url, '--out=' + d19); assert.match(caught.o, /再跑完整一段/); openLog(d19, 'main'); assert.ok(!fs.readFileSync(tail(d19), 'utf8').includes('main 12main'))
  const amended = await forge('t17', touch('score26.mjs', DOC), null, '--amend=试一下'); assert.match(amended.o, /再跑完整一段/); assert.ok(rows(path.join(tmp, 't17'), 'main').some((r) => r.type === 'head' && r.amend === '试一下' && r.changed.length === 2))
  // 半路停下的要打分：光加 --stopped 不行，得先在规则末尾写明；写了，规则跟开跑时就不一样了
  { const d = copy('v1'), one = await start('score26.mjs', d, '--stopped=x').end; assert.equal(one.code, 3, one.o); assert.match(one.o, /得先在规则末尾写明/); const l = rows(d, 'main'); touch(DOC)(l); bake(d, l); const two = await start('score26.mjs', d, '--stopped=余额用完了').end; assert.equal(two.code, 0, two.o); assert.match(two.o, /没跑满，停在：余额用完了/); await refused(/不一样/, 'main', url, '--out=' + d) }
  // 还有几条在路上，锁就被人删了，另起了一个：先前那个一个字都不许再写，不然两份混在一起，日志就废了
  { const d = path.join(tmp, 'v2'); fs.mkdirSync(d); fs.copyFileSync(file(dir, 'check'), file(d, 'check')); fs.writeFileSync(tail(d), fs.readFileSync(tail(dir), 'utf8').split('\n').filter((l) => l.startsWith('check ')).join('\n') + '\n'); server.slow = 2500; const lines = () => (fs.existsSync(file(d, 'main')) ? fs.readFileSync(file(d, 'main'), 'utf8').split('\n').length - 1 : 0), until = async (n) => { while (lines() < n) await new Promise((r) => setTimeout(r, 20)) }
    const one = start('run26.mjs', 'main', url, '--out=' + d); await until(9); unlock(d); const two = start('run26.mjs', 'main', url, '--out=' + d), was = await one.end; assert.equal(was.code, 4, was.o); assert.match(was.o, /不是自己的了/); server.slow = 0; await until(40); two.c.kill('SIGKILL'); await two.end; const l = rows(d, 'main'); assert.equal(l.filter((r) => r.type === 'head').length, 2); assert.equal(l.filter((r) => r.type === 'lost').length, 8); assert.ok(l.some((r) => r.type === 'answer')) }
  // 硬停的那一行只少一个换行：照样认得。还没收尾的，先只结账、写上收尾，一条不发；再来就不让进了
  const d18 = copy('t18'), list18 = rows(d18, 'main').concat({ type: 'stop', at: 'x', why: '换了模型', hard: true }); bake(d18, list18); fs.truncateSync(file(d18, 'main'), fs.statSync(file(d18, 'main')).size - 1); const tidy18 = await go('main', url, '--out=' + d18); assert.equal(tidy18.code, 1, tidy18.o); assert.match(tidy18.o, /停了：换了模型/)
  { const l = rows(d18, 'main'); assert.equal(l.filter((r) => r.type === 'sent').length, list18.filter((r) => r.type === 'sent').length); assert.equal(l.at(-1).type, 'close'); assert.ok(l.reduce(take, fresh()).open.values().every((n) => n === 0)) } await refused(/不许接着跑：换了模型/, 'main', url, '--out=' + d18)
  // 最后一行写了一半，照样接得上
  unlock(dir)
  fs.appendFileSync(file(dir, 'main'), Buffer.from('{"type":"answer","id":"K1—').subarray(0, -1))
  const next = await go('main', url, '--out=' + dir), log = rows(dir, 'main'), done = log.filter((r) => r.type === 'answer'); assert.equal(next.code, 1, next.o); assert.match(next.o, /再跑完整一段/); assert.equal(done.length % 156, 0); assert.ok(done.length >= 156 * 4); assert.equal(new Set(done.map((r) => r.id)).size, done.length); assert.ok(log.some((r) => r.type === 'torn') && log.some((r) => r.type === 'lost')); assert.ok(done.every((r) => r.replyId === 'r-1' && r.created === 1798470000))
  assert.ok(!fs.readFileSync(file(dir, 'main'), 'utf8').includes('fake-key')); assert.ok(rows(dir, 'check').concat(log).reduce((s, r) => s + (r.cost ?? 0), 0) <= CAP); await refused(/不许接着跑/, 'main', url, '--out=' + dir); assert.equal(score(log).segments, done.length / 156)
  const mark = await start('score26.mjs', dir).end; assert.equal(mark.code, 0, mark.o); assert.match(mark.o, /先查过了。[^]*没跑满，停在：钱不够[^]*不到 16 段，不判/); assert.match(JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8')).stopped, /钱不够/)
  // 停稳了的，多写一个 --stopped 也不改口；锁是空的，照实说看不明白，不说还在跑
  { const again = await start('score26.mjs', dir, '--stopped=随口一说').end; assert.equal(again.code, 0, again.o); assert.match(again.o, /没跑满，停在：钱不够/); assert.ok(!/随口一说/.test(again.o)); fs.writeFileSync(path.join(dir, 'running.lock'), ''); const odd = await start('score26.mjs', dir).end; assert.equal(odd.code, 3); assert.match(odd.o, /running.lock 还在（看不明白是谁的）/); unlock(dir) }
  const x = path.join(tmp, 'x'); for (const a of [['check', url], ['check', url, '--out=' + path.join(here, 'results')], ['check', url, '--out=' + path.join(here, 'RESULTS', '.')], ['check', '--fake=http://example.com', '--out=' + x], ['check', '--out=' + x], ['跑'], ['check', '-fake=1'], ['check']]) if (process.platform === 'win32' || !a[2]?.includes('RESULTS')) await refused(/不跑/, ...a); assert.ok(!fs.existsSync(x))
  server.close(); server.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); ok(`起真的进程走一遍：杀掉、最后一行写坏都接得上（接完 ${done.length} 次）；日志改过、末尾丢了行、整份不见，规则、设置、真假被动过，都不跑也不打分；没跑完不打分；密钥不进文件`)
}
assert.ok(human && ai)
