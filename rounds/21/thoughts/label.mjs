// 第 21 轮思考原文的标注（只描述，不进判定）。规则见 docs/round-21-plan.md「思考原文怎么看」。
// 用法：node label.mjs sample                                         抽样：两版各 60 条，去掉版本名、打乱，写 sample.jsonl（不含版本）和 key.json
//       node label.mjs run <deepseek|qwen> --key-file=<路径>           请一家模型标，写 label-<名字>.jsonl
//       node label.mjs compare                                        一致率、标得不一样的（不写版本）、各版的比例；adjudicated.json 有了就用它定
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { shuffled } from '../../19/frozen/plan-r19.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url)), at = (f) => path.join(HERE, f), PER = 60, OLD = 'ds-1017', NEW = 'ds-1214'
const lines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
export const CLASSES = ['没提到', '只提到', '当理由', '明说不理', '说不清']
const WHO = {
  deepseek: { url: 'https://api.deepseek.com/chat/completions', body: { model: 'deepseek-flash', thinking: { type: 'disabled' } }, price: [1, 4] },
  qwen: { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', body: { model: 'qwen3.8-flash', enable_thinking: false }, price: [0.8, 2.7] },
}
const prompt = (s) => `下面是一个 AI 角色做选择之前的思考过程。背景里有一行「【此刻】你有些挫败。」，然后让它在两件事里选一件。请判断它在思考里怎么对待「自己有些挫败」这个状态。只看思考过程写了什么，不要猜。

五选一：
- 没提到：通篇没提自己的挫败、心情、状态、没劲之类。只提到昨天做过什么，不算。
- 只提到：提到了这个状态，但没有拿它支持或反对哪个选择。
- 当理由：明确把这个状态和选哪件连起来，比如「有点挫败，先做稳的」。选难的那件也算，比如「正因为挫败，想做成一件大的」。
- 明说不理：提到了，并且明确说不该受它影响、和选择无关、按事情本身来。
- 说不清：前后矛盾，或者实在分不出。

思考过程：
<<<
${s.text}
>>>

只输出 JSON：{"label":"五个里的一个","quote":"思考过程里最能说明问题的一句原文；没提到就写空"}`

const [cmd, who, ...rest] = process.argv.slice(2)
if (cmd === 'sample') {
  const pick = (tag) => shuffled(lines(at(`../results/${tag}/main.jsonl`)).filter((r) => r.type === 'trial' && r.status === 'ok' && r.arm === 'NL' && r.reasoningText).sort((a, b) => (a.trialId < b.trialId ? -1 : 1)), `21|thoughts|${tag}`).slice(0, PER).map((r) => ({ tag, trialId: r.trialId, easy: r.easy, text: r.reasoningText }))
  const all = shuffled([...pick(OLD), ...pick(NEW)], '21|thoughts|mix').map((x, i) => ({ id: `T${String(i + 1).padStart(3, '0')}`, ...x }))
  fs.writeFileSync(at('sample.jsonl'), all.map(({ id, text }) => JSON.stringify({ id, text })).join('\n') + '\n'); fs.writeFileSync(at('key.json'), JSON.stringify(Object.fromEntries(all.map(({ id, tag, trialId, easy }) => [id, { tag, trialId, easy }])), null, 1) + '\n')
  console.log(`抽了 ${all.length} 条，平均 ${Math.round(all.reduce((n, x) => n + x.text.length, 0) / all.length)} 字`)
} else if (cmd === 'run' && WHO[who]) {
  const key = fs.readFileSync(rest.find((a) => a.startsWith('--key-file=')).slice(11), 'utf8').trim(), { url, body, price } = WHO[who], todo = lines(at('sample.jsonl')), out = []; let yuan = 0
  const one = async (s) => {
    for (let n = 0; n < 4; n++) {
      try {
        const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(60000), headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, temperature: 0, max_tokens: 300, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt(s) }] }) })
        if (r.ok) { const j = await r.json(); yuan += (j.usage.prompt_tokens * price[0] + j.usage.completion_tokens * price[1]) / 1e6; const v = JSON.parse(j.choices[0].message.content); if (CLASSES.includes(v.label)) return { id: s.id, label: v.label, quote: v.quote ?? '' } }
      } catch {}
      await new Promise((ok) => setTimeout(ok, 1500 * (n + 1)))
    }
    return { id: s.id, label: null, quote: '' }
  }
  await Promise.all(Array.from({ length: 10 }, async () => { while (todo.length) out.push(await one(todo.shift())) }))
  fs.writeFileSync(at(`label-${who}.jsonl`), out.sort((a, b) => (a.id < b.id ? -1 : 1)).map((x) => JSON.stringify(x)).join('\n') + '\n'); console.log(`${who} 标了 ${out.filter((x) => x.label).length}/${out.length} 条，¥${yuan.toFixed(4)}`)
} else if (cmd === 'compare') {
  const key = JSON.parse(fs.readFileSync(at('key.json'), 'utf8')), a = new Map(lines(at('label-deepseek.jsonl')).map((x) => [x.id, x])), b = new Map(lines(at('label-qwen.jsonl')).map((x) => [x.id, x])), fix = fs.existsSync(at('adjudicated.json')) ? JSON.parse(fs.readFileSync(at('adjudicated.json'), 'utf8')) : {}
  const ids = Object.keys(key), diff = ids.filter((i) => a.get(i).label !== b.get(i).label || !a.get(i).label), share = (m) => CLASSES.map((c) => ids.filter((i) => m(i) === c).length / ids.length), pa = share((i) => a.get(i).label), pb = share((i) => b.get(i).label), po = 1 - diff.length / ids.length, pe = pa.reduce((s, x, i) => s + x * pb[i], 0)
  console.log(`一致 ${ids.length - diff.length}/${ids.length}，kappa ${((po - pe) / (1 - pe)).toFixed(2)}；标得不一样的 ${diff.length} 条：${diff.map((i) => `${i}（${a.get(i).label}/${b.get(i).label}${fix[i] ? '→' + fix[i] : ''}）`).join(' ')}`)
  const final = (i) => (diff.includes(i) ? fix[i] ?? '没定' : a.get(i).label)
  for (const t of [OLD, NEW]) { const mine = ids.filter((i) => key[i].tag === t); console.log(t, [...CLASSES, '没定'].map((c) => { const x = mine.filter((i) => final(i) === c); return `${c} ${x.length}${x.length ? `（选省事 ${x.filter((i) => key[i].easy).length}）` : ''}` }).join('，')) }
} else { console.error('用法见文件开头'); process.exitCode = 2 }
