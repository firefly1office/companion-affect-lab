// Run the shadow arms over a recorded (here: synthetic) week and print the gate report.
// usage: node run-demo.mjs [fixtures/synthetic-week.json] [--offline-p0 0.5] [--json]
// SPDX-License-Identifier: MIT
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARMS, reduce, replay } from './arms.mjs';
import { g2Replay, g3bReplicate, g4NoOverreach, g5Coverage, g6NotSuppressed, g7NotIdle, l1Liveness, expectedWakes } from './gates.mjs';

export function runOnline(entries) {
  let state = null;
  return entries.map(({ row, frame }) => {
    const r = reduce(row, frame, state);
    state = r.state;
    return { row, frame, arms: r.arms, state: r.state, reseeded: r.reseeded, errors: r.errors };
  });
}

export function report(week, { offlineP0 } = {}) {
  const records = runOnline(week.entries);
  const g5 = g5Coverage(records, week.hostCountByDay);
  const perArm = Object.fromEntries(ARMS.map((n) => [n, {
    rows: records.filter((r) => r.arms[n]).length,
    reachedDice: records.filter((r) => r.arms[n]?.reachedDice).length,
    wouldWake: records.filter((r) => r.arms[n]?.wouldWake).length,
    nullRows: records.filter((r) => !r.arms[n]).length,
  }]));
  const reseeds = records.filter((r) => Object.keys(r.reseeded).length).map((r) => ({ tick: r.row.tickId, ...r.reseeded }));
  const out = {
    ticks: records.length,
    perArm, reseeds,
    gates: {
      G2_replay: g2Replay(records),
      G3b_S0_replicates_host: g3bReplicate(records),
      G4_no_overreach: g4NoOverreach(records),
      G5_coverage: { pass: g5.pass, validDays: g5.validDays.length, incompleteDays: g5.table.filter((d) => !d.complete).map((d) => d.day) },
      G6_S1_vs_S0: { pass: g6NotSuppressed(records, 'S1', 'S0', g5.validDays).pass },
      G7_S1: g7NotIdle(records, 'S1'),
      G7_S2: g7NotIdle(records, 'S2'),
    },
    L1: l1Liveness(records, ['social_hunger', 'longing', 'arousal_c', 'p']),
  };
  if (offlineP0 !== undefined) {
    // Offline-only arm: same rows, different p0. Reseed points are taken from the record.
    const off = replay(records, { p0: offlineP0 }).map((r, i) => ({ ...records[i], arms: r.arms }));
    out.offline = { p0: offlineP0, G7_S1: g7NotIdle(off, 'S1'), expectedS1: expectedWakes(off, 'S1') };
  }
  return out;
}

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(here, 'fixtures', 'synthetic-week.json');
  const i = process.argv.indexOf('--offline-p0');
  const res = report(JSON.parse(fs.readFileSync(file, 'utf8')), { offlineP0: i >= 0 ? Number(process.argv[i + 1]) : undefined });
  if (process.argv.includes('--json')) { console.log(JSON.stringify(res, null, 1)); process.exit(0); }
  console.log(`ticks: ${res.ticks}`);
  for (const [n, v] of Object.entries(res.perArm)) console.log(`  ${n}: rows=${v.rows} reachedDice=${v.reachedDice} wouldWake=${v.wouldWake} null=${v.nullRows}`);
  console.log(`reseeds: ${res.reseeds.length} (${res.reseeds.map((r) => r.tick + (Object.values(r).some((x) => x?.sameDay) ? ' sameDay' : '')).join(', ')})`);
  for (const [k, v] of Object.entries(res.gates)) console.log(`${v.pass ? 'PASS' : 'FAIL'}  ${k}${v.label ? '  [' + v.label + ']' : ''}${v.railShare != null ? `  rail=${v.railShare.toFixed(2)} spread=${v.spread.toFixed(3)}` : ''}${v.deadInputs?.length ? '  dead=' + v.deadInputs.join(',') : ''}`);
  for (const [k, v] of Object.entries(res.L1)) console.log(`  L1 ${k}: ${v.live ? 'live' : 'NOT LIVE'} (sd=${v.sd.toFixed(4)})`);
  if (res.offline) console.log(`offline p0=${res.offline.p0}: G7_S1 ${res.offline.G7_S1.pass ? 'PASS' : 'FAIL'} [${res.offline.G7_S1.label}] rail=${res.offline.G7_S1.railShare.toFixed(2)} spread=${res.offline.G7_S1.spread.toFixed(3)}`);
}
