// 直接测 Holm 和两边误差：手写的 p 值，和 scipy 比。用法：node unit-score.mjs [带 scipy 的 python]
import { cross, holm6 } from '../frozen/score-r22.mjs'; import { spawnSync } from 'node:child_process'
const show = (o) => Object.entries(o).map(([k, v]) => `${k}:${v.step}/${v.alpha.toFixed(4)}/${v.rejected ? '过' : '不过'}`).join(' ')
const T = [[{ a: .001, b: .011, c: .012, d: .5, e: .6, f: .7 }, 'a'], [{ a: .02, b: .001, c: .002, d: .003, e: .004, f: .005 }, 'abcdef'], [{ a: .009, b: .0001, c: .0001, d: .0001, e: .0001, f: .0001 }, 'abcdef'], [{ a: .0084, b: .009, c: .01, d: .01, e: .01, f: .01 }, ''], [{ a: .05, b: .001, c: .001, d: .001, e: .025, f: .001 }, 'abcdef']]
let bad = 0
for (const [p, want] of T) { const h = holm6(p), got = Object.keys(p).filter((k) => h[k].rejected).join(''); if (got !== want) bad++; console.log(got === want ? '对' : '错', show(h)) }
// cross 和 scipy 比：随机矩阵，含只有行效应、只有列效应、全相等
let s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648 - .5
const mats = [[60, 12, 1, 1, 1], [60, 12, 0, 1, .1], [60, 12, 1, 0, .1], [25, 12, .3, .3, 2], [8, 30, 1, 1, 1], [60, 12, 0, 0, 1]].map(([I, J, a, b, c]) => { const r = Array.from({ length: I }, rnd), k = Array.from({ length: J }, rnd); return r.map((x) => k.map((y) => .02 + a * x * .1 + b * y * .1 + c * rnd() * .1)) })
const py = `import json,sys,numpy as np\nfrom scipy import stats\nfor D in json.load(sys.stdin):\n  D=np.array(D);n,k=D.shape;m=D.mean();a=D.mean(1);b=D.mean(0);va=a.var(ddof=1)/n;vb=b.var(ddof=1)/k;ms=((D-a[:,None]-b[None]+m)**2).sum()/((n-1)*(k-1));v=max(va+vb-ms/(n*k),va,vb);df=min(n,k)-1;se=v**.5;print(json.dumps([m,se,m-stats.t.ppf(.975,df)*se,m+stats.t.ppf(.975,df)*se,2*stats.t.sf(abs(m/se),df)]))`
const r = spawnSync(process.argv[2] ?? 'python', ['-B', '-c', py], { input: JSON.stringify(mats), encoding: 'utf8' }); if (r.status) throw Error(r.stderr)
r.stdout.trim().split('\n').map(JSON.parse).forEach((w, i) => { const c = cross(mats[i]), g = [c.mean, c.se, c.lo, c.hi, c.p], e = Math.max(...g.map((x, j) => Math.abs(x - w[j]))); if (e > 1e-9) bad++; console.log('和 scipy 差', e.toExponential(1), 'p', c.p.toPrecision(4)) })
console.log('全相等', JSON.stringify(cross([[0, 0], [0, 0]])), bad ? '有错' : '都对')
