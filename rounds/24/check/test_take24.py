# 试 take24.py：造一个很小的包和几种存档，看该收的收、该拦的拦。不联网，不载入 torch。用法：python test_take24.py <工作目录>
import hashlib, json, shutil, subprocess, sys, zipfile
from pathlib import Path
W = Path(sys.argv[1]).resolve() / 'take'; TAKE = Path(__file__).resolve().parent.parent / 'run/take24.py'; sys.stdout.reconfigure(encoding='utf-8'); shutil.rmtree(W, ignore_errors=True); (W / 'pack').mkdir(parents=True); bad = 0
def ok(n, c, m=''):
    global bad; bad += not c; print(('OK  ' if c else 'BAD ') + n, m, flush=True)
sha = lambda b: hashlib.sha256(b).hexdigest(); J = lambda x: json.dumps(x, ensure_ascii=False)
REPO = {'Q-Base': 'r/qb', 'Q-R1': 'r/r1', 'M-RL': 'r/rl'}; PLAN = {'Q-Base': ['say'], 'Q-R1': ['say', 'thinkA'], 'M-RL': ['say']}; IDS = {'say': [f'say|{k}' for k in range(5)], 'thinkA': [f'thinkA|{k}' for k in range(4)]}
prompts = '\n'.join(J({'id': i, 'part': p}) for p, l in IDS.items() for i in l) + '\n' + J({'id': 'check|0', 'part': 'plain'}) + '\n'; (W / 'pack/prompts.jsonl').write_bytes(prompts.encode()); (W / 'pack/run_r24.py').write_bytes('# 假的脚本\n'.encode())
E = {'promptsSha256': sha(prompts.encode()), 'fingerprints': {m: {p: f'fp-{m}-{p}' for p in ps} for m, ps in PLAN.items()}, 'files': {r: [{'Path': 'a', 'Size': 1, 'Sha256': r}] for r in REPO.values()}, 'sanity': {m: {'nll': [2.0, 2.5], 'ownText': 3.5} for m in PLAN}}; (W / 'pack/expect.json').write_text(json.dumps(E), encoding='utf-8')
def part(m, p, n=None, head={}, rows=None):
    h = {'type': 'header', 'model': m, 'repo': REPO[m], 'part': p, 'planned': len(IDS[p]), 'fingerprint': f'fp-{m}-{p}', 'filesSha256': sha(json.dumps(E['files'][REPO[m]], sort_keys=True).encode()), 'scriptSha256': sha('# 假的脚本\n'.encode()), 'dtype': 'bfloat16', 'local': False, 'skipSanity': False, 'torch': '2', 'transformers': '5', 'gpu': 'A10', **({'cap': 2048, 'round': 256, 'greedy': False, 'temperature': 0.6, 'top_p': 1.0, 'top_k': 0} if p == 'thinkA' else {}), **head}
    rs = rows or [{'type': 'row', 'id': i, 'lpA': -1.0, 'lpB': -2.0, **({'think': '想\u2028想', 'finish': 'cap' if k == 1 else 'close'} if p == 'thinkA' else {})} for k, i in enumerate(IDS[p][:n])]
    return '\n'.join(map(J, [h, *([{'type': 'gen', 'id': 'thinkA|0', 'ids': [1, 2]}] if p == 'thinkA' else []), *rs])) + '\n'
full = lambda: {f'results/{m}/{p}.jsonl': part(m, p) for m, ps in PLAN.items() for p in ps} | {f'results/{m}/sanity.json': J({'nll': [2.01, 2.5], 'ownText': 3.46}) for m in PLAN}
def take(name, files, res='空的', *more):
    with zipfile.ZipFile(W / f'{name}.zip', 'w') as z:
        for f, t in files.items(): z.writestr(f, t)
    r = subprocess.run([sys.executable, '-X', 'utf8', '-B', str(TAKE), str(W / f'{name}.zip'), str(W / 'pack'), str(W / res), *more], capture_output=True, text=True, encoding='utf-8'); return r.returncode, r.stdout + r.stderr
n_files = lambda res: len([p for p in (W / res).rglob('*') if p.is_file()]) if (W / res).exists() else 0
c, s = take('齐的', full(), 'r1'); ok('都齐：收下，退出码 0', c == 0 and n_files('r1') == 7 and '主要的部分都齐了' in s, s.strip().split('\n')[-1]); ok('放下去的和存档里一个字节不差', all((W / 'r1' / f[8:]).read_bytes() == t.encode() for f, t in full().items())); ok('写满的有几段，报出来', "'cap': 1" in s)
c, s = take('再收一次', full(), 'r1'); ok('同一份再收一次，没事', c == 0)
f = full(); f['results/Q-R1/sanity.json'] = J({'nll': [1.95, 2.5], 'ownText': 3.5}); c, s = take('刚好差 0.05', f, 'r4'); ok('健全检查刚好差 0.05：收', c == 0, '' if c == 0 else s[-200:])
f = full(); del f['results/M-RL/say.jsonl'], f['results/M-RL/sanity.json']; c, s = take('加量的没跑', f, 'r2'); ok('加量的没跑：也算齐', c == 0 and '没跑' in s)
f = full(); half = f['results/Q-R1/thinkA.jsonl']; f['results/Q-R1/thinkA.jsonl'] = half[:half.index('"thinkA|3"') + 4]; c, s = take('停在半行', f, 'r3'); ok('停在半行：收完整的行，说清楚缺几条，退出码 3', c == 3 and "'Q-R1 thinkA': 1" in s and (W / 'r3/Q-R1/thinkA.jsonl').read_text(encoding='utf-8').endswith('\n')); c, s = take('后来齐了', full(), 'r3'); ok('后来的接着旧的往下写：收下，补齐', c == 0 and (W / 'r3/Q-R1/thinkA.jsonl').read_bytes() == half.encode())
f['results/Q-R1/thinkA.jsonl'] = part('Q-R1', 'thinkA', 2); c, s = take('旧的存档', f, 'r1'); ok('拿旧存档来收，不会盖掉多的', (W / 'r1/Q-R1/thinkA.jsonl').read_bytes() == half.encode())
def stop(name, change, word, res=None):
    f = full(); change(f); res = res or 'x' + name; before = {p: p.read_bytes() for p in (W / res).rglob('*') if p.is_file()} if (W / res).exists() else {}; c, s = take(name, f, res); after = {p: p.read_bytes() for p in (W / res).rglob('*') if p.is_file()} if (W / res).exists() else {}; ok(f'{name}：拦下，一个文件都不放', c == 1 and word in s and before == after, '' if c == 1 and word in s else s[-300:])
put = lambda m, p, **k: lambda f: f.__setitem__(f'results/{m}/{p}.jsonl', part(m, p, **k))
stop('不是同一次跑的', put('Q-Base', 'say', rows=[{'type': 'row', 'id': i, 'lpA': -3.0, 'lpB': -1.0} for i in IDS['say']]), '不是同一次', 'r1'); stop('小假模型跑的', put('Q-Base', 'say', head={'local': True, 'dtype': 'float32'}), 'local'); stop('跳过了健全检查', put('Q-Base', 'say', head={'skipSanity': True}), 'skipSanity'); stop('减了条数', put('Q-R1', 'say', n=3, head={'planned': 3}), 'planned'); stop('字数上限不对', put('Q-R1', 'thinkA', head={'cap': 1024}), 'cap')
stop('别的题跑的', put('Q-Base', 'say', head={'fingerprint': 'fp-old'}), 'fingerprint'); stop('脚本换过', put('Q-Base', 'say', head={'scriptSha256': '0'}), 'scriptSha256'); stop('模型文件换过', put('Q-Base', 'say', head={'filesSha256': '0'}), 'filesSha256'); stop('放错了文件夹', lambda f: f.__setitem__('results/Q-Base/say.jsonl', part('Q-R1', 'say')), 'model')
row = lambda i, a=-1.0: {'type': 'row', 'id': i, 'lpA': a, 'lpB': -2.0}; stop('有重复的题', put('Q-Base', 'say', rows=[row(i) for i in [*IDS['say'], 'say|0']]), '重复'); stop('多出来的题', put('Q-Base', 'say', rows=[row(i) for i in [*IDS['say'], 'say|9']]), '不是这一包'); stop('概率是空的', put('Q-Base', 'say', rows=[row(i, None if i == 'say|2' else -1.0) for i in IDS['say']]), '概率')
stop('健全检查差多了', lambda f: f.__setitem__('results/Q-R1/sanity.json', J({'nll': [2.0, 2.5], 'ownText': 3.6})), '健全检查'); stop('健全检查差 0.0501', lambda f: f.__setitem__('results/Q-R1/sanity.json', J({'nll': [1.9499, 2.5], 'ownText': 3.5})), '健全检查'); stop('没有健全检查', lambda f: f.pop('results/Q-R1/sanity.json'), '健全检查'); stop('想往外写', lambda f: f.__setitem__('results/../../evil.jsonl', 'x\n'), '不认得'); stop('夹带标注', lambda f: f.__setitem__('results/labels/own-qwen.jsonl', '{}\n'), '不认得'); stop('夹带脚本', lambda f: f.__setitem__('results/Q-R1/x.py', 'x'), '不认得')
z = (W / '齐的.zip').read_bytes(); i = z.index(b'"lpA"'); (W / '坏包.zip').write_bytes(z[:i] + b'XXXX' + z[i + 4:]); (W / '没下完.zip').write_bytes(z[:len(z) // 2])
for n in ('坏包', '没下完'): r = subprocess.run([sys.executable, '-X', 'utf8', '-B', str(TAKE), str(W / f'{n}.zip'), str(W / 'pack'), str(W / f'x{n}')], capture_output=True, text=True, encoding='utf-8'); ok(f'{n}：拦下', r.returncode == 1 and '坏的' in r.stderr and 'Traceback' not in r.stderr and not (W / f'x{n}').exists(), r.stderr[-120:].strip())
(W / 'pack/prompts.jsonl').write_bytes(prompts.encode() + b'\n'); c, s = take('给错包', full(), 'x给错包'); ok('包的目录给错了：拦下', c == 1 and '给错了目录' in s and not (W / 'x给错包').exists()); print('没过', bad); sys.exit(bool(bad))
