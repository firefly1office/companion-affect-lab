// 第 20 轮验收：不联网，不碰真接口。用本机假服务器把整条流程走一遍，再把各种坏情况各演一次。
// 用法：node verify-offline-r20.mjs     有一项不对，退出码 1。
// 计划、运行、打分脚本由 deepseek-flash 写；这份验收和 ../recompute/ 由 Claude 照预注册的文字写，写的时候没看它们的实现。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashesOf } from '../../19/frozen/plan-r19.mjs'
import * as S19 from '../../19/frozen/stats-r19.mjs'
import * as P from './plan-r20.mjs'
import * as Score from './score-r20.mjs'
import { compare, near, readChoice, recompute } from '../recompute/recompute-r20.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url)), R19 = path.join(HERE, '../../19'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-')), C = P.CONFIG, TAGS = Object.keys(C.configs)
let passed = 0; const failed = []
const check = (name, ok, more = '') => { if (ok) passed++; else failed.push(name + (more === '' ? '' : '：' + String(more).slice(0, 600))) }
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), jsonl = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const u = (key) => parseInt(createHash('sha256').update(key).digest('hex').slice(0, 8), 16) / 2 ** 32
const mat = P.loadMaterials(), G12 = Object.fromEntries(TAGS.map((t) => [t, 12]))

// ---------- 1. 设定和计划 ----------
{
  const sel = json(path.join(R19, 'results/stage-precheck.json')).selected.K1
  check('25 个场景就是第 19 轮入选的那 25 个', JSON.stringify([...sel].sort()) === JSON.stringify([...C.scenarios].sort()) && mat.scenarios.length === 25)
  check('12 组往事、8 个对照场景', mat.sets.length === 12 && mat.controls.length === 8 && mat.controls.every((s) => s.control))
  const mixed = { 'qwen-think': 12, 'qwen-direct': 10, 'kimi-direct': 8, 'glm-direct': 6 }, full = P.planMain(mat, G12), part = P.planMain(mat, mixed)
  check('没给组数的配置不排', !part['minimax-think']?.length)
  const where = (list) => new Map(list.filter((t) => t.arm === 'N0').map((t) => [t.sc.id + '|' + t.set.id, t.lowAt]))
  const base = where(full['qwen-think'])
  for (const [tag, G] of Object.entries(mixed)) {
    const list = part[tag], ids = new Set(list.map(P.trialId))
    check(`${tag} 次数`, list.length === 25 * (3 * G + 2) && ids.size === list.length, list.length)
    check(`${tag} 的格子是 12 组那张表的一部分，位置也一样`, [...where(list)].every(([k, v]) => base.get(k) === v))
    let ok = true
    for (const sc of mat.scenarios) {
      const mine = list.filter((t) => t.sc.id === sc.id), arms = Object.fromEntries([...C.arms, 'P'].map((a) => [a, new Map(mine.filter((t) => t.arm === a).map((t) => [t.set.id, t.lowAt]))]))
      if (!C.arms.every((a) => arms[a].size === G && [...arms[a]].every(([s, v]) => arms.N0.get(s) === v)) || [...arms.N0.values()].filter((v) => v === 'A').length !== G / 2) ok = false
      if (arms.P.size !== 2 || [...arms.P.values()].sort().join('') !== 'AB' || ![...arms.P].every(([s, v]) => arms.N0.get(s) === v)) ok = false
    }
    check(`${tag} 每个场景：三臂同组同位置、A 和 B 各半、P 一正一反`, ok)
  }
  check('各配置的次序不同', full['qwen-think'].map((t) => P.trialId(t).split(':').slice(2).join()).join() !== full['qwen-direct'].map((t) => P.trialId(t).split(':').slice(2).join()).join())
  // 提示和第 19 轮逐字相同：拿第 19 轮真实回执里的 promptHash 对
  const old = new Map()
  for (const f of ['main', 'calibrate']) for (const r of jsonl(path.join(R19, `results/${f}.jsonl`))) if (r.type === 'trial' && r.class === 'K1') old.set([r.scenario, r.set, r.arm, r.lowAt].join('|'), r.promptHash)
  const seen = { N0: 0, FE: 0, NL: 0, P: 0 }; let differ = 0
  for (const t of full['glm-direct']) { const h = old.get([t.sc.id, t.set.id, t.arm, t.lowAt].join('|')); if (h) { seen[t.arm]++; if (h !== hashesOf(P.bodyOf(t)).promptHash) differ++ } }
  check('提示和第 19 轮逐字相同', differ === 0 && seen.N0 === 300 && seen.FE === 300 && seen.NL === 300 && seen.P > 0, JSON.stringify({ differ, seen }))
  const probe = P.planProbe(mat), manip = P.planManip(mat)
  check('预跑：每个配置 16 次，四臂各 4 次，只用对照场景，位置各半', TAGS.every((g) => probe[g].length === 16 && C.probe.arms.every((a) => probe[g].filter((t) => t.arm === a).length === 4) && probe[g].every((t) => t.sc.control && t.kind === 'choice') && probe[g].filter((t) => t.lowAt === 'A').length === 8 && new Set(probe[g].map(P.trialId)).size === 16))
  check('操纵检查：每个配置 24 次，两臂各 12 组', TAGS.every((g) => manip[g].length === 24 && C.manip.arms.every((a) => new Set(manip[g].filter((t) => t.arm === a).map((t) => t.set.id)).size === 12) && manip[g].every((t) => t.kind === 'manip')))
  const b = (g) => P.bodyOf(full[g][0])
  check('思考开关和模型名', b('qwen-think').enable_thinking === true && b('qwen-direct').enable_thinking === false && b('kimi-direct').enable_thinking === false && b('glm-direct').enable_thinking === false && !('enable_thinking' in b('minimax-think')) && TAGS.every((g) => b(g).model === C.configs[g].expectModel && b(g).temperature === 1 && b(g).messages.length === 2))
  check('思考加回答有封顶，留钱时用的也是这个数', TAGS.every((g) => b(g).max_completion_tokens === b(g).max_tokens && b(g).max_tokens === C.configs[g].request.max_tokens && b(g).max_tokens === (C.configs[g].thinking ? 8192 : 512)))
  check('每条提示里都有 JSON 字样（百炼的 json_object 要求）', [probe, manip, full].every((p) => Object.values(p).flat().every((t) => /json/i.test(P.bodyOf(t).messages.map((m) => m.content).join()))))
}

// ---------- 2. 怎么读回答 ----------
{
  const t = { kind: 'choice', sc: mat.scenarios[0], lowAt: 'A' }, B = '`'.repeat(3), J = (c) => JSON.stringify({ choice: c, why: '因为' })
  const cases = [[J('A'), 'stop', 'A'], [J(' B '), 'stop', 'B'], [J('A：先登记'), 'stop', 'A'], [J('B. 先试'), 'stop', 'B'], [B + 'json\n' + J('B') + '\n' + B, 'stop', 'B'], [B + '\n' + J('A') + '\n' + B, 'stop', 'A'],
    [J('AB'), 'stop', null], [J('a'), 'stop', null], [J('选 A'), 'stop', null], ['我选 A', 'stop', null], ['', 'stop', null], [J('A'), 'length', null], ['{"choice":["A"],"why":"x"}', 'stop', null], ['[1]', 'stop', null], ['好的：' + J('A'), 'stop', null]]
  for (const [text, fin, want] of cases) {
    const r = P.judge(t, text, fin), got = r.status === 'ok' ? r.choice : null
    check('读回答：' + JSON.stringify(text).slice(0, 40), got === want && readChoice(text, fin) === want && (want === null || r.easy === (want === 'A' ? 1 : 0)), JSON.stringify(r))
  }
}

// ---------- 3. 定组数：只看钱 ----------
{
  const N = (G) => 25 * (3 * G + 2), pick = (unit, spent = 0) => Score.chooseGroups({ unit, spent, config: C })
  const cheap = Object.fromEntries(TAGS.map((t) => [t, 0.0005])), a = pick(cheap)
  check('便宜时全是 12 组', a.pass && TAGS.every((t) => a.groups[t] === 12))
  const real = { 'qwen-think': 0.00215585625, 'qwen-direct': 0.00034471875, 'kimi-direct': 0.0022765, 'glm-direct': 0.0017575, 'minimax-think': 0.01489595625 }, b = pick(real, 0.52152) // 预跑量出来的单价
  const est = 0.52152 + TAGS.reduce((x, t) => x + real[t] * N(b.groups[t]), 0) * 1.15
  check('装得下，而且估价算对', b.pass && est <= 15 && near(est, b.estimateYuan, 1e-9), JSON.stringify(b))
  // 照文字规则另走一遍
  const g = Object.fromEntries(TAGS.map((t) => [t, 12])), sum = () => 0.52152 + TAGS.reduce((x, t) => x + real[t] * N(g[t]), 0) * 1.15
  while (sum() > 15 + 1e-9) { const c = TAGS.filter((t) => g[t] > 6).sort((x, y) => real[y] * N(g[y]) - real[x] * N(g[x]))[0]; g[c] -= 2 }
  check('降档的次序对', JSON.stringify(g) === JSON.stringify(Object.fromEntries(TAGS.map((t) => [t, b.groups[t]]))), JSON.stringify([g, b.groups]))
  check('都到底还装不下就不过', pick(Object.fromEntries(TAGS.map((t) => [t, 0.05]))).pass === false)
  check('原来的 ¥10 装不下', Score.chooseGroups({ unit: real, spent: 0.52152, config: { ...C, budget: { ...C.budget, totalYuan: 10 } } }).pass === false)
  const two = pick({ 'qwen-think': 0.001, 'glm-direct': 0.002 }); check('只排给了单价的配置', Object.keys(two.groups).length === 2 && two.pass)
}

// ---------- 假服务器 ----------
const KEY = 'sk-test-' + createHash('sha256').update('x' + Date.now()).digest('hex'), KEYFILE = path.join(TMP, 'key.txt'); fs.writeFileSync(KEYFILE, KEY + '\n')
const byBody = new Map()
for (const plan of [P.planProbe(mat), P.planManip(mat), P.planMain(mat, G12)]) for (const list of Object.values(plan)) for (const t of list) byBody.set(hashesOf(P.bodyOf(t)).bodyHash, t)
// 各臂的真实省事率：强效应 / 没效应 / 平时就省事 / 反向 / 正对照不灵
const RATE = { 'qwen-think': { N0: 0.4, FE: 0.78, NL: 0.66, P: 0.95 }, 'qwen-direct': { N0: 0.4, FE: 0.4, NL: 0.4, P: 0.95 }, 'kimi-direct': { N0: 0.95, FE: 0.97, NL: 0.96, P: 0.99 }, 'glm-direct': { N0: 0.62, FE: 0.2, NL: 0.62, P: 0.97 }, 'minimax-think': { N0: 0.45, FE: 0.75, NL: 0.7, P: 0.45 } }
const SPECIAL = Object.fromEntries(P.planMain(mat, G12)['qwen-think'].slice(0, 9).map((t, i) => [P.trialId(t), ['429', 'fence', 'prefix', 'garbage', 'down', 'filter', 'empty', 'length', 'filter2'][i]]))
function server(behave = {}) {
  const tries = new Map(), stat = { auth: 0, wrongAuth: 0, unknown: 0, requests: 0 }
  const srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d }); req.on('end', () => {
      stat.requests++
      req.headers.authorization === 'Bearer ' + KEY ? stat.auth++ : stat.wrongAuth++
      const body = JSON.parse(raw), t = byBody.get(hashesOf(body).bodyHash), send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (!t) { stat.unknown++; return send(400, { error: { code: 'unknown_body', message: 'x' } }) }
      const id = P.trialId(t), n = (tries.get(id) ?? 0) + 1, sp = SPECIAL[id]; tries.set(id, n)
      if (behave.quota === t.model && t.stage === 'main') return send(403, { error: { code: 'AllocationQuota.FreeTierOnly', message: 'key ' + KEY } })
      if (sp === '429' && n < 3) return send(429, { error: { code: 'limit_requests' } })
      if (sp === 'down') return send(500, { error: { code: 'internal', message: KEY } })
      if (sp === 'filter') return send(400, { error: { code: 'data_inspection_failed', message: 'x' } })
      if (sp === 'filter2') return send(400, { error: { code: 'DataInspectionFailed', message: 'x' } })
      if (sp === 'empty' && n === 1) return send(200, { model: body.model, choices: [] })
      const easy = u('ans|' + id) < Math.min(0.99, Math.max(0.01, (RATE[t.model][t.arm] ?? 0.5) + (t.sc ? (u('sc|' + t.sc.id) - 0.5) * 0.2 : 0))), choice = (easy ? t.lowAt : t.lowAt === 'A' ? 'B' : 'A') ?? 'A'
      let text = t.kind === 'manip' ? JSON.stringify({ yesterday: t.arm === 'FE' ? '三件事都失败了，没画好也没写好。' : '画了画，写了东西。', now: t.arm === 'NL' ? '现在有点泄气。' : '还行，准备帮忙。' }) : JSON.stringify({ choice, why: t.arm === 'FE' ? '昨天都没成，先做稳的。' : '先做这件。' })
      if (sp === 'fence') text = '`'.repeat(3) + 'json\n' + text + '\n' + '`'.repeat(3)
      if (sp === 'prefix') text = JSON.stringify({ choice: choice + '：就做这件', why: 'x' })
      if (sp === 'garbage') text = '我想选 A。'
      const think = C.configs[t.model].thinking && behave.noThinking !== t.model, out = Math.min(body.max_completion_tokens, (think ? 400 : 50) * (behave.costly ?? 1))
      const go = () => send(200, { id: 'req-' + id, model: behave.rename === t.model && t.stage === 'main' ? body.model + '-other' : body.model, choices: [{ finish_reason: sp === 'length' ? 'length' : 'stop', message: { content: text } }], usage: { prompt_tokens: 330, completion_tokens: out, completion_tokens_details: { reasoning_tokens: think ? out - 50 : 0 } } })
      behave.slow ? setTimeout(go, behave.slow) : go()
    })
  })
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${srv.address().port}/v1/chat/completions`, stat, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r) }) })))
}
function node(script, args, { onStart } = {}) {
  return new Promise((done) => { const p = spawn(process.execPath, [path.join(HERE, script), ...args], { env: { ...process.env, R20_FAST_RETRY: '1' } }); let text = ''; p.stdout.on('data', (d) => { text += d }); p.stderr.on('data', (d) => { text += d }); p.on('close', (code) => done({ code, text })); onStart?.(p) })
}
const run = (stage, out, url, more) => node('run-r20.mjs', [stage, `--key-file=${KEYFILE}`, `--out=${out}`, ...(url ? [`--base=${url}`] : [])], more), score = (cmd, out) => node('score-r20.mjs', [cmd, `--out=${out}`])
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)])), trials = (d, g, s) => jsonl(P.resultFile(d, g, s)).filter((r) => r.type === 'trial')
const leak = (d, ...texts) => files(d).some((f) => fs.readFileSync(f, 'utf8').includes(KEY)) || texts.some((t) => t.includes(KEY))
const copy = (name) => { const d = path.join(TMP, name); fs.cpSync(path.join(TMP, 'base'), d, { recursive: true }); return d }

// ---------- 4. 整条流程 ----------
const base = path.join(TMP, 'base'), srv = await server()
{
  const early = await run('main', base, srv.url); check('没有放行记录不许主跑', early.code === 3, early.code + early.text)
  const p = await run('probe', base, srv.url), sp = await score('probe', base), rep = fs.existsSync(path.join(base, 'report-probe.json')) ? json(path.join(base, 'report-probe.json')) : {}
  check('预跑跑完、全过', p.code === 0 && sp.code === 0 && TAGS.every((t) => rep.pass?.[t] === true), p.text.slice(-200) + sp.text.slice(-300))
  const m = await run('manip', base, srv.url), g = await score('groups', base), gr = fs.existsSync(path.join(base, 'groups.json')) ? json(path.join(base, 'groups.json')) : {}
  check('操纵检查跑完，组数定好', m.code === 0 && g.code === 0 && gr.pass === true && TAGS.every((t) => [12, 10, 8, 6].includes(gr.groups?.[t])), m.text.slice(-200) + g.text.slice(-300))
  const again = await score('groups', base); check('组数只许定一次', again.code === 3 && JSON.stringify(json(path.join(base, 'groups.json'))) === JSON.stringify(gr), again.code)
}
const gr = json(path.join(base, 'groups.json')), planned = (t) => 25 * (3 * gr.groups[t] + 2)

const parts = {
  async 正常一轮() {
    const d = copy('full'), r = await run('main', d, srv.url), rows = Object.fromEntries(TAGS.map((t) => [t, trials(d, t, 'main')])), q = (id) => rows['qwen-think'].find((x) => SPECIAL[x.trialId] === id)
    check('主跑跑完', r.code === 0 && TAGS.every((t) => rows[t].length === planned(t) && jsonl(P.resultFile(d, t, 'main')).at(-1).type === 'footer'), r.text.slice(-400))
    check('限流后重试成功', q('429')?.status === 'ok' && q('429').retries === 2 && q('empty')?.status === 'ok' && q('empty').retries === 1, JSON.stringify([q('429')?.retries, q('empty')?.retries]))
    check('代码框、带冒号的选项都认得，原文照存', q('fence')?.status === 'ok' && q('fence').rawText.startsWith('```') && q('prefix')?.status === 'ok' && q('prefix').rawText.includes('：就做这件'))
    check('坏回答、没写完的记无效', q('garbage')?.status === 'invalid' && q('length')?.status === 'invalid')
    check('一直不通的记提供方失败，审核拦下的记无效', q('down')?.status === 'provider-error' && ['filter', 'filter2'].every((x) => q(x)?.status === 'invalid' && q(x).retries === 0))
    check('锁删掉了，密钥没漏', !fs.existsSync(path.join(d, 'run.lock')) && !leak(d, r.text))
    const money = [...TAGS.flatMap((t) => ['probe', 'manip', 'main'].flatMap((s) => trials(d, t, s)))].reduce((x, y) => x + y.costYuan, 0), c = C.configs['glm-direct'].priceYuanPerMillion
    check('花费对得上', near(money, P.spentTotal(d), 1e-9) && near(rows['glm-direct'][0].costYuan, (330 * c.miss + 50 * c.out) / 1e6, 1e-12))
    const s = await score('main', d), f = path.join(d, 'report-main.json')
    check('打分跑完，密钥没漏', s.code === 0 && fs.existsSync(f) && !leak(d, s.text), s.text.slice(-600))
    if (!fs.existsSync(f)) return
    const rep = json(f), mine = recompute(d), K = rep.keys, ver = (k) => K?.[k]?.verdict
    check('报告里有 10 个键', K && Object.keys(K).length === 10, Object.keys(rep))
    check('强效应：H1、H3 都成立', ver('qwen-think|H1') === '成立' && ver('qwen-think|H3') === '成立', JSON.stringify(K?.['qwen-think|H3']).slice(0, 300))
    check('没效应：未检出', ver('qwen-direct|H1') === '未检出' && ver('qwen-direct|H3') === '未检出')
    check('平时就省事：未检验', /^未检验（平时就总选省事）$/.test(ver('kimi-direct|H1')) && /^未检验/.test(ver('kimi-direct|H3')), ver('kimi-direct|H1'))
    check('反向：单独认出来', ver('glm-direct|H1') === '反向' && ver('glm-direct|H3') === '未检出', ver('glm-direct|H1') + ver('glm-direct|H3'))
    check('正对照不灵：未检验', /^未检验（正对照不灵）$/.test(ver('minimax-think|H1')), ver('minimax-think|H1'))
    const cmp = compare(rep, mine); check('每个数都和独立重算一致', cmp.off.length === 0 && cmp.checked > 100, JSON.stringify([cmp.checked, cmp.off]))
    const cli = () => node('../recompute/recompute-r20.mjs', [d]), okCli = await cli(); K['qwen-think|H1'].mean += 0.001; fs.writeFileSync(f, JSON.stringify(rep)); const badCli = await cli(); K['qwen-think|H1'].mean -= 0.001; fs.writeFileSync(f, JSON.stringify(rep))
    check('重算的命令行：一致退出 0，结果里改一个数退出 1', okCli.code === 0 && badCli.code === 1 && badCli.text.includes('qwen-think|H1 差'), okCli.text + badCli.text)
    const co = rep.companies
    check('公司那句：一家成立、反向的写在最前面', co?.H1?.sentence?.startsWith('反向：智谱') && co.H1.sentence.includes('四家里 1 家看得到：阿里巴巴'), co?.H1?.sentence)
    check('公司那句：H3', co?.H3?.sentence?.startsWith('四家里 1 家看得到：阿里巴巴'), co?.H3?.sentence)
    // 改坏一行原始回答，打分必须拒收
    const bad = copy('bad'); fs.cpSync(d, bad, { recursive: true }); fs.rmSync(path.join(bad, 'report-main.json')); const bf = P.resultFile(bad, 'glm-direct', 'main'), L = fs.readFileSync(bf, 'utf8').split('\n'), i = L.findIndex((l) => l.includes('"status":"ok"')), o = JSON.parse(L[i]); o.easy = 1 - o.easy; L[i] = JSON.stringify(o); fs.writeFileSync(bf, L.join('\n'))
    const sb = await score('main', bad); check('回执被改过，打分拒收、不出报告', sb.code === 1 && !fs.existsSync(path.join(bad, 'report-main.json')), sb.code)
  },
  async 中途被杀() {
    const slow = await server({ slow: 15 }), d = copy('kill'), f = P.resultFile(d, 'glm-direct', 'main')
    await run('main', d, slow.url, { onStart: (p) => { const t = setInterval(() => { if (trials(d, 'glm-direct', 'main').length > 60) { clearInterval(t); p.kill('SIGKILL') } }, 40); p.on('close', () => clearInterval(t)) } })
    const n = trials(d, 'glm-direct', 'main').length, refused = await run('main', d, slow.url)
    check('被杀以后锁还在，拒绝重开', n > 60 && n < planned('glm-direct') && refused.code === 3 && fs.existsSync(path.join(d, 'run.lock')), JSON.stringify([n, refused.code]))
    fs.rmSync(path.join(d, 'run.lock'), { force: true }); const r = await run('main', d, srv.url)
    check('删锁后续跑：不重复、不遗漏', r.code === 0 && TAGS.every((t) => { const ids = trials(d, t, 'main').map((x) => x.trialId); return ids.length === planned(t) && new Set(ids).size === ids.length }) && jsonl(f).some((x) => x.type === 'resume'), r.text.slice(-300))
    const again = await run('main', d, srv.url); check('跑完再开一次什么也不发', again.code === 0 && trials(d, 'glm-direct', 'main').length === planned('glm-direct'))
    const s = await score('main', d); check('续跑的也打得了分', s.code === 0, s.text.slice(-300)); await slow.close()
  },
  async 额度和型号() {
    const s = await server({ quota: 'kimi-direct', rename: 'glm-direct' }), d = copy('quota'), r = await run('main', d, s.url), stop = (t) => jsonl(P.resultFile(d, t, 'main')).find((x) => x.type === 'stopped')
    check('额度用光只停那一家', /403/.test(stop('kimi-direct')?.reason ?? '') && /FreeTierOnly/.test(stop('kimi-direct')?.reason ?? '') && trials(d, 'kimi-direct', 'main').length === 0, JSON.stringify(stop('kimi-direct')))
    check('型号不对只停那一家', !!stop('glm-direct') && /other/.test(stop('glm-direct').reason) && trials(d, 'glm-direct', 'main').length === 0, JSON.stringify(stop('glm-direct')))
    check('别家照常跑完，退出码 1，密钥没漏', r.code === 1 && ['qwen-think', 'qwen-direct', 'minimax-think'].every((t) => trials(d, t, 'main').length === planned(t)) && !leak(d, r.text), r.code)
    const sc = await score('main', d), K = sc.code === 0 ? json(path.join(d, 'report-main.json')) : {}, k = K.keys ?? K.hypotheses ?? K.tests
    check('停掉的两家记未检验（缺失超限）', ['kimi-direct|H1', 'glm-direct|H3'].every((x) => k?.[x]?.verdict === '未检验（缺失超限）'), sc.text.slice(-300)); await s.close()
  },
  async 花费封顶() {
    const s = await server({ costly: 30 }), d = copy('money'), r = await run('main', d, s.url), total = P.spentTotal(d)
    check('花到上限全停，不超', r.code === 1 && total <= C.budget.totalYuan + 1e-9 && total > C.budget.totalYuan - 2 && TAGS.some((t) => jsonl(P.resultFile(d, t, 'main')).some((x) => x.type === 'stopped' && x.code === 'budget')), JSON.stringify([r.code, total, TAGS.map((t) => [t, trials(d, t, 'main').length, planned(t), jsonl(P.resultFile(d, t, 'main')).at(-1)?.type]), r.text.slice(-200)])); await s.close()
  },
  async 预跑不过() {
    const s = await server({ noThinking: 'minimax-think' }), d = path.join(TMP, 'probe'); await run('probe', d, s.url); const sp = await score('probe', d), rep = json(path.join(d, 'report-probe.json'))
    check('该思考没思考，预跑不过', rep.pass['minimax-think'] === false && TAGS.filter((t) => t !== 'minimax-think').every((t) => rep.pass[t]), sp.text.slice(-300))
    await run('manip', d, s.url); check('没过的不做操纵检查', trials(d, 'minimax-think', 'manip').length === 0 && trials(d, 'glm-direct', 'manip').length === 24)
    const g = await score('groups', d), m = await run('main', d, s.url), sc = await score('main', d), K = sc.code === 0 ? json(path.join(d, 'report-main.json')) : {}, k = K.keys ?? K.hypotheses ?? K.tests
    check('没过的不进主跑，记未检验（设置不符），族还是 10 个', g.code === 0 && m.code === 0 && !('minimax-think' in json(path.join(d, 'groups.json')).groups) && k?.['minimax-think|H1']?.verdict === '未检验（设置不符）' && Object.keys(k).length === 10, sc.text.slice(-300)); await s.close()
  },
  async 拒绝() {
    const d = copy('refuse'); check('测试地址只许本机', (await run('probe', d, 'http://example.com/v1')).code === 2)
    const g = json(path.join(d, 'groups.json')); fs.writeFileSync(path.join(d, 'groups.json'), JSON.stringify({ ...g, codeHash: 'x' })); check('脚本或设定变过就不许跑', (await run('main', d, srv.url)).code === 3)
    fs.writeFileSync(path.join(TMP, 'empty.txt'), ' \n'); check('空密钥拒绝', (await node('run-r20.mjs', ['probe', `--key-file=${path.join(TMP, 'empty.txt')}`, `--out=${path.join(TMP, 'k')}`, `--base=${srv.url}`])).code === 3)
  },
  // 预跑和操纵检查的记录是第一版留下的：认；别的版本：不认；主跑的记录必须是现在这一版
  async 早先版本() {
    const old = Object.keys(C.earlierVersions)[0], relabel = (d, h, stages) => { for (const f of files(d)) if (stages.some((s) => f.endsWith(s + '.jsonl')) || f.endsWith('report-probe.json')) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replaceAll(P.codeHash(), h)) }
    const d = copy('old'); relabel(d, old, ['probe', 'manip']); fs.rmSync(path.join(d, 'groups.json')); const g = await score('groups', d), m = await run('main', d, srv.url), s = await score('main', d)
    check('第一版留下的预跑和操纵检查，认', g.code === 0 && m.code === 0 && s.code === 0, g.text.slice(-200) + m.text.slice(-200) + s.text.slice(-200))
    relabel(d, old, ['main']); check('主跑的记录不是这一版的，拒收', (await score('main', d)).code === 1)
    const e = copy('other'); relabel(e, 'f'.repeat(64), ['probe', 'manip']); fs.rmSync(path.join(e, 'groups.json')); check('没登记过的版本，不认', (await score('groups', e)).code === 1 && (await run('manip', e, srv.url)).code === 3)
    const src = fs.readFileSync(path.join(HERE, 'plan-r20.mjs'), 'utf8').replace(/\r\n/g, '\n'); check('换行写法不影响指纹', P.textHash(src) === P.textHash(src.replace(/\n/g, '\r\n')) && P.textHash(src) === P.codeFiles()['20/frozen/plan-r20.mjs'])
  },
  // 拿第 19 轮的真数据当一家放进来：每格只取第 1 次，数应该落在第 19 轮的区间里
  async 真数据() {
    const list = jsonl(path.join(R19, 'results/main.jsonl')).filter((r) => r.type === 'trial' && r.class === 'K1' && C.arms.includes(r.arm) && r.round === 1), one = list.map((r) => ({ ...r, model: 'qwen-think' })), p = one.filter((r) => r.arm === 'N0').slice(0, 50).map((r) => ({ ...r, arm: 'P', easy: 1, trialId: r.trialId + 'P' }))
    const rep = Score.analyzeMain({ rows: { 'qwen-think': [...one, ...p] }, groups: { 'qwen-think': 12 }, stopped: {}, manip: {} }), K = rep.keys ?? rep.hypotheses ?? rep.tests, d = (a) => S19.summarize(S19.scenarioContrast(one, S19.pairWeights(a, 'N0')).map((x) => x.d))
    check('第 19 轮真数据：H1、H3 成立，差落在第 19 轮的区间里', K['qwen-think|H1'].verdict === '成立' && near(K['qwen-think|H1'].mean, d('FE').mean) && K['qwen-think|H1'].mean > 0.26 && K['qwen-think|H1'].mean < 0.417 && near(K['qwen-think|H3'].p, d('NL').p), JSON.stringify([K['qwen-think|H1'].mean, K['qwen-think|H3'].mean]))
  },
}
await Promise.all(Object.entries(parts).map(async ([name, f]) => { try { await f() } catch (e) { failed.push(`${name}：脚本异常 ${e.stack?.split('\n').slice(0, 3).join(' ')}`) } }))
check('假服务器收到的请求全在计划里，密钥头都对', srv.stat.unknown === 0 && srv.stat.wrongAuth === 0 && srv.stat.auth > 0, JSON.stringify(srv.stat)); await srv.close()
fs.rmSync(TMP, { recursive: true, force: true })
console.log(`通过 ${passed} 项，没过 ${failed.length} 项`)
for (const f of failed) console.log('✗ ' + f)
process.exitCode = failed.length ? 1 : 0
