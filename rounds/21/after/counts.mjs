// 第 21 轮，事后数的几样：看过结果以后才数的，只描述，不进判定。
// ① 缺了多少、为什么缺；② 各配置有多少场景没有余地（三种条件下次次选同一件）；③ DeepSeek 两版用哪种语言想，思考里提到心情的有多少条。
// 用法：node counts.mjs [结果目录]      默认 ../results；只读，不联网。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url)), DIR = path.resolve(process.argv[2] ?? path.join(HERE, '../results'))
const CONFIG = JSON.parse(fs.readFileSync(path.join(HERE, '../frozen/config-r21.json'), 'utf8')), ARMS = CONFIG.arms
const lines = (tag) => fs.readFileSync(path.join(DIR, tag, 'main.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const ZH = /挫败|沮丧|泄气|没劲|提不起劲|心情|情绪|低落|郁闷|堵得慌|状态不|心里堵|打气|振作/, EN = /frustrat|discourag|defeated|dejected|\bmood\b|emotion/i // 前一条和打分脚本里的一样
const count = (s, re) => (s.match(re) ?? []).length, mostlyEnglish = (s) => count(s, /[A-Za-z]/g) > count(s, /[\u4e00-\u9fff]/g)

console.log('主跑')
for (const tag of Object.keys(CONFIG.configs)) {
  const all = lines(tag), t = all.filter((r) => r.type === 'trial'), ok = t.filter((r) => r.status === 'ok'), stop = all.find((r) => r.type === 'stopped'), why = {}, by = {}
  for (const r of t) if (r.status !== 'ok') { const k = `${r.error ?? (r.finishReason === 'length' ? '写到字数上限还没答' : '读不出来')}，${r.arm}`; why[k] = (why[k] ?? 0) + 1 }
  for (const r of ok) ((by[r.scenario] ??= {})[r.arm] ??= []).push(r.easy)
  const fixed = Object.values(by).filter((s) => new Set(ARMS.flatMap((a) => s[a])).size === 1).length
  console.log(`  ${tag}　发出 ${t.length}，有效 ${ok.length}${stop ? `，${stop.at} 停下` : ''}；重试过的 ${t.filter((r) => r.retries).length}；没有余地的场景 ${fixed}/${Object.keys(by).length}${Object.keys(why).length ? '；缺的：' + Object.entries(why).map(([k, n]) => `${k} ${n}`).join('、') : ''}`)
}
console.log('思考过程（条数）')
for (const tag of Object.keys(CONFIG.configs).filter((t) => CONFIG.configs[t].thinking)) for (const arm of ARMS) {
  const l = lines(tag).filter((r) => r.type === 'trial' && r.status === 'ok' && r.arm === arm && r.reasoningText).map((r) => r.reasoningText)
  console.log(`  ${tag} ${arm}　共 ${l.length}，以英文为主 ${l.filter(mostlyEnglish).length}；提到心情：只认中文词 ${l.filter((s) => ZH.test(s)).length}，中英文都认 ${l.filter((s) => ZH.test(s) || EN.test(s)).length}`)
}
