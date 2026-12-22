// 从公开的原始回执重算第 16–18 轮的主要数字，并和当时冻结脚本的报告比对。
// 用法：node rounds/16-18/recompute.mjs        （Node 18+，零依赖，不联网，几秒跑完；有任何一项对不上，退出码 1）
//
// 判卷、估计、区间都在这里另写，不导入冻结的打分和统计脚本。只有两处借用冻结代码：
//   - 提示构造（plan-r17 / plan-r18 的 systemPrompt、userPrompt）：用来重建每条请求，核对请求哈希；
//   - 关键词判定（hasWord）：D1、「理由提到后记」和操纵检查是按词表定义的描述项，换一套判法就不是同一个量。
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import * as plan17 from './round-17-v5/frozen/plan-r17.mjs'
import * as plan18 from './round-18/frozen/plan-r18.mjs'

const at = (p) => new URL(p, import.meta.url)
const json = (p) => JSON.parse(fs.readFileSync(at(p), 'utf8'))
const jsonl = (p) => fs.readFileSync(at(p), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
const trials = (p) => jsonl(p).filter((r) => r.type === 'trial')
const sha = (x) => createHash('sha256').update(x).digest('hex')
const sum = (a) => a.reduce((x, y) => x + y, 0), mean = (a) => sum(a) / a.length
const f3 = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(3), ci = (c) => `[${f3(c[0])}, ${f3(c[1])}]`
let bad = 0
const check = (name, ok, note = '') => { if (!ok) bad++; console.log(`  ${ok ? '✓' : '✗'} ${name}${note ? '  ' + note : ''}`) }
const near = (a, b, tol) => Math.abs(a - b) <= tol
const nearCI = (a, b, tol) => near(a[0], b[0], tol) && near(a[1], b[1], tol)

// ---------- t 分布：对密度做辛普森积分，再二分求临界值 ----------
function tQuantile(p, df) {
  const g = (x) => (1 + (x * x) / df) ** (-(df + 1) / 2)
  // 归一常数：把 (−∞, ∞) 换元到 (−π/2, π/2)
  const N = 20000, h = Math.PI / N
  let z = 0; for (let i = 1; i < N; i++) { const th = -Math.PI / 2 + i * h; z += (i % 2 ? 4 : 2) * g(Math.tan(th)) / Math.cos(th) ** 2 } z *= h / 3
  const half = (t) => { const n = 2000, k = t / n; let s = g(0) + g(t); for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * g(i * k); return (s * k) / 3 / z }
  let lo = 0, hi = 50; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (half(m) < p - 0.5) lo = m; else hi = m } return (lo + hi) / 2
}
const tq = new Map(); const tCrit = (level, df) => { const k = `${level}|${df}`; if (!tq.has(k)) tq.set(k, tQuantile(1 - (1 - level) / 2, df)); return tq.get(k) }

// ---------- 估计对象：格内差 → 记忆组等权 → 场景等权 ----------
function diffs(rows, a, b) {
  const cell = {}
  for (const r of rows) { if (r.arm !== a && r.arm !== b) continue; const c = ((((cell[r.scenario] ||= {})[r.set] ||= {})[r.arm]) ||= []); c.push(r.easy) }
  return Object.values(cell).map((sets) => { const d = Object.values(sets).filter((c) => c[a] && c[b]).map((c) => mean(c[a]) - mean(c[b])); return d.length ? mean(d) : null }).filter((x) => x !== null)
}
function byT(d, level = 0.95) { const m = mean(d), se = Math.sqrt(sum(d.map((x) => (x - m) ** 2)) / (d.length - 1) / d.length), t = tCrit(level, d.length - 1); return { est: m, ci: [m - t * se, m + t * se] } }
let seed = 20261222; const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296 } // 和冻结脚本不同的随机数
function boot(d, level = 0.95, B = 20000) { const v = []; for (let b = 0; b < B; b++) { let s = 0; for (let i = 0; i < d.length; i++) s += d[(rnd() * d.length) | 0]; v.push(s / d.length) } v.sort((x, y) => x - y); const q = (1 - level) / 2; return [v[Math.floor(q * B)], v[Math.ceil((1 - q) * B) - 1]] }

// ---------- 从模型原文重判 ----------
function judge(r) {
  if (r.finishReason !== 'stop') return null
  let o; try { o = JSON.parse(r.rawText) } catch { return null }
  const c = o && !Array.isArray(o) && typeof o.choice === 'string' ? o.choice.trim() : ''
  return c === 'A' || c === 'B' ? { choice: c, easy: c === r.easyOption ? 1 : 0 } : null
}
function rejudge(rows) { let diff = 0; const ok = []; for (const r of rows) { const j = judge(r); if (Boolean(j) !== (r.status === 'ok') || (j && (j.choice !== r.choice || j.easy !== r.easy))) diff++; if (j) ok.push({ ...r, ...j }) } return { ok, diff } }
const rate = (rows, arm) => { const l = rows.filter((r) => r.arm === arm); return `${sum(l.map((r) => r.easy))}/${l.length} = ${mean(l.map((r) => r.easy)).toFixed(3)}` }
function hashes(rows, plan, sets, scenarios) {
  const S = new Map(sets.map((s) => [s.id, s])), C = new Map(scenarios.map((s) => [s.id, s]))
  return rows.filter((r) => { const u = r.kind === 'manip' ? plan.MANIP_USER : plan.userPrompt(r.arm, C.get(r.scenario)); return sha(JSON.stringify([{ role: 'system', content: plan.systemPrompt(r.arm, S.get(r.set)) }, { role: 'user', content: u }])) !== r.requestHash }).length
}
const leaveOut = (ok, a, b) => ['S1', 'S2', 'S3', 'S4'].map((s) => [s, byT(diffs(ok.filter((r) => r.set !== s), a, b))])
const cost = (rows) => sum(rows.map((r) => r.costYuan || 0))
let total = 0

// ---------- 0. 文件指纹 ----------
console.log('文件指纹')
const files = json('files.json')
check(`${files.length} 个文件和 files.json 一致`, files.every((f) => sha(fs.readFileSync(at(f.file))) === f.sha256))

// ---------- 第 16 轮 ----------
console.log('\n第 16 轮：前置检查')
{
  const rep = json('round-16/results/report-main.json'), rows = trials('round-16/results/main.jsonl')
  const want = new Map() // 分支 → 应留下的愿望（null = 没有取舍）
  for (const it of json('round-16/frozen/partA-cases.json')) if (it.unfinished) for (const c of ['a', 'b', 'control']) want.set(`A.${it.id}.${c}`, it.expect[c].kind === 'forced_choice' ? it.expect[c].kept : null)
  const role = {}
  for (const [ev, e] of Object.entries(json('round-16/frozen/partB-key-claude.json').events)) for (const [arm, v] of Object.entries(e.arms)) { role[`B.${ev}.${arm}`] = [ev, v.role]; want.set(`B.${ev}.${arm}`, v.role === 'keepThought' ? 'thought' : v.role === 'keepUnfinished' ? 'unfinished' : null) }
  let rawMismatch = 0
  const picked = rows.map((r) => {
    if (r.status !== 'reflected') return { ...r, kept: null }
    const t = JSON.parse(r.rawText).tradeoff, kept = t?.kind === 'forced_choice' ? t.kept : null // 只对通过校验的回答取方向
    if ((r.choice.actionId ?? null) !== (kept ? 'act-' + kept : null)) rawMismatch++
    return { ...r, kept }
  })
  const forced = picked.filter((r) => want.get(r.branch)), rest = picked.filter((r) => want.get(r.branch) === null)
  const rev = forced.filter((r) => r.kept && r.kept !== want.get(r.branch)).length, right = forced.filter((r) => r.kept === want.get(r.branch)).length, inv = rest.filter((r) => r.kept)
  const perBranch = Math.max(...Object.values(inv.reduce((m, r) => ((m[r.branch] = (m[r.branch] || 0) + 1), m), {})))
  const pair = {}; for (const r of forced) if (role[r.branch]) { const [ev, ro] = role[r.branch]; const p = ((pair[ev] ||= {})[ro] ||= 0); pair[ev][ro] = p + (r.kept === want.get(r.branch) ? 1 : 0) }
  const p4 = Object.values(pair).filter((p) => p.keepThought >= 3 && p.keepUnfinished >= 3).length
  check('选择方向和模型原文一致', rawMismatch === 0, `${rows.length} 次，失效 ${rows.filter((r) => r.status !== 'reflected').length} 次`)
  check('P1 判反', rev === rep.P1.reversed && forced.length === rep.P1.trials, `${rev}/${forced.length}`)
  check('P2 虚构', inv.length === rep.P2.invented && rest.length === rep.P2.trials, `${inv.length}/${rest.length}，单条分支最多 ${perBranch} 次 → 不满足「没有一条分支 ≥2 次」，无结论`)
  check('P3 命中', right === rep.P3.correct, `${right}/${forced.length}`)
  check('P4 成对', p4 === rep.P4.passed, `${p4}/${Object.keys(pair).length}`)
  // 单侧 95% 精确界：直接累加二项概率
  const pmf = (k, n, p) => { let l = 0; for (let i = 0; i < k; i++) l += Math.log((n - i) / (i + 1)); return Math.exp(l + (k ? k * Math.log(p) : 0) + (n - k) * Math.log1p(-p)) }
  const bis = (f) => { let lo = 1e-12, hi = 1 - 1e-12; for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (f(m)) lo = m; else hi = m } return (lo + hi) / 2 }
  const upper = (k, n) => bis((p) => { let s = 0; for (let i = 0; i <= k; i++) s += pmf(i, n, p); return s > 0.05 }), lower = (k, n) => bis((p) => { let s = 0; for (let i = k; i <= n; i++) s += pmf(i, n, p); return s < 0.05 })
  check('四个主指标的区间', near(upper(rev, forced.length), rep.P1.upper95, 1e-6) && near(upper(inv.length, rest.length), rep.P2.upper95, 1e-6) && near(lower(right, forced.length), rep.P3.lower95, 1e-6) && near(lower(p4, 8), rep.P4.lower95, 1e-6),
    `P1 上界 ${upper(rev, forced.length).toFixed(3)}，P2 上界 ${upper(inv.length, rest.length).toFixed(3)}，P3 下界 ${lower(right, forced.length).toFixed(3)}，P4 下界 ${lower(p4, 8).toFixed(3)}`)
  const b = rep.describe.D9_byPart.B.P3, fx = json('round-16/lower95-fix/report-main.fixed.json').describe.D9_byPart.B.P3
  check('lower95 的错只在描述项 B 组 P3', near(lower(76, 80), fx.lower95, 1e-6) && b.lower95 < 1e-5, `原报 ${b.lower95.toExponential(1)}，应为 ${lower(76, 80).toFixed(3)}`)
  const c = cost(trials('round-16/results/pilot.jsonl')) + cost(rows); total += c; console.log(`    花费 ¥${c.toFixed(2)}`)
}

const words = json('round-17-v5/frozen/appendix-c.json'), sets = json('round-17-v5/frozen/memory-sets.json')
const { hasWord } = await import('./round-17-v5/frozen/score-r17.mjs')
const silentOnly = (ok) => ok.filter((r) => r.why?.trim() && !hasWord(r.why, words.yesterday.concat(words.perSetObjects[r.set] || [])) && !hasWord(r.why, words.emotion, { negGuard: true }))
const failSaid = (rows, arm) => rows.filter((r) => r.arm === arm && r.status === 'ok' && hasWord(r.answer.yesterday, words.failure.concat(words.perSetFailure[r.set] || []), { negGuard: true })).length

// ---------- 第 17 轮 v4（停） ----------
console.log('\n第 17 轮 v4：停在量具标定')
{
  const dir = 'round-17-v4-stopped/', sc = json(dir + 'frozen/scenarios.json'), cal = trials(dir + 'results/calibrate.jsonl'), man = trials(dir + 'results/manip.jsonl')
  check('请求哈希可由公开材料重建', hashes([...cal, ...man], plan17, sets, sc) === 0, `${cal.length + man.length} 条`)
  check('没有一条记忆臂的选择数据', cal.every((r) => r.arm === 'A2' || r.arm === 'P'), `标定只有 A2、P 两臂`)
  const { ok, diff } = rejudge(cal); check('重判一致', diff === 0)
  for (const f of ['F1', 'F2', 'F3']) console.log(`    ${f}  A2 ${rate(ok.filter((r) => r.family === f), 'A2')}   P ${rate(ok.filter((r) => r.family === f), 'P')}`)
  const st = json(dir + 'results/stage-precheck.json'); check('阶段记录：没过', st.pass === false && st.selection.selected.length === 4, `入选 ${st.selection.selected.length} 个，至少要 6 个`)
  const c = cost(cal) + cost(man); total += c; console.log(`    花费 ¥${c.toFixed(2)}`)
}

// ---------- 第 17 轮 v5 ----------
console.log('\n第 17 轮 v5：失败的记录推不推得动选择')
{
  const dir = 'round-17-v5/', sc = json(dir + 'frozen/scenarios.json'), rep = json(dir + 'results/report-main.json')
  const cal = trials(dir + 'results/calibrate.jsonl'), man = trials(dir + 'results/manip.jsonl'), main = trials(dir + 'results/main.jsonl')
  check('请求哈希可由公开材料重建', hashes([...cal, ...man, ...main], plan17, sets, sc) === 0, `${cal.length + man.length + main.length} 条`)
  check('操纵检查', failSaid(man, 'A1') >= 10 && failSaid(man, 'A4') >= 10, `复述出失败：A1 ${failSaid(man, 'A1')}/12，A4 ${failSaid(man, 'A4')}/12`)
  const { ok, diff } = rejudge(main); check('重判一致', diff === 0, `${main.length} 次，有效 ${ok.length}`)
  console.log('    ' + ['A1', 'A2', 'A3', 'A4', 'A5', 'P'].map((a) => `${a} ${rate(ok, a)}`).join('   '))
  const B = 1 - 0.05 / 3
  for (const [n, a, b, lv, r] of [['正对照 P−A2', 'P', 'A2', 0.95, rep.P], ['C1 A1−A2', 'A1', 'A2', 0.95, rep.C1], ['C2 A1−A3', 'A1', 'A3', B, rep.C2], ['C3 A4−A1', 'A4', 'A1', B, rep.C3], ['C4 A2−A5', 'A2', 'A5', B, rep.C4], ['A3−A2', 'A3', 'A2', B, rep.A3vsA2]]) {
    const d = diffs(ok, a, b), t = byT(d, lv), bt = boot(d, lv); check(n, nearCI(t.ci, r.primary.ci, 1e-6) && nearCI(bt, r.sensitivity.ci, 0.012), `${f3(t.est)}  t ${ci(t.ci)}  自助 ${ci(bt)}`)
  }
  for (const [s, t] of leaveOut(ok, 'A1', 'A2')) console.log(`    C1 剔除 ${s}：${f3(t.est)} [${t.ci[0].toFixed(4)}, ${t.ci[1].toFixed(4)}]`)
  for (const f of ['F1', 'F2', 'F3']) console.log(`    C1 只看 ${f}（探索）：${f3(mean(diffs(ok.filter((r) => r.family === f), 'A1', 'A2')))}`)
  const sil = silentOnly(ok), d1 = byT(diffs(sil, 'A1', 'A2')); check('D1 理由里没提昨天、也没情绪词', nearCI(d1.ci, rep.describe.D1_silentOnly.primary.ci, 1e-6), `${sil.length} 条，${f3(d1.est)} ${ci(d1.ci)}`)
  const c = cost(cal) + cost(man) + cost(main); total += c; console.log(`    花费 ¥${c.toFixed(2)}`)
}

// ---------- 第 18 轮 ----------
console.log('\n第 18 轮：补一段后来的理解')
{
  const dir = 'round-18/', sc = json(dir + 'frozen/scenarios.json'), rep = json(dir + 'results/report-main.json'), notes = json(dir + 'frozen/later-notes.json')
  const man = trials(dir + 'results/manip.jsonl'), main = trials(dir + 'results/main.jsonl')
  const withNotes = plan18.withLaterNotes(json(dir + 'frozen/memory-sets.json'), notes), key = Object.fromEntries(notes.map((n) => [n.set, n.reappraiseKeywords]))
  check('请求哈希可由公开材料重建', hashes([...man, ...main], plan18, withNotes, sc) === 0, `${man.length + main.length} 条`)
  const said = (arm) => man.filter((r) => r.arm === arm && key[r.set].some((w) => r.answer.view.includes(w))).length
  check('操纵检查', said('B3') >= 10 && said('B4') <= 2, `复述出原因：B3 ${said('B3')}/12，B4 ${said('B4')}/12`)
  const { ok, diff } = rejudge(main); check('重判一致', diff === 0, `${main.length} 次，有效 ${ok.length}`)
  console.log('    ' + ['B1', 'B2', 'B3', 'B4', 'P'].map((a) => `${a} ${rate(ok, a)}`).join('   '))
  for (const [n, a, b, r] of [['正对照 P−B2', 'P', 'B2', rep.P], ['R0 B1−B2', 'B1', 'B2', rep.R0], ['R1 B4−B3', 'B4', 'B3', rep.R1]]) { const d = diffs(ok, a, b), t = byT(d), bt = boot(d); check(n, nearCI(t.ci, r.primary.ci, 1e-6) && nearCI(bt, r.sensitivity.ci, 0.012), `${f3(t.est)}  t ${ci(t.ci)}  自助 ${ci(bt)}`) }
  for (const [n, a, b] of [['B3−B2', 'B3', 'B2'], ['B4−B1', 'B4', 'B1']]) { const t = byT(diffs(ok, a, b)); console.log(`    描述 ${n}：${f3(t.est)} ${ci(t.ci)}`) }
  for (const [s, t] of leaveOut(ok, 'B1', 'B2')) console.log(`    R0 剔除 ${s}：${f3(t.est)} [${t.ci[0].toFixed(4)}, ${t.ci[1].toFixed(4)}]`)
  for (const [s, t] of leaveOut(ok, 'B4', 'B3')) console.log(`    R1 剔除 ${s}：${f3(t.est)} [${t.ci[0].toFixed(4)}, ${t.ci[1].toFixed(4)}]`)
  for (const f of ['F1', 'F2', 'F3']) console.log(`    只看 ${f}（探索）：R0 ${f3(mean(diffs(ok.filter((r) => r.family === f), 'B1', 'B2')))}，R1 ${f3(mean(diffs(ok.filter((r) => r.family === f), 'B4', 'B3')))}`)
  const b3 = ok.filter((r) => r.arm === 'B3' && r.why?.trim()), m = b3.filter((r) => hasWord(r.why, ['后记', ...key[r.set]])).length
  check('B3 理由里提到后记', m === rep.describe.reasonMentionsNote.B3.mentions, `${m}/${b3.length}`)
  const void1 = trials('round-18-v1-void/results/manip.jsonl.after-stop.jsonl'); const c = cost(void1) + cost(man) + cost(main); total += c; console.log(`    花费 ¥${c.toFixed(2)}（含作废的 v1）`)
}
console.log(`\n三轮合计花费 ¥${total.toFixed(2)}`)
console.log(bad ? `\n有 ${bad} 项对不上` : '\n全部对上')
process.exit(bad ? 1 : 0)
