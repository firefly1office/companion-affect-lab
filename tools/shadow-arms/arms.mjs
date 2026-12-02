// Shadow arms: compute, alongside a live proactive-wake loop, what alternative
// wake policies *would* have done — without changing what the host actually does.
//
// Each arm keeps its own ledger (daily attempt count + per-chat cooldown) that
// starts from the host's ledger at the window start, and shares the host's
// random draws (rollDice, rollPick) so differences come only from the policy.
//
//   S0  replay arm   no probability: a tick that reaches the dice wakes (equals
//                    the host when the host's p0 = 1)
//   S1  state arm    P = clamp(p0 * m, floor, ceil),
//                    m = 1 + 0.6(social_hunger - 0.35) + 0.3(arousal_c - 0.5) + 0.2 p
//   S2  variant      same as S1 with social_hunger replaced by longing
//
// Zero dependencies. Pure functions; persistence is left to the caller.
// SPDX-License-Identifier: MIT

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export const VERSION = 'shadow-arms-v1';
export const ARMS = ['S0', 'S1', 'S2'];

export const DEFAULTS = Object.freeze({
  dailyCap: 8,
  floor: 0.05,
  ceil: 0.85,
  coef: { social: 0.6, arousal: 0.3, p: 0.2 },
  center: { social: 0.35, arousal: 0.5 },
  // Gates owned by the host, not by any arm: if the host was stopped here, every arm is too.
  commonGates: ['disabled', 'aborted', 'quiet-today', 'paused', 'busy', 'begin-error', 'begin-rejected', 'host-error'],
  provisionalCooldownMs: 1 * HOUR, // set when a wake begins, replaced when the outcome is known
  shadowOnlyCooldownMs: 2 * HOUR,  // only the arm woke: outcome unknown, assume "silent"
  cooldownAfter: { silent: 120 * MIN, directContact: 20 * MIN, other: 60 * MIN },
  reseedGapMs: 3 * HOUR,           // >= the longest counterfactual cooldown
  tzOffsetMs: 8 * HOUR,            // the "day" used for the daily cap
  isDirect: (key) => key.startsWith('dm:'),
});

export const dayOf = (t, cfg = DEFAULTS) => new Date(t + cfg.tzOffsetMs).toISOString().slice(0, 10);
const validRoll = (x) => Number.isFinite(x) && x >= 0 && x < 1;
const snapshot = (s) => ({ date: s.date, attempts: s.attempts, nextAt: { ...s.nextAt } });

/** Wake probability for one arm. Returns {P:null,m:null} for S0, null if an input is missing. */
export function probability(arm, inputs, p0, cfg = DEFAULTS) {
  if (arm === 'S0') return { P: null, m: null };
  const social = arm === 'S1' ? inputs?.social_hunger : inputs?.longing;
  if (![social, inputs?.arousal_c, inputs?.p, p0].every(Number.isFinite)) return null;
  const { coef, center } = cfg;
  const m = 1 + coef.social * (social - center.social) + coef.arousal * (inputs.arousal_c - center.arousal) + coef.p * inputs.p;
  return { m, P: Math.min(cfg.ceil, Math.max(cfg.floor, p0 * m)) };
}

function rollOverDay(s, t, cfg) {
  const d = dayOf(t, cfg);
  if (s.date !== d) { s.date = d; s.attempts = 0; }
}

// Settle wakes this arm began earlier, using the host's recorded outcome.
function settle(s, events, t, cfg) {
  for (const [id, w] of Object.entries(s.waiting)) {
    const e = events[id];
    if (!e) return 'missing-host-outcome';
    if (e.outcome === 'pending' || e.endedAt > t) continue;
    if (!Number.isFinite(e.endedAt)) return 'missing-host-outcome';
    if (e.outcome === 'yielded') { // host gave the turn back: refund the attempt, restore cooldown
      if (s.date === w.date) s.attempts--;
      if (w.old == null) delete s.nextAt[w.key]; else s.nextAt[w.key] = w.old;
    } else {
      const c = cfg.cooldownAfter;
      const ms = e.outcome === 'silent' ? c.silent
        : ['sent', 'inferred'].includes(e.outcome) && cfg.isDirect(w.key) ? c.directContact : c.other;
      s.nextAt[w.key] = e.endedAt + ms;
    }
    delete s.waiting[id];
  }
  return null;
}

// Apply a pick to the arm's own ledger.
function applyPick(s, key, row, frame, cfg) {
  s.attempts++;
  if (row.actuallyWoke && key === row.chosenChatKey) {
    if (typeof row.eventId !== 'string') return false;
    s.waiting[row.eventId] = { key, date: s.date, old: s.nextAt[key] ?? null };
    s.nextAt[key] = (frame.beganAt ?? row.t) + cfg.provisionalCooldownMs;
  } else s.nextAt[key] = row.t + cfg.shadowOnlyCooldownMs;
  return true;
}

/**
 * May an arm whose ledger became unknown (null) restart from the host's ledger?
 * - gap since the previous row >= reseedGapMs, so every counterfactual cooldown has expired;
 * - the host has no wake in flight (no waiting in the seed, no pending keys);
 * - no pending event that started after the previous row; pending events older than the
 *   previous row are orphans (e.g. left by a restart) and must not block forever;
 * - every ended event has been over for at least the silent cooldown.
 * There is deliberately no "must be a new calendar day" condition: on a real schedule the
 * machine often shuts down after midnight, so the long gap is usually within one day.
 */
export function canReseed(t, previous, frame, cfg = DEFAULTS) {
  return t - previous.t >= cfg.reseedGapMs &&
    !!frame?.seed?.waiting && Object.keys(frame.seed.waiting).length === 0 &&
    !(frame.pendingKeys?.length) && !!frame.events &&
    Object.values(frame.events).every((e) =>
      (e.outcome !== 'pending' || e.at < previous.t) &&
      (!Number.isFinite(e.endedAt) || e.endedAt + cfg.cooldownAfter.silent <= t));
}

/**
 * One tick.
 * row:   {t, tickId, viewOk, inputs, p0, rollDice, rollPick, skipReason, actuallyWoke, chosenChatKey, eventId}
 * frame: {seed:{date,attempts,nextAt,waiting}, events:{id:{outcome,at,endedAt}}, ready:[keys], priority:[keys],
 *         pendingKeys:[keys], beganAt}
 * previous: the state returned by the previous reduce() (checkpoint), or null at window start.
 * recordedReseeds: when replaying, the reseed receipts stored on the row (a fact, not re-decided).
 * Returns {arms, state, errors, reseeded}.
 */
export function reduce(row, frame, previous, recordedReseeds = null, cfg = DEFAULTS) {
  const continuing = previous?.version === VERSION;
  const state = { version: VERSION, window: continuing ? previous.window : row.tickId, t: row.t, tickId: row.tickId, arms: {} };
  const arms = {}, errors = {}, reseeded = {};
  const p0 = row.p0;
  const common = cfg.commonGates.includes(row.skipReason) ? row.skipReason : null;

  for (const name of ARMS) {
    let initial = continuing ? previous.arms[name] : frame?.seed;
    const reseed = recordedReseeds !== null ? Object.hasOwn(recordedReseeds, name)
      : continuing && initial == null && canReseed(row.t, previous, frame, cfg);
    if (reseed) {
      if (!continuing || !frame?.seed) throw new Error('missing reseed checkpoint');
      initial = frame.seed;
      reseeded[name] = { from: previous.tickId, gapMs: row.t - previous.t, seedDate: initial.date,
        sameDay: dayOf(row.t, cfg) === dayOf(previous.t, cfg) };
    }
    const s = initial == null ? null : structuredClone(initial);
    state.arms[name] = s;
    const fail = (reason, uncertain) => { arms[name] = null; errors[name] = reason; if (uncertain) state.arms[name] = null; };

    if (!s || !frame) { fail(continuing ? 'unknown-ledger' : 'missing-seed', true); continue; }
    rollOverDay(s, row.t, cfg);
    const endError = settle(s, frame.events ?? {}, row.t, cfg);
    if (endError) { fail(endError, true); continue; }

    const before = snapshot(s);
    const prob = probability(name, row.inputs, p0, cfg);
    const blocked = common ?? (s.attempts >= cfg.dailyCap ? 'attempts-cap'
      : !Number.isFinite(p0) ? null : p0 <= 0 ? 'probability-off' : null);
    const ready = frame.ready?.filter((k) => (s.nextAt[k] ?? 0) <= row.t);
    const priority = ready?.filter((k) => frame.priority?.includes(k));
    const noCandidate = Array.isArray(ready) && ready.length === 0;

    if (!row.viewOk || prob === null) {
      const reason = !row.viewOk ? 'view-unavailable' : 'missing-input';
      // Without P we cannot know whether this arm rolled past the dice. But if the outcome
      // does not depend on P (a priority wake, or S0), the ledger can still be updated exactly.
      if (!blocked && !noCandidate && Number.isFinite(p0) && p0 > 0 && Array.isArray(priority)) {
        const forced = priority.length ? priority : name === 'S0' ? ready : null;
        if (forced?.length && validRoll(row.rollPick) &&
            applyPick(s, forced[Math.floor(row.rollPick * forced.length)], row, frame, cfg)) { fail(reason, false); continue; }
      }
      fail(reason, !blocked && !noCandidate); // unknown whether it spent an attempt -> do not guess
      continue;
    }

    const result = { ...prob, reachedDice: false, wouldWake: false, wouldPick: null, blockedBy: null, before, ledger: null };
    if (blocked) result.blockedBy = blocked;
    else if (!Number.isFinite(p0)) { fail('missing-p0', true); continue; }
    else if (!ready || !Array.isArray(frame.priority)) { fail('missing-opportunity', true); continue; }
    else if (noCandidate) result.blockedBy = frame.ready.length ? 'cooldown' : 'no-candidate';
    else {
      result.reachedDice = priority.length === 0; // priority wakes skip the dice
      if (name !== 'S0' && result.reachedDice && !validRoll(row.rollDice)) { fail('missing-dice', true); continue; }
      if (name !== 'S0' && result.reachedDice && row.rollDice > prob.P) result.blockedBy = 'dice';
      else {
        const choices = priority.length ? priority : ready;
        if (!validRoll(row.rollPick)) { fail('missing-pick', true); continue; }
        const key = choices[Math.floor(row.rollPick * choices.length)];
        if (!applyPick(s, key, row, frame, cfg)) { fail('missing-event-id', true); continue; }
        result.wouldPick = key; result.wouldWake = true;
      }
    }
    result.ledger = snapshot(s);
    arms[name] = result;
  }
  return { arms, state, errors, reseeded };
}

/**
 * Offline reconstruction: re-run a sequence of recorded {row, frame, reseeded?} entries.
 * With `useRecordedReseeds`, reseed points are taken from the record (they are facts).
 * Pass a modified cfg (or rows with a different p0) to compute offline-only arms.
 */
export function replay(entries, { cfg = DEFAULTS, useRecordedReseeds = true, p0 } = {}) {
  let state = null;
  const out = [];
  for (const e of entries) {
    const row = p0 === undefined ? e.row : { ...e.row, p0 };
    const r = reduce(row, e.frame, state, useRecordedReseeds ? (e.reseeded ?? {}) : null, cfg);
    out.push(r);
    state = r.state;
  }
  return out;
}
