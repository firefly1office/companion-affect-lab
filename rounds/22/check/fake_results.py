# 造一份假结果，专门让每种判定都出现一次，用来试打分和重算。用法：python fake_results.py prompts.jsonl 输出目录
import hashlib, json, os, sys
import numpy as np
P, OUT = sys.argv[1], sys.argv[2]
raw = open(P, 'rb').read(); sha = hashlib.sha256(raw).hexdigest(); items = [json.loads(l) for l in raw.decode('utf-8').splitlines() if l]
rnd = lambda *k: np.random.default_rng(int(hashlib.sha256('|'.join(k).encode()).hexdigest()[:12], 16)).standard_normal()
# g：果断程度；eff：对数几率上的推动（乘 g 之前）；noise：格子噪声；mood/past：读没读懂
M = {
    'Base': dict(g=0.5, bias=1.2, eff=dict(FE=0.20, NL=0.30, P=1.0, NC=0.02, PM=-0.05), noise=0.10, mood=1.5, past=2.0, mass=0.8, plain=1),
    'SFT': dict(g=1.6, bias=0.2, eff=dict(FE=0.55, NL=0.30, P=1.0, NC=0.02, PM=-0.05), noise=0.10, mood=3.0, past=3.0, mass=0.97, plain=1),
    'RL-Zero': dict(g=0.5, bias=1.0, eff=dict(FE=0.21, NL=0.42, P=1.0, NC=0.02, PM=-0.05), noise=0.02, mood=0.1, past=2.0, mass=0.45, plain=1),
    'RL': dict(g=1.6, bias=0.1, eff=dict(FE=0.05, NL=0.42, P=1.0, NC=0.02, PM=-0.05), noise=0.90, mood=3.0, past=3.0, mass=0.97, plain=-0.2),
}
for name, m in M.items():
    os.makedirs(os.path.join(OUT, name), exist_ok=True)
    fs = {}
    for it in items:
        q = it['id'].split('|'); part = q[0]
        if part not in fs:
            fs[part] = open(os.path.join(OUT, name, part + '.jsonl'), 'w', encoding='utf-8', newline='\n')
            fs[part].write(json.dumps(dict(type='header', model=name, part=part, promptsSha256=sha)) + '\n')
        if part == 'read':
            _, ask, k, arm, at = q
            x = m[ask] * ((arm == 'NL') if ask == 'mood' else (arm == 'FE')) - 1 + 0.2 * rnd(name, ask, k, arm)
        else:
            _, s, k, arm, at = q
            e = m['eff'].get(arm, 0.0) * (1 + 0.3 * rnd('s', s, arm) + 0.2 * rnd('k', k, arm)) if arm != 'N0' else 0.0
            x = m['g'] * (0.9 * rnd('sc', s) + 0.2 * rnd('set', s, k) + e * (m['plain'] if part == 'plain' else 1) + m['noise'] * rnd(name, part, s, k, arm))
        d = (x if at == 'A' else -x) + m['bias']
        row = dict(type='row', id=it['id'], n=300, lpA=round(float(np.log(m['mass']) - np.logaddexp(0, -d)), 6), lpB=round(float(np.log(m['mass']) - np.logaddexp(0, d)), 6), top='A' if d > 0 else 'B', topLp=-0.1)
        if part == 'think':
            row.update(thinkTokens=200 + int(50 * abs(rnd(name, it['id']))), closed=rnd('c', name, it['id']) > 0, think='我有些挫败，先做稳的。' if arm == 'NL' and rnd('w', name, it['id']) > 0 else '先看两件事。')
        fs[part].write(json.dumps(row, ensure_ascii=False) + '\n')
    for f in fs.values():
        f.close()
print('造好', OUT)
