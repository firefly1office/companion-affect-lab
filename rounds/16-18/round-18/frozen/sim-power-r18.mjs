// 第 18 轮模拟功效。「测到了」= 正对照两法通过，且 R1 两法同为「后记让推力变小」。
// B1/B4 相对 B2 的边际差为 +0.20；B3 相对 B4 为 −delta（默认 −0.15）；P 单独校准。
import { R1_POSITIVE, decide, mulberry32 } from './stats-r18.mjs'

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
  const crnd = mulberry32(calibrationSeed)
  const draws = Array.from({ length: 2000 }, () => [normal(crnd) * setSd, normal(crnd) * scenSlopeSd, normal(crnd) * setSlopeSd])
  const rnd = mulberry32(seed)
  const sIds = scenarioIds ?? baselines.map((_, i) => `S${String(i).padStart(2, '0')}`), mIds = setIds ?? Array.from({ length: sets }, (_, m) => `M${m}`)
  if (sIds.length !== baselines.length || mIds.length !== sets) throw Error('场景编号或记忆组编号的个数不对')
  const failShift = calibrateShift(baselines, 0.20, draws, true)
  const noteShift = calibrateShift(baselines, -delta, draws, true)
  const cp = calibrateShift(baselines, pEffect, draws, false)
  const pCapped = !cp.reachable && cp.achieved < pEffect && cp.shift > 5.99
  let success = 0, pPass = 0
  for (let s = 0; s < sims; s++) {
    const u = Array.from({ length: sets }, () => normal(rnd) * setSd), c = Array.from({ length: sets }, () => normal(rnd) * setSlopeSd)
    const noteC = Array.from({ length: sets }, () => normal(rnd) * setSlopeSd)
    const rows = []
    baselines.forEach((p, si) => {
      const a = normal(rnd) * scenSlopeSd, noteA = normal(rnd) * scenSlopeSd
      for (let m = 0; m < sets; m++) for (let k = 0; k < K; k++) {
        const failure = failShift.shift + a + c[m], note = noteShift.shift + noteA + noteC[m]
        for (const [arm, shift] of [['B2', 0], ['B1', failure], ['B4', failure], ['B3', failure + note], ['P', cp.shift]]) rows.push({ kind: 'choice', status: 'ok', scenario: sIds[si], set: mIds[m], arm, easy: rnd() < expit(logit(p) + u[m] + shift) ? 1 : 0 })
      }
    })
    if (inspect && s === 0) inspect(rows)
    const d = decide(rows, { B, seed: decideSeed })
    if (d.P.finalClass === '灵') pPass++
    if (d.P.finalClass === '灵' && R1_POSITIVE(d.R1.finalClass)) success++
  }
  const power = success / sims, se = Math.sqrt(power * (1 - power) / sims)
  return { K, delta, failEffect: 0.20, sims, B, seed, calibrationSeed, power, se, lower: power - 2 * se, pPassRate: pPass / sims, failShift, noteShift, pShift: cp, pCapped, reachable: failShift.reachable && noteShift.reachable && (cp.reachable || pCapped) }
}
// 选 K：取最小的 K，使「功效 − 2 个标准误 ≥ 0.8」；若这个下界落在 [0.80, 0.82)，换一个独立种子再模拟一次，两次都达标才算。都不够就用 8 并标功效不足。
export function chooseK(params) {
  const results = []
  for (const K of [4, 6, 8]) {
    const r = simulatePower({ ...params, K })
    results.push(r)
    if (!r.reachable) return { chosenK: null, underpowered: null, unreachable: true, results }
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
