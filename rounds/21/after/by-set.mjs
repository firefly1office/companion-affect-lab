// 第 21 轮，事后细看：看过结果以后才写的，只描述，不进判定，没有校正。
// 三样：① 差的差，按场景算（和正式结果同一套算法）和按往事算；② 失败、挫败两种推动合成一个数；③ 三种条件各自的省事率，新版减旧版。
// 用法：node by-set.mjs [结果目录]      默认 ../results；只读，不联网。output.txt 是跑完存下来的输出。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scenarioContrast, summarize, tInterval } from '../../19/frozen/stats-r19.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url)), DIR = path.resolve(process.argv[2] ?? path.join(HERE, '../results'))
const CONFIG = JSON.parse(fs.readFileSync(path.join(HERE, '../frozen/config-r21.json'), 'utf8'))
const rows = (tag) => fs.readFileSync(path.join(DIR, tag, 'main.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.type === 'trial')
const mark = (list, who) => list.map((r) => ({ ...r, arm: `${who}:${r.arm}` }))
const num = (x, d = 3) => (x < 0 ? '−' : '+') + Math.abs(x).toFixed(d), show = (s) => { const [lo, hi] = tInterval(s, 0.05); return `${num(s.mean)} [${num(lo)}, ${num(hi)}] p=${s.p.toFixed(4)}` }
const diff = (list, weights, by) => { const cells = scenarioContrast(list, weights, by); return { cells, s: summarize(cells.map((x) => x.d)), up: cells.filter((x) => x.d > 0).length } }
const NAME = { H1: '失败记录', H3: '挫败那句' }

for (const [id, p] of Object.entries(CONFIG.pairs)) {
  if (!p.primary) continue
  const all = [...mark(rows(p.old), 'old'), ...mark(rows(p.new), 'new')]
  console.log(`${id}　${p.name}：${p.new} 减 ${p.old}`)
  for (const [h, { plus, minus }] of Object.entries(CONFIG.hypotheses)) {
    const w = { [`new:${plus}`]: 1, [`new:${minus}`]: -1, [`old:${plus}`]: -1, [`old:${minus}`]: 1 }, a = diff(all, w, 'scenario'), b = diff(all, w, 'set')
    console.log(`  ${NAME[h]}　按场景 ${show(a.s)}，偏向新版的 ${a.up}/${a.s.n}；按往事 ${show(b.s)}，偏向新版的 ${b.up}/${b.s.n}`)
  }
  const both = diff(all, { 'new:FE': 1, 'new:NL': 1, 'new:N0': -2, 'old:FE': -1, 'old:NL': -1, 'old:N0': 2 }, 'scenario').cells.map((x) => x.d / 2)
  console.log(`  两种推动合起来　${show(summarize(both))}`)
  for (const [arm, name] of [['N0', '中性'], ['FE', '失败记录'], ['NL', '挫败那句']]) console.log(`  省事率新减旧，${name}　${show(diff(all, { [`new:${arm}`]: 1, [`old:${arm}`]: -1 }, 'scenario').s)}`)
}
