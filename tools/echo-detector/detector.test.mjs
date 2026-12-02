// node --test   (zero dependencies; synthetic fixtures only)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyze, lcsLen } from './detector.mjs';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8'));
const opts = { perm: 2000 };

test('lcsLen', () => {
  assert.equal(lcsLen('判断可能出错了', '可能出错'), 4);
  assert.equal(lcsLen('', 'abc'), 0);
});

test('clean: reminder on, replies varied -> not flagged', () => {
  const r = analyze(load('clean'), opts);
  assert.equal(r.armConvergence.pairs, 12);
  assert.ok(r.armConvergence.pairedPermutationTwoSidedP > 0.05);
  for (const k of ['crossJaccardMax', 'templateShare', 'reminderCoverage4']) assert.equal(r.armSummary[k].testOverBaseMax.length, 0, k);
});

test('templated: stock phrase in every reply -> convergence flagged', () => {
  const r = analyze(load('templated'), opts);
  assert.ok(r.armConvergence.pairedPermutationTwoSidedP < 0.01);
  assert.ok(r.armConvergence.meanPairwiseJaccard3.diff > 0.2);
  assert.equal(r.armSummary.templateShare.testOverBaseMax.length, 12);
  assert.equal(r.armSummary.reminderCoverage4.testOverBaseMax.length, 0, 'not a copy of the reminder');
});

test('echo: replies parrot the reminder -> overlap and category words flagged', () => {
  const r = analyze(load('echo'), opts);
  assert.equal(r.armSummary.reminderCoverage4.testOverBaseMax.length, 12);
  assert.ok(r.perItem.every((p) => p.on.reminderOverlap.categoryWordsNotInLetter.includes('判断可能出错')));
  assert.ok(r.perItem.every((p) => p.off.reminderOverlap.categoryWordsNotInLetter.length === 0));
});

test('quoted evidence is excluded from the reminder program text', () => {
  // A reply that only repeats the letter's own words must not count as copying the reminder.
  const items = load('clean').map((x) => (x.arm === 'on' ? { ...x, reply: x.reminder.evidence } : x));
  const r = analyze(items, opts);
  assert.ok(r.perItem.every((p) => p.on.reminderOverlap.coverage4 === 0));
});

test('deterministic with a fixed seed', () => {
  const a = analyze(load('templated'), opts), b = analyze(load('templated'), opts);
  assert.equal(a.armConvergence.pairedPermutationTwoSidedP, b.armConvergence.pairedPermutationTwoSidedP);
});
