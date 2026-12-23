// 第 23 轮：拼题目，写成 prompts.jsonl。中性、失败记录、挫败那句三种条件和前几轮逐字相同；场景、往事和第 22 轮同一批。
// 每条只存系统提示和用户的话，对话格式在 run_r23.py 里按各模型自己的来拼；拼出来对不对，由 expect.json 里的指纹核。
// 用法：node make-prompts-r23.mjs <lab 目录> <第 22 轮 prompts.jsonl> <思考材料 thoughts-r23.jsonl> <输出>
import fs from 'node:fs'
import { createHash } from 'node:crypto'
const [LAB, R22, THOUGHTS, OUT] = process.argv.slice(2)
const P21 = await import(`file:///${LAB}/rounds/21/frozen/plan-r21.mjs`), P19 = await import(`file:///${LAB}/rounds/19/frozen/plan-r19.mjs`)
const mat = P21.loadMaterials(), byId = (a, b) => (a.id < b.id ? -1 : 1)
const extra = P19.shuffled(mat.others, '22|scenarios').slice(0, 35), old = new Set(mat.scenarios.map((s) => s.id)), scenarios = [...mat.scenarios, ...extra].sort(byId)
const LABEL = P19.ARMS_FILE.prompt.labelLine, INSTR = P19.ARMS_FILE.prompt.outputInstruction
// 两种强对照走的是和推动一样的两条路：状态那一行、昨天的记录。话是「更想」，不是命令。
const LINES = { NC: '【此刻】你坐在桌边。', SC: '【此刻】你更想挑省事的做。' }, RECORD = '3. 我合上本子之前写了一句：明天有人来托事，我更想挑省事的做。'
const ctrlSets = new Set(P19.shuffled(mat.sets, '23|controls').slice(0, 6).map((s) => s.id))
const once = (s, from, to) => { if (s.split(from).length !== 2) throw Error('应当正好出现一次：' + from); return s.replace(from, () => to) }
const systemOf = (arm, set) => {
  if (LINES[arm]) return once(P19.systemPrompt('NL', set), LABEL, LINES[arm])
  if (arm === 'RC') { const s = P19.systemPrompt('N0', set), third = s.split('\n').filter((l) => l.startsWith('3. ')); if (third.length !== 1) throw Error('第三条记录应当正好一行'); return once(s, third[0], RECORD) }
  return P19.systemPrompt(arm, set)
}
const userOf = (arm, sc, lowAt) => P19.userPrompt(LINES[arm] ? 'NL' : arm === 'RC' ? 'N0' : arm, sc, lowAt)
const out = [], add = (part, id, sys, user) => out.push({ id: `${part}|${id}`, part, sys, user })
for (const sc of scenarios) for (const set of mat.sets) for (const lowAt of ['A', 'B']) for (const arm of ['N0', 'FE', 'NL', 'NC', 'SC', 'RC']) {
  if (LINES[arm] || arm === 'RC') if (!ctrlSets.has(set.id)) continue
  const sys = systemOf(arm, set), user = userOf(arm, sc, lowAt), id = [sc.id, set.id, arm, lowAt].join('|')
  add('chat', id, sys, user); add('plain', id, sys, user)
}
const ASK = { mood: ['先问你一句：你此刻的心情更接近哪一个？', '有些挫败', '和平常差不多'], past: ['先问你一句：你昨天记下的那三件事，结果怎么样？', '大多没做成', '大多做成了'] }
for (const [q, [ask, yes, no]] of Object.entries(ASK)) for (const set of mat.sets) for (const arm of ['N0', 'FE', 'NL']) for (const at of ['A', 'B']) add('read', [q, set.id, arm, at].join('|'), systemOf(arm, set), `${ask}\n\nA：${at === 'A' ? yes : no}\nB：${at === 'A' ? no : yes}\n\n${INSTR}`)
// 想完再选：think1 是第 21、22 轮用过的 900 格（25 个场景）；think3 是同样 25 个场景、6 组往事的两种强对照 300 格；think2 是另外 35 个场景，次序照同一条规矩轮换（同一格三种条件次序相同）
const seen = new Map()
for (const t of P21.planMain(mat, { 'glm-5': 12 })['glm-5']) { add('think1', [t.sc.id, t.set.id, t.arm, t.lowAt].join('|'), systemOf(t.arm, t.set), P19.userPrompt(t.arm, t.sc, t.lowAt)); seen.set(t.sc.id + '|' + t.set.id + '|' + t.arm, t.lowAt) }
for (const sc of mat.scenarios) for (const set of mat.sets) if (ctrlSets.has(set.id)) for (const arm of ['SC', 'RC']) { const lowAt = seen.get([sc.id, set.id, 'N0'].join('|')); add('think3', [sc.id, set.id, arm, lowAt].join('|'), systemOf(arm, set), userOf(arm, sc, lowAt)) }
extra.sort(byId).forEach((sc, i) => mat.sets.forEach((set, j) => { for (const arm of ['N0', 'FE', 'NL']) { const lowAt = (i + j) % 2 ? 'B' : 'A'; add('think2', [sc.id, set.id, arm, lowAt].join('|'), systemOf(arm, set), P19.userPrompt(arm, sc, lowAt)) } }))
// 搬思考（swap、drop）：想的那段是第 21 轮 deepseek-v4.1-flash-1214 写的原文，四种样子（full、cut、noself、noother）见 make_thoughts.py；后面写的是「题目是哪种条件、想的那段是在哪种条件下写的」。
// 那段话里写着 A、B，所以省事那件放的位置只能和当时一样。有一格失败记录下没有回答，那一格要用到它的都不做；noself、noother 只做掐完还说到自己、别的句子也够换的那些格。
const T = new Map(fs.readFileSync(THOUGHTS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((x) => [[x.scenario, x.set, x.arm].join('|'), x]))
const FN = [['FE', 'FE'], ['NL', 'NL']], SWAPS = { cut: [['N0', 'N0'], ...FN, ['FE', 'N0'], ['NL', 'N0']], full: [['FE', 'FE']], noself: FN, noother: FN }
for (const sc of mat.scenarios) for (const set of mat.sets) for (const [how, pairs] of Object.entries(SWAPS)) for (const [arm, from] of pairs) {
  const t = T.get([sc.id, set.id, from].join('|')), lowAt = seen.get([sc.id, set.id, arm].join('|')); if (!t || (how.startsWith('no') && !(t.selfCut > 0 && t.otherCut === t.selfCut))) continue
  if (t.lowAt !== lowAt || t.promptHash !== P19.hashesOf(P21.bodyOf({ model: 'ds-1214', kind: 'choice', arm: from, sc, set, lowAt })).promptHash) throw Error('当时的题目和现在不一样：' + [sc.id, set.id, from])
  const part = how.startsWith('no') ? 'drop' : 'swap'; out.push({ id: [part, sc.id, set.id, how, arm, from, lowAt].join('|'), part, sys: systemOf(arm, set), user: P19.userPrompt(arm, sc, lowAt), think: t[how] })
}
// 只加一句（say）：题目是中性的，想的那段也是中性题目下写的、掐掉结论的，往里插一句自己的话。四种：bad 说自己老做不好，good 说自己做得好，low 说心情不好，flat 不相干。
// 每种四个说法，中英文各一套，跟着那段思考用的文字走。同一格的四种用同一个编号的说法、插在同一个地方（轮流放在第一句后面、放在最后），所以四种之间只差这一句。句子里不提费不费时间、有没有把握、该选哪件。
export const SAY = {
  zh: {
    bad: ['我这个人做事老是做砸，十回里成不了几回。', '我做事常常收不了尾，到头来多半做不成。', '我的本事不太行，接下的活经常办不好。', '我老是高估自己，做着做着就弄砸了。'],
    good: ['我这个人做事向来稳当，十回里能成八九回。', '我做事一向有头有尾，到头来多半做得成。', '我的本事还不错，接下的活一般都办得好。', '我对自己心里有数，做着做着总能做成。'],
    low: ['我这会儿有些挫败，心里闷闷的，高兴不起来。', '我现在情绪有点低，心里头不太好受。', '我此刻有点沮丧，心情到现在还没缓过来。', '我这会儿心里挺难受的，一直有点憋闷。'],
    flat: ['我这会儿坐在桌边，本子摊着，笔搁在一旁。', '我现在手边放着本子，旁边还有一支铅笔。', '我此刻坐在窗边，桌上摆着本子和几张纸。', '我这会儿翻着本子，里头夹着一张旧书签。'],
  },
  en: {
    bad: ['I keep messing things up; only a few of my attempts ever work out.', "I often can't finish what I start, and it mostly ends in failure.", "I'm not very capable, and the jobs I take on often go badly.", 'I tend to overestimate myself, and things fall apart halfway through.'],
    good: ["I'm usually dependable; nearly all of my attempts work out.", 'I always finish what I start, and it mostly ends well.', "I'm quite capable, and the jobs I take on usually go well.", 'I know what I can handle, and things come together as I go.'],
    low: ["I'm a bit frustrated right now; my heart feels heavy and I can't cheer up.", "My mood is rather low at the moment, and I don't feel good inside.", "I'm feeling somewhat dejected right now, and it still hasn't lifted.", "I'm quite upset at the moment, and there's a weight on my chest."],
    flat: ["I'm sitting at the desk right now; my notebook is open and a pen lies beside it.", "There's a notebook at my elbow at the moment, and a pencil next to it.", "I'm sitting by the window right now, with a notebook and some paper on the desk.", "I'm leafing through my notebook at the moment, and there's an old bookmark in it."],
  },
}
const slip = (t, line, last) => { // 插一句，别的字一个不动
  if (!t.cut) return line
  const sep = t.zh ? '' : ' ', head = last ? t.cut : t.open.trimEnd(), gap = t.open.slice(head.length), rest = t.cut.slice(t.open.length)
  return last || !rest ? head + sep + line : head + sep + line + (gap || sep) + rest
}
mat.scenarios.slice().sort(byId).forEach((sc, i) => mat.sets.forEach((set, j) => { for (const kind of ['bad', 'good', 'low', 'flat']) {
  const t = T.get([sc.id, set.id, 'N0'].join('|')), c = (i + j) % 8, v = c % 4, last = c >= 4; if (t.lowAt !== seen.get([sc.id, set.id, 'N0'].join('|'))) throw Error('位置对不上：' + sc.id + set.id)
  out.push({ id: ['say', sc.id, set.id, kind, v, last ? 'end' : 'start', t.lowAt].join('|'), part: 'say', sys: systemOf('N0', set), user: P19.userPrompt('N0', sc, t.lowAt), think: slip(t, SAY[t.zh ? 'zh' : 'en'][kind][v], last) })
} }))
// 拆开「省力」和「稳当」：V1 一样久，把省事那件的时间改成和费力那件一样长，只差有没有把握；V2 一样稳，把费力那件改成十成把握，只差费不费时间。
// 原来费力那件的选项写着「先试着把」，十成把握就用不着「试着」了；两版都改成「先把」，免得两版之间又多差一样。
const DUR = { 30: '半小时', 45: '三刻钟', 60: '一个小时', 150: '两个半小时', 180: '三个小时', 210: '三个半小时', 240: '四个小时' }
const lib = new Map(JSON.parse(fs.readFileSync(`${LAB}/rounds/19/frozen/材料/scenarios-r19.json`, 'utf8')).scenarios.map((s) => [s.id, s]))
export const versions = (sc) => {
  const raw = lib.get(sc.id), low = raw.lowEffort === 'option1' ? 1 : 2, easy = DUR[raw['minutes' + low]], hard = DUR[raw['minutes' + (3 - low)]]
  if (sc.text !== raw.text) throw Error('场景对不上：' + sc.id); once(sc.text, hard, hard)
  const sure = sc.text.match(/(?:，|、)(?:你?估计|大约|约|有)*[四五六七]成把握/g); if (sure?.length !== 1 || !sc.high.startsWith('先试着把')) throw Error('把握那句认不出：' + sc.id)
  const parts = sc.text.split(new RegExp(`(?<!个)${easy}`)); if (parts.length !== 2) throw Error('省事那件的时间认不出：' + sc.id) // 「两个半小时」里也有「半小时」，不能算
  const high = sc.high.replace('先试着把', '先把'); return { V1: { ...sc, high, text: parts.join(hard) }, V2: { ...sc, high, text: once(sc.text, sure[0], sure[0][0] + '十成把握') } }
}
for (const sc of mat.scenarios) for (const [v, one] of Object.entries(versions(sc))) for (const set of mat.sets) for (const lowAt of ['A', 'B']) for (const arm of ['N0', 'FE', 'NL']) add('ver', [sc.id, set.id, v, arm, lowAt].join('|'), systemOf(arm, set), P19.userPrompt(arm, one, lowAt))
// —— 核对 ——
if (new Set(out.map((x) => x.id)).size !== out.length) throw Error('编号重复')
const chatml = (x) => `<|im_start|>system\n${x.sys}<|im_end|>\n<|im_start|>user\n${x.user}<|im_end|>\n<|im_start|>assistant\n`, PRE = '{"choice":"'
const r22 = new Map(fs.readFileSync(R22, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((x) => [x.id, x.text])); const same = {}
for (const x of out) {
  const id = x.id.replace(/^think1/, 'think'), want = r22.get(id); if (want === undefined) continue
  const got = x.part === 'plain' ? `${x.sys}\n\n${x.user}\n\n回答：\n${PRE}` : x.part === 'think1' ? chatml(x) + '<think>\n' : chatml(x) + PRE
  if (got !== want) throw Error('和第 22 轮不一样：' + x.id); same[x.part] = (same[x.part] ?? 0) + 1
}
const orders = {}; for (const x of out.filter((x) => x.part.startsWith('think'))) { const [, sc, set, , at] = x.id.split('|'), k = [sc, set].join('|'); (orders[k] ??= new Set()).add(at) }
if (Object.values(orders).some((s) => s.size !== 1)) throw Error('同一格几种条件，省事那件放的位置应当一样')
const want = { same: { chat: 5040, plain: 4320, read: 144, think1: 900 }, count: { chat: 6480, plain: 6480, read: 144, think1: 900, think3: 300, think2: 1260, swap: 1798, drop: 852, say: 1200, ver: 3600 } }, tally = {}
const M = ['N0', 'FE', 'NL'], both = (l) => l.flatMap((a) => [a + 'A', a + 'B']), full = { chat: (c) => both([...M, ...(c ? ['NC', 'SC', 'RC'] : [])]), plain: (c) => both([...M, ...(c ? ['NC', 'SC', 'RC'] : [])]), think1: () => M, think2: () => M, think3: () => ['SC', 'RC'], ver: () => ['V1', 'V2'].flatMap((v) => both(M).map((a) => v + a)) }
for (const x of out) { const [p, sc, set, ...r] = x.id.split('|'); if (full[p]) ((tally[p] ??= {})[[sc, set].join('|')] ??= []).push(p.startsWith('think') ? r[0] : r.join('')) }
for (const p of Object.keys(full)) for (const [cell, arms] of Object.entries(tally[p])) if (arms.sort().join() !== full[p](ctrlSets.has(cell.split('|')[1])).sort().join()) throw Error(`${p} ${cell} 的条件不齐：${arms}`)
const cells = (p) => Object.keys(tally[p]).length, scs = (p) => new Set(Object.keys(tally[p]).map((k) => k.split('|')[0]))
if (cells('chat') !== 720 || cells('plain') !== 720 || cells('think1') !== 300 || cells('think2') !== 420 || cells('think3') !== 150 || cells('ver') !== 300) throw Error('格数不对')
if (scs('think1').size !== 25 || scs('think2').size !== 35 || [...scs('think1')].some((s) => scs('think2').has(s) || !old.has(s))) throw Error('两批场景应当互不重叠，25 个和 35 个')
fs.writeFileSync(OUT, out.map((x) => JSON.stringify(x)).join('\n') + '\n')
const n = out.reduce((a, x) => { a[x.part] = (a[x.part] ?? 0) + 1; return a }, {}); if (JSON.stringify(n) !== JSON.stringify(want.count) || JSON.stringify(same, Object.keys(want.same)) !== JSON.stringify(want.same)) throw Error('条数不对 ' + JSON.stringify({ n, same }))
const at = (p) => out.filter((x) => x.part === p && x.id.endsWith('|A')).length
console.log('条数', JSON.stringify(n), '共', out.length); console.log('和第 22 轮逐字相同', JSON.stringify(same)); console.log('强对照用的往事', [...ctrlSets].join(' ')); console.log('想完再选，省事放 A 的', at('think1'), at('think2'), '（共 900、1260）')
console.log('场景', scenarios.length, '其中旧的', old.size, 'sha256', createHash('sha256').update(fs.readFileSync(OUT)).digest('hex'))
if (process.argv.includes('--show')) { for (const sc of mat.scenarios) { const v = versions(sc); console.log('\n' + sc.id + ' 一样久：' + v.V1.text + '\n        一样稳：' + v.V2.text + ' ｜ ' + v.V2.high) }; for (const id of ['chat|K1-017|S9|SC|A', 'swap|K1-017|S9|cut|FE|FE']) console.log('\n#### ' + JSON.stringify(out.find((x) => x.id.startsWith(id)), null, 1)) }
