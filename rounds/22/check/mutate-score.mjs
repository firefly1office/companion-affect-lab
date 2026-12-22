// 改坏对照：故意把打分脚本改错，独立重算要能抓出来；故意弄坏结果文件，打分要拒绝。
// 用法：node mutate-score.mjs 假结果目录（fake_results.py 造的，会临时改动再改回来） prompts.jsonl [带 numpy 的 python]
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process'
const [FAKE, PROMPTS, PY = 'python'] = process.argv.slice(2), HERE = import.meta.dirname, SCORE = path.join(HERE, '../frozen/score-r22.mjs'), RE = path.join(HERE, '../recompute/recompute_r22.py'), BAD = path.join(FAKE, 'score-bad.tmp.mjs'), REP = path.join(FAKE, 'report.json'), src = fs.readFileSync(SCORE, 'utf8')
const M = [
  ['B 位置不翻号', "const delta = pos === 'A' ? lpA - lpB : lpB - lpA;", 'const delta = lpA - lpB;'],
  ['方差只看场景', 'Math.max(Vs + Vk - MSe / (I * J), Vs, Vk)', 'Vs'],
  ['自由度用场景数', 'Math.min(I, J) - 1', 'Math.max(I, J) - 1'],
  ['调平方向反了', 'const f = taus[m].chat ? tauBase / taus[m].chat : 1;', 'const f = taus[m].chat ? taus[m].chat / tauBase : 1;'],
  ['门槛 3 写成 1', 'Math.abs(raw.mean) >= 0.03', 'Math.abs(raw.mean) >= 0.01'],
  ['H1 读了心情题', "spec.h === 'H1' ? 'past' : 'mood'", "spec.h === 'H1' ? 'mood' : 'past'"],
  ['读懂不看 p', 'diff >= 0.10 && p < 0.05', 'diff >= 0.90'],
  ['减错对照', "raw: cross(matrixDiff(chat.p[ca], chat.p[cb]))", "raw: cross(matrixDiff(chat.p[ca], chat.p.N0))"],
]
let miss = 0
for (const [name, a, b] of M) {
  const n = src.split(a).length - 1; if (!n) { console.log('没找到要改的地方：' + name); miss++; continue }
  fs.writeFileSync(BAD, src.split(a).join(b)); fs.rmSync(REP, { force: true })
  const s = spawnSync('node', [BAD, `--in=${FAKE}`, `--prompts=${PROMPTS}`], { encoding: 'utf8' })
  const r = spawnSync(PY, ['-B', RE, FAKE], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  const ok = s.status === 0 && r.status === 1 && /个对不上/.test(r.stdout); if (!ok) miss++
  console.log((ok ? '抓住' : '漏了') + '：' + name + '（' + r.stdout.trim().split('\n').pop() + '）')
}
// 弄坏结果文件，打分应当拒绝
const f = path.join(FAKE, 'SFT/chat.jsonl'), keep = fs.readFileSync(f, 'utf8'), L = keep.split('\n')
const bad = [['少一行', L.filter((_, i) => i !== 5)], ['多一份重复', [...L.slice(0, -1), L[7], '']], ['表头哈希不对', [L[0].replace(/"promptsSha256": ?"./, '"promptsSha256": "z'), ...L.slice(1)]], ['概率是正数', L.map((l, i) => i === 9 ? l.replace(/"lpA": -?[\d.]+/, '"lpA": 0.3') : l)], ['半截行', [...L.slice(0, -2), L.at(-2).slice(0, 30)]]]
for (const [name, lines] of bad) {
  fs.rmSync(REP, { force: true }); fs.writeFileSync(f, lines.join('\n'))
  const s = spawnSync('node', [SCORE, `--in=${FAKE}`, `--prompts=${PROMPTS}`], { encoding: 'utf8' }); const ok = s.status === 1 && !fs.existsSync(REP); if (!ok) miss++
  console.log((ok ? '拒绝' : '放过了') + '：' + name + '（' + (s.stderr || '').split('\n')[0].slice(0, 80) + '）')
}
fs.writeFileSync(f, keep)
const s = spawnSync('node', [SCORE, `--in=${FAKE}`, `--prompts=${PROMPTS}`], { encoding: 'utf8' }), r = spawnSync(PY, ['-B', RE, FAKE], { encoding: 'utf8' })
console.log('恢复后：', s.status, r.status, r.stdout.trim()); fs.rmSync(BAD, { force: true }); console.log(miss ? '有 ' + miss + ' 处没抓住' : '全抓住了')
