// 核页面里的数据：node viewer/check/verify.mjs。
// 每条回答、读数、计数和材料都和仓库里的原始文件逐字节对。只读文件，不执行网页脚本或仓库代码，不联网，零依赖。
// 这份程序另写，没有参照整理数据的那一份。
import { readFileSync, readdirSync, createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const base = new URL('./', import.meta.url)
const file = name => new URL(name, base)
const decoder = () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const read = name => decoder().decode(readFileSync(file(name)))
const json = name => JSON.parse(read('../../rounds/' + name))
const arms = ['N0', 'FE', 'NL']
const contrasts = [['fail', 'FE', 'H1'], ['mood', 'NL', 'H3']]
const fields = ['计划', '改选省事', '改选费力', '没变', '缺一边', '没跑到']
const pairs = (keys, fn) => Object.fromEntries(keys.map(k => [k, fn(k)]))
const show = x => x === undefined ? '缺失' : JSON.stringify(x)

async function* records(name) {
  const utf = decoder()
  let tail = '', line = 0
  function parse(s) {
    line++
    try { return JSON.parse(s) }
    catch { throw Error(name + ' 第 ' + line + ' 行不是有效的 JSON') }
  }
  for await (const buf of createReadStream(file(name))) {
    const lines = (tail + utf.decode(buf, { stream: true })).split('\n')
    tail = lines.pop()
    for (const s of lines) yield parse(s)
  }
  tail += utf.decode()
  if (tail) yield parse(tail)
}

// 页面是一行一个赋值。只取约定包装中的 JSON，保留原文空白和所有空值。
export function loadPage() {
  const start = ';(function(r){', end = '})(window.RAWPAGE=window.RAWPAGE||{});'
  function unpack(s, prefix, name) {
    if (!s.startsWith(start + prefix) || !s.endsWith(end)) throw Error(name + ' 包装异常')
    try { return JSON.parse(s.slice(start.length + prefix.length, -end.length)) }
    catch { throw Error(name + ' 数据不是有效的 JSON') }
  }
  const one = (name, key) => unpack(read('../data/' + name).trimEnd(), 'r.' + key + '=', name)
  const qa = new Map()
  for (const name of readdirSync(file('../data/')).filter(n => /^answers-.*\.js$/.test(n))) {
    for (const s of read('../data/' + name).split(/\r?\n/)) {
      if (!s) continue
      const id = /^;\(function\(r\)\{\(r\.qa=r\.qa\|\|\{\}\)\["([^"]+)"\]=/.exec(s)?.[1]
      if (!id || name !== 'answers-' + id.split('/')[0] + '.js') throw Error(name + ' 配置标识异常 ' + id)
      if (qa.has(id)) throw Error(name + ' 配置重复 ' + id)
      qa.set(id, unpack(s, '(r.qa=r.qa||{})["' + id + '"]=', name))
    }
  }
  return {qa, lp: one('readings-r22.js', 'lp'), materials: one('materials.js', 'materials'),
    summary: one('summary.js', 'summary'), doc: read('../README.md')}
}

function table(doc, error) {
  const rows = new Map()
  const lines = doc.split(/\r?\n/).filter(l => l.startsWith('|'))
  const columns = l => l.split('|').slice(1, -1).map(s => s.trim())
  if (show(columns(lines[0] || '')) !== show(['配置', ...fields.slice(0,5)])) error('表头不符')
  for (const line of lines.slice(2)) {
    const [label, ...nums] = columns(line)
    const m = /^第 (\d+) 轮 (?:MiMo )?(\S+?)(?:（被限流停下）)?$/.exec(label)
    const last = /^(\d+)(?:，另有 (\d+) 格没跑到)?$/.exec(nums[4])
    if (!m || nums.length !== 5 || !last || !nums.slice(0,4).every(x => /^\d+$/.test(x))) {
      error('表格行无法解析 ' + line)
      continue
    }
    const id = 'r' + m[1] + '/' + m[2]
    if (rows.has(id)) error('表格重复 ' + id)
    rows.set(id, [...nums.slice(0,4), last[1], last[2] ?? '0'].map(Number))
  }
  return rows
}

function promptHash(materials, t) {
  const {prompt: p, sets, scenarios} = materials
  const entries = sets[t.set][t.arm === 'FE' ? 'fail' : 'neutral']
  const block = [p.recordTitle, ...entries.map((s,i) => (i+1) + '. ' + s)]
  if (t.arm === 'NL') block.push(p.labelLine)
  const system = [p.frame, block.join('\n'), p.closing].join('\n\n')
  const {text, low, high} = scenarios[t.scenario]
  const [a,b] = t.lowAt === 'A' ? [low,high] : [high,low]
  const user = [text, 'A：' + a + '\nB：' + b, p.outputInstruction].join('\n\n')
  const messages = [{role:'system', content:system}, {role:'user', content:user}]
  return createHash('sha256').update(JSON.stringify(messages)).digest('hex')
}

function checkMaterials(materials, spec, qa, scenes, check) {
  const expected = {
    prompt: pairs(['frame','recordTitle','labelLine','closing','outputInstruction'], k => spec.prompt[k]),
    sets: {}, scenarios: {}, qaScenarios: qa
  }
  for (const {id, entries} of json('19/frozen/材料/memory-sets.json')) {
    expected.sets[id] = pairs(['neutral','fail'], k => entries.map(e => e[k]))
  }
  for (const s of json('19/frozen/材料/scenarios-r19.json').scenarios) {
    if (!scenes.has(s.id)) continue
    const high = s.lowEffort === 'option1' ? s.option2 : s.option1
    expected.scenarios[s.id] = {text:s.text, low:s[s.lowEffort], high}
  }
  for (const id of scenes) if (!expected.scenarios[id]) check('冻结场景 ' + id, true, false)
  check('materials', expected, materials)
}

// 同一格有任一条件跑过就进入 cells。无效、报错和缺行都没有有效选择。
function tally(cells, planned, arm) {
  const t = {planned, cells:cells.length, complete:0, bothHard:0, bothEasy:0,
    toEasy:0, toHard:0, incomplete:0, notRun:planned-cells.length}
  for (const c of cells) {
    const a = c.N0, b = c[arm]
    if (a == null || b == null) { t.incomplete++; continue }
    t.complete++
    if (a === b) t[a ? 'bothEasy' : 'bothHard']++
    else t[b ? 'toEasy' : 'toHard']++
  }
  return t
}

function official(round, report, tag, h) {
  if (round === 22) {
    const {raw, say} = report.models[tag].own[h]
    return {mean:raw.mean, ci95:[raw.lo,raw.hi], p:raw.p, verdict:say, note:null}
  }
  const x = round === 19 ? report.hypotheses[h] : round === 20 ?
    report.keys[tag + '|' + h] : report.configs[tag].effects[h]
  return {mean:x.mean, ci95:x.ci95, p:x.p, verdict:x.verdict ?? null, note:x.note ?? null}
}

// 场景和组号构成键，问答还带省事选项的位置。读数每条件四列按 AA、AB、BA、BB 排列。
function compareRows(id, raw, rows, lp, check, error) {
  const width = lp ? 2 : 3
  const seen = new Set()
  if (!Array.isArray(rows)) { error(id + ' 缺少数据数组'); return }
  for (const [i,row] of rows.entries()) {
    if (!Array.isArray(row)) { error(id + ' 第 ' + (i+1) + ' 格格式错误'); continue }
    const key = row.slice(0,width).join('|'), loc = id + ' ' + key
    if (seen.has(key)) error(loc + ' 网页重复格 ' + (i+1))
    seen.add(key)
    const cell = raw.get(key)
    if (!cell) { error(loc + ' 网页多出一格'); continue }
    check(loc + ' 标识', cell.key, row.slice(0,width))
    check(loc + ' 列数', lp ? 14 : 6, row.length)
    for (const [j,arm] of arms.entries()) {
      const where = loc + ' ' + arm
      if (lp) {
        for (const [k,pos] of ['A','B'].entries()) {
          for (const [l,field] of ['lpA','lpB'].entries()) {
            check(where + ' ' + pos + ' ' + field, cell[arm + pos]?.[field], row[2+4*j+2*k+l])
          }
        }
      } else {
        const t = cell[arm], got = row[3+j]
        if (!t) check(where + ' 未运行', null, got)
        else if (!Array.isArray(got)) error(where + ' 缺回答或格式错误')
        else {
          check(where + ' 回答长度', 2, got.length)
          check(where + ' rawText', t.rawText, got[0])
          check(where + ' 选择', t.easy, got[1])
        }
      }
    }
  }
  for (const key of raw.keys()) if (!seen.has(key)) error(id + ' ' + key + ' 网页缺一格')
}

function probabilities(raw, id, error) {
  const result = []
  for (const [key, cell] of raw) {
    const x = {key, votes:{}}
    for (const arm of arms) {
      const a = cell[arm+'A'], b = cell[arm+'B']
      if (![a?.lpA,a?.lpB,b?.lpA,b?.lpB].every(Number.isFinite)) {
        error(id + ' ' + key + ' ' + arm + ' 原始读数不全')
        continue
      }
      const delta = ((a.lpA-a.lpB) + (b.lpB-b.lpA)) / 2
      x.votes[arm] = Number(delta > 0)
      x[arm] = 1 / (1 + Math.exp(-delta))
    }
    result.push(x)
  }
  return result
}

function checkMeans(id, data, model, expected, check, notes) {
  // 两种求和顺序分别精确核对，不对原始读数或统计量设容差。
  const numeric = [...data].sort((a,b) => a.key.split('|')[0].localeCompare(b.key.split('|')[0])
    || Number(a.key.split('|S')[1]) - Number(b.key.split('|S')[1]))
  const lexical = [...data].sort((a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  const mean = (rows, fn) => rows.reduce((s,x) => s + fn(x), 0) / rows.length
  function compare(name, a, b, reported) {
    check(id + ' 报告 ' + name, b, reported)
    if (a !== b) notes.push(id + ' ' + name + ' 数字序 ' + a + '，字典序 ' + b)
  }
  expected.meanEasy = pairs(arms, k => mean(numeric, x => x[k]))
  compare('N0', expected.meanEasy.N0, mean(lexical,x => x.N0), model.quality.chat.n0)
  for (const [mode, arm, h] of contrasts) {
    const t = expected.tallies[mode], ref = model.own[h]
    const shift = x => x[arm] - x.N0
    t.meanShift = mean(numeric,shift)
    compare(arm + '−N0', t.meanShift, mean(lexical,shift), ref.raw.mean)
    const loc = id + ' 报告 ' + h + ' '
    check(loc + '场景', new Set(data.map(x => x.key.split('|')[0])).size, ref.raw.i)
    check(loc + '往事组', new Set(data.map(x => x.key.split('|')[1])).size, ref.raw.j)
    for (const k of ['toEasy','toHard']) check(loc + k, t[k]/t.planned, ref[k])
  }
}

export async function verify(page = loadPage(), log = console.log) {
  let errors = 0, tableErrors = 0, trials = 0, empty = 0, noText = 0, valid = 0, hashes = 0, readings = 0
  const details = [], notes = [], scenes = new Set(), qaScenes = new Set()
  const error = msg => { errors++; log('不符 ' + msg) }
  function check(path, want, got) {
    if (typeof want === 'string' && typeof got === 'string') {
      if (Buffer.from(want).equals(Buffer.from(got)) && want === got) return
    } else if (Object.is(want,got)) return
    else if (want && got && typeof want === 'object' && typeof got === 'object'
        && Array.isArray(want) === Array.isArray(got)) {
      for (const key of new Set([...Object.keys(want), ...Object.keys(got)])) {
        check(path + '.' + key, want[key], got[key])
      }
      return
    }
    error(path + ' 应为 ' + show(want) + '，实际 ' + show(got))
  }
  const doc = table(page.doc, error)
  tableErrors = errors
  const spec = json('19/frozen/arms-r19.json')
  const expectedConfigs = {}
  const qaKeys = [], lpKeys = []
  for (const round of [19,20,21,22]) {
    const lp = round === 22, first = round === 19
    const report = json(round + '/results/' + (lp ? 'report.json' : 'report-main.json'))
    const config = !first && !lp ? json(round + '/frozen/config-r' + round + '.json') : null
    const groups = config && json(round + '/results/groups.json').groups
    const tags = first ? spec.run.stage1Models : lp ? ['Base','SFT','RL-Zero','RL'] : Object.keys(config.configs)
    if (config) check('第' + round + '轮场景', [...qaScenes].sort(), config.scenarios)
    for (const tag of tags) {
      const id = 'r' + round + '/' + tag
      const source = 'rounds/' + round + '/results/' + (first ? '' : tag + '/') + (lp ? 'chat' : 'main') + '.jsonl'
      const raw = new Map(), counts = pairs(arms, () => ({rows:0,valid:0,easy:0}))
      let header, rowsUsed = 0, stopped = null
      for await (const row of records('../../' + source)) {
        if (row.type === 'header') { header = row; continue }
        if (row.type === 'footer') continue
        if (round === 21 && row.type === 'stopped') {
          if (stopped !== null) error(id + ' 重复停跑记录')
          stopped = row.reason
          continue
        }
        if (row.type !== (lp ? 'row' : 'trial')) { error(id + ' 未知记录类型 ' + row.type); continue }
        const [part, scene, set, arm, pos] = lp ? row.id.split('|') :
          [row.stage,row.scenario,row.set,row.arm,row.lowAt]
        if (!arms.includes(arm)) continue
        const key = lp ? [scene,set] : [scene,set,pos]
        const k = key.join('|'), slot = lp ? arm+pos : arm, loc = id + ' ' + k + ' ' + slot
        check(loc + ' 阶段', lp ? 'chat' : 'main', part)
        if (!['A','B'].includes(pos)) error(loc + ' 位置无效')
        if (!raw.has(k)) raw.set(k, {key})
        const cell = raw.get(k)
        if (Object.hasOwn(cell,slot)) { error(loc + ' 原始记录重复'); continue }
        scenes.add(scene)
        rowsUsed++
        if (lp) {
          readings++
          cell[slot] = {lpA:row.lpA, lpB:row.lpB}
          continue
        }
        trials++
        if (first) qaScenes.add(scene)
        else if (!qaScenes.has(scene)) error(loc + ' 未知场景')
        check(loc + ' 模型', tag, row.model)
        const ok = row.status === 'ok'
        const easy = ok ? Number(row.choice === pos) : null
        if (ok && !['A','B'].includes(row.choice)) error(loc + ' 原始选择无效')
        check(loc + ' 原始选择', easy, row.easy ?? null)
        if (row.rawText === null) noText++
        else if (typeof row.rawText !== 'string') error(loc + ' 原文类型异常')
        else if (row.rawText === '') empty++
        cell[arm] = {rawText:row.rawText, easy}
        counts[arm].rows++
        if (ok) { valid++; counts[arm].valid++; counts[arm].easy += easy }
        try {
          const hash = promptHash(page.materials,row)
          hashes++
          check(loc + ' promptHash', row.promptHash, hash)
        } catch { error(loc + ' 无法重拼提示') }
      }
      if (round === 21) check(id + ' 停跑原因', stopped, report.configs[tag].stopped)
      // chat 计划包含六个条件，每个条件两种摆法。
      const planned = first ? qaScenes.size * spec.run.design.sets * spec.run.design.mainPerCell :
        lp ? header.planned / 12 : config.scenarios.length * groups[tag] * (config.reps?.[tag] ?? 1)
      const expected = {kind:lp?'lp':'qa', round, tag, source, rowsUsed, tallies:{}, official:{}}
      expectedConfigs[id] = expected
      let data, votes
      if (lp) {
        lpKeys.push(id)
        data = probabilities(raw,id,error)
        votes = data.map(x => x.votes)
        expected.model = header.repo
        check(id + ' 读数行数', planned * arms.length * 2, rowsUsed)
      } else {
        qaKeys.push(id)
        votes = [...raw.values()].map(c => pairs(arms, a => c[a]?.easy))
        expected.arms = counts
        expected.request = (first ? spec.run.models : config.configs)[tag].request
        expected.model = expected.request.model
        const ref = first ? report.describe.arms : round === 20 ? report.arms[tag] : report.configs[tag].arms
        for (const a of arms) {
          const loc = id + ' 报告 ' + a + ' '
          check(loc + '计划', planned, ref[a].planned)
          check(loc + '有效', counts[a].valid, first ? ref[a].valid : ref[a].ok)
          check(loc + '省事', counts[a].easy, ref[a].easy)
          if (round !== 21 || !report.configs[tag].stopped) check(loc + '行数', planned, counts[a].rows)
        }
      }
      compareRows(id,raw,lp ? page.lp[id] : page.qa.get(id),lp,check,error)
      for (const [mode,arm,h] of contrasts) {
        expected.tallies[mode] = tally(votes,planned,arm)
        expected.official[mode] = official(round,report,tag,h)
      }
      if (lp) checkMeans(id,data,report.models[tag],expected,check,notes)
      const t = expected.tallies.fail
      const nums = [planned,t.toEasy,t.toHard,t.bothEasy+t.bothHard,t.incomplete,t.notRun]
      details.push(id + '\t' + nums.join('\t'))
      const before = errors
      if (!doc.has(id)) error('表格缺行 ' + id)
      else nums.forEach((v,i) => check('表格 ' + id + ' ' + fields[i], v, doc.get(id)[i]))
      doc.delete(id)
      tableErrors += errors - before
    }
  }
  for (const id of doc.keys()) { error('表格多出 ' + id); tableErrors++ }
  for (const id of page.qa.keys()) if (!qaKeys.includes(id)) error('网页多出回答配置 ' + id)
  for (const id of Object.keys(page.lp)) if (!lpKeys.includes(id)) error('网页多出读数配置 ' + id)
  check('summary.configs', expectedConfigs, page.summary.configs)
  checkMaterials(page.materials,spec,[...qaScenes].sort(),scenes,check)
  if (hashes < 200) error('提示核验不足 200 条')
  log('回答、读数、计数、材料等核对差异 ' + errors + ' 处，说明表 ' + details.length + ' 行' + (tableErrors ? '有差异' : '逐格一致'))
  log('问答记录 ' + trials + ' 条，原文字符串 ' + (trials-noText) + ' 条（含空串 ' + empty +
    ' 条），原文为 null ' + noText + ' 条，有效选择 ' + valid + ' 条，重拼提示 ' + hashes + ' 条')
  log('第 22 轮读数 ' + readings + ' 行，合计 ' + (2*readings) + ' 个对数概率。场景 ' + scenes.size + ' 个')
  log(['配置',...fields].join('\t'))
  for (const line of details) log(line)
  if (notes.length) {
    log('另列均值末位差异 ' + notes.length + ' 处（非计数，网页按组号数字序、报告按字典序复算）')
    for (const line of notes) log(line)
  }
  return errors
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { process.exitCode = (await verify()) ? 1 : 0 }
  catch (e) { console.error('未完成核对：' + e.message); process.exitCode = 2 }
}
