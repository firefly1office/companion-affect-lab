// Pass/fail checks for a shadow-arm run (see docs/methods.md, "影子臂").
// Input: records = [{row, frame, arms, state, reseeded}] in tick order, as produced online.
// Every check returns {pass, ...details}. Nothing here decides anything about the companion;
// these only say whether the *pipeline* can be trusted and whether an arm is idling.
// SPDX-License-Identifier: MIT
import { ARMS, DEFAULTS, dayOf, replay } from './arms.mjs';

const stable = (x) => JSON.stringify(x);

/** G1/G2 — offline reconstruction from what is stored on the rows reproduces the online arms row by row. */
export function g2Replay(records, cfg = DEFAULTS) {
  const again = replay(records, { cfg });
  const mismatches = [];
  again.forEach((r, i) => {
    if (stable(r.arms) !== stable(records[i].arms) || stable(r.state) !== stable(records[i].state)) mismatches.push(records[i].row.tickId);
  });
  return { pass: mismatches.length === 0, rows: records.length, mismatches };
}

/**
 * G3b — the replay arm S0 must reproduce the host's actual decision (only meaningful when the
 * host's p0 = 1, because S0 has no dice). This is the one check that proves the simulator on
 * real data; synthetic data cannot give that proof.
 */
export function g3bReplicate(records) {
  let compared = 0; const mismatches = [];
  for (const { row, arms } of records) {
    if (row.p0 !== 1 || !arms.S0) continue;
    compared++;
    if (arms.S0.wouldWake !== !!row.actuallyWoke || (arms.S0.wouldPick ?? null) !== (row.actuallyWoke ? row.chosenChatKey : null)) mismatches.push(row.tickId);
  }
  return { pass: compared > 0 && mismatches.length === 0, compared, mismatches };
}

/** G4 — no overreach: an arm never "would wake" past a gate it does not own; a priority wake within the arm's own budget always wakes. */
export function g4NoOverreach(records, cfg = DEFAULTS) {
  const violations = [];
  for (const { row, frame, arms } of records) {
    for (const name of ARMS) {
      const a = arms[name];
      if (!a) continue;
      if (cfg.commonGates.includes(row.skipReason) && a.wouldWake) violations.push({ tick: row.tickId, arm: name, why: 'woke-through-common-gate' });
      const ownOk = !cfg.commonGates.includes(row.skipReason) && a.before.attempts < cfg.dailyCap && row.p0 > 0;
      const prio = (frame.priority ?? []).filter((k) => frame.ready?.includes(k) && (a.before.nextAt[k] ?? 0) <= row.t);
      if (ownOk && prio.length && !a.wouldWake) violations.push({ tick: row.tickId, arm: name, why: 'priority-not-woken' });
    }
  }
  return { pass: violations.length === 0, violations };
}

/**
 * G5 — coverage. A day is valid when the recording is complete (row count equals an
 * independent host-side count), view failures <= 5 %, and rows >= the daily cap (otherwise the
 * cap was never exercised). Hours the machine was on are reported, not gated.
 */
export function g5Coverage(records, hostCountByDay, { need = 7, cfg = DEFAULTS } = {}) {
  const days = {};
  for (const { row } of records) {
    const d = dayOf(row.t, cfg);
    days[d] ??= { rows: 0, viewFail: 0 };
    days[d].rows++; if (!row.viewOk) days[d].viewFail++;
  }
  const table = Object.entries(days).map(([day, v]) => {
    const complete = hostCountByDay[day] === v.rows;
    const valid = complete && v.viewFail <= 0.05 * v.rows && v.rows >= cfg.dailyCap;
    return { day, ...v, hostCount: hostCountByDay[day] ?? null, complete, valid };
  });
  const validDays = table.filter((x) => x.valid).map((x) => x.day);
  return { pass: validDays.length >= need, validDays, table };
}

/** Expected wakes per day: a priority wake counts 1, a dice roll counts P (S0: 1). Ignores the cap's feedback; descriptive only. */
export function expectedWakes(records, arm, cfg = DEFAULTS) {
  const byDay = {};
  for (const { row, arms } of records) {
    const a = arms[arm];
    if (!a) continue;
    const d = dayOf(row.t, cfg);
    byDay[d] ??= 0;
    if (a.blockedBy && a.blockedBy !== 'dice') continue;
    byDay[d] += a.reachedDice ? (a.P ?? 1) : (a.wouldWake ? 1 : 0);
  }
  return byDay;
}

/** G6 — the state arm must not suppress the companion: on each valid day E[arm] >= 50 % of E[reference]. */
export function g6NotSuppressed(records, arm, reference, validDays, cfg = DEFAULTS) {
  const ea = expectedWakes(records, arm, cfg), er = expectedWakes(records, reference, cfg);
  const failing = validDays.filter((d) => (ea[d] ?? 0) < 0.5 * (er[d] ?? 0));
  return { pass: failing.length === 0, failing, expected: { [arm]: ea, [reference]: er } };
}

/**
 * L1 — input liveness. An input that never moves cannot carry a state effect. Simplified to
 * "non-zero spread over valid-view rows"; the stronger form ties movement to the event the
 * input claims to represent (e.g. social_hunger drops after the owner writes).
 */
export function l1Liveness(records, inputs) {
  const out = {};
  for (const k of inputs) {
    const xs = records.filter((r) => r.row.viewOk && Number.isFinite(r.row.inputs?.[k])).map((r) => r.row.inputs[k]);
    const mean = xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length || 1));
    out[k] = { n: xs.length, sd, live: xs.length > 1 && sd > 1e-9 };
  }
  return out;
}

const quantile = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b); if (!s.length) return null;
  const h = (s.length - 1) * q, lo = Math.floor(h);
  return s[lo] + (s[Math.ceil(h)] - s[lo]) * (h - lo);
};

/**
 * G7 — not idling. On valid-view rows: share of P pinned at floor/ceil <= 80 %, AND
 * P90 - P10 >= 0.05, AND every input the arm uses passed L1. A constant offset (|ΣS1-ΣS0| >= 1)
 * is NOT accepted as evidence: a baseline shift with zero state variation can satisfy it.
 */
export function g7NotIdle(records, arm, cfg = DEFAULTS) {
  const used = arm === 'S1' ? ['social_hunger', 'arousal_c', 'p'] : ['longing', 'arousal_c', 'p'];
  const Ps = records.map((r) => r.arms[arm]?.P).filter(Number.isFinite);
  const railed = Ps.filter((P) => P <= cfg.floor + 1e-12 || P >= cfg.ceil - 1e-12).length;
  const railShare = Ps.length ? railed / Ps.length : null;
  const spread = Ps.length ? quantile(Ps, 0.9) - quantile(Ps, 0.1) : null;
  const live = l1Liveness(records, used);
  const dead = used.filter((k) => !live[k].live);
  const pass = Ps.length > 0 && railShare <= 0.8 && spread >= 0.05 && dead.length === 0;
  const label = pass ? 'active' : dead.length ? 'not-wired' : 'idle';
  return { pass, label, n: Ps.length, railShare, spread, deadInputs: dead };
}
