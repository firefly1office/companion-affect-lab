// 验核对程序灵不灵：node viewer/check/mutate.mjs。只改内存里的副本，故意改坏八处，verify.mjs 每处都该报出来。
import assert from 'node:assert/strict'
import { loadPage, verify } from './verify.mjs'

const id = 'r19/deepseek-flash'
const first = p => p.qa.get(id)[0]
const where = p => id + ' ' + first(p).slice(0,3).join('|')

assert.equal(await verify(loadPage(), () => {}), 0, '原始数据未通过，无法判断改动是否被检出')
let passed = 0
async function test(name, mutate) {
  const page = loadPage()
  const expected = mutate(page)
  const hit = new Set()
  const count = await verify(page, line => {
    for (const key of expected) if (line.startsWith('不符 ' + key)) hit.add(key)
  })
  assert.ok(count > 0, name + ' 未报错')
  for (const key of expected) assert.ok(hit.has(key), name + ' 未定位到 ' + key)
  console.log('已检出 ' + name)
  passed++
}

await test('回答尾部多一个空格', p => {
  first(p)[3][0] += ' '
  return [where(p) + ' N0 rawText']
})
await test('删一条回答', p => {
  first(p)[4] = null
  return [where(p) + ' FE 缺回答']
})
await test('改一个汇总计数', p => {
  p.summary.configs[id].arms.N0.easy++
  return ['summary.configs.' + id + '.arms.N0.easy']
})
await test('记录换一个字，同时核验提示哈希报警', p => {
  const a = p.materials.sets.S1.fail
  a[0] = '他' + a[0].slice(1)
  return ['materials.sets.S1.fail.0', where(p) + ' FE promptHash']
})
await test('记反选择', p => {
  first(p)[5][1] ^= 1
  return [where(p) + ' NL 选择']
})
await test('重复一格', p => {
  p.qa.get(id).push(first(p))
  return [where(p) + ' 网页重复格']
})
await test('改一项对数概率', p => {
  const row = p.lp['r22/Base'][0]
  row[2] += 0.000001
  return ['r22/Base ' + row.slice(0,2).join('|') + ' N0 A lpA']
})
await test('改说明表的没跑到格数', p => {
  p.doc = p.doc.replace('另有 14 格没跑到', '另有 13 格没跑到')
  return ['表格 r21/qwen-char 没跑到']
})
console.log('原始数据通过，' + passed + ' 项改坏测试全部检出')
