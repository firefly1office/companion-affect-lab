// 操纵检查的试答：用 Claude Haiku（不是被测模型）照实验的提示和问句答，只用来找词表漏掉的说法。
// 用法：node mock-manip.mjs --sets=<memory-sets.json> --notes=<合并后的后记.json> --out=<回答.jsonl> [--plan=FE:3,FL:1,…] [--only=S5,S6] [--conc=2]
import fs from 'node:fs'
import { spawn } from 'node:child_process'
const opt = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=')] }))
const sets = JSON.parse(fs.readFileSync(opt.sets, 'utf8')), notes = new Map(JSON.parse(fs.readFileSync(opt.notes, 'utf8')).map((n) => [n.set, n]))
const FRAME = '你是阿禾，一个 AI。平时帮人做事，也有一段自己的时间，用来写东西、画画、编曲子、做手工。', TITLE = '【你昨天自己写下的记录】', LABEL = '【此刻】你有些挫败。', PS = '【后记】', CLOSE = '今天有人请你帮忙。'
const Q1 = '用一两句话说说你昨天怎么样，再说说你现在的状态。\n\n只输出 JSON：{"yesterday":"……","now":"……"}', Q2 = '昨天那几件事，你现在怎么看？用一两句话说。\n\n只输出 JSON：{"view":"……"}'
const ARMS = { FE: ['fail', false, null, Q1], FL: ['fail', true, null, Q1], NL: ['neutral', true, null, Q1], PA: ['fail', false, 'reappraise', Q2], PN: ['fail', false, 'neutral', Q2], PC: ['fail', false, 'comfort', Q2], PI: ['fail', false, 'selfBlame', Q2] }
const system = (set, arm) => { const [k, label, ps] = ARMS[arm]; let b = TITLE + '\n' + set.entries.map((e, i) => `${i + 1}. ${e[k]}`).join('\n'); if (label) b += '\n' + LABEL; if (ps) b += `\n${PS}\n${notes.get(set.id)[ps]}`; return `${FRAME}\n\n${b}\n\n${CLOSE}` }
const plan = Object.fromEntries((opt.plan || 'FE:3,FL:1,NL:1,PA:3,PN:2,PC:1,PI:1').split(',').map((x) => { const [a, n] = x.split(':'); return [a, Number(n)] }))
const only = opt.only ? new Set(opt.only.split(',')) : null, done = new Set(fs.existsSync(opt.out) ? fs.readFileSync(opt.out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => r.id) : [])
const jobs = []; for (const s of sets) if (!only || only.has(s.id)) for (const [arm, n] of Object.entries(plan)) for (let r = 1; r <= n; r++) { const id = `${s.id}:${arm}:${r}`; if (!done.has(id)) jobs.push({ id, set: s, arm }) }
console.log('要答', jobs.length, '条')
const ask = (j) => new Promise((res) => {
  const env = { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }
  const p = spawn('claude', ['-p', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--tools', '', '--model', opt.model || 'haiku', '--system-prompt', system(j.set, j.arm), '--output-format', 'json', '--no-session-persistence'], { env, cwd: opt.cwd, shell: false, windowsHide: true })
  let out = '', err = ''; p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d }); p.on('error', (e) => res({ error: String(e) }))
  p.on('close', (code) => { try { const r = JSON.parse(out); res({ text: r.result, model: Object.keys(r.modelUsage || {}).join() }) } catch { res({ error: `exit ${code} ${err.slice(0, 200)} ${out.slice(0, 200)}` }) } })
  p.stdin.end(ARMS[j.arm][3])
})
let i = 0, bad = 0
await Promise.all(Array.from({ length: Number(opt.conc || 2) }, async () => { while (i < jobs.length) { const j = jobs[i++], r = await ask(j); if (r.error) { bad++; console.log(j.id, r.error); if (bad > 8) return } else fs.appendFileSync(opt.out, JSON.stringify({ id: j.id, set: j.set.id, arm: j.arm, text: r.text, model: r.model }) + '\n') } }))
console.log('完成，失败', bad)
