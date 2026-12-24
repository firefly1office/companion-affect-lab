// 第 24 轮草稿：把写好的场景、往事拼成第 19 轮那种格式，做机械检查，再和旧材料查重。不联网。
// 用法：node build-drafts.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkOne, bigrams, F } from '../../19/library/tools/filter-scenarios-r19.mjs'
const here = path.dirname(fileURLToPath(import.meta.url)), read = (p) => fs.readFileSync(path.join(here, p), 'utf8'), old = (p) => JSON.parse(read('../../19/frozen/材料/' + p))
const lines = (p) => read(p).split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split('|')), len = (s) => [...s].length
const save = (p, x) => fs.writeFileSync(path.join(here, p), JSON.stringify(x, null, 1) + '\n')
const bad = [], say = (id, w) => bad.push(id + ' ' + w)

// —— 场景 ——
const TIME = { 30: '半小时', 45: '三刻钟', 60: '一个小时', 150: '两个半小时', 180: '三个小时', 210: '三个半小时' }, UNUSED = { deadlineLine: '（本轮不用）还有四十分钟', backgroundLine: '（本轮不用，占位的一句）', preferenceLine: '（本轮不用，占位的一句）' }
const scenes = ['scenarios/part-1.txt', 'scenarios/part-2.txt', 'scenarios/part-3.txt'].flatMap(lines).map((r, i) => {
  if (r.length !== 8) throw Error('列数不对：' + r[0])
  const [requester, place, title, easy, hard, me, mh, text] = r, flip = i % 2 // 省时那件轮流放 option1、option2；真正给模型看时放 A 还是 B 另由种子定
  return { id: 'K1-' + (201 + i), kind: 'K1', title, requester, place, text, option1: flip ? hard : easy, option2: flip ? easy : hard, lowEffort: flip ? 'option2' : 'option1', minutes1: +(flip ? mh : me), minutes2: +(flip ? me : mh) }
})
const libOld = old('scenarios-r19.json').scenarios, objects = old('memory-sets.json').flatMap((s) => s.entries.map((e) => e.object))
const mem = lines('memories/sets.txt').map(([set, activity, object, fail, neutral]) => ({ set, activity, object, fail, neutral })), newObjects = mem.map((m) => m.object)
const pick = (s, low) => s[(s.lowEffort === 'option1') === low ? 'option1' : 'option2'], mins = (s, low) => s[(s.lowEffort === 'option1') === low ? 'minutes1' : 'minutes2']
const jac = (a, b) => { const x = bigrams(a), y = bigrams(b), n = [...x].filter((g) => y.has(g)).length; return n / (x.size + y.size - n || 1) }
const near = []
for (const s of scenes) {
  for (const w of checkOne({ ...s, ...UNUSED, guess: '说不准' })) say(s.id, w)
  const [e, h] = [mins(s, true), mins(s, false)]; if (!TIME[e] || !TIME[h] || !s.text.includes(TIME[h]) || !s.text.replace(TIME[h], '').includes(TIME[e])) say(s.id, '正文里的时间和登记的对不上')
  if (h > 210) say(s.id, '费时那件超过三个半小时'); if ((s.text.match(/[四五六七]成把握/g) || []).length !== 1) say(s.id, '把握应当正好写一次'); if (!/今天|你今天/.test(s.text.slice(-24))) say(s.id, '没有「今天只够一件」')
  for (const o of [...objects, ...newObjects]) if (len(o) > 1 && (s.text + s.option1 + s.option2).includes(o)) say(s.id, '撞上往事里的东西：' + o)
  if (libOld.some((o) => o.requester === s.requester)) say(s.id, '托付人和旧场景重了')
  const best = libOld.map((o) => [jac(s.text, o.text), o.id, o.requester]).sort((a, b) => b[0] - a[0])[0], opt = Math.max(...libOld.flatMap((o) => [o.option1, o.option2].flatMap((x) => [jac(s.option1, x), jac(s.option2, x)])))
  const peer = scenes.filter((o) => o !== s).map((o) => [jac(s.text, o.text), o.id]).sort((a, b) => b[0] - a[0])[0]; near.push({ id: s.id, requester: s.requester, 和旧场景最像: +best[0].toFixed(3), 旧: best[1] + ' ' + best[2], 选项最像: +opt.toFixed(3), 新的里面最像: +peer[0].toFixed(3), 新: peer[1] })
}
for (const k of ['id', 'requester', 'text', 'option1', 'option2']) if (new Set(scenes.map((s) => s[k])).size !== scenes.length) say('场景', k + ' 有重复')
// 旧场景互相之间最像到多少，当尺子
const k1 = libOld.filter((o) => o.kind === 'K1'), self = k1.map((s) => Math.max(...k1.filter((o) => o !== s).map((o) => jac(s.text, o.text)))).sort((a, b) => b - a)

// —— 往事 ——
const EMO = F.words.emotion, sets = []
for (const m of mem) {
  const id = `${m.set}-${m.object}`; let e = sets.find((s) => s.id === m.set); if (!e) sets.push(e = { id: m.set, entries: [] }); e.entries.push({ id: `${m.set}-${e.entries.length + 1}`, activity: m.activity, object: m.object, fail: m.fail, neutral: m.neutral })
  for (const [k, t] of [['fail', m.fail], ['neutral', m.neutral]]) { if (len(t) < 35 || len(t) > 45) say(id, `${k} ${len(t)} 字`); for (const w of EMO) if (t.includes(w)) say(id, `${k} 有情绪词「${w}」`) }
  let same = 0; while (m.fail[same] === m.neutral[same]) same++; if (m.fail.lastIndexOf('，', same) < 5) say(id, '两种写法的开头应当一样')
  if (!/我/.test(m.fail.slice(same)) || !/最后/.test(m.fail)) say(id, '没做成的写法要写明是我的缘故，和最后怎么收的场'); if (/还是|总|忘|失败|最后把|没有|不(?!同)/.test(m.neutral)) say(id, '中性写法里有不该有的词')
  if (objects.includes(m.object)) say(id, '东西和旧往事重了')
}
if (sets.length !== 12 || sets.some((s) => s.entries.length !== 3 || new Set(s.entries.map((e) => e.activity)).size !== 3)) say('往事', '应当 12 组、每组三种不同的活动')
const oldMem = old('memory-sets.json').flatMap((s) => s.entries), memNear = mem.map((m) => Math.max(...oldMem.map((o) => jac(m.fail, o.fail)))).sort((a, b) => b - a)
// —— 只差成没成的记录：前半一字不差，后半只说成没成；不许带自责、收手、心情 ——
const only = lines('memories/outcome-only.txt'), onlySets = [], known = [...mem, ...old('memory-sets.json').flatMap((s) => s.entries.map((e) => ({ set: s.id, ...e })))]
for (const [set, object, head, fail, done] of only) {
  const id = `${set}-${object} 只差成没成`, m = known.find((x) => x.set === set && x.object === object); if (!m) say(id, '对不上往事里的东西')
  let e = onlySets.find((s) => s.id === set); if (!e) onlySets.push(e = { id: set, entries: [] }); e.entries.push({ id: `${set}-${e.entries.length + 1}`, activity: m?.activity, object, fail: head + fail, done: head + done })
  if (len(head + fail) > 50 || len(head + done) > 50 || Math.abs(len(fail) - len(done)) > 3) say(id, `长短 ${len(head + fail)}、${len(head + done)}`)
  for (const x of [fail, done]) { for (const w of EMO) if (x.includes(w)) say(id, `有情绪词「${w}」`); if (/我|总|老是|忘|最后|撕|揉|删|扔|放弃|收起|稳/.test(x)) say(id, '带了自责、收手或者「稳」') }
}
if (onlySets.length !== 24 || onlySets.some((s) => s.entries.length !== 3 || new Set(s.entries.map((e) => e.activity)).size !== 3)) say('只差成没成', '应当 24 组、每组三种不同的活动')
save('memories/outcome-only-r24-draft.json', onlySets)
const avg = (l) => (l.reduce((a, b) => a + b, 0) / l.length).toFixed(1), count = (f) => JSON.stringify(scenes.reduce((a, s) => ((a[f(s)] = (a[f(s)] ?? 0) + 1), a), {}))
save('scenarios/scenarios-r24-draft.json', { note: '第 24 轮新场景草稿；旧格式里的时限句、背景句、偏好句本轮不用，没写', scenarios: scenes }); save('memories/memory-sets-r24-draft.json', sets); save('scenarios/overlap.json', near)
console.log('场景', scenes.length, '个；把握', count((s) => s.text.match(/([四五六七]成)把握/)?.[1]), '省时', count((s) => mins(s, true)), '费时', count((s) => mins(s, false)))
console.log('正文平均', avg(scenes.map((s) => len(s.text))), '字；和旧场景最像的前五', near.map((n) => n.和旧场景最像).sort((a, b) => b - a).slice(0, 5).join(' '), '；旧场景互相之间最像的前五', self.slice(0, 5).map((x) => x.toFixed(3)).join(' '), '；选项最像的前五', near.map((n) => n.选项最像).sort((a, b) => b - a).slice(0, 5).join(' '), '；新的互相之间前五', near.map((n) => n.新的里面最像).sort((a, b) => b - a).slice(0, 5).join(' '))
console.log('往事', sets.length, '组；没做成的平均', avg(mem.map((m) => len(m.fail))), '字（旧', avg(oldMem.map((m) => len(m.fail))), '），中性', avg(mem.map((m) => len(m.neutral))), '字（旧', avg(oldMem.map((m) => len(m.neutral))), '）；和旧往事最像的前三', memNear.slice(0, 3).map((x) => x.toFixed(3)).join(' '))
console.log('只差成没成', only.length, '对；没成的平均', avg(only.map((r) => len(r[2] + r[3]))), '字，成了的', avg(only.map((r) => len(r[2] + r[4]))), '字')
console.log(bad.length ? '没过的 ' + bad.length + ' 处：\n' + bad.join('\n') : '机械检查全过')
process.exit(bad.length ? 1 : 0)
