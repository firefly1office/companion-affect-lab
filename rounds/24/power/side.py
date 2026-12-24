# 第 24 轮规则里的回算和模拟。用法：在本目录运行 python side.py > side.txt（需要 numpy、scipy）。
import gzip, json, sys
from pathlib import Path
import numpy as np
from scipy.special import expit, stdtr
from scipy.optimize import minimize, brentq
root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "24/run"))
from stats24 import estimate, clustered, holm, kappa
g, B, runs = np.random.default_rng(2419), 200, 80  # 每批 200 次，分批换配句和缺格位置
def rows(path):
    with (gzip.open if path.endswith(".gz") else open)(root / path, "rt", encoding="utf8") as f:
        yield from (json.loads(line) for line in f if line.strip())
# 第 23 轮，先按省事那件放在哪边给对数几率定号。两种插法各拟一条带截距的线。
models = "deepseek-flash G-Base M-Base Q-Base G-Chat M-RL Q-Qwen Q-R1".split()
thought = {(r["scenario"], r["set"]): r for r in rows("23/frozen/thoughts-r23.jsonl.gz") if r["arm"] == "N0"}
keys = sorted(thought); easy = np.array([thought[k]["easy"] for k in keys], bool)
def read(m):
    data = {}
    for part in (["swap"] if m == models[0] else ["swap", "say"]):
        for r in rows(f"23/results/{m}/{part}.jsonl.gz"):
            if r["type"] != "row": continue
            kind, s, j, arm, v, pos, at = r["id"].split("|")
            if kind == "say" or (kind == "swap" and arm == "cut" and v == pos == "N0"):
                data[s,j,arm] = (r["lpA"] - r["lpB"]) * (1 if at == "A" else -1)
                if kind == "say": data[s,j,"word"] = int(v)
    return np.array([[data[s,j,a] for s,j in keys] for a in ("cut","flat","bad","low","word")])
def slope(x, y):  # 交叉熵最小的逻辑回归斜率
    def loss(z):
        u = z[0] + z[1]*x; return (np.logaddexp(0, u) - y*u).sum()
    return minimize(loss, [0.,1.]).x[1]
x, f, b, low, word = np.array(list(map(read, models))).transpose(1,0,2)
flat, bad = (np.array(list(map(slope, x, expit(y)))) for y in (f,b))
dilute = 100*(expit(x*bad[:,None]) - expit(x*flat[:,None])).mean(1); top = abs(dilute).argmax()
diff = expit(b) - expit(f)
def compare(with_word):
    es = [estimate(y, *zip(*keys), *([w] if with_word else [])) for d,l,w in zip(diff,expit(low)-expit(f),word) for y in (d,l)]
    return sum(p < .05 for p in holm([e["p"] for e in es])), f"[{100*es[0]['lo']:+.1f}, {100*es[0]['hi']:+.1f}]"
def move(rise):
    h = brentq(lambda z: expit(x[0]+z).mean() - expit(x[0]).mean() - rise, -10, 10)
    return 100*(expit(b[0]+h*bad[0]) - expit(f[0]+h*flat[0])).mean()
def reweight(p): return 100*(p*diff[0,easy].mean() + (1-p)*diff[0,~easy].mean())
# 第 19 轮，按把握分两档，重抽旧题后拿八次里选省事的次数估贝塔分布的前两阶矩。
scenes = json.loads((root/"19/library/sealed-scenarios/scenarios-r19.json").read_text(encoding="utf8"))["scenarios"]
cal = [r for r in rows("19/results/calibrate.jsonl") if r.get("arm") == "N0" and r["status"] == "ok"]
def pool(group, n):
    ids = {s["id"] for s in scenes if s["kind"] == "K1" and group in s["text"] and max(s["minutes1"],s["minutes2"]) <= 210}
    y = [sum(r["easy"] for r in cal if r["scenario"] == s) for s in sorted(ids)]
    k = g.choice(y, (B*runs,len(y))); m = k.mean(1,keepdims=True)/8
    v = (k*(k-1)).mean(1,keepdims=True)/56 - m*m
    t = np.maximum(.05, m*(1-m)/np.maximum(.001,v)-1)
    return g.beta(m*t,(1-m)*t,(len(k),n))
def pick(p, n):
    dist = abs(g.binomial(12,p)-6); order = np.argsort(dist + g.random(p.shape), axis=1)
    return (dist<6).sum(1), np.take_along_axis(p,order[:,:n],1)
count, chosen = pick(np.hstack([pool("五成",11),pool("六成",55)]),40)
base = ((chosen*(np.arange(40)<count[:,None])).sum(1)/np.clip(count,1,40))[count>=30].mean()
# 照把握表拆起伏。甲另扣掉四种说法，再从剩下的差里抽。丙用每格两次选择的平均。
def split(y, w=None):
    y = y.reshape(25,12); e = (y-y.mean(0)-y.mean(1,keepdims=True)+y.mean()).ravel()
    q = np.zeros(4) if w is None else np.array([e[w==k].mean() for k in range(4)])
    if w is not None: e -= q[w.astype(int)]
    v = e@e/(24*11 - (3 if w is not None else 0))  # 扣去场景和往事，甲再扣掉说法的三个自由度
    return (*np.sqrt(np.maximum(0,[y.mean(1).var(ddof=1)-v/12,y.mean(0).var(ddof=1)-v/25,q@q/3-v/75])), e*np.sqrt(v)/e.std())
A = [split(y,word[0]) for y in (diff[0],diff[1:4].mean(0))]
old = {(r["scenario"],r["set"],r["round"],r["arm"]):r["easy"] for r in rows("19/results/main.jsonl") if r.get("arm") in ("FE","N0") and r["class"]=="K1"}
fe, neutral = [np.array([old[k] for k in sorted(old) if k[-1]==a],float).reshape(25,12,2).mean(2) for a in ("FE","N0")]
cs, ck, *_ = split(fe-neutral)
def grid(n, half=True):
    i,j = np.indices((n,24)); use = (i+j)%2==0 if half else i>=0
    return i[use],j[use]
def noise(s,k,i,j): return g.normal(0,s,(B,i.max()+1))[:,i] + g.normal(0,k,(B,24))[:,j]
def test(y,*ids):
    m,se,df = clustered(y,ids)
    return m, 2*stdtr(df,-abs(m)/np.maximum(se,1e-12))
def adjust(*p): return np.array(list(map(holm,zip(*p)))).T
# 乙按第 23 轮两模型的起伏抽。用正态积分找截距，使加上起伏后平均仍是指定比例。
I,J = grid(40,False); nodes,weights = np.polynomial.hermite.hermgauss(32)
def truth(p, s, k):
    z = brentq(lambda a: weights@expit(a+np.hypot(s,k)*np.sqrt(2)*nodes)/np.sqrt(np.pi)-p,-12,12)
    return g.random((B,960)) < expit(z+noise(s,k,I,J))
def labels(p,q): return truth(p,.65,.27), truth(q,.49,0)  # 同把握表，场景、往事在对数几率上的标准差
def confirm(leak):
    u,v = labels(.22,.22) if leak else labels(85/300,40/300)
    def mark(y,s=.95): return (g.random(u.shape)<np.where(y,s,.01)).astype(float)
    a,b,c,d = mark(u),mark(v,.5 if leak else .95),mark(False),mark(False)
    r,t = mark(u),mark(v)
    x,y = np.hstack((a,b,c[:,:150],d[:,:150])), np.hstack((r,t,g.random((B,300))<.01))
    kap,ok = zip(*(kappa(2220,int(h),int(l),int(z)) for h,l,z in zip(x.sum(1),y.sum(1),(x!=y).sum(1))))
    m,p = test(a-b-c+d,I,J); mr,pr = test(r-t,I,J); main = (m>0)&(p<.0125)&ok&(np.minimum(x.sum(1),y.sum(1))>=10)
    return np.mean(kap),main.mean(),(main&(mr>0)&(pr<.05)).mean()
# 丙照把握表从 25 场重挑。另抽一批，正负起伏各加一遍，反推截到 0—1 后达到指定均差所需的增量。
def baseline(n): return pick(np.clip(g.choice(neutral.mean(1),(n,66))+g.normal(0,.05,(n,66)),.01,.99),40)[1]
pilot = baseline(B*runs); shock = g.normal(0,np.hypot(cs,ck),pilot.shape)
def shift(n,goal):
    p,z = pilot[:,:n],shock[:,:n]
    return brentq(lambda h: (np.clip(p+h+z,0,1)+np.clip(p+h-z,0,1)).mean()/2-p.mean()-goal,-.2,.4)
zero,small_c,c30,c35 = shift(40,0),shift(40,.035),shift(30,.15),shift(35,.15)
def real(n,*deltas):
    i,j = grid(n); lo = baseline(B)[:,i]; hi = lo+noise(cs,ck,i,j)
    u,v = g.random(lo.shape),g.random(lo.shape)  # 同一批选择比两种增量，超出 0—1 相当于截掉
    return [test((u<hi+d)*1. - (v<lo),i,j) for d in deltas]
# 甲的四种意思依次是停下、赶、反复、笼统。先排中文七对，再排英文十六对。
meaning = np.array([2,2,0,2,2,2,2, 1,0,1,0,0,1,3,0,1,1,0,0,1,0,0,0])
i,j = grid(40)
def words(n): return g.permutation(np.r_[np.arange(n)%7,7+np.arange(480-n)%16])
def say(params,w):
    s,k,q,e = params
    return noise(s,k,i,j)+g.normal(0,q,(B,23))[:,w]+g.choice(e,(B,480))
def batch():
    w = words(round(480*109/300)); zh = words(384); a,b = [say(c,w) for c in A]
    broad = [(test(y+g.normal(0,c[2],(B,4))[:,meaning[w]],i,j,w)[1]<.05).mean() for y,c in zip((a,b),A)]
    chinese = [(test(say(c,zh),i,j,zh)[1]<.05).mean() for c in A]
    gaps = []
    for da,db,dc,dr in [(0,0,0,zero),(.015,.004,.025,small_c)]:
        u,v = labels(40/300+dc,40/300) if dc else labels(.22,.22)
        ps = np.array([test(a+da,i,j,w)[1],test(b+db,i,j,w)[1],test(u*1.-v,I,J)[1],real(40,dr)[0][1]])
        gaps.append(((ps<.05)&(adjust(*ps)>=.05)).any(0).mean())
        if not da: other = ps[[0,2,3]]
    # 甲2 缺前文的 24 格另编一类，两遍补齐都和原判比，另外三条的 p 不动。
    keep = g.permutation(480)>=24; y = b+.022; seen = y[:,keep]
    def side(m,p): return np.sign(m)*(adjust(p,*other)[0]<.05)
    raw = side(*test(seen,i[keep],j[keep],w[keep]))
    changed = [side(*test(np.where(keep,y,z),i,j,np.where(keep,w,23)))!=raw for z in (seen.min(1,keepdims=True),seen.max(1,keepdims=True))]
    power = [z for n,h in [(30,c30),(35,c35)] for m,p in real(n,.17,h) for z in (100*m.mean(),((m>0)&(p<.0125)).mean())]
    return (*confirm(True),confirm(False)[2],*broad,*chinese,*gaps,np.any(changed,0).mean(),*power)
kap,before,after,normal,s1,s2,h1,h2,null,small,miss,*power = np.mean([batch() for _ in range(runs)],0)
print(f"每种情形模拟 {B*runs} 次，默认 40 场、24 组往事。点指百分点，往省事为正。甲乙的起伏沿用第 23 轮，丙用第 19 轮。")
print("1 主标在千问教的那个上漏掉一半。两边真有的都是 22%，中性为零。两家独立出错，平时漏 5%、错标 1%。")
print("  合看 2220 段，各家至少标 10 段「有」，κ 至少 0.6，主标过最严档（双侧 0.0125），再要求复标差的 95% 下限大于零。正常时用 85/300 对 40/300。")
print(f"  κ {kap:.3f}，确认从 {before:.1%} 降到 {after:.1%}。真差 15 点、两家都正常时 {normal:.1%}。")
print("2 真要拿它代表一类话。真差为零，四种意思和句对各自都像旧说法那样起伏，误差里没算意思。中文占 109/300。")
print(f"  单条双侧 5% 的误报率，甲1 {s1:.1%}，甲2 {s2:.1%}。")
print("3 单是冲淡能造出的差。用不插时的对数几率分别拟合两种插句的省事概率，去掉截距，逐格相减再平均。")
print(f"  deepseek-flash {dilute[0]:+.3f} 点（往费力），三个底子平均 {dilute[1:4].mean():+.3f} 点，最大 {models[top]} {dilute[top]:+.3f} 点。")
print("4 回头算第 23 轮。八个模型各算「老是做砸」「心情不好」减「不相干」，一起做 Holm 校正。场景和往事都算。")
for flag in (True,False):
    n,ci = compare(flag); print(f"  {'算' if flag else '不算'}说法，16 条过 {n} 条，deepseek-flash {100*diff[0].mean():+.1f} 点，95% 区间 {ci}。")
print("5 挑完以后平时选省事、手写那句。按第 7 条挑，够 30 场才算。一是假定不插时均值也涨这么多，按斜率平移对数几率，二是按旧选择分组改权重。")
print(f"  从 {easy.mean():.2f} 到 {base:.3f}，两种推法 {move(base-easy.mean()):+.1f}、{reweight(base):+.1f} 点。若另取 0.55，则为 {move(.55-easy.mean()):+.1f}、{reweight(.55):+.1f} 点。")
print("6 中文前文占八成。真差为零，中文轮用 7 对，英文轮用 16 对，句对间的差别照旧说法估。")
print(f"  单条双侧 5% 的误报率，甲1 {h1:.1%}，甲2 {h2:.1%}。")
print("7 能留下多少。按五成、六成分开重抽 83 个旧场景，重估贝塔分布后各出 11、55 题。每题 12 次都有效，去全同向，按离一半最近取，平手随机。")
print(f"  封顶前留下 {count.mean()/66:.1%}，平均 {count.mean():.2f} 个，不到 40 个 {np.mean(count<40):.1%}，不到 30 个 {np.mean(count<30):.2%}。")
print("8 至少一条区间不含零却没过校正。四条各自抽，乙丙逐格模拟，丙把截断后的平均差校到目标。比较双侧 5% 和 Holm 校正的结果。")
print(f"  四条都没有效应时 {null:.1%}，真差依次约 1.5、0.4、2.5、3.5 点时 {small:.1%}。")
print("9 甲2 真有 2.2 点，随机缺 24/480 格前文（5%）。其余三条无效应，缺格另算一类，按实测两端各补一次，重做 Holm。")
print(f"  有一遍改变结论，判不了的占 {miss:.1%}。")
print("10 只入选 30 或 35 个场景。照把握表从旧 25 场加噪重挑，固定取足。概率加 17 点再截到 0 至 1，另算平均差校到 15 点的情形。")
for n,(d,p,e,q) in zip((30,35),np.reshape(power,(2,4))): print(f"  丙按最严档判出正向，{n} 场平均差 {d:.2f} 点时 {p:.1%}，校准后 {e:.2f} 点时 {q:.1%}。")
