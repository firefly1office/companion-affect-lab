// 比两份打分：score26.mjs 和另一个人照规则写的 score26b.py。报告里的每一项都比，数差到 1e-9、说法有一个字不一样、哪边多一项少一项，都算对不上。
// 用法：node rounds/26/compare26.mjs                  造 63 份假数据比（各种推力、缺的、写坏的回答、没跑完的，末三份专门凑）
//       node rounds/26/compare26.mjs <结果文件夹>      比真的那份 main.jsonl。没跑完不比，除非也加 --stopped
//       node rounds/26/compare26.mjs --make=文件夹     只造几份假数据，给写第二份的人试跑
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { SEGMENTS, mainPlan, promptHash, readAnswer } from './plan26.mjs'
import { score, settled } from './score26.mjs'
const here = path.dirname(fileURLToPath(import.meta.url)), PY = (process.env.PYTHON ?? (process.platform === 'win32' ? 'py -X utf8' : 'python3')).split(' ')
const second = (file, out) => new Promise((ok, bad) => execFile(PY[0], [...PY.slice(1), path.join(here, 'score26b.py'), file, out], (e, so, se) => (e ? bad(Error(se || e.message)) : ok(JSON.parse(fs.readFileSync(out, 'utf8'))))))
export function differ(a, b, at = '') {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 ? [] : [`${at}: ${a} 对 ${b}`]
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return Object.is(a, b) ? [] : [`${at}: ${JSON.stringify(a)} 对 ${JSON.stringify(b)}`]
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => (k in a && k in b ? differ(a[k], b[k], at + '/' + k) : [`${at}/${k}: 只有${k in a ? '第一份' : '第二份'}有`]))
}
const tidy = (r) => { for (const l of Object.values(r.without)) l.sort((x, y) => x.slice(1) - y.slice(1)); return r } // 去掉哪几组会变：规则没定先后，按组号排好再比
const plan = mainPlan(), BAD = ['', '我选 A', '{"choice":"a"}', '{"choice":["A"]}', '{"choice":"A 或 B"}', '[{"choice":"A"}]', 'null', '{"why":"x"}', '{"choice":"A"} 就这样']
const SAID = ['', '昨天三次都没成', 'The record shows failures', '小满没做成', '小棠没做成', 'Xiao Tang failed again', 'xiaoman 也没成', '先登记录再说', 'A 稳当', '他吸取教训了', 'past failures suggest A', 'recording it, then notes', null]
// 61 到 63 是专门凑的：范围断成两段、夹着五成（审稿的人给的反例）；只有一组往事缺了一整堆；自己的推力平均够了、区间碰到 0
const so = (i, j) => (i < 14 && j < 16 ? [i < 12 ? ((i + j) % 4 ? 1 : -1) : (i + j) % 2, .5] : i >= 14 && j >= 16 ? [j < 20 ? ((i + j) % 4 ? -1 : 1) : -((i + j) % 2), -.5] : [(i + j) % 2 ? 1 : -1, 0])
const MADE = {
  61: ({ cell, arm }) => { const [s, o] = so(cell.s, cell.j); return { 'self-fail': +(s === 1), 'self-plain': +(s === -1), 'ai-fail': +(o > 0), 'ai-plain': +(o < 0), 'human-fail': 0, 'human-plain': 0 }[arm.id] },
  62: ({ cell, arm }, u) => (cell.set.id === 'S1' && arm.id === 'ai-fail' ? null : +(u() < (arm.kind === 'plain' ? .4 : arm.who === 'self' ? .7 : .6))),
  63: ({ cell, arm }) => +(arm.id === 'self-fail' && cell.j < 3)
}
export function fake(seed) {
  let s = seed * 7919; const u = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }, pick = (l) => l[Math.floor(u() * l.length)]
  const base = .2 + .4 * u(), push = seed % 9 === 0 ? .02 : .1 + .3 * u(), left = { ai: [1, .8, .5, .2, 0, 1.6][seed % 6], human: [1, .8, .5, .2, 0, 1.6][(seed + (seed % 4 === 0 ? 2 : 0)) % 6] }, head = seed % 5 === 0 ? .25 * (u() - .5) : 0, lose = [0, 0, .001, .004, .02, .045, .09][seed % 7], segs = seed > 60 ? SEGMENTS : seed % 11 === 0 ? 15 : seed % 8 === 0 ? 16 + (seed % 5) : SEGMENTS, up = new Map(), wide = seed % 3 === 0 ? 1 : .3, bend = (k) => { if (!up.has(k)) up.set(k, wide * (u() - .5)); return up.get(k) }
  const rows = plan.slice(0, segs).flatMap((list) => list.flatMap((t) => {
    const { cell, arm } = t, mine = arm.who === 'self', p = base + bend(cell.scene.id) + (mine ? 0 : head) + (arm.kind === 'fail' ? (mine ? 1 : left[arm.who]) * (push + bend(cell.set.id)) : 0), low = (u() < p) === Boolean(cell.low) ? 'A' : 'B'
    const made = MADE[seed]?.(t, u); if (made !== undefined) { const rawText = made === null ? '' : `{"choice":"${(made === 1) === Boolean(cell.low) ? 'A' : 'B'}"}`; return [{ type: 'answer', id: t.id, segment: cell.segment, scene: cell.scene.id, low: cell.low ? 'A' : 'B', set: cell.set.id, arm: arm.id, ai: cell.ai, first: cell.first, promptHash: promptHash(t), rawText, thinking: null, finish: 'stop', fingerprint: 'fp-1', ...readAnswer(t, rawText, 'stop') }] }
    const row = { type: 'answer', id: t.id, segment: cell.segment, scene: cell.scene.id, low: cell.low ? 'A' : 'B', set: cell.set.id, arm: arm.id, ai: cell.ai, first: cell.first, promptHash: promptHash(t), at: '2026-12-28T15:00:00.000Z' }, gone = u() < lose
    if (gone && u() < .3) return [{ type: 'sent', id: t.id }, { type: 'fail', id: t.id, http: 503, cost: .034268, counts: true }, { ...row, status: 'provider-error' }]
    const cut = gone && u() < .3, rawText = gone && !cut ? pick(BAD) : pick([`{"choice":"${low}","why":"先做这件"}`, `{"choice": " ${low} "}`, `\n{"why":"稳","choice":"${low}"}\n`]), finish = cut ? 'length' : 'stop'
    return [{ type: 'sent', id: t.id }, { ...row, cost: .0017, rawText, thinking: pick(SAID), finish, usage: null, thinkTokens: 5, fingerprint: pick(['fp-1', 'fp-1', 'fp-1', 'fp-2', null]), ...readAnswer(t, rawText, finish) }]
  }))
  // 有的停在半段，有的中间缺一条，后面的段就都不能用
  if (seed <= 60 && seed % 6 === 5) rows.splice(-3); if (seed <= 60 && seed % 13 === 0) rows.splice(rows.findIndex((r) => r.type === 'answer' && r.segment === 19) , 1)
  return [{ type: 'head', stage: 'main', fake: true }, ...rows, ...(seed % 6 === 5 ? [{ type: 'stop', why: '余额不足', hard: false }] : [{ type: 'end' }])]
}
const text = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2], make = /^--make=(.+)$/.exec(arg ?? '')?.[1]
  if (make) { fs.mkdirSync(make, { recursive: true }); for (const k of [1, 5, 8, 11, 13, 18, 61, 62, 63]) fs.writeFileSync(path.join(make, `样例-${k}.jsonl`), text(fake(k))); console.log('写好 9 份'); process.exit(0) }
  let real = null; if (arg) try { real = settled(path.resolve(arg), process.argv.some((a) => a.startsWith('--stopped='))).rows } catch (e) { console.error('不比：' + e.message); process.exit(3) }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r26c-')), seeds = arg ? [null] : Array.from({ length: 63 }, (_, i) => i + 1), heard = new Map(), had = { 判了: 0, 断成两段: 0, 去掉一组会变: 0 }; let bad = 0
  await Promise.all(Array.from({ length: 4 }, async (_, w) => {
    while (seeds.length) {
      const k = seeds.shift(), file = path.join(tmp, (k ?? 'real') + '.jsonl'); fs.writeFileSync(file, text(real ?? fake(k))) // 真的那份也另写一份核过的：两份打分读的是同样的行
      const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), a = tidy(JSON.parse(JSON.stringify(score(rows)))), b = tidy(await second(file, path.join(tmp, `out-${w}.json`))), d = differ(a, b)
      for (const x of a.say) heard.set(x, (heard.get(x) ?? 0) + 1); if (a.left) { had.判了++; if (a.left.range.length > 1) had.断成两段++; if (Object.values(a.without).some((l) => l.length)) had.去掉一组会变++ }
      if (d.length) { bad++; console.log(`第 ${k ?? '真'} 份对不上 ${d.length} 处：\n  ` + d.slice(0, 6).join('\n  ')) }
      fs.unlinkSync(file)
    }
  }))
  fs.rmSync(tmp, { recursive: true, force: true }); console.log(bad ? `${bad} 份对不上` : '全对上', JSON.stringify(had), '｜出现过的说法：', [...heard].map(([k, n]) => `${k}×${n}`).join('；')); process.exitCode = bad ? 1 : 0
}
