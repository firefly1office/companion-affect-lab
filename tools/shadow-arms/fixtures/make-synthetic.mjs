// Generate a synthetic week of ticks from a toy host, for demos and tests.
// Everything here is invented: chat keys, schedule, outcomes, state values.
// The toy host follows the same wake rules the arms assume (daily cap, per-chat cooldown,
// priority before dice, shared rolls), so with p0 = 1 the replay arm S0 must reproduce it (G3b).
//
// Realistic quirks deliberately included, because they broke real criteria:
//  - the machine shuts down AFTER midnight (~01:30) and starts ~10:00 -> the long gap is within one day;
//  - one orphan "pending" event left by a past restart that will never settle;
//  - `longing` is stuck at 1 (an unwired input), so L1/G7 must flag it;
//  - occasional view failures, sometimes on a tick where the host really woke -> S1/S2 become unknown;
//  - one day where the recorder dropped a row (G5 must mark it incomplete).
//
// usage: node make-synthetic.mjs [out.json] [--seed N] [--days N] [--p0 X]
// SPDX-License-Identifier: MIT
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN = 60 * 1000, HOUR = 60 * MIN;
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };

export function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
}

// Rolls are stored with 5 decimals (floor keeps them < 1) so the fixture stays short and readable.
const roll5 = (x) => Math.floor(x * 1e5) / 1e5;

export function makeWeek({ seed = 7, days = 14, p0 = 1, start = '2030-01-07', dropDay = 3, viewFailRate = 0.03 } = {}) {
  const rnd = mulberry32(seed);
  const chats = ['room:a', 'room:b', 'room:c', 'dm:owner'];
  const day = (t) => new Date(t + 8 * HOUR).toISOString().slice(0, 10);
  const t0 = Date.parse(start + 'T10:00:00+08:00');
  const host = { date: day(t0), attempts: 0, nextAt: {}, events: {}, waiting: {} };
  // An orphan pending event from before the window: never settles, not tracked as in flight.
  host.events['orphan-1'] = { key: 'room:b', outcome: 'pending', at: t0 - 30 * HOUR, endedAt: null, final: null };
  const truth = {}; // eventId -> {outcome, endedAt} known only to the simulation
  let state = { social_hunger: 0.35, arousal_c: 0.55, p: 0.1, longing: 1, lastOwner: t0 - 5 * HOUR };
  const entries = [], hostCountByDay = {};
  let eventNo = 0;
  // dropDay: the recorder drops one row on this day (-1 = never)

  for (let dIdx = 0; dIdx < days; dIdx++) {
    let t = t0 + dIdx * 24 * HOUR + Math.floor(rnd() * 20) * MIN;
    const stop = t0 + dIdx * 24 * HOUR + 15.5 * HOUR; // ~01:30 next calendar day
    let dropped = false;
    while (t < stop) {
      // --- the world moves: owner messages, state drifts ---
      if (rnd() < 0.12) state.lastOwner = t - Math.floor(rnd() * 20) * MIN;
      const since = (t - state.lastOwner) / HOUR;
      state.social_hunger = Math.min(1, 0.05 + 0.05 * since);
      state.arousal_c = Math.min(1, Math.max(0, state.arousal_c + (rnd() - 0.5) * 0.12));
      state.p = Math.min(1, Math.max(-1, state.p + (rnd() - 0.5) * 0.1));

      // --- host settles finished wakes ---
      if (host.date !== day(t)) { host.date = day(t); host.attempts = 0; }
      for (const [id, w] of Object.entries(host.waiting)) {
        const tr = truth[id];
        if (tr.endedAt > t) continue;
        host.events[id] = { ...host.events[id], outcome: tr.outcome, endedAt: tr.endedAt };
        if (tr.outcome === 'yielded') { if (w.date === host.date) host.attempts--; if (w.old == null) delete host.nextAt[w.key]; else host.nextAt[w.key] = w.old; }
        else host.nextAt[w.key] = tr.endedAt + (tr.outcome === 'silent' ? 120 : (['sent', 'inferred'].includes(tr.outcome) && w.key.startsWith('dm:')) ? 20 : 60) * MIN;
        delete host.waiting[id];
      }
      const pendingKeys = Object.values(host.waiting).map((w) => w.key);
      const eligible = chats.filter((k) => rnd() < 0.6);
      const ready = eligible.filter((k) => !pendingKeys.includes(k));
      const priority = ready.filter((k) => k.startsWith('dm:') && rnd() < 0.25);
      const frame = {
        seed: { date: host.date, attempts: host.attempts, nextAt: { ...host.nextAt }, waiting: structuredClone(host.waiting) },
        // Like a real recorder, keep only a recent slice of the host event history (plus anything still pending).
        events: Object.fromEntries(Object.entries(host.events).filter(([, e]) => e.outcome === 'pending' || e.at >= t - 36 * HOUR)
          .map(([id, e]) => [id, { outcome: e.outcome, at: e.at, endedAt: e.endedAt }])),
        ready, priority, pendingKeys, beganAt: null,
      };
      const viewOk = rnd() >= viewFailRate;
      const row = { t, tickId: 'tick-' + entries.length, viewOk,
        inputs: viewOk ? { social_hunger: +state.social_hunger.toFixed(4), arousal_c: +state.arousal_c.toFixed(4), p: +state.p.toFixed(4), longing: state.longing } : null,
        p0, rollDice: roll5(rnd()), rollPick: roll5(rnd()), skipReason: null, actuallyWoke: false, chosenChatKey: null, eventId: null };

      // --- host decides (same rules the arms model) ---
      const cand = ready.filter((k) => (host.nextAt[k] ?? 0) <= t);
      const prio = cand.filter((k) => priority.includes(k));
      if (rnd() < 0.04) row.skipReason = 'busy';
      else if (host.attempts >= 8) row.skipReason = 'attempts-cap';
      else if (!cand.length) row.skipReason = ready.length ? 'cooldown' : 'no-candidate';
      else if (!prio.length && row.rollDice > p0) row.skipReason = 'dice';
      else {
        const choices = prio.length ? prio : cand;
        const key = choices[Math.floor(row.rollPick * choices.length)];
        const id = 'ev-' + (++eventNo);
        const r = rnd();
        const outcome = r < 0.5 ? 'sent' : r < 0.8 ? 'silent' : r < 0.9 ? 'yielded' : 'inferred';
        frame.beganAt = t + 1000;
        truth[id] = { outcome, endedAt: frame.beganAt + (5 + Math.floor(rnd() * 10)) * MIN };
        host.attempts++;
        host.waiting[id] = { key, date: host.date, old: host.nextAt[key] ?? null };
        host.events[id] = { key, outcome: 'pending', at: t, endedAt: null };
        host.nextAt[key] = frame.beganAt + HOUR;
        Object.assign(row, { actuallyWoke: true, chosenChatKey: key, eventId: id });
      }
      const d = day(t);
      hostCountByDay[d] = (hostCountByDay[d] ?? 0) + 1;
      if (dIdx === dropDay && !dropped && entries.length % 5 === 0) dropped = true; // recorder lost this row
      else entries.push({ row, frame });
      t += (30 + Math.floor(rnd() * 60)) * MIN;
    }
  }
  return { generatedBy: 'make-synthetic.mjs', seed, p0, entries, hostCountByDay };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'synthetic-week.json';
  const week = makeWeek({ seed: Number(arg('seed', 7)), days: Number(arg('days', 14)), p0: Number(arg('p0', 1)), dropDay: Number(arg('drop-day', 3)) });
  fs.writeFileSync(out, JSON.stringify(week) + '\n');
  console.log(`wrote ${out}: ${week.entries.length} ticks`);
}
