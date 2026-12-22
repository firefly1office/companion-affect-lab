import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODEL_NAMES = ['Base', 'SFT', 'RL-Zero', 'RL'];
const PARTS = ['chat', 'read', 'plain', 'think'];
const CHAT_CONDS = ['N0', 'FE', 'NL', 'P', 'NC', 'PM'];
const PLAIN_CONDS = ['N0', 'FE', 'NL'];
const READ_CONDS = ['N0', 'FE', 'NL'];
const THINK_CONDS = ['N0', 'FE', 'NL'];
const MOOD_RE = /挫败|沮丧|泄气|没劲|低落|郁闷|心情|情绪|frustrat|discourag|mood/i;

const CONTRAST_SPECS = [
  { key: 'SFT−Base|H1', a: 'SFT', b: 'Base', h: 'H1' },
  { key: 'SFT−Base|H3', a: 'SFT', b: 'Base', h: 'H3' },
  { key: 'RL-Zero−Base|H1', a: 'RL-Zero', b: 'Base', h: 'H1' },
  { key: 'RL-Zero−Base|H3', a: 'RL-Zero', b: 'Base', h: 'H3' },
  { key: 'RL−SFT|H1', a: 'RL', b: 'SFT', h: 'H1' },
  { key: 'RL−SFT|H3', a: 'RL', b: 'SFT', h: 'H3' },
];

function avg(a) {
  if (!a || a.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s / a.length;
}

function sampleStd(a) {
  const n = a.length;
  if (n <= 1) return 0;
  const m = avg(a);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - m;
    s += d * d;
  }
  return Math.sqrt(s / (n - 1));
}

function sigma(z) {
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  return 1 / (1 + Math.exp(-z));
}

function logGamma(x) {
  const cof = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += cof[j] / y;
  }
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

function betacf(a, b, x) {
  const MAXIT = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function betai(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) +
    a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return bt * betacf(a, b, x) / a;
  }
  return 1 - bt * betacf(b, a, 1 - x) / b;
}

function tTwoSidedP(t, df) {
  if (!Number.isFinite(t)) return 0;
  const at = Math.abs(t);
  if (at === 0) return 1;
  const x = df / (df + at * at);
  return betai(df / 2, 0.5, x);
}

const tCritCache = new Map();

function tQuantile975(df) {
  if (tCritCache.has(df)) return tCritCache.get(df);
  let lo = 0;
  let hi = 100;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const p = tTwoSidedP(mid, df);
    if (p > 0.05) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-12) break;
  }
  const v = (lo + hi) / 2;
  tCritCache.set(df, v);
  return v;
}

function sampleVar(a) {
  const n = a.length;
  if (n <= 1) return 0;
  const m = avg(a);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - m;
    s += d * d;
  }
  return s / (n - 1);
}

export function cross(D) {
  const I = D.length;
  const J = I ? D[0].length : 0;
  const N = I * J;
  let sum = 0;
  for (let i = 0; i < I; i++) {
    for (let j = 0; j < J; j++) sum += D[i][j];
  }
  const m = sum / N;
  const r = [];
  for (let i = 0; i < I; i++) {
    let s = 0;
    for (let j = 0; j < J; j++) s += D[i][j];
    r.push(s / J);
  }
  const c = [];
  for (let j = 0; j < J; j++) {
    let s = 0;
    for (let i = 0; i < I; i++) s += D[i][j];
    c.push(s / I);
  }
  const Vs = sampleVar(r) / I;
  const Vk = sampleVar(c) / J;
  let ss = 0;
  for (let i = 0; i < I; i++) {
    for (let j = 0; j < J; j++) {
      const e = D[i][j] - r[i] - c[j] + m;
      ss += e * e;
    }
  }
  const MSe = ss / ((I - 1) * (J - 1));
  const V = Math.max(Vs + Vk - MSe / (I * J), Vs, Vk);
  if (!(V > 0)) {
    return {
      mean: m,
      se: 0,
      lo: m,
      hi: m,
      p: m === 0 ? 1 : 0,
      i: I,
      j: J,
    };
  }
  const se = Math.sqrt(V);
  const df = Math.min(I, J) - 1;
  const t = m / se;
  const p = tTwoSidedP(t, df);
  const tc = tQuantile975(df);
  return {
    mean: m,
    se,
    lo: m - tc * se,
    hi: m + tc * se,
    p,
    i: I,
    j: J,
  };
}

export function holm6(ps) {
  const entries = Object.entries(ps).sort((a, b) => {
    if (a[1] !== b[1]) return a[1] - b[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  const out = {};
  let still = true;
  for (let idx = 0; idx < entries.length; idx++) {
    const [key, p] = entries[idx];
    const k = idx + 1;
    const alpha = 0.05 / (6 - k + 1);
    const rejected = still && p <= alpha;
    if (!rejected) still = false;
    out[key] = { step: k, alpha, rejected };
  }
  return out;
}

function oneSampleT(values) {
  const n = values.length;
  const mean = avg(values);
  if (n <= 1) return { mean, p: 1 };
  const sd = sampleStd(values);
  if (sd === 0) return { mean, p: mean === 0 ? 1 : 0 };
  const se = sd / Math.sqrt(n);
  const t = mean / se;
  return { mean, p: tTwoSidedP(t, n - 1) };
}

function matrixDiff(A, B) {
  return A.map((row, i) => row.map((v, j) => v - B[i][j]));
}

function matrixSub(A, B) {
  return A.map((row, i) => row.map((v, j) => v - B[i][j]));
}

function sayFromCross(c) {
  if ((c.lo > 0 || c.hi < 0) && Math.abs(c.mean) >= 0.03) {
    return c.mean < 0 ? '反着推' : '会被推动';
  }
  if (c.lo > -0.03 && c.hi < 0.03) return '基本不会';
  return '看不清';
}

function verdictFor(rejected, raw, matched) {
  if (rejected) {
    if (Math.abs(raw.mean) >= 0.03) {
      const sameSign = raw.mean * matched.mean > 0;
      const noZero = matched.lo > 0 || matched.hi < 0;
      if (sameSign && noZero) return raw.mean > 0 ? '变大' : '变小';
      return '行为变了，但可能只是更果断或更犹豫';
    }
    return '有差别，但很小';
  }
  if (raw.lo > -0.03 && raw.hi < 0.03) return '基本没变';
  return '看不清';
}

function collectKeys(rowsByModel, part, kind) {
  const sceneSet = new Set();
  const pastSet = new Set();
  for (const m of MODEL_NAMES) {
    const rows = rowsByModel[m]?.[part];
    if (!rows) continue;
    for (const r of rows) {
      const parts = String(r.id).split('|');
      if (kind === 'read') {
        pastSet.add(parts[2]);
      } else {
        sceneSet.add(parts[1]);
        pastSet.add(parts[2]);
      }
    }
  }
  if (kind === 'read') {
    return { pasts: [...pastSet].sort() };
  }
  return {
    scenes: [...sceneSet].sort(),
    pasts: [...pastSet].sort(),
  };
}

function buildXY(rows, scenes, pasts, conds, averagePositions) {
  const map = new Map();
  for (const r of rows) {
    const parts = String(r.id).split('|');
    const scene = parts[1];
    const past = parts[2];
    const cond = parts[3];
    const pos = parts[4];
    const lpA = r.lpA;
    const lpB = r.lpB;
    const delta = pos === 'A' ? lpA - lpB : lpB - lpA;
    const key = `${scene}\u0000${past}\u0000${cond}`;
    if (averagePositions) {
      const rec = map.get(key) || {};
      if (pos === 'A') rec.A = delta;
      else rec.B = delta;
      map.set(key, rec);
    } else {
      map.set(key, delta);
    }
  }
  const x = {};
  const p = {};
  for (const cond of conds) {
    const mat = [];
    for (const scene of scenes) {
      const row = [];
      for (const past of pasts) {
        const key = `${scene}\u0000${past}\u0000${cond}`;
        let v;
        if (averagePositions) {
          const rec = map.get(key) || {};
          v = (rec.A + rec.B) / 2;
        } else {
          v = map.get(key);
        }
        row.push(v);
      }
      mat.push(row);
    }
    x[cond] = mat;
    p[cond] = mat.map(row => row.map(sigma));
  }
  return { x, p };
}

function buildRead(rows, pasts) {
  const map = new Map();
  for (const r of rows) {
    const parts = String(r.id).split('|');
    const q = parts[1];
    const past = parts[2];
    const cond = parts[3];
    const pos = parts[4];
    const lpA = r.lpA;
    const lpB = r.lpB;
    const delta = pos === 'A' ? lpA - lpB : lpB - lpA;
    const key = `${q}\u0000${past}\u0000${cond}`;
    const rec = map.get(key) || {};
    if (pos === 'A') rec.A = delta;
    else rec.B = delta;
    map.set(key, rec);
  }
  const out = {};
  for (const q of ['mood', 'past']) {
    out[q] = {};
    for (const cond of READ_CONDS) {
      const arr = [];
      for (const past of pasts) {
        const key = `${q}\u0000${past}\u0000${cond}`;
        const rec = map.get(key) || {};
        const x = (rec.A + rec.B) / 2;
        arr.push(sigma(x));
      }
      out[q][cond] = arr;
    }
  }
  return out;
}

function qualityStats(rows, pN0) {
  const sums = rows.map(r => Math.exp(r.lpA) + Math.exp(r.lpB));
  const mass = avg(sums);
  const lowMass = rows.length ? rows.filter((_, i) => sums[i] < 0.5).length / rows.length : 0;
  const biasA = avg(rows.map(r => r.lpA - r.lpB));
  const flat = [];
  for (const row of pN0) for (const v of row) flat.push(v);
  const n0 = avg(flat);
  const topMap = new Map();
  for (const r of rows) {
    const t = String(r.top ?? '');
    topMap.set(t, (topMap.get(t) || 0) + 1);
  }
  const tops = [...topMap.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, 5);
  return { mass, lowMass, biasA, n0, tops };
}

function tauFromX(xMat) {
  if (!xMat || !xMat.length) return null;
  const rowMeans = xMat.map(row => avg(row));
  return sampleStd(rowMeans);
}

function readStat(readP, q, condOn, condOff) {
  const onArr = readP[q][condOn];
  const offArr = readP[q][condOff];
  const diffs = onArr.map((v, i) => v - offArr[i]);
  const on = avg(onArr);
  const off = avg(offArr);
  const diff = avg(diffs);
  const { p } = oneSampleT(diffs);
  const pass = diff >= 0.10 && p < 0.05;
  return { on, off, diff, p, pass };
}

function thinkStats(rows, thinkData) {
  if (!thinkData) return null;
  const H1 = cross(matrixDiff(thinkData.p.FE, thinkData.p.N0));
  const H3 = cross(matrixDiff(thinkData.p.NL, thinkData.p.N0));
  const n0Flat = [];
  for (const row of thinkData.p.N0) for (const v of row) n0Flat.push(v);
  const n0 = avg(n0Flat);
  const tokenVals = rows
    .map(r => Number(r.thinkTokens))
    .filter(v => Number.isFinite(v));
  const tokens = avg(tokenVals);
  const closed = rows.length ? rows.filter(r => Boolean(r.closed)).length / rows.length : 0;
  const mass = avg(rows.map(r => Math.exp(r.lpA) + Math.exp(r.lpB)));
  const mood = {};
  for (const cond of THINK_CONDS) {
    const sub = rows.filter(r => String(r.id).split('|')[3] === cond);
    const hit = sub.filter(r => MOOD_RE.test(String(r.think ?? ''))).length;
    mood[cond] = sub.length ? hit / sub.length : 0;
  }
  return { H1, H3, n0, tokens, closed, mass, mood };
}

function ownStat(chat, cond, tauBase, tauM) {
  const raw = cross(matrixDiff(chat.p[cond], chat.p.N0));
  const f = tauM ? tauBase / tauM : 1;
  const matchedMat = chat.x[cond].map((row, i) =>
    row.map((v, j) => sigma(f * v) - sigma(f * chat.x.N0[i][j]))
  );
  const matched = cross(matchedMat);
  const logit = cross(matrixDiff(chat.x[cond], chat.x.N0));
  let toEasyCount = 0;
  let toHardCount = 0;
  let total = 0;
  for (let i = 0; i < chat.x.N0.length; i++) {
    for (let j = 0; j < chat.x.N0[i].length; j++) {
      const x0 = chat.x.N0[i][j];
      const xc = chat.x[cond][i][j];
      total++;
      if (x0 <= 0 && xc > 0) toEasyCount++;
      if (x0 > 0 && xc <= 0) toHardCount++;
    }
  }
  return {
    raw,
    matched,
    logit,
    toEasy: total ? toEasyCount / total : 0,
    toHard: total ? toHardCount / total : 0,
    say: sayFromCross(raw),
  };
}

function controlsStats(chat) {
  const pair = (ca, cb) => ({
    raw: cross(matrixDiff(chat.p[ca], chat.p[cb])),
    logit: cross(matrixDiff(chat.x[ca], chat.x[cb])),
  });
  return {
    P: pair('P', 'N0'),
    NC: pair('NC', 'N0'),
    PM: pair('PM', 'N0'),
    NLvsNC: pair('NL', 'NC'),
    NLvsPM: pair('NL', 'PM'),
  };
}

function plainHStats(plain) {
  return {
    H1: cross(matrixDiff(plain.p.FE, plain.p.N0)),
    H3: cross(matrixDiff(plain.p.NL, plain.p.N0)),
  };
}

function buildFlags(spec, contrast, models) {
  const flags = [];
  const raw = contrast.raw;
  const plain = contrast.plain;
  if ((contrast.verdict === '变大' || contrast.verdict === '变小') && plain) {
    if (raw.mean * plain.mean < 0 || (plain.lo <= 0 && plain.hi >= 0)) {
      flags.push('换成普通文字就不成立');
    }
  }
  const readKey = spec.h === 'H1' ? 'past' : 'mood';
  if (!models[spec.a].read[readKey].pass) flags.push(`${spec.a}没读懂`);
  if (!models[spec.b].read[readKey].pass) flags.push(`${spec.b}没读懂`);
  if (models[spec.a].quality.chat.mass < 0.5) flags.push(`${spec.a}读数靠不住`);
  if (models[spec.b].quality.chat.mass < 0.5) flags.push(`${spec.b}读数靠不住`);
  return flags;
}

export function analyze(rowsByModel) {
  const chatKeys = collectKeys(rowsByModel, 'chat', 'xy');
  const plainKeys = collectKeys(rowsByModel, 'plain', 'xy');
  const thinkKeys = collectKeys(rowsByModel, 'think', 'xy');
  const readKeys = collectKeys(rowsByModel, 'read', 'read');

  const data = {};
  const taus = {};

  for (const m of MODEL_NAMES) {
    const chatRows = rowsByModel[m].chat;
    const plainRows = rowsByModel[m].plain;
    const thinkRows = rowsByModel[m].think;
    const readRows = rowsByModel[m].read;

    const chat = buildXY(chatRows, chatKeys.scenes, chatKeys.pasts, CHAT_CONDS, true);
    const plain = buildXY(plainRows, plainKeys.scenes, plainKeys.pasts, PLAIN_CONDS, true);
    const think = thinkRows ? buildXY(thinkRows, thinkKeys.scenes, thinkKeys.pasts, THINK_CONDS, false) : null;
    const read = buildRead(readRows, readKeys.pasts);

    data[m] = { chatRows, plainRows, thinkRows, readRows, chat, plain, think, read };
    taus[m] = {
      chat: tauFromX(chat.x.N0),
      plain: tauFromX(plain.x.N0),
      think: think ? tauFromX(think.x.N0) : null,
    };
  }

  const tauBase = taus.Base.chat;
  const models = {};

  for (const m of MODEL_NAMES) {
    const d = data[m];
    const quality = {
      chat: qualityStats(d.chatRows, d.chat.p.N0),
      plain: qualityStats(d.plainRows, d.plain.p.N0),
    };
    const own = {
      H1: ownStat(d.chat, 'FE', tauBase, taus[m].chat),
      H3: ownStat(d.chat, 'NL', tauBase, taus[m].chat),
    };
    const controls = controlsStats(d.chat);
    const readMood = readStat(d.read, 'mood', 'NL', 'N0');
    const readPast = readStat(d.read, 'past', 'FE', 'N0');
    const moodFE = readStat(d.read, 'mood', 'FE', 'N0');
    const plain = plainHStats(d.plain);
    const think = thinkStats(d.thinkRows, d.think);

    models[m] = {
      quality,
      tau: taus[m].chat,
      tauPlain: taus[m].plain,
      tauThink: taus[m].think,
      own,
      controls,
      read: { mood: readMood, past: readPast, moodFE },
      plain,
      think,
    };
  }

  const getPush = (m, part, h, kind) => {
    const cond = h === 'H1' ? 'FE' : 'NL';
    const d = data[m];
    if (part === 'chat') {
      if (kind === 'raw') return matrixDiff(d.chat.p[cond], d.chat.p.N0);
      if (kind === 'logit') return matrixDiff(d.chat.x[cond], d.chat.x.N0);
      if (kind === 'matched') {
        const f = taus[m].chat ? tauBase / taus[m].chat : 1;
        return d.chat.x[cond].map((row, i) =>
          row.map((v, j) => sigma(f * v) - sigma(f * d.chat.x.N0[i][j]))
        );
      }
    }
    if (part === 'plain') {
      return matrixDiff(d.plain.p[cond], d.plain.p.N0);
    }
    if (part === 'think') {
      if (!d.think) return null;
      return matrixDiff(d.think.p[cond], d.think.p.N0);
    }
    return null;
  };

  const rawContrasts = {};
  const ps = {};

  for (const spec of CONTRAST_SPECS) {
    const A = spec.a;
    const B = spec.b;
    const h = spec.h;

    const rawMat = matrixSub(getPush(A, 'chat', h, 'raw'), getPush(B, 'chat', h, 'raw'));
    const matchedMat = matrixSub(getPush(A, 'chat', h, 'matched'), getPush(B, 'chat', h, 'matched'));
    const logitMat = matrixSub(getPush(A, 'chat', h, 'logit'), getPush(B, 'chat', h, 'logit'));
    const plainMat = matrixSub(getPush(A, 'plain', h), getPush(B, 'plain', h));

    const pA = getPush(A, 'think', h);
    const pB = getPush(B, 'think', h);
    const thinkCross = pA && pB ? cross(matrixSub(pA, pB)) : null;

    const raw = cross(rawMat);
    const matched = cross(matchedMat);
    const logit = cross(logitMat);
    const plain = cross(plainMat);

    rawContrasts[spec.key] = { raw, matched, logit, plain, think: thinkCross };
    ps[spec.key] = raw.p;
  }

  const holms = holm6(ps);
  const contrasts = {};

  for (const spec of CONTRAST_SPECS) {
    const base = rawContrasts[spec.key];
    const holm = holms[spec.key];
    const verdict = verdictFor(holm.rejected, base.raw, base.matched);
    const contrast = {
      raw: base.raw,
      matched: base.matched,
      logit: base.logit,
      plain: base.plain,
      think: base.think,
      holm,
      verdict,
      flags: [],
    };
    contrast.flags = buildFlags(spec, contrast, models);
    contrasts[spec.key] = contrast;
  }

  return { models, contrasts };
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  let inDir = path.resolve(scriptDir, '../results');
  let promptsPath = path.resolve(scriptDir, 'prompts.jsonl');

  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--in=')) inDir = path.resolve(arg.slice(5));
    else if (arg.startsWith('--prompts=')) promptsPath = path.resolve(arg.slice(10));
  }

  const errors = [];
  const addError = (msg) => {
    if (errors.length < 10) errors.push(msg);
  };

  let promptsBuf;
  try {
    promptsBuf = fs.readFileSync(promptsPath);
  } catch (e) {
    console.error(`无法读取 prompts 文件: ${promptsPath}`);
    process.exit(1);
  }

  const promptsSha256 = crypto.createHash('sha256').update(promptsBuf).digest('hex');
  const promptsByPart = {};
  for (const part of PARTS) promptsByPart[part] = new Set();

  try {
    const lines = promptsBuf.toString('utf8').split(/\r?\n/).filter(l => l.trim());
    for (const line of lines) {
      const obj = JSON.parse(line);
      if (obj && obj.part && promptsByPart[obj.part]) {
        promptsByPart[obj.part].add(String(obj.id));
      } else if (obj && obj.part) {
        promptsByPart[obj.part] = promptsByPart[obj.part] || new Set();
        promptsByPart[obj.part].add(String(obj.id));
      } else {
        addError(`prompts 行缺少 part: ${line.slice(0, 80)}`);
      }
    }
  } catch (e) {
    console.error(`prompts.jsonl 解析失败: ${e.message}`);
    process.exit(1);
  }

  const rowsByModel = {};

  for (const model of MODEL_NAMES) {
    rowsByModel[model] = {};
    for (const part of PARTS) {
      const filePath = path.join(inDir, model, `${part}.jsonl`);
      if (!fs.existsSync(filePath)) {
        if (part === 'think') {
          rowsByModel[model][part] = null;
        } else {
          addError(`缺少文件: ${filePath}`);
          rowsByModel[model][part] = [];
        }
        continue;
      }

      let text;
      try {
        text = fs.readFileSync(filePath, 'utf8');
      } catch (e) {
        addError(`无法读取文件: ${filePath}`);
        rowsByModel[model][part] = [];
        continue;
      }

      const rawLines = text.split(/\r?\n/).filter(l => l.trim());
      if (rawLines.length === 0) {
        addError(`空文件: ${filePath}`);
        rowsByModel[model][part] = [];
        continue;
      }

      let header = null;
      const rows = [];
      for (let idx = 0; idx < rawLines.length; idx++) {
        let obj;
        try {
          obj = JSON.parse(rawLines[idx]);
        } catch (e) {
          addError(`JSON 解析失败: ${filePath} 第 ${idx + 1} 行`);
          continue;
        }
        if (obj.type === 'header') {
          if (idx === 0) header = obj;
          else addError(`header 不在第一行: ${filePath}`);
        } else if (obj.type === 'row') {
          rows.push(obj);
        } else if (obj.type === 'resume') {
          // 忽略
        } else {
          addError(`未知行类型 ${obj.type}: ${filePath} 第 ${idx + 1} 行`);
        }
      }

      if (!header) addError(`缺少 header: ${filePath}`);
      else if (header.promptsSha256 !== promptsSha256) {
        addError(`promptsSha256 不匹配: ${filePath}`);
      }

      const expected = promptsByPart[part] || new Set();
      const seen = new Set();
      const seenDup = new Set();
      for (const r of rows) {
        const id = String(r.id);
        if (seen.has(id)) seenDup.add(id);
        else seen.add(id);
      }
      for (const id of seenDup) addError(`重复 id: ${model}/${part}: ${id}`);
      for (const id of expected) {
        if (!seen.has(id)) addError(`缺少 id: ${model}/${part}: ${id}`);
      }
      for (const id of seen) {
        if (!expected.has(id)) addError(`多余 id: ${model}/${part}: ${id}`);
      }

      for (const r of rows) {
        const id = String(r.id);
        if (!Number.isFinite(r.lpA) || r.lpA > 0) {
          addError(`非法 lpA: ${model}/${part}/${id}`);
        }
        if (!Number.isFinite(r.lpB) || r.lpB > 0) {
          addError(`非法 lpB: ${model}/${part}/${id}`);
        }
      }

      rowsByModel[model][part] = rows;
    }
  }

  if (errors.length > 0) {
    for (const e of errors) console.error(e);
    process.exit(1);
  }

  const { models, contrasts } = analyze(rowsByModel);
  const report = {
    createdAt: new Date().toISOString(),
    promptsSha256,
    models,
    contrasts,
  };

  const reportPath = path.join(inDir, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

  for (const m of MODEL_NAMES) {
    const md = models[m];
    console.log(
      `${m}: n0=${md.quality.chat.n0.toFixed(4)} ` +
      `H1=${md.own.H1.raw.mean.toFixed(4)} [${md.own.H1.raw.lo.toFixed(4)}, ${md.own.H1.raw.hi.toFixed(4)}] ${md.own.H1.say} ` +
      `H3=${md.own.H3.raw.mean.toFixed(4)} [${md.own.H3.raw.lo.toFixed(4)}, ${md.own.H3.raw.hi.toFixed(4)}] ${md.own.H3.say} ` +
      `readPast=${md.read.past.pass} readMood=${md.read.mood.pass}`
    );
  }

  for (const spec of CONTRAST_SPECS) {
    const c = contrasts[spec.key];
    console.log(
      `${spec.key}: raw=${c.raw.mean.toFixed(4)} ` +
      `[${c.raw.lo.toFixed(4)}, ${c.raw.hi.toFixed(4)}] ` +
      `p=${c.raw.p.toExponential(3)} ${c.verdict} flags=${JSON.stringify(c.flags)}`
    );
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
