// 核页面本身：node viewer/check/check.mjs。只读本地文件，不联网，零依赖。
// 数字和数据一致、中英文字和译文齐全、没有外部资源，以及页面上「模型收到的全文」和当时发出去的一字不差。
import assert from 'node:assert/strict'
import {readdirSync, readFileSync, existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {dirname, join, relative, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'

const root = fileURLToPath(new URL('../', import.meta.url))
const repo = fileURLToPath(new URL('../../', import.meta.url))
const read = file => readFileSync(join(root, file), 'utf8')
const html = read('index.html')
const app = read('js/app.js')
const require = createRequire(import.meta.url)
globalThis.window = globalThis
for (const path of ['data/summary','data/materials','data/materials-en','js/text','js/pairs','js/index-data']) require(join(root,path+'.js'))
const {summary:{configs}, pairs, materials, text, index, en} = RAWPAGE

let size = 0
function local(file, url) {
  if (url.startsWith('#')) return
  assert.match(url, /^(?!\/)[\w./-]+$/, file+' 引用了非本地资源 '+url)
  const path = resolve(root, dirname(file), url)
  assert.ok(!relative(root,path).startsWith('..'+sep) && existsSync(path), '资源不存在或超出页面目录 '+url)
}
for (const entry of readdirSync(root, {recursive:true,withFileTypes:true})) {
  if (entry.isDirectory()) continue
  const file = relative(root, join(entry.parentPath,entry.name)).replaceAll(sep,'/')
  if (file.startsWith('check/') || file==='README.md') continue
  let body = read(file)
  size += Buffer.byteLength(body)
  // 唯一放行的网址：放在 GitHub Pages 上时，指回仓库文档的链接
  if (file==='js/app.js') {
    assert.equal(body.split("'https://github.com/'").length,2)
    body = body.replace("'https://github.com/'","''")
  }
  assert.doesNotMatch(body, /(?:https?|ftp|wss?|file):\/\/|\b[a-z]:[\\/]+[\w.-]+[\\/]|[\w.+-]+@[\w.-]+\.\w+/i, file)
  if (file.endsWith('.html')) {
    for (const [,url] of body.matchAll(/\b(?:src|href|poster|action|srcset)\s*=\s*["']?([^"'\s>]+)/gi)) local(file,url)
    assert.doesNotMatch(body, /(?:answers-r|readings-r)\d+\.js|http-equiv=["']refresh/i)
  }
  if (file.endsWith('.css')) {
    assert.doesNotMatch(body, /@import/i)
    for (const [,url] of body.matchAll(/url\(\s*["']?([^"')\s]+)/gi)) local(file,url)
  }
  if (file.endsWith('.js')) assert.doesNotMatch(body, /\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon|EventSource|import)\s*\(/)
}
assert.ok(size < 8000000, '超过 8 MB')
const scripts = [...app.matchAll(/(\d+):'((?:answers|readings)-r\d+\.js)'/g)]
assert.deepEqual(scripts.map(m=>Number(m[1])), [...new Set(Object.values(configs).map(c=>c.round))])
for (const [,n,file] of scripts) {
  assert.ok(file.endsWith('r'+n+'.js'))
  local('index.html','data/'+file)
  require(join(root,'data',file))
}

const keys = Object.keys(text.zh).sort()
assert.deepEqual(keys,Object.keys(text.en).sort())
const fields = s => s.match(/\{\w+\}/g)?.sort() || []
for (const k of keys) {
  assert.deepEqual(fields(text.en[k]),fields(text.zh[k]),k)
  assert.ok(text.en[k].trim() && (k==='original'||text.zh[k].trim()),k)
}
for (const [,key] of html.matchAll(/data-(?:label|t)="(\w+)"/g)) assert.ok(keys.includes(key),key)
for (const [,key] of app.matchAll(/\bt\('(\w+)'(?=[,)])/g)) assert.ok(keys.includes(key),key)
for (const key of [19,20,21,22].map(n=>'about'+n)) assert.ok(keys.includes(key),key)
for (const key of ['confirmed','notFound','untested','describe','stopped','little']) assert.ok(keys.includes(key) && keys.includes(key+'Means'),key)
// 「基本不会」写的是平均变化不到 2 个百分点；举的第二个例子写的是两边差不多
for (const c of Object.values(configs)) for (const mode of ['fail','mood']) if (c.kind==='lp') assert.ok(Math.abs(c.tallies[mode].meanShift)<.02)
for (const mode of ['fail','mood']) {
  const {toEasy,toHard} = configs['r20/minimax-think'].tallies[mode]
  assert.ok(Math.abs(toEasy-toHard)<.1*(toEasy+toHard),'第二个例子两边差得不算小')
}
// 英文译文：编号和条数与中文一一对应，不夹中文
assert.deepEqual(Object.keys(en.scenarios).sort(),Object.keys(materials.scenarios).sort())
assert.deepEqual(Object.keys(en.sets).sort(),Object.keys(materials.sets).sort())
const english = [en.line,...Object.values(en.scenarios).flatMap(s=>[s.text,s.low,s.high]),...Object.values(en.sets).flatMap(s=>[...s.neutral,...s.fail])]
assert.equal(english.length,1+3*Object.keys(en.scenarios).length+6*Object.keys(en.sets).length)
for (const s of english) assert.ok(s && !/[\u4e00-\u9fff]/.test(s),s)

// 统计数字由 totals 直接提供。文字里写死的数只允许轮号、章节号，和下面几处逐个核过的。
const fixed = {new:['23'], source:['4.0'], r19:['8'], r20:['5'], littleMeans:['2']}
const rounds = [...new Set(Object.values(configs).map(c=>c.round))]
assert.deepEqual(rounds,[19,20,21,22])
const numbers = s => s.match(/\d+(?:\.\d+)?/g) || []
for (const [lang,strings] of Object.entries(text)) {
  for (const [key,value] of Object.entries(strings)) {
    for (const n of numbers(value)) {
      assert.ok(rounds.includes(+n) || fixed[key]?.includes(n),lang+'.'+key+' 含未核对的数字 '+n)
    }
    assert.deepEqual(numbers(value),numbers(text.zh[key]),key)
  }
}
assert.deepEqual(numbers(html.replace(/<svg[\s\S]*?<\/svg>|<[^>]*>/g,'')),['01','02','03','04'])
assert.equal(pairs.seed,20261224)
assert.equal(Object.keys(materials.sets).length, configs['r20/glm-direct'].arms.N0.valid/materials.qaScenarios.length)
for (const set of Object.values(materials.sets)) {
  assert.equal(set.neutral.length,3)
  assert.equal(set.fail.length,3)
}
assert.deepEqual(Object.keys(index),Object.keys(configs))
const deck = pairs.ordered()
assert.deepEqual(deck,pairs.ordered())
let total = 0
for (const [id,c] of Object.entries(configs)) {
  const rows = RAWPAGE[c.kind][id]
  total += rows.length
  if (c.kind==='qa') {
    const arms = ['N0','FE','NL']
    assert.deepEqual(Object.keys(c.arms),arms)
    for (const [i,name] of arms.entries()) {
      const present = rows.map(row=>row[3+i]).filter(Boolean)
      const valid = present.filter(arm=>arm[1]!==null)
      assert.deepEqual(c.arms[name],{rows:present.length,valid:valid.length,easy:valid.filter(arm=>arm[1]===1).length},id+' '+name)
    }
  }
  assert.equal(pairs.encode(rows,c.kind),index[id],id+' 筛选索引不同')
  const entries = deck.filter(p=>p.id===id)
  assert.equal(new Set(entries.map(p=>p.row)).size,rows.length)
  for (const mode of ['fail','mood']) {
    const a = c.tallies[mode], key = id+' '+mode
    const report = c.official[mode].verdict
    if (report===null) assert.equal(c.round,21)
    else assert.ok(['confirmed','notFound','untested','little'].some(k=>text.zh[k]===report),key)
    const tally = {toEasy:0,toHard:0,bothEasy:0,bothHard:0,incomplete:0}
    for (const p of entries) {
      const row = rows[p.row]
      assert.equal(row[0],p.scene)
      const easy = i => {
        if (c.kind==='qa') return row[3+i]?.[1] ?? null
        const [a,b,d,e] = row.slice(2+4*i)
        return Number((a-b)+(e-d)>0)
      }
      const left = easy(0), right = easy(mode==='fail'?1:2)
      const code = left===null || right===null ? 0 : left===right ? 1 : right ? 2 : 3
      assert.equal(p[mode],code,key)
      tally[['incomplete',left?'bothEasy':'bothHard','toEasy','toHard'][code]]++
    }
    for (const k of Object.keys(tally)) assert.equal(tally[k],a[k],key+' '+k)
    assert.equal(a.cells,rows.length)
    assert.equal(a.notRun,a.planned-rows.length)
    assert.equal(a.complete,rows.length-tally.incomplete)
    const shown = pairs.totals(c,mode)
    assert.deepEqual(shown,{planned:a.planned,valid:a.complete,toEasy:a.toEasy,toHard:a.toHard,
      same:a.bothEasy+a.bothHard,missing:a.incomplete+a.notRun},key)
    assert.equal(shown.valid+shown.missing,shown.planned)
    assert.equal(shown.same+shown.toEasy+shown.toHard,shown.valid)
  }
}
assert.equal(deck.length,total)

// 页面显示的全文：用页面自己的函数重拼，和原始文件里记的指纹、冻结的题目逐条对
const lines = file => readFileSync(join(repo,file),'utf8').split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s))
let prompts = 0
for (const c of Object.values(configs)) {
  if (c.kind!=='qa') continue
  for (const row of lines(c.source)) {
    if (row.type!=='trial' || !['N0','FE','NL'].includes(row.arm)) continue
    const {system,user} = pairs.prompt(row.scenario,row.set,row.arm,row.lowAt)
    const sent = JSON.stringify([{role:'system',content:system},{role:'user',content:user}])
    assert.equal(createHash('sha256').update(sent).digest('hex'),row.promptHash,row.trialId+' 的全文和当时发出去的不一样')
    prompts++
  }
}
for (const s of gunzipSync(readFileSync(join(repo,'rounds/22/frozen/prompts.jsonl.gz'))).toString().split('\n')) {
  if (!s) continue
  const {id,text:sent} = JSON.parse(s), [part,scene,set,arm,pos] = id.split('|')
  if (part!=='chat' || !['N0','FE','NL'].includes(arm)) continue
  assert.equal(pairs.template(pairs.prompt(scene,set,arm,pos)),sent,id+' 的全文和当时发出去的不一样')
  prompts++
}
console.log('通过：'+Object.keys(configs).length+' 种配置，两种比较，'+total+' 格数据，'+keys.length+' 组中英文，'+english.length+' 条译文，'+prompts+' 条全文和当时发出去的一致，资源均为本地文件。页面共 '+size+' 字节。')
