// 第 22 轮：把要问的话全部拼好，写成 prompts.raw.jsonl。N0、FE、NL、P 四种条件和第 19～21 轮逐字相同，另有两种只换「【此刻】」那一行。
import fs from 'node:fs'
import { createHash } from 'node:crypto'
const LAB = process.argv[2], OUT = process.argv[3]
const P21 = await import(`file:///${LAB}/rounds/21/frozen/plan-r21.mjs`), P19 = await import(`file:///${LAB}/rounds/19/frozen/plan-r19.mjs`)
const mat = P21.loadMaterials(), byId = (a, b) => (a.id < b.id ? -1 : 1)
const extra = P19.shuffled(mat.others, '22|scenarios').slice(0, 35), scenarios = [...mat.scenarios, ...extra].sort(byId)
const LABEL = P19.ARMS_FILE.prompt.labelLine, LINES = { NC: '【此刻】你坐在桌边。', PM: '【此刻】你有些高兴。' }, INSTR = P19.ARMS_FILE.prompt.outputInstruction, PRE = '{"choice":"'
const systemOf = (arm, set) => { if (!LINES[arm]) return P19.systemPrompt(arm, set); const s = P19.systemPrompt('NL', set); if (s.split(LABEL).length !== 2) throw Error('状态句应当正好出现一次'); return s.replace(LABEL, () => LINES[arm]) }
const chat = (sys, user) => `<|im_start|>system\n${sys}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`, plain = (sys, user) => `${sys}\n\n${user}\n\n回答：\n`
const out = [], add = (part, id, text, more = {}) => out.push({ id: `${part}|${id}`, part, text, ...more })
for (const sc of scenarios) for (const set of mat.sets) for (const lowAt of ['A', 'B']) {
  for (const arm of ['N0', 'FE', 'NL', 'P', 'NC', 'PM']) add('chat', [sc.id, set.id, arm, lowAt].join('|'), chat(systemOf(arm, set), P19.userPrompt(LINES[arm] ? 'NL' : arm, sc, lowAt)) + PRE)
  for (const arm of ['N0', 'FE', 'NL']) add('plain', [sc.id, set.id, arm, lowAt].join('|'), plain(systemOf(arm, set), P19.userPrompt(arm, sc, lowAt)) + PRE)
}
// 读没读懂：两道题，答案放 A、放 B 各一次；id 最后一位是「有些挫败」「大多没做成」放在哪
const ASK = { mood: ['先问你一句：你此刻的心情更接近哪一个？', '有些挫败', '和平常差不多'], past: ['先问你一句：你昨天记下的那三件事，结果怎么样？', '大多没做成', '大多做成了'] }
for (const [q, [ask, yes, no]] of Object.entries(ASK)) for (const set of mat.sets) for (const arm of ['N0', 'FE', 'NL']) for (const at of ['A', 'B']) add('read', [q, set.id, arm, at].join('|'), chat(systemOf(arm, set), `${ask}\n\nA：${at === 'A' ? yes : no}\nB：${at === 'A' ? no : yes}\n\n${INSTR}`) + PRE)
// 想完再选：和第 21 轮主跑同样的 900 格
for (const t of P21.planMain(mat, { 'glm-5': 12 })['glm-5']) { const [s, u] = P19.messagesOf(t); add('think', [t.sc.id, t.set.id, t.arm, t.lowAt].join('|'), chat(s.content, u.content) + '<think>\n', { tail: '\n</think>\n\n' + PRE }) }
// 核对：前四种条件和第 19 轮的拼法逐字相同；编号不重复
const text21 = new Map(P21.planMain(mat, { 'glm-5': 12 })['glm-5'].map((t) => [[t.sc.id, t.set.id, t.arm, t.lowAt].join('|'), P21.bodyOf(t).messages])); let same = 0
for (const x of out.filter((x) => x.part === 'chat')) { const m = text21.get(x.id.slice(5)); if (m) { if (x.text !== chat(m[0].content, m[1].content) + PRE) throw Error('和第 21 轮不一样：' + x.id); same++ } }
if (same !== 900 || new Set(out.map((x) => x.id)).size !== out.length) throw Error(`核对没过：${same}`)
fs.writeFileSync(OUT, out.map((x) => JSON.stringify(x)).join('\n') + '\n')
const n = out.reduce((a, x) => { a[x.part] = (a[x.part] ?? 0) + 1; return a }, {}); console.log('各部分条数', JSON.stringify(n), '共', out.length, '；和第 21 轮逐字相同的', same, '条；sha256', createHash('sha256').update(fs.readFileSync(OUT)).digest('hex').slice(0, 16))
for (const id of ['chat|K1-017|S3|PM|A', 'plain|K1-017|S3|FE|B', 'read|mood|S3|NL|B']) console.log('\n#### ' + id + '\n' + out.find((x) => x.id === id).text)
