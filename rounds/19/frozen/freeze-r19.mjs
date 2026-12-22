// 第 19 轮冻结：核材料、扫私密内容、算指纹，写冻结清单（已存在就拒绝覆盖）和一份只读副本。
// 用法：
//   node freeze-r19.mjs preflight [--tool-record=<过滤工具冻结记录.json>]   写 MANIFEST-preflight.json，之后跑 preflight、preflight2
//   node freeze-r19.mjs main                                              写 MANIFEST.json；要求预跑合格、文件和预跑时逐字节相同
//   测试：另加 --test-config=<json>（内容 { mode, config, answers }），清单标 testOnly，正式打分拒收。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ARMS_FILE, CLASSES, joinNotes, readScenarios, sha256 } from './plan-r19.mjs'
import { CODE_FILES, MATERIAL_FILES, REQUIRED_FILES, RESULT_FILES, STAGE_RECORDS, fileHash, loadContext, openManifest, scorePreflight } from './score-r19.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), [kind, ...rest] = process.argv.slice(2)
const opt = Object.fromEntries(rest.map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=') || true] }))
const refuse = (m) => { console.error('拒绝冻结：' + m); process.exit(3) }
const NAME = { preflight: 'MANIFEST-preflight.json', main: 'MANIFEST.json' }, out = path.join(here, NAME[kind] ?? '')
const json = (f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8'))

// 冻结的文件会原样公开：盘符路径、用户目录、密钥样子的串，一处都不许有
const PRIVATE = [['盘符路径', /(?<![A-Za-z])[A-Za-z]:[\\/](?!\/)/], ['用户目录', new RegExp('[\\\\/](' + ['Us' + 'ers', 'ho' + 'me'].join('|') + ')[\\\\/]', 'i')], ['密钥样子的串', new RegExp('s' + 'k-[A-Za-z0-9]')]]
export const scanText = (text) => PRIVATE.filter(([, re]) => re.test(text)).map(([n]) => n)

// 四份材料都要和登记的封存哈希一致；测试可以换假场景库
function checkMaterials(isTest) {
  const bad = [], m = ARMS_FILE.materials
  for (const f of REQUIRED_FILES) if (!fs.existsSync(path.join(here, f))) bad.push('缺 ' + f)
  if (bad.length) return bad
  for (const f of REQUIRED_FILES) for (const n of scanText(fs.readFileSync(path.join(here, f), 'utf8'))) bad.push(`${f} 里有${n}`)
  for (const k of ['records', 'postscripts', 'newPostscripts', ...(isTest ? [] : ['scenarios'])]) if (fileHash(path.join(here, m[k].file)) !== m[k].sha256) bad.push(`${m[k].file} 和登记的原始材料不一致`)
  const sets = joinNotes(json(m.records.file), json(m.postscripts.file), json(m.newPostscripts.file))
  if (sets.length !== ARMS_FILE.run.design.sets) bad.push(`记忆材料有 ${sets.length} 组，设定是 ${ARMS_FILE.run.design.sets} 组`)
  for (const s of sets) { const [lo, hi] = m.newPostscripts.lengthWindow[s.id]; for (const k of ['comfort', 'selfBlame']) if (s.notes[k].length < lo || s.notes[k].length > hi) bad.push(`${s.id} 的 ${k} 有 ${s.notes[k].length} 字，不在 ${lo}–${hi}`) }
  const sc = readScenarios(json(m.scenarios.file)), n = (k) => sc.filter((s) => s.kind === k).length
  if (!isTest) for (const k of [...CLASSES, 'F0']) if (n(k) !== m.scenarios.size[k]) bad.push(`${k} 有 ${n(k)} 个，封存的是 ${m.scenarios.size[k]}`)
  if (!n('F0')) bad.push('没有对照场景，预跑排不出来')
  return bad
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!NAME[kind]) { console.error('用法见文件开头'); process.exit(2) }
  if (fs.existsSync(out)) refuse(`${NAME[kind]} 已存在，冻结后不能覆盖（要改就另写修订）`)
  const test = opt['test-config'] ? JSON.parse(fs.readFileSync(opt['test-config'], 'utf8')) : null
  const bad = checkMaterials(!!test)
  if (bad.length) refuse(bad.join('；'))
  const files = Object.fromEntries([...REQUIRED_FILES, ...(test?.answers ? [test.answers] : [])].map((f) => [f, fileHash(path.join(here, f))]))
  const manifest = { round: 19, kind, mode: test ? test.mode : 'real', testOnly: !!test, frozenAt: new Date().toISOString(), stages: kind === 'preflight' ? ['preflight', 'preflight2'] : ['manip', 'calibrate', 'main', 'manip2', 'main2'],
    files, config: test ? test.config : ARMS_FILE.run, resultFiles: RESULT_FILES, stageRecords: STAGE_RECORDS, ...(test?.answers ? { answers: test.answers } : {}) }
  if (test && !['test', 'offline'].includes(test.mode)) refuse('测试配置的运行方式只能是 test 或 offline')
  if (kind === 'preflight') manifest.toolRecordSha256 = opt['tool-record'] ? sha256(fs.readFileSync(opt['tool-record'])) : null
  else {
    const pre = openManifest(path.join(here, NAME.preflight))
    if (pre.problems.length) refuse('预跑清单：' + pre.problems.join('；'))
    if (pre.mode !== manifest.mode || JSON.stringify(pre.cfg) !== JSON.stringify(manifest.config)) refuse('运行方式或参数和预跑时不一样')
    const one = scorePreflight(pre, 'preflight'), two = fs.existsSync(pre.file('preflight2'))
    if (!one.pass) refuse('预跑不合格：' + one.problems.join('；'))
    manifest.toolRecordSha256 = pre.manifest.toolRecordSha256
    manifest.preflight = { manifestSha256: pre.manifestHash, results: { preflight: fileHash(pre.file('preflight')), preflight2: two ? fileHash(pre.file('preflight2')) : null } }
  }
  fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  const copy = path.join(here, `冻结副本-${kind}-${manifest.frozenAt.replace(/[:.]/g, '-')}`), list = [...Object.keys(files), NAME[kind]]
  for (const f of list) { const dst = path.join(copy, f); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(path.join(here, f), dst) }
  for (const f of Object.keys(files)) if (fileHash(path.join(copy, f)) !== files[f]) refuse('副本和原件不一致：' + f)
  for (const f of list) fs.chmodSync(path.join(copy, f), 0o444)
  const back = loadContext(out)
  if (back.problems.length) refuse('写完回读没过：' + back.problems.join('；'))
  console.log(JSON.stringify({ manifest: NAME[kind], sha256: fileHash(out), copy: path.basename(copy), code: CODE_FILES.length, materials: MATERIAL_FILES.length }, null, 2))
}
