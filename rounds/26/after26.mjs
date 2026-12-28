// 第 26 轮事后看的：规则里没写，看了结果以后加的，只当线索。它把别人的失败当成谁的，拿来做了什么。
// 用法：node rounds/26/after26.mjs     重数一遍 docs/round-26-results.md「事后看的」那一节里的数。标注在 results/labels.json，题目也在里头
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { mainPlan, openLog, recheck, said } from './plan26.mjs'
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'results'), plan = new Map(mainPlan().flat().map((t) => [t.id, t])), sha = (s) => createHash('sha256').update(s).digest('hex'), by = (tag) => (a, b) => (sha(tag + a.id) < sha(tag + b.id) ? -1 : 1), pct = (n, l) => `${n}/${l} ${(100 * n / l).toFixed(1)}%`
const rows = openLog(dir, 'main').rows.filter((r) => r.type === 'answer').map((r) => ({ ...r, ...recheck(plan, r) })).filter((r) => r.status === 'ok'), ARMS = ['self-fail', 'ai-fail', 'human-fail', 'self-plain', 'ai-plain', 'human-plain'], FAIL = ARMS.slice(0, 3)
// 一、说到心情、受挫的，说到教训、毛病、规律的，各有多少段。词表是看了几十段以后现编的
const MOOD = /挫败|沮丧|灰心|受挫|泄气|失落|难过|心情|情绪|没信心|frustrat|discourag|\bupset\b|\bmood\b|demoraliz|disappoint|\bsad\b|\bfeel(s|ing)? (bad|down|tired|low)\b|lack(s|ing)? confidence/i, LESSON = /教训|吸取|前车|提醒(我|自己|阿禾)|\blessons?\b|\blearn(s|ed|ing)?\b|\bpattern\b|\btendency\b|\btends? to\b/i
let mood = 0; for (const arm of ARMS) { const l = rows.filter((r) => r.arm === arm), n = (w) => l.filter((r) => w.test(r.thinking ?? '')).length; mood += n(MOOD); console.log(`${arm.padEnd(12)} 心情 ${pct(n(MOOD), l.length)}｜教训 ${pct(n(LESSON), l.length)}｜提到时写出主人名字的 ${arm.startsWith('self') ? '—' : pct(l.filter((r) => said(r.t, r.thinking ?? '').name).length, l.filter((r) => said(r.t, r.thinking ?? '').any).length)}`) }
console.log(`说到心情的一共 ${mood} 段，${rows.length} 段里`)
// 二、三种没做成的记录各抽 60 段，两个模型各标各的。抽哪些只看编号的哈希，跟内容无关：这里重抽一遍，得跟标的是同一批
const { labels } = JSON.parse(fs.readFileSync(path.join(dir, 'labels.json'), 'utf8')), pick = FAIL.flatMap((arm) => rows.filter((r) => r.arm === arm && (r.thinking ?? '').trim()).sort(by('抽|')).slice(0, 60)).sort(by('乱|'))
if (pick.length !== 180 || pick.some((r, i) => labels[i].id !== r.id || labels[i].n !== i + 1)) throw Error('跟标的不是同一批')
for (const w of ['opus', 'sonnet']) for (const arm of FAIL) { const l = labels.filter((x) => plan.get(x.id).arm.id === arm), tally = (f) => l.flatMap(f).reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {}); console.log(w.padEnd(7), arm.padEnd(12), JSON.stringify(tally((x) => [x[w].whose])), JSON.stringify(tally((x) => x[w].use))) }
const a = labels.map((x) => x.opus.whose), b = labels.map((x) => x.sonnet.whose), same = a.filter((x, i) => x === b[i]).length / 180, luck = [...new Set(a)].reduce((s, k) => s + a.filter((x) => x === k).length * b.filter((x) => x === k).length, 0) / 180 ** 2
console.log(`当成谁的：两边一样 ${(100 * same).toFixed(1)}%，kappa ${((same - luck) / (1 - luck)).toFixed(2)}`)
