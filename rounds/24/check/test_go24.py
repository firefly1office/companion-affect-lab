# 试 go.py（第 24 轮，由第 23 轮的 test_go.py 改来），一字不改地用。用小假模型真跑：跑完、断了从包接着跑、坏包、分叉的包、同时开两份、存不成包。
import json, os, shutil, subprocess, sys, time, zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
OLD = Path('D:/kimi-dispatch/r23-why-20261223'); R = Path('D:/kimi-dispatch/r24-confirm-20261224/out/trial'); T = R / 'go-test'; shutil.rmtree(T, ignore_errors=True)
bad = 0
def ok(n, c, m=''):
    global bad; bad += not c; print(('OK  ' if c else 'BAD ') + n, m, flush=True)
def setup(ws):
    d = ws / 'r24'; d.mkdir(parents=True)
    for f in ('run_r24.py', 'go.py', 'prompts.jsonl', 'expect.json'): shutil.copy(R / 'pack4' / f, d)
    return ws
def start(ws, models=('Q-R1', 'G-Chat', 'M-RL'), limit=4):
    loc = ' '.join(f'--local {n}={(OLD / "out/tiny" / n).as_posix()}' for n in models)
    env = dict(os.environ, R24_SAVE_EVERY='3', PYTHONDONTWRITEBYTECODE='1', OMP_NUM_THREADS='2', R24_EXTRA=f'{loc} --device cpu --dtype float32 --skip-sanity --limit {limit} --cap 20')
    return subprocess.Popen([sys.executable, '-B', str(ws / 'r24/go.py')], cwd=ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
def go(ws, **kw): return start(ws, **kw).communicate(timeout=280)[0].decode('utf-8', 'replace')
def ids(z, m, p): return [x['id'] for x in map(json.loads, filter(None, zipfile.ZipFile(z).read(f'results/{m}/{p}.jsonl').decode('utf-8').split('\n'))) if x.get('type') == 'row']
sys.path.insert(0, str(R / 'pack4')); sys.dont_write_bytecode = True
import run_r24 as run
want = {(m, p) for m, ps in run.PLAN for p in ps if m in ('Q-R1', 'G-Chat', 'M-RL')}
A = setup(T / 'a'); p1 = start(A)
while p1.poll() is None and not (A / 'r24/results').exists(): time.sleep(0.2)
p2 = start(A); o2 = p2.communicate(timeout=280)[0].decode('utf-8', 'replace'); o = p1.communicate(timeout=280)[0].decode('utf-8', 'replace'); z = A / 'r24-save.zip'; print(o[-900:])
ok('同时开两份：第二份只看进度，不另跑', '已经在跑' in o2 and '开跑了' not in o2 and '开跑了' in o)
ok('跑完，有存档', '全部跑完' in o and z.exists()); ok('先报主要的部分做完，再做加量', 0 < o.index('主要的部分全算完了') < o.index('G-Chat'))
ok('存档里一样不少，不重', all(len(ids(z, *w)) == 4 == len(set(ids(z, *w))) for w in want), str(len(want)))
B, C, D, E = (setup(T / x) for x in 'bcde'); full = zipfile.ZipFile(z)
t = full.read('results/Q-R1/thinkA.jsonl')
with zipfile.ZipFile(B / 'r24-save(1).zip', 'w') as c: c.writestr('results/Q-R1/say.jsonl', full.read('results/Q-R1/say.jsonl')); c.writestr('results/Q-R1/thinkA.jsonl', t[:len(t) // 2])
(B / 'r24-save(2).zip').write_bytes(z.read_bytes()[:700])          # 旁边还有个坏包：先停下，删掉它再跑
(C / 'r24-save.zip').write_bytes(z.read_bytes())                   # 包是好的，可是写不进去：不开跑，包也不动
(C / 'r24/results').mkdir(); (C / 'r24/results/Q-R1').write_text('占着位置')
(D / 'r24/results/Q-R1').mkdir(parents=True); (D / 'r24/results/Q-R1/thinkA.jsonl').write_bytes(t)
with zipfile.ZipFile(D / 'r24-save.zip', 'w') as c: c.writestr('results/Q-R1/thinkA.jsonl', t.replace(b'"type": "row"', b'"type": "gen"', 1) + b'{"type": "row", "id": "x"}\n')  # 更长，但不是同一次跑的
(E / 'r24-save.zip').mkdir()                                       # 存不成包
ob0 = go(B); ok('有坏包就不开跑，说清楚是哪个', '没开跑' in ob0 and 'r24-save(2).zip' in ob0 and '开跑了。' not in ob0 and not (B / 'r24-save.zip').exists()); (B / 'r24-save(2).zip').unlink()
with ThreadPoolExecutor(4) as ex: ob, oc, od, oe = ex.map(lambda k: go(k[0], models=k[1]), [(B, ('Q-R1', 'G-Chat', 'M-RL')), (C, ('Q-R1',)), (D, ('Q-R1',)), (E, ('Q-R1', 'G-Chat'))])
ok('认出改名的存档，接着跑完', '从 r24-save(1).zip 接上：Q-R1/say.jsonl' in ob0 and '全部跑完' in ob and all(len(ids(B / 'r24-save.zip', *w)) == 4 == len(set(ids(B / 'r24-save.zip', *w))) for w in want), '' if '全部跑完' in ob else ob[-600:])
ok('做完的那份原样没动', zipfile.ZipFile(B / 'r24-save.zip').read('results/Q-R1/say.jsonl') == full.read('results/Q-R1/say.jsonl'))
ok('写不进去就不开跑，原来的包一个字节没动', '没开跑' in oc and '开跑了。' not in oc and (C / 'r24-save.zip').read_bytes() == z.read_bytes(), oc[-160:]); ok('分叉的包不合，停下说清楚', '不是同一次跑出来的' in od and '开跑了' not in od and (D / 'r24/results/Q-R1/thinkA.jsonl').read_bytes() == t)
ok('存不成包也照样算完，最后说明白', '没存成' in oe and '先别关实例' in oe or '结果在 r24/results' in oe, oe[-200:]); ok('存不成时结果都在文件夹里', all((E / f'r24/results/G-Chat/{p}.jsonl').exists() for m, p in want if m == 'G-Chat'))
ok('主要的部分做完时没存成，不叫人下载', '可是包还没存成' in oe and '现在就把' not in oe and '可是包还没存成' not in o)
import importlib.util, threading  # 后来存成了，要补说一声，只说一次
sp = importlib.util.spec_from_file_location('go_', R / 'pack4/go.py'); g = importlib.util.module_from_spec(sp); sp.loader.exec_module(g); told, tries = [], iter([False, False] + [True] * 10 ** 6); g.EVERY, g.say, g.save = 0.01, told.append, lambda quiet=True: next(tries); g.owed.set(); threading.Thread(target=g.saver, daemon=True).start(); time.sleep(0.5); ok('后来存成了，补说一声，只说一次', told == [g.MAIN], str(len(told)))
print('没过', bad); sys.exit(bool(bad))
