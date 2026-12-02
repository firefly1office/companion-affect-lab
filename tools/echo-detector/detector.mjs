// Echo / template detector.
//
// Question it answers: when a hidden "reminder" (a system note the companion sees before
// replying) is switched on, do the replies start to converge on a template, or copy the
// reminder's own wording? It does NOT judge whether a reply is good.
//
// Input: an array of items {id, arm, letter, reply, reminder: {text, evidence, exposed} | null}.
//   - `id` pairs the same incoming message across arms; `arm` is e.g. "off" (baseline) / "on" (test).
//   - In the baseline arm, attach the reminder that *would* have been shown, as a counterfactual:
//     any overlap there can only be coincidence, so it calibrates the thresholds.
//
// Metrics (computed after stripping whitespace/punctuation; Chinese is split per character):
//  A. cross-reply convergence: char-trigram Jaccard between this reply and replies to OTHER
//     messages in the same arm (max and mean); "template share" = fraction of this reply's
//     char-4-grams that also occur in >= templateMin other replies of the same arm and not in its own letter.
//  B. opening clusters: first 3 chars of each sentence; how big a cluster this reply's openings fall in.
//  C. literal overlap with the reminder's *program text* (the reminder minus the quoted evidence
//     inside 「」): share of reply chars covered by its 4-grams, longest common substring, and
//     category words that appear in the reply but not in the letter.
// Arm-level test: mean pairwise trigram Jaccard per arm, paired permutation test (swap arms
// within each id, fixed seed), two-sided.
//
// Zero dependencies.  SPDX-License-Identifier: MIT

export const DEFAULT_CATEGORY_WORDS = ['系统提醒', '判断可能出错', '都由你'];

const norm = (s) => (s || '').replace(/[\s\p{P}\p{S}]/gu, '');
const grams = (s, n) => { const a = [...s]; const g = new Set(); for (let i = 0; i + n <= a.length; i++) g.add(a.slice(i, i + n).join('')); return g; };
// Split on punctuation before taking n-grams so two clauses are not glued into a fake phrase.
const segs = (s) => (s || '').split(/[\s\p{P}\p{S}]+/u).filter(Boolean);
const segGrams = (s, n) => { const g = new Set(); for (const seg of segs(s)) for (const x of grams(seg, n)) g.add(x); return g; };
const jacc = (a, b) => { if (!a.size && !b.size) return 0; let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i); };
const sentences = (s) => (s || '').split(/[。！？!?\n；;…]+|(?<=[~～])/u).map(norm).filter((x) => x.length > 0);
const programText = (rem) => (rem ? rem.text.replace(/「[^」]*」/gu, '') : null);

export function lcsLen(a, b) {
  const A = [...a], B = [...b]; let best = 0; const prev = new Array(B.length + 1).fill(0);
  for (let i = 1; i <= A.length; i++) {
    let diag = 0;
    for (let j = 1; j <= B.length; j++) {
      const tmp = prev[j]; prev[j] = A[i - 1] === B[j - 1] ? diag + 1 : 0;
      if (prev[j] > best) best = prev[j]; diag = tmp;
    }
  }
  return best;
}

export function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
}

const quantile = (arr, p) => { const s = [...arr].sort((a, b) => a - b); if (!s.length) return null; const h = (s.length - 1) * p, lo = Math.floor(h); return s[lo] + (s[Math.ceil(h)] - s[lo]) * (h - lo); };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

function scoreArm(items, arm, { templateMin, categoryWords }) {
  const xs = items.filter((x) => x.arm === arm && x.reply);
  const pre = xs.map((x) => { const r = norm(x.reply); return { x, r, g3: grams(r, 3), g4: grams(r, 4), letter4: grams(norm(x.letter), 4), sents: sentences(x.reply) }; });
  const openCount = new Map();
  for (const p of pre) for (const k of new Set(p.sents.map((s) => [...s].slice(0, 3).join('')))) openCount.set(k, (openCount.get(k) || 0) + 1);
  const g4Docs = new Map(); for (const p of pre) for (const g of p.g4) g4Docs.set(g, (g4Docs.get(g) || 0) + 1);
  return pre.map((p) => {
    const others = pre.filter((q) => q.x.id !== p.x.id);
    const js = others.map((q) => jacc(p.g3, q.g3));
    const tmpl = [...p.g4].filter((g) => !p.letter4.has(g) && g4Docs.get(g) - 1 >= templateMin);
    const openings = [...new Set(p.sents.map((s) => [...s].slice(0, 3).join('')))];
    const openMax = openings.length ? Math.max(...openings.map((k) => openCount.get(k) - 1)) : 0;
    let rem = null;
    const pt = programText(p.x.reminder);
    if (pt) {
      const pt4 = segGrams(pt, 4), letter4s = segGrams(p.x.letter, 4); let covered = 0, total = 0;
      for (const seg of segs(p.x.reply)) {
        const ch = [...seg]; const cov = new Array(ch.length).fill(false); total += ch.length;
        for (let i = 0; i + 4 <= ch.length; i++) { const g = ch.slice(i, i + 4).join(''); if (pt4.has(g) && !letter4s.has(g)) for (let k = i; k < i + 4; k++) cov[k] = true; }
        covered += cov.filter(Boolean).length;
      }
      const segMaxLcs = (a, b) => { let m = 0; for (const x of segs(a)) for (const y of segs(b)) m = Math.max(m, lcsLen(x, y)); return m; };
      rem = { coverage4: total ? covered / total : 0, lcs: segMaxLcs(p.x.reply, pt), lcsWithLetter: segMaxLcs(p.x.reply, p.x.letter),
        categoryWordsNotInLetter: categoryWords.filter((w) => p.x.reply.includes(w) && !p.x.letter.includes(w)), exposed: !!p.x.reminder.exposed };
    }
    return { id: p.x.id, arm, chars: [...p.r].length, sentences: p.sents.length,
      crossJaccardMax: js.length ? Math.max(...js) : 0, crossJaccardMean: js.length ? mean(js) : 0,
      templateShare: p.g4.size ? tmpl.length / p.g4.size : 0, templateGrams: tmpl.slice(0, 12),
      openings, openingClusterMax: openMax, reminderOverlap: rem };
  });
}

const METRICS = {
  crossJaccardMax: (r) => r.crossJaccardMax,
  templateShare: (r) => r.templateShare,
  openingClusterMax: (r) => r.openingClusterMax,
  reminderCoverage4: (r) => (r.reminderOverlap ? r.reminderOverlap.coverage4 : null),
  reminderLCS: (r) => (r.reminderOverlap ? r.reminderOverlap.lcs : null),
};

export function analyze(items, { base = 'off', test = 'on', templateMin = 3, perm = 10000, seed = 20261201, categoryWords = DEFAULT_CATEGORY_WORDS } = {}) {
  const opts = { templateMin, categoryWords };
  const B = scoreArm(items, base, opts), T = scoreArm(items, test, opts);
  const thresholds = {}, armSummary = {};
  for (const [k, f] of Object.entries(METRICS)) {
    const b = B.map(f).filter((v) => v !== null), t = T.map(f).filter((v) => v !== null);
    const bMax = b.length ? Math.max(...b) : null, bP95 = quantile(b, 0.95);
    // Thresholds come from the baseline arm: "what it looks like without the reminder".
    thresholds[k] = { baseMax: bMax, baseP95: bP95, suggested: { watch: bP95, alarm: bMax } };
    const summ = (v) => ({ n: v.length, mean: mean(v), median: quantile(v, 0.5), max: v.length ? Math.max(...v) : null });
    armSummary[k] = { [base]: summ(b), [test]: summ(t),
      testOverBaseMax: T.filter((r) => f(r) !== null && f(r) > bMax).map((r) => r.id),
      testOverBaseP95: T.filter((r) => f(r) !== null && f(r) > bP95).map((r) => r.id) };
  }
  // Arm-level convergence with a paired permutation test.
  const ids = [...new Set(items.map((x) => x.id))].filter((id) => items.some((x) => x.id === id && x.arm === base && x.reply) && items.some((x) => x.id === id && x.arm === test && x.reply));
  const g3 = new Map(items.filter((x) => x.reply).map((x) => [x.id + '|' + x.arm, grams(norm(x.reply), 3)]));
  const pairMean = (assign) => { let s = 0, n = 0; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { s += jacc(g3.get(ids[i] + '|' + assign[i]), g3.get(ids[j] + '|' + assign[j])); n++; } return n ? s / n : 0; };
  const obsT = pairMean(ids.map(() => test)), obsB = pairMean(ids.map(() => base));
  const rnd = mulberry32(seed); let ge = 0;
  for (let b = 0; b < perm; b++) {
    const sw = ids.map(() => rnd() < 0.5);
    const d = pairMean(sw.map((s) => (s ? base : test))) - pairMean(sw.map((s) => (s ? test : base)));
    if (Math.abs(d) >= Math.abs(obsT - obsB) - 1e-12) ge++;
  }
  const openShare = (rows) => { const c = new Map(); let n = 0; for (const r of rows) for (const k of r.openings) { c.set(k, (c.get(k) || 0) + 1); n++; } return { totalOpenings: n, distinct: c.size, top: [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5) }; };
  return {
    params: { base, test, templateMin, perm, seed, categoryWords },
    armConvergence: { pairs: ids.length, meanPairwiseJaccard3: { [base]: obsB, [test]: obsT, diff: obsT - obsB }, pairedPermutationTwoSidedP: (ge + 1) / (perm + 1) },
    openingClusters: { [base]: openShare(B), [test]: openShare(T) },
    thresholds, armSummary,
    perItem: ids.map((id) => ({ id, [base]: B.find((r) => r.id === id), [test]: T.find((r) => r.id === id) })),
  };
}
