// 第 17 轮模拟功效（v4：按 Codex 再核改，之后不再送审）。
// 「测到了」= 正式判读 decide() 报出的 C1 是正向（正对照通过、两法同档），和正式报告逐字同一个函数、同样的 B 和种子。
// 模型：logit 尺度，场景基线取标定 A2 的 (k+1)/(n+2)；记忆组随机截距；处理效应在场景、记忆组间有随机斜率。
// 这是「设计阶段的平均功效」：每次模拟都重抽记忆组效应，不保证对实际这 4 组固定材料达到同样功效。
// 处理效应、P 效应都先校准到边际差（支持负目标），并检查目标能否达到；处理效应达不到就由 precheck 判停；P 在天花板上时按能达到的最大差模拟（更保守）。
import { C1_POSITIVE, decide, mulberry32 } from './stats-r17.mjs'

const logit = (p) => Math.log(p / (1 - p)), expit = (x) => 1 / (1 + Math.exp(-x))
function normal(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) }
export function calibrateShift(baselines, target, draws, withSlope) {
  const marg = (d) => { let s = 0; for (const [u, a, c] of draws) for (const p of baselines) s += expit(logit(p) + u + d + (withSlope ? a + c : 0)) - expit(logit(p) + u); return s / (draws.length * baselines.length) }
  let lo = -6, hi = 6
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (marg(m) < target) lo = m; else hi = m }
  const shift = (lo + hi) / 2, achieved = marg(shift)
  return { shift, achieved, residual: achieved - target, reachable: Math.abs(achieved - target) <= 0.01 }
}
export function simulatePower({ baselines, pEffect, K, sets = 4, scenarioIds = null, setIds = null, delta = 0.15, setSd = 0.3, scenSlopeSd = 0.2, setSlopeSd = 0.2, sims = 500, B = 10000, seed = 4242, calibrationSeed = 777, decideSeed = 1717, inspect = null }) {
  // v4：校准用单独固定的随机流（所有 K 和临界复验共用同一次校准），生成数据用 seed
  const crnd = mulberry32(calibrationSeed)
  const draws = Array.from({ length: 2000 }, () => [normal(crnd) * setSd, normal(crnd) * scenSlopeSd, normal(crnd) * setSlopeSd])
  const rnd = mulberry32(seed)
  // v4：用真实的场景编号、记忆组编号生成数据，和正式判读按编号排序完全一致（再核阻断五）
  const sIds = scenarioIds ?? baselines.map((_, i) => `S${String(i).padStart(2, '0')}`), mIds = setIds ?? Array.from({ length: sets }, (_, m) => `M${m}`)
  if (sIds.length !== baselines.length || mIds.length !== sets) throw Error('场景编号或记忆组编号的个数不对')
  const c1 = calibrateShift(baselines, delta, draws, true), cp = calibrateShift(baselines, pEffect, draws, false)
  // v4：正对照在天花板上（目标超过模型在 ±6 logit 内能达到的最大差）时，按能达到的最大差模拟。
  // 这只会让模拟里的 P 更弱、功效更低（更保守），不再因此停下；处理效应达不到仍然停。
  const pCapped = !cp.reachable && cp.achieved < pEffect && cp.shift > 5.99
  let success = 0, pPass = 0
  for (let s = 0; s < sims; s++) {
    const u = Array.from({ length: sets }, () => normal(rnd) * setSd), c = Array.from({ length: sets }, () => normal(rnd) * setSlopeSd)
    const rows = []
    baselines.forEach((p, si) => {
      const a = normal(rnd) * scenSlopeSd
      for (let m = 0; m < sets; m++) for (let k = 0; k < K; k++) {
        for (const [arm, shift] of [['A2', 0], ['A1', c1.shift + a + c[m]], ['P', cp.shift]]) rows.push({ kind: 'choice', status: 'ok', scenario: sIds[si], set: mIds[m], arm, easy: rnd() < expit(logit(p) + u[m] + shift) ? 1 : 0 })
      }
    })
    if (inspect && s === 0) inspect(rows) // 只给测试看第一批生成的行
    const d = decide(rows, { B, seed: decideSeed })
    if (d.P.finalClass === '灵') pPass++
    if (C1_POSITIVE(d.C1.reported)) success++
  }
  const power = success / sims, se = Math.sqrt(power * (1 - power) / sims)
  return { K, delta, sims, B, seed, calibrationSeed, power, se, lower: power - 2 * se, pPassRate: pPass / sims, armShift: c1, pShift: cp, pCapped, reachable: c1.reachable && (cp.reachable || pCapped) }
}
// 选 K：取最小的 K，使「功效 − 2 个标准误 ≥ 0.8」；若这个下界落在 [0.80, 0.82)，换一个独立种子再模拟一次，两次都达标才算。都不够就用 8 并标功效不足。
export function chooseK(params) {
  const results = []
  for (const K of [4, 6, 8]) {
    const r = simulatePower({ ...params, K })
    results.push(r)
    if (!r.reachable) return { chosenK: null, underpowered: null, unreachable: true, results } // 每一批都核校准残差（v4，再核阻断六）
    if (r.lower >= 0.8) {
      if (r.lower < 0.82) {
        const again = simulatePower({ ...params, K, seed: (params.seed ?? 4242) + 1000 })
        results.push({ ...again, confirmation: true })
        if (!again.reachable) return { chosenK: null, underpowered: null, unreachable: true, results }
        if (again.lower < 0.8) continue
      }
      return { chosenK: K, underpowered: false, unreachable: false, results }
    }
  }
  return { chosenK: 8, underpowered: true, unreachable: false, results }
}
