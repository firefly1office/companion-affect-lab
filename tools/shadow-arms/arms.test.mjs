// node --test   (zero dependencies; synthetic data only)
import test from 'node:test';
import assert from 'node:assert/strict';
import { ARMS, DEFAULTS, VERSION, probability, reduce, replay, canReseed } from './arms.mjs';
import { makeWeek } from './fixtures/make-synthetic.mjs';
import { runOnline, report } from './run-demo.mjs';
import { g2Replay, g3bReplicate, g4NoOverreach, g5Coverage, g7NotIdle, l1Liveness } from './gates.mjs';

const MIN = 60 * 1000, HOUR = 60 * MIN;
const T = Date.parse('2030-01-07T23:55:00+08:00');
const K = 'room:a', D = 'dm:owner';
const baseRow = (o = {}) => ({ t: T, tickId: 'x', viewOk: true, p0: 0.5,
  inputs: { p: 0, social_hunger: 0.35, longing: 1, arousal_c: 0.5 }, rollDice: 0.5, rollPick: 0,
  skipReason: null, actuallyWoke: true, chosenChatKey: K, eventId: 'ev', ...o });
const baseFrame = (o = {}) => ({ seed: { date: '2030-01-07', attempts: 7, nextAt: {}, waiting: {} }, events: {},
  ready: [K], priority: [], pendingKeys: [], beganAt: T + 1, ...o });

test('probability: formula, clamp, S0 has none, missing input -> null', () => {
  const x = { social_hunger: 0.35, arousal_c: 0.5, p: 0, longing: 1 };
  assert.deepEqual(probability('S0', x, 1), { P: null, m: null });
  assert.equal(probability('S1', x, 0.5).m, 1);
  assert.equal(probability('S1', x, 0.5).P, 0.5);
  assert.equal(probability('S1', x, 1).P, 0.85, 'ceiling');
  assert.equal(probability('S1', { ...x, social_hunger: -5 }, 0.5).P, 0.05, 'floor');
  assert.ok(Math.abs(probability('S2', x, 0.5).m - 1.39) < 1e-12, 'S2 uses longing');
  assert.equal(probability('S1', { ...x, p: null }, 0.5), null);
});

test('own daily cap and midnight rollover; pending outcome keeps cooldown', () => {
  const first = reduce(baseRow(), baseFrame(), null);
  for (const n of ARMS) { assert.equal(first.arms[n].wouldWake, true); assert.equal(first.arms[n].ledger.attempts, 8); }
  const r2 = baseRow({ t: T + 10 * MIN, tickId: 'y', actuallyWoke: false, chosenChatKey: null, eventId: null });
  const second = reduce(r2, baseFrame({ events: { ev: { outcome: 'pending', at: T, endedAt: null } } }), first.state);
  for (const n of ARMS) { assert.equal(second.arms[n].before.attempts, 0, 'new day'); assert.equal(second.arms[n].blockedBy, 'cooldown'); }
});

test('yielded outcome refunds the attempt and restores the old cooldown', () => {
  const first = reduce(baseRow({ t: T - 30 * MIN }), baseFrame(), null);
  const r2 = baseRow({ t: T - 10 * MIN, tickId: 'y', actuallyWoke: false, chosenChatKey: null, eventId: null });
  const back = reduce(r2, baseFrame({ events: { ev: { outcome: 'yielded', at: T - 30 * MIN, endedAt: T - 20 * MIN } } }), first.state);
  assert.equal(back.arms.S0.before.attempts, 7);
  assert.deepEqual(back.arms.S0.before.nextAt, {});
});

test('dice: S1 can be stopped by the dice while S0 wakes', () => {
  const r = reduce(baseRow({ rollDice: 0.9 }), baseFrame({ seed: { date: '2030-01-07', attempts: 0, nextAt: {}, waiting: {} } }), null);
  assert.equal(r.arms.S0.wouldWake, true);
  assert.equal(r.arms.S1.blockedBy, 'dice');
  assert.equal(r.arms.S1.ledger.attempts, 0, 'dice miss does not spend an attempt');
});

test('priority skips the dice', () => {
  const r = reduce(baseRow({ rollDice: 0.99, chosenChatKey: D }), baseFrame({ ready: [K, D], priority: [D] }), null);
  for (const n of ARMS) { assert.equal(r.arms[n].reachedDice, false); assert.equal(r.arms[n].wouldPick, D); }
});

test('common gate blocks every arm (no overreach)', () => {
  const r = reduce(baseRow({ skipReason: 'quiet-today', actuallyWoke: false }), baseFrame(), null);
  for (const n of ARMS) { assert.equal(r.arms[n].wouldWake, false); assert.equal(r.arms[n].blockedBy, 'quiet-today'); }
});

test('missing input: that arm is null and, if it might have spent an attempt, its ledger becomes unknown', () => {
  const r = reduce(baseRow({ inputs: { p: 0, social_hunger: 0.35, longing: null, arousal_c: 0.5 } }), baseFrame(), null);
  assert.ok(r.arms.S0 && r.arms.S1);
  assert.equal(r.arms.S2, null);
  assert.equal(r.state.arms.S2, null, 'do not guess');
  // ...but if a common gate stopped the tick anyway, the ledger is still known
  const g = reduce(baseRow({ skipReason: 'busy', inputs: { p: 0, social_hunger: 0.35, longing: null, arousal_c: 0.5 } }), baseFrame(), null);
  assert.equal(g.state.arms.S2.attempts, 7);
});

test('view failure: S0 and priority picks are still certain; dice-dependent arms are not', () => {
  const noView = reduce(baseRow({ viewOk: false }), baseFrame(), null);
  assert.ok(ARMS.every((n) => noView.arms[n] === null));
  assert.equal(noView.state.arms.S0.attempts, 8);
  assert.equal(noView.state.arms.S1, null);
  const prio = reduce(baseRow({ viewOk: false, chosenChatKey: D }), baseFrame({ ready: [D], priority: [D] }), null);
  assert.ok(ARMS.every((n) => prio.state.arms[n].attempts === 8));
});

test('reseed: needs a 3h gap, nothing in flight, no pending newer than the previous row', () => {
  const prev = { t: T, tickId: 'prev' };
  const f = baseFrame({ seed: { date: '2030-01-08', attempts: 0, nextAt: {}, waiting: {} } });
  assert.equal(canReseed(T + 3 * HOUR, prev, f), true);
  assert.equal(canReseed(T + 2 * HOUR, prev, f), false, 'gap too short');
  assert.equal(canReseed(T + 3 * HOUR, prev, { ...f, pendingKeys: [K] }), false, 'wake in flight');
  assert.equal(canReseed(T + 3 * HOUR, prev, { ...f, events: { e: { outcome: 'pending', at: T + HOUR } } }), false, 'new pending');
  assert.equal(canReseed(T + 3 * HOUR, prev, { ...f, events: { e: { outcome: 'silent', at: T, endedAt: T + 2 * HOUR } } }), false, 'cooldown not over');
  // An orphan pending from before the previous row (left by a restart) must not block forever.
  assert.equal(canReseed(T + 3 * HOUR, prev, { ...f, events: { orphan: { outcome: 'pending', at: T - 30 * HOUR, endedAt: null } } }), true);
});

test('reseed within the same calendar day is allowed and marked sameDay', () => {
  const t1 = Date.parse('2030-01-08T01:30:00+08:00'), t2 = Date.parse('2030-01-08T12:56:00+08:00');
  const seed = { date: '2030-01-08', attempts: 3, nextAt: {}, waiting: {} };
  const dead = reduce(baseRow({ t: t1, tickId: 'a', viewOk: false }), baseFrame({ seed }), null); // host woke, view failed
  assert.equal(dead.state.arms.S1, null);
  const r = reduce(baseRow({ t: t2, tickId: 'b', actuallyWoke: false, chosenChatKey: null, eventId: null }),
    baseFrame({ seed, events: { orphan: { outcome: 'pending', at: t1 - 40 * HOUR, endedAt: null } } }), dead.state);
  assert.deepEqual(Object.keys(r.reseeded).sort(), ['S1', 'S2']);
  assert.equal(r.reseeded.S1.sameDay, true);
  assert.ok(r.arms.S1.P > 0);
  assert.equal(r.arms.S1.before.attempts, 3, 'borrows the host count: that day is incomplete for S1/S2');
  // gap too short across midnight -> stays unknown
  const t3 = Date.parse('2030-01-07T23:00:00+08:00'), t4 = Date.parse('2030-01-08T00:30:00+08:00');
  const d2 = reduce(baseRow({ t: t3, tickId: 'c', viewOk: false }), baseFrame(), null);
  const r2 = reduce(baseRow({ t: t4, tickId: 'd', actuallyWoke: false, chosenChatKey: null, eventId: null }), baseFrame({ seed }), d2.state);
  assert.deepEqual(r2.reseeded, {});
  assert.equal(r2.errors.S1, 'unknown-ledger');
});

test('synthetic fortnight: offline replay equals online (G2), S0 replicates host (G3b), no overreach (G4)', () => {
  const week = makeWeek({ dropDay: -1 });
  const recs = runOnline(week.entries);
  assert.equal(recs[0].state.version, VERSION);
  assert.ok(g2Replay(recs).pass);
  const g3 = g3bReplicate(recs); assert.ok(g3.pass && g3.compared > 100);
  assert.ok(g4NoOverreach(recs).pass);
  assert.ok(recs.some((r) => r.reseeded.S1?.sameDay), 'shutdown after midnight -> same-day reseed happens');
});

test('G3b catches a dropped row; G5 marks that day incomplete', () => {
  const week = makeWeek({ dropDay: 3 });
  const recs = runOnline(week.entries);
  assert.equal(g3bReplicate(recs).pass, false);
  assert.equal(g5Coverage(recs, week.hostCountByDay).table.filter((d) => !d.complete).length, 1);
});

test('G7: p0 = 1 pins S1 at the ceiling (idle); an unwired input is labelled not-wired; offline p0 = 0.5 is active', () => {
  const recs = runOnline(makeWeek({ dropDay: -1 }).entries);
  assert.equal(g7NotIdle(recs, 'S1').label, 'idle');
  assert.equal(g7NotIdle(recs, 'S2').label, 'not-wired');
  assert.equal(l1Liveness(recs, ['longing']).longing.live, false);
  const off = replay(recs, { p0: 0.5 }).map((r, i) => ({ ...recs[i], arms: r.arms }));
  assert.equal(g7NotIdle(off, 'S1').pass, true);
});

test('committed fixture is what the generator produces', async () => {
  const fs = await import('node:fs');
  const committed = JSON.parse(fs.readFileSync(new URL('./fixtures/synthetic-week.json', import.meta.url), 'utf8'));
  assert.deepEqual(committed, JSON.parse(JSON.stringify(makeWeek())));
  assert.equal(report(committed).ticks, committed.entries.length);
});

test('config is overridable (e.g. a different cap)', () => {
  const cfg = { ...DEFAULTS, dailyCap: 2 };
  const r = reduce(baseRow(), baseFrame({ seed: { date: '2030-01-07', attempts: 2, nextAt: {}, waiting: {} } }), null, null, cfg);
  assert.equal(r.arms.S0.blockedBy, 'attempts-cap');
});
