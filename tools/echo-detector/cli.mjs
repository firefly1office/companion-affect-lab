// usage: node cli.mjs <items.json> [outDir] [--base off] [--test on] [--template-min 3] [--perm 10000] [--seed 20261201]
//                     [--category-words 词1,词2]
// Prints a summary; with outDir also writes echo-report.json and per-item.tsv.
// SPDX-License-Identifier: MIT
import fs from 'node:fs';
import path from 'node:path';
import { analyze, DEFAULT_CATEGORY_WORDS } from './detector.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
const [inFile, outDir] = positional;
if (!inFile) { console.error('usage: node cli.mjs <items.json> [outDir]'); process.exit(2); }

const items = JSON.parse(fs.readFileSync(inFile, 'utf8'));
const opts = { base: arg('base', 'off'), test: arg('test', 'on'), templateMin: Number(arg('template-min', 3)),
  perm: Number(arg('perm', 10000)), seed: Number(arg('seed', 20261201)),
  categoryWords: arg('category-words') ? arg('category-words').split(',') : DEFAULT_CATEGORY_WORDS };
const rep = analyze(items, opts);
const f3 = (x) => (x === null || x === undefined ? '' : Math.round(x * 1000) / 1000);

if (outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'echo-report.json'), JSON.stringify(rep, null, 1));
  const { base, test } = opts;
  const head = ['id', 'exposed', ...['jmax', 'tmpl', 'open', 'remCov', 'remLCS', 'catWords'].flatMap((k) => [k + '_' + base, k + '_' + test])];
  const v = (r) => [f3(r.crossJaccardMax), f3(r.templateShare), r.openingClusterMax, f3(r.reminderOverlap?.coverage4), r.reminderOverlap?.lcs ?? '', (r.reminderOverlap?.categoryWordsNotInLetter || []).join('/')];
  const lines = rep.perItem.map((p) => { const vb = v(p[base]), vt = v(p[test]); return [p.id, p[test].reminderOverlap ? +p[test].reminderOverlap.exposed : '', ...vb.flatMap((x, i) => [x, vt[i]])].join('\t'); });
  fs.writeFileSync(path.join(outDir, 'per-item.tsv'), [head.join('\t'), ...lines].join('\n') + '\n');
}
const c = rep.armConvergence;
console.log(JSON.stringify({
  pairs: c.pairs,
  meanPairwiseJaccard3: Object.fromEntries(Object.entries(c.meanPairwiseJaccard3).map(([k, x]) => [k, f3(x)])),
  pairedPermutationTwoSidedP: Number(c.pairedPermutationTwoSidedP.toPrecision(3)),
  overBaselineMax: Object.fromEntries(Object.entries(rep.armSummary).map(([k, s]) => [k, s.testOverBaseMax.length])),
}, null, 1));
