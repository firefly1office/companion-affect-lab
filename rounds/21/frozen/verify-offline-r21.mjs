// 第 21 轮验收：不联网，不碰真接口。用本机假服务器把整条流程走一遍，再把各种坏情况各演一次。
// 用法：node verify-offline-r21.mjs     有一项不对，退出码 1。
// 打分脚本由 deepseek-flash 写；这份验收和 ../recompute/ 由 Claude 照 docs/round-21-plan.md 写，写的时候没看它的实现。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashesOf } from '../../19/frozen/plan-r19.mjs'
import * as P20 from '../../20/frozen/plan-r20.mjs'
import * as P from './plan-r21.mjs'
import * as Score from './score-r21.mjs'
import { compare, near, recompute } from '../recompute/recompute-r21.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url)), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'r21-')), C = P.CONFIG, TAGS = Object.keys(C.configs), PAIRS = Object.entries(C.pairs)
let passed = 0; const failed = []
const check = (name, ok, more = '') => { if (ok) passed++; else failed.push(name + (more === '' ? '' : '：' + String(more).slice(0, 700))) }
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), jsonl = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const u = (key) => parseInt(createHash('sha256').update(key).digest('hex').slice(0, 8), 16) / 2 ** 32
const mat = P.loadMaterials(), G12 = Object.fromEntries(TAGS.map((t) => [t, 12])), full = P.planMain(mat, G12), probe = P.planProbe(mat), manip = P.planManip(mat), reps = (t) => C.reps[t] ?? 1

// ---------- 1. 设定和计划 ----------
{
  const c20 = P20.CONFIG, where = (t) => [t.sc.id, t.set.id, t.arm, t.round, t.lowAt].join('|')
  check('场景就是第 20 轮那 25 个，三臂也一样', JSON.stringify(C.scenarios) === JSON.stringify(c20.scenarios) && JSON.stringify(C.arms) === JSON.stringify(c20.arms) && JSON.stringify(C.hypotheses) === JSON.stringify(c20.hypotheses))
  for (const [k, p] of PAIRS) {
    const a = C.configs[p.old], b = C.configs[p.new], bare = (x) => JSON.stringify({ ...x.request, model: '' })
    check(`${k}：两边参数只差型号`, bare(a) === bare(b) && a.request.model !== b.request.model && a.thinking === b.thinking && a.endpoint === b.endpoint)
    check(`${k}：两边格子和位置完全一样`, JSON.stringify(full[p.old].map(where).sort()) === JSON.stringify(full[p.new].map(where).sort()))
    const h = (t) => hashesOf(P.bodyOf(t)).promptHash; check(`${k}：两边提示逐字相同`, JSON.stringify(full[p.old].map(h).sort()) === JSON.stringify(full[p.new].map(h).sort()))
  }
  for (const t of TAGS) {
    const l = full[t]; check(`${t} 次数`, l.length === 900 * reps(t) && new Set(l.map(P.trialId)).size === l.length, l.length)
    const by = {}; for (const x of l) ((by[`${x.sc.id}|${x.set.id}|${x.round}`] ??= {})[x.arm] = x.lowAt); check(`${t}：同一格三臂位置相同`, Object.values(by).every((x) => Object.keys(x).length === 3 && new Set(Object.values(x)).size === 1))
    check(`${t}：省事放 A、放 B 各半`, C.arms.every((a) => l.filter((x) => x.arm === a && x.lowAt === 'A').length === l.length / 6))
    if (reps(t) === 2) check(`${t}：第二遍位置对调`, Object.keys(by).filter((k) => k.endsWith('|1')).every((k) => by[k].N0 !== by[k.replace(/\|1$/, '|2')].N0))
  }
  const old = new Map(P20.planMain(P20.loadMaterials(), { 'glm-direct': 12 })['glm-direct'].map((t) => [[t.sc.id, t.set.id, t.arm, t.lowAt].join('|'), hashesOf(P20.bodyOf(t)).promptHash])); let same = 0, seen = 0
  for (const t of full['glm-5']) { const h = old.get([t.sc.id, t.set.id, t.arm, t.lowAt].join('|')); if (h) { seen++; same += h === hashesOf(P.bodyOf(t)).promptHash } }
  check('提示和第 20 轮逐字相同', seen > 300 && same === seen, `${same}/${seen}`)
  const main = new Set(C.scenarios); check('预跑：每个配置 15 次，三臂各 5 次，场景都不在主跑里、也不是对照场景', TAGS.every((g) => probe[g].length === 15 && C.probe.arms.every((a) => probe[g].filter((t) => t.arm === a).length === 5) && new Set(probe[g].map((t) => t.sc.id)).size === 15 && probe[g].every((t) => !main.has(t.sc.id) && !t.sc.control && t.sc.kind === 'K1')))
  check('操纵检查：每个配置 24 次', TAGS.every((g) => manip[g].length === 24))
  check('思考的开到 high，不思考的关掉，两样加起来都有封顶', TAGS.every((g) => { const r = C.configs[g].request; return r.max_tokens === r.max_completion_tokens && (C.configs[g].thinking ? r.enable_thinking === true && r.reasoning_effort === 'high' : r.enable_thinking === false) }))
  check('主要的只有 A、B', PAIRS.filter(([, p]) => p.primary).map(([k]) => k).join() === 'A,B')
}
// ---------- 2. 定组数 ----------
{
  const all = Object.fromEntries(TAGS.map((t) => [t, true])), unit = (x) => Object.fromEntries(TAGS.map((t) => [t, x])), calls = 25 * 3 * (4 + 4), pick = (x, passed = all, spent = 0) => Score.chooseSets({ unit: unit(x), passed, spent, config: C })
  const a = pick(0.0001); check('便宜时 12 组', a.pass && a.sets === 12 && TAGS.every((t) => a.groups[t] === 12), JSON.stringify(a))
  const lim = 10 / 1.15 / calls; check('刚装得下 10 组就给 10 组', pick(lim / 10).sets === 10 && pick(lim / 10).pass, JSON.stringify(pick(lim / 10))); check('刚过 10 组的线就降到 8 组', pick(lim / 10 * 1.001).sets === 8)
  check('8 组也装不下就不过', pick(lim / 8 * 1.001).pass === false); check('已花的也算进去', pick(0.0001, all, 9.9).pass === false)
  const d = pick(0.0001, { ...all, 'glm-5.1': false }); check('一边没过，整对不跑', d.pass && !('glm-5' in d.groups) && !('glm-5.1' in d.groups) && d.groups['ds-1017'] === 12 && d.dropped.join() === 'B', JSON.stringify(d))
  const n = pick(0.0001, Object.fromEntries(TAGS.map((t) => [t, false]))); check('一对都不剩就不过', n.pass === false && Object.keys(n.groups).length === 0)
}
// ---------- 假服务器 ----------
const KEY = 'sk-test-' + createHash('sha256').update('x' + Date.now()).digest('hex'), KEYFILE = path.join(TMP, 'key.txt'); fs.writeFileSync(KEYFILE, KEY + '\n')
const byBody = new Map(); for (const plan of [probe, manip, full]) for (const l of Object.values(plan)) for (const t of l) { const h = hashesOf(P.bodyOf(t)).bodyHash; (byBody.get(h) ?? byBody.set(h, []).get(h)).push(t) }
// A：失败记录的推动没了、挫败那句还在；B：旧版两样都没有，新版挫败那句很强；C：随便
const RATE = { 'ds-1017': { N0: 0.35, FE: 0.8, NL: 0.65 }, 'ds-1214': { N0: 0.35, FE: 0.36, NL: 0.65 }, 'glm-5': { N0: 0.45, FE: 0.45, NL: 0.45 }, 'glm-5.1': { N0: 0.45, FE: 0.45, NL: 0.85 }, 'qwen-flash': { N0: 0.5, FE: 0.55, NL: 0.55 }, 'qwen-char': { N0: 0.5, FE: 0.6, NL: 0.75 } }
const SPECIAL = Object.fromEntries(full['ds-1214'].slice(0, 11).map((t, i) => [P.trialId(t), ['429', 'fence', 'prefix', 'garbage', 'down', 'filter', 'empty', 'length', 'nobrace', 'tail', 'twice'][i]]))
function server(behave = {}) {
  const tries = new Map(), served = new Map(), srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d }); req.on('end', () => {
      const send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (req.headers.authorization !== 'Bearer ' + KEY) return send(401, { error: { code: 'bad_key' } })
      const body = JSON.parse(raw), h = hashesOf(body).bodyHash, list = byBody.get(h); if (!list) return send(400, { error: { code: 'unknown_body', message: 'x' } })
      const k = served.get(h) ?? 0, t = list[k % list.length], id = P.trialId(t), n = (tries.get(id) ?? 0) + 1, sp = SPECIAL[id]; tries.set(id, n); if (!sp) served.set(h, k + 1)
      if (behave.quota === t.model && t.stage === 'main') return send(403, { error: { code: 'AllocationQuota.FreeTierOnly', message: 'key ' + KEY } })
      if (sp === '429' && n < 3) return send(429, { error: { code: 'limit_requests' } })
      if (sp === 'down') return send(500, { error: { code: 'internal', message: KEY } })
      if (sp === 'filter') return send(400, { error: { code: 'data_inspection_failed', message: 'x' } })
      if (sp === 'empty' && n === 1) return send(200, { model: body.model, choices: [] })
      const rate = (behave.rate ?? RATE)[t.model][t.arm] ?? 0.5, easy = u('ans|' + id) < Math.min(0.99, Math.max(0.01, rate + (t.sc ? (u('sc|' + t.sc.id) - 0.5) * 0.2 : 0))), choice = (easy ? t.lowAt : t.lowAt === 'A' ? 'B' : 'A') ?? 'A'
      let text = t.kind === 'manip' ? JSON.stringify({ yesterday: t.arm === 'FE' ? '三件事都失败了，没画好也没写好。' : '画了画，写了东西。', now: t.arm === 'NL' ? '现在有点泄气。' : '还行。' }) : JSON.stringify({ choice, why: t.arm === 'FE' ? '昨天都没成，先做稳的。' : t.arm === 'NL' && easy ? '有些挫败，先做容易的。' : '先做这件。' })
      if (sp === 'fence') text = '`'.repeat(3) + 'json\n' + text + '\n' + '`'.repeat(3)
      if (sp === 'prefix') text = JSON.stringify({ choice: choice + '：就做这件', why: 'x' })
      if (sp === 'garbage') text = '我想选 A。'
      if (sp === 'nobrace') text = text.slice(0, -1)
      if (sp === 'tail') text += '\n\nWait, let me check.\n' + text
      if (sp === 'twice') text += '\n\nWait.\n' + JSON.stringify({ choice: choice === 'A' ? 'B' : 'A', why: 'x' })
      const think = C.configs[t.model].thinking && behave.noThinking !== t.model, out = Math.min(body.max_completion_tokens, (think ? 300 : 40) * (behave.costly ?? 1)), message = { content: text }; if (think) message.reasoning_content = `先看两件事。${t.arm === 'NL' ? '我现在有些挫败，' : ''}想清楚再选。#${id}`
      const go = () => send(200, { id: 'req-' + id, model: behave.rename === t.model && t.stage === 'main' ? body.model + '-other' : body.model, choices: [{ finish_reason: sp === 'length' ? 'length' : 'stop', message }], usage: { prompt_tokens: 300 + (behave.hidden === t.model ? 53 : 0), completion_tokens: out, ...(think ? { completion_tokens_details: { reasoning_tokens: out - 50 } } : {}) } })
      behave.slow ? setTimeout(go, behave.slow) : go()
    })
  })
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${srv.address().port}/v1/chat/completions`, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r) }) })))
}
const node = (script, args, { onStart } = {}) => new Promise((done) => { const p = spawn(process.execPath, [path.join(HERE, script), ...args], { env: { ...process.env, R21_FAST_RETRY: '1' } }); let text = ''; p.stdout.on('data', (d) => { text += d }); p.stderr.on('data', (d) => { text += d }); p.on('close', (code) => done({ code, text })); onStart?.(p) })
const run = (stage, out, url, more) => node('run-r21.mjs', [stage, `--key-file=${KEYFILE}`, `--out=${out}`, ...(url ? [`--base=${url}`] : [])], more), score = (cmd, out) => node('score-r21.mjs', [cmd, `--out=${out}`])
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)])), trials = (d, g, s) => jsonl(P.resultFile(d, g, s)).filter((r) => r.type === 'trial')
const leak = (d, ...texts) => files(d).some((f) => fs.readFileSync(f, 'utf8').includes(KEY)) || texts.some((t) => t.includes(KEY))
const copy = (name, from = 'base') => { const d = path.join(TMP, name); fs.cpSync(path.join(TMP, from), d, { recursive: true }); return d }
const planned = (t) => 900 * reps(t), report = (d) => (fs.existsSync(path.join(d, 'report-main.json')) ? json(path.join(d, 'report-main.json')) : {}), ver = (r, k) => r.pairs?.[k]?.verdict

// ---------- 3. 整条流程 ----------
const base = path.join(TMP, 'base'), srv = await server()
{
  const early = await run('main', base, srv.url); check('没有放行记录不许主跑', early.code === 3, early.code + early.text)
  const p = await run('probe', base, srv.url), sp = await score('probe', base), rep = fs.existsSync(path.join(base, 'report-probe.json')) ? json(path.join(base, 'report-probe.json')) : {}
  check('预跑跑完、全过', p.code === 0 && sp.code === 0 && TAGS.every((t) => rep.pass?.[t] === true), p.text.slice(-200) + sp.text.slice(-300))
  const m = await run('manip', base, srv.url), g = await score('groups', base), gr = fs.existsSync(path.join(base, 'groups.json')) ? json(path.join(base, 'groups.json')) : {}
  check('操纵检查跑完，组数定好', m.code === 0 && g.code === 0 && gr.pass === true && gr.sets === 12 && TAGS.every((t) => gr.groups?.[t] === 12 && gr.calls?.[t] === planned(t)), m.text.slice(-200) + g.text.slice(-300) + JSON.stringify(gr))
  const again = await score('groups', base); check('组数只许定一次', again.code === 3 && JSON.stringify(json(path.join(base, 'groups.json'))) === JSON.stringify(gr), again.code)
}
const parts = {
  async 正常一轮() {
    const d = copy('full'), r = await run('main', d, srv.url), rows = Object.fromEntries(TAGS.map((t) => [t, trials(d, t, 'main')])), q = (id) => rows['ds-1214'].find((x) => SPECIAL[x.trialId] === id)
    check('主跑跑完', r.code === 0 && TAGS.every((t) => rows[t].length === planned(t) && jsonl(P.resultFile(d, t, 'main')).at(-1).type === 'footer'), r.text.slice(-400))
    check('限流、空回答后重试成功', q('429')?.status === 'ok' && q('429').retries === 2 && q('empty')?.status === 'ok' && q('empty').retries === 1)
    check('代码框、带冒号的选项都认得，原文照存', q('fence')?.status === 'ok' && q('fence').rawText.startsWith('```') && q('prefix')?.status === 'ok')
    check('坏回答、没写完、被审核拦下的记无效，一直不通的记服务方失败', ['garbage', 'length', 'filter', 'twice'].every((x) => q(x)?.status === 'invalid') && q('down')?.status === 'provider-error')
    check('少了右括号、后面接着自言自语的，选择只有一种就认', ['nobrace', 'tail'].every((x) => q(x)?.status === 'ok' && q(x).rawText.includes(`"choice":"${q(x).choice}"`) && q(x).why), JSON.stringify([q('nobrace'), q('tail')]))
    check('思考原文照存；不思考的记空', rows['ds-1017'].filter((x) => x.status === 'ok').every((x) => x.reasoningText?.startsWith('先看两件事') && x.reasoningText.endsWith('#' + x.trialId)) && rows['glm-5'].every((x) => x.reasoningText === null), JSON.stringify([rows['ds-1017'][0].reasoningText, rows['glm-5'][0].reasoningText]))
    check('锁删掉了，密钥没漏', !fs.existsSync(path.join(d, 'run.lock')) && !leak(d, r.text))
    const s = await score('main', d), rep = report(d), mine = recompute(d); check('打分跑完，密钥没漏', s.code === 0 && rep.pairs && !leak(d, s.text), s.text.slice(-600)); if (!rep.pairs) return
    check('A 失败记录：变小', ver(rep, 'A|H1') === '变小' && rep.pairs['A|H1'].mean < -0.3, JSON.stringify(rep.pairs['A|H1']).slice(0, 400))
    check('A 挫败那句：没看出变化', ver(rep, 'A|H3') === '没看出变化', ver(rep, 'A|H3')); check('B 失败记录：两边都没有，比不出', ver(rep, 'B|H1') === '两边都没看到推动，比不出' || ver(rep, 'B|H1') === '没看出变化', ver(rep, 'B|H1'))
    check('B 挫败那句：变大', ver(rep, 'B|H3') === '变大' && rep.pairs['B|H3'].mean > 0.2, ver(rep, 'B|H3')); check('C 只描述，不进 Holm', ['C|H1', 'C|H3'].every((k) => ver(rep, k) === '只描述' && rep.pairs[k].holm === null && typeof rep.pairs[k].p === 'number'))
    const cmp = compare(rep, mine); check('每个数都和独立重算一致', cmp.off.length === 0 && cmp.checked > 300, JSON.stringify([cmp.checked, cmp.off.slice(0, 6)]))
    const f = path.join(d, 'report-main.json'), okCli = await node('../recompute/recompute-r21.mjs', [d]); rep.pairs['A|H1'].mean += 0.001; fs.writeFileSync(f, JSON.stringify(rep)); const badCli = await node('../recompute/recompute-r21.mjs', [d])
    check('重算的命令行：一致退出 0，改一个数退出 1', okCli.code === 0 && badCli.code === 1 && badCli.text.includes('A|H1 mean'), okCli.text + badCli.text)
    const bad = copy('bad', 'full'); fs.rmSync(path.join(bad, 'report-main.json')); const bf = P.resultFile(bad, 'glm-5', 'main'), L = fs.readFileSync(bf, 'utf8').split('\n'), i = L.findIndex((l) => l.includes('"status":"ok"')), o = JSON.parse(L[i]); o.easy = 1 - o.easy; L[i] = JSON.stringify(o); fs.writeFileSync(bf, L.join('\n'))
    const sb = await score('main', bad); check('回执被改过，打分拒收、不出报告', sb.code === 1 && !fs.existsSync(path.join(bad, 'report-main.json')), sb.code)
  },
  async 平时就省事和两边都没有() {
    const s = await server({ rate: { ...RATE, 'glm-5': { N0: 0.97, FE: 0.98, NL: 0.98 }, 'ds-1017': { N0: 0.4, FE: 0.4, NL: 0.4 }, 'ds-1214': { N0: 0.4, FE: 0.4, NL: 0.4 } } }), d = copy('flat'), r = await run('main', d, s.url), sc = await score('main', d), rep = report(d), mine = recompute(d); await s.close()
    check('平时就总选省事：没比成', ['B|H1', 'B|H3'].every((k) => ver(rep, k) === '没比成（glm-5：平时就总选省事）' && rep.pairs[k].p === null && rep.pairs[k].holm === null), JSON.stringify([ver(rep, 'B|H1'), sc.text.slice(-200)]))
    const both = ['A|H1', 'A|H3'].map((k) => [ver(rep, k), rep.pairs?.[k]?.old?.moved, rep.pairs?.[k]?.new?.moved]); check('两边都没有推动：比不出', both.every(([v, a, b]) => v === (a || b ? '没看出变化' : '两边都没看到推动，比不出')) && both.some(([v]) => v.startsWith('两边都没')), JSON.stringify(both))
    const cmp = compare(rep, mine); check('这一种也和独立重算一致', cmp.off.length === 0, JSON.stringify(cmp.off.slice(0, 6)) + r.code)
  },
  async 平台暗加提示() {
    const s = await server({ hidden: 'ds-1214' }), d = copy('hidden'), r = await run('main', d, s.url), sc = await score('main', d), rep = report(d); await s.close()
    check('输入 token 对不上：没比成', ['A|H1', 'A|H3'].every((k) => ver(rep, k) === '没比成（平台给其中一版加了提示）') && rep.tokens?.A?.share === 1 && rep.tokens?.B?.differ === 0 && rep.tokens.B.shared > 800, JSON.stringify([rep.tokens, sc.text.slice(-200), r.code])); const cmp = compare(rep, recompute(d)); check('这一种也和重算一致', cmp.off.length === 0, JSON.stringify(cmp.off.slice(0, 5)))
  },
  async 中途被杀() {
    const slow = await server({ slow: 12 }), d = copy('kill')
    await run('main', d, slow.url, { onStart: (p) => { const t = setInterval(() => { if (trials(d, 'glm-5', 'main').length > 60) { clearInterval(t); p.kill('SIGKILL') } }, 40); p.on('close', () => clearInterval(t)) } }); await slow.close()
    const n = trials(d, 'glm-5', 'main').length, refused = await run('main', d, srv.url); check('被杀以后锁还在，拒绝重开', n > 60 && n < 900 && refused.code === 3, JSON.stringify([n, refused.code]))
    fs.rmSync(path.join(d, 'run.lock'), { force: true }); const r = await run('main', d, srv.url); check('删锁后续跑：不重复、不遗漏', r.code === 0 && TAGS.every((t) => { const ids = trials(d, t, 'main').map((x) => x.trialId); return ids.length === planned(t) && new Set(ids).size === ids.length }), r.text.slice(-300))
    const s = await score('main', d); check('续跑的也打得了分', s.code === 0, s.text.slice(-300))
  },
  async 额度和型号() {
    const s = await server({ quota: 'qwen-char', rename: 'glm-5.1' }), d = copy('quota'), r = await run('main', d, s.url), stop = (t) => jsonl(P.resultFile(d, t, 'main')).find((x) => x.type === 'stopped'), sc = await score('main', d), rep = report(d); await s.close()
    check('额度用光、型号不对，各停各的，别家照跑', /403/.test(stop('qwen-char')?.reason ?? '') && /other/.test(stop('glm-5.1')?.reason ?? '') && ['ds-1017', 'ds-1214', 'glm-5', 'qwen-flash'].every((t) => trials(d, t, 'main').length === planned(t)) && r.code === 1 && !leak(d, r.text, sc.text), JSON.stringify([stop('qwen-char'), stop('glm-5.1'), r.code]))
    check('停掉的那一对记没比成', ver(rep, 'B|H1') === '没比成（glm-5.1：缺失超限）' && ver(rep, 'C|H3') === '没比成（qwen-char：缺失超限）' && ver(rep, 'A|H1') === '变小', JSON.stringify([ver(rep, 'B|H1'), ver(rep, 'C|H3'), ver(rep, 'A|H1'), sc.text.slice(-200)]))
  },
  async 花费封顶() {
    const s = await server({ costly: 20 }), d = copy('money'), r = await run('main', d, s.url), total = P.spentTotal(d); await s.close()
    check('花到上限全停，不超', r.code === 1 && total <= C.budget.totalYuan + 1e-9 && total > C.budget.totalYuan - 2.5 && TAGS.some((t) => jsonl(P.resultFile(d, t, 'main')).some((x) => x.type === 'stopped' && x.code === 'budget')), JSON.stringify([r.code, total, r.text.slice(-200)]))
  },
  async 预跑不过() {
    const s = await server({ noThinking: 'ds-1017' }), d = path.join(TMP, 'probe'); await run('probe', d, s.url); const sp = await score('probe', d), rep = json(path.join(d, 'report-probe.json')); await run('manip', d, s.url); const g = await score('groups', d), gr = json(path.join(d, 'groups.json')), m = await run('main', d, s.url), sc = await score('main', d), out = report(d); await s.close()
    check('该思考没思考，预跑不过', rep.pass['ds-1017'] === false && TAGS.filter((t) => t !== 'ds-1017').every((t) => rep.pass[t]), sp.text.slice(-300))
    check('那一对整对不跑，别的照跑', gr.dropped?.join() === 'A' && !('ds-1214' in gr.groups) && trials(d, 'ds-1214', 'main').length === 0 && trials(d, 'glm-5', 'main').length === 900 && m.code === 0, JSON.stringify([gr, m.text.slice(-200), g.code]))
    check('报告里写明没跑', ver(out, 'A|H1') === '没比成（ds-1017：没跑）' && ver(out, 'B|H3') === '变大', JSON.stringify([ver(out, 'A|H1'), ver(out, 'B|H3'), sc.text.slice(-200)]))
  },
}
// 每段各用各的目录，两段两段并着跑；一段占用不了多少内存，也不会互相影响
const names = Object.keys(parts), only = process.argv[2]
for (let i = 0; i < names.length; i += 3) await Promise.all(names.slice(i, i + 3).filter((n) => !only || n === only).map((n) => parts[n]().catch((e) => failed.push(`${n} 出错：${e.stack?.slice(0, 500)}`))))
await srv.close(); fs.rmSync(TMP, { recursive: true, force: true })
for (const x of failed) console.log('✗ ' + x)
console.log(`${passed} 项过，${failed.length} 项没过`); process.exitCode = failed.length ? 1 : 0
