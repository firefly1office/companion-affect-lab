# 试 run_r22.py 的断点续跑、拒绝不符的旧结果、显存不够、下载失败重来。不用显卡、不联网：下载用假的 modelscope 顶替。
# 用法：python test_run.py resume|oom|down 假模型目录（make_tiny.py 造的） prompts.jsonl 临时目录（会先清空它下面的 case-…）
import json, os, shutil, sys, types
import torch
HERE = os.path.dirname(os.path.abspath(__file__)); which, TINY, PROMPTS, W = sys.argv[1], *(os.path.abspath(x).replace('\\', '/') for x in sys.argv[2:5]); W += '/case-' + which
shutil.rmtree(W, ignore_errors=True); os.makedirs(W); shutil.copy(HERE + '/../frozen/run_r22.py', W); S = W + '/run_r22.py'
lines = open(PROMPTS, encoding='utf-8').read().split('\n')[:-1]; items = [json.loads(l) for l in lines]
pick = [l for p, k in (('chat', 12), ('read', 6), ('plain', 6), ('think', 5)) for l in [x for x, y in zip(lines, items) if y['part'] == p][:k]]
open(W + '/prompts.jsonl', 'w', encoding='utf-8', newline='\n').write('\n'.join(pick) + '\n')
bad = 0
def ok(name, cond, more=''):
    global bad; bad += not cond; print(('✓ ' if cond else '✗ ') + name, more, flush=True)
def run(*args, patch=None):
    sys.argv = [S, *args]; g = {}
    src = open(S, encoding='utf-8').read(); g.update(__name__='__main__', __file__=S)
    if patch: src = patch(src)
    try: exec(compile(src, S, 'exec'), g); return 0
    except SystemExit as e: return e.code or 0
rows = lambda f: [json.loads(l) for l in open(f, encoding='utf-8').read().split('\n') if l]
base = ['--local', f'Tiny={TINY}', '--device', 'cpu', '--dtype', 'float32', '--skip-sanity']; T = W + '/results/Tiny/'
short = lambda s: s.replace('max_new_tokens=512', 'max_new_tokens=24')  # 试流程用不着写那么长
if which == 'resume':
    ok('头一遍跑完', run(*base, patch=short) == 0); full = {p: {r['id']: r for r in rows(T + p + '.jsonl') if r['type'] == 'row'} for p in ('chat', 'read', 'plain', 'think')}
    ok('条数', [len(full[p]) for p in full] == [12, 6, 6, 5])
    raw = open(T + 'think.jsonl', 'rb').read().split(b'\n'); last = raw[3]; k = next((i for i in range(60, len(last)) if last[i] >= 0xE0), 70)
    open(T + 'think.jsonl', 'wb').write(b'\n'.join(raw[:3]) + b'\n' + last[:k + 1])  # 断在一个多字节字符中间
    try: open(T + 'think.jsonl', encoding='utf-8').read(); torn = False
    except UnicodeDecodeError: torn = True
    ok('旧文件确实断在半个字里', torn)
    raw = open(T + 'chat.jsonl', 'rb').read().split(b'\n'); open(T + 'chat.jsonl', 'wb').write(b'\n'.join(raw[:6]) + b'\n')
    ok('续跑', run(*base, patch=short) == 0)
    for p in full:
        r = rows(T + p + '.jsonl'); ids = [x['id'] for x in r if x['type'] == 'row']; ok(p + ' 续完：不多不少不重', sorted(ids) == sorted(full[p]), f"续跑记号 {sum(x['type'] == 'resume' for x in r)}")
    now = {x['id']: x for x in rows(T + 'chat.jsonl') if x['type'] == 'row'}; ok('重算的和头一遍一样', all(abs(now[i]['lpA'] - full['chat'][i]['lpA']) < 1e-4 for i in now))
    before = open(T + 'chat.jsonl', 'rb').read(); ok('都跑完了再跑一次：什么都不动', run(*base, patch=short) == 0 and open(T + 'chat.jsonl', 'rb').read() == before)
    ok('换了精度就拒绝', run(*[x if x != 'float32' else 'bfloat16' for x in base], patch=short) == 1 and open(T + 'chat.jsonl', 'rb').read() == before)
    open(W + '/prompts.jsonl', 'a', encoding='utf-8', newline='\n').write('\n'); ok('题目文件变了就拒绝', run(*base, patch=short) == 1 and open(T + 'chat.jsonl', 'rb').read() == before)
if which == 'oom':
    def patch(s):
        s = short(s); a = 'def compute_last_logprobs(model, ids_tensor, a_tok, b_tok):\n'; assert s.count(a) == 1
        s = s.replace(a, a + '    if ids_tensor.shape[0] > 1: raise torch.cuda.OutOfMemoryError("CUDA out of memory. 试的")\n')
        b = '                outputs = model.generate('; assert s.count(b) == 1
        return s.replace(b, '                if bsz > 2: raise torch.cuda.OutOfMemoryError("CUDA out of memory. 试的")\n' + b)
    ok('显存不够也能跑完', run(*base, patch=patch) == 0); n = [sum(r['type'] == 'row' for r in rows(T + p + '.jsonl')) for p in ('chat', 'read', 'plain', 'think')]; ok('条数', n == [12, 6, 6, 5], n)
    ids = [r['id'] for r in rows(T + 'think.jsonl') if r['type'] == 'row']; ok('想的那部分不重复', len(set(ids)) == 5)
    ok('bf16 也能跑（位置编码没被压低）', run(*[x if x != 'float32' else 'bfloat16' for x in base], '--out', W + '/r16', patch=short) == 0)
    a = {r['id']: r for r in rows(T + 'chat.jsonl') if r['type'] == 'row'}; b = {r['id']: r for r in rows(W + '/r16/Tiny/chat.jsonl') if r['type'] == 'row'}; d = max(abs((a[i]['lpA'] - a[i]['lpB']) - (b[i]['lpA'] - b[i]['lpB'])) for i in a); ok('bf16 和 float32 差得不多', d < .3, f'最大差 {d:.3f}')
    bad16 = lambda s: short(s).replace('    model.eval()\n    model.to(device)\n', '    model.eval()\n    model.to(device)\n    model.to(torch.bfloat16)\n'); ok('改坏对照：整个模型压成 bf16 会被拦下', run(*[x if x != 'float32' else 'bfloat16' for x in base], '--out', W + '/r17', patch=bad16) == 1)
if which == 'down':
    calls = []; mod = types.ModuleType('modelscope')
    def snap(repo, local_dir=None):
        calls.append(repo); os.makedirs(local_dir, exist_ok=True)
        if len(calls) == 1: open(local_dir + '/config.json', 'w').write('{'); raise ConnectionError('断线，试的')
        for f in os.listdir(TINY): shutil.copy(TINY + '/' + f, local_dir)
        return local_dir
    mod.snapshot_download = snap; sys.modules['modelscope'] = mod; import time; time.sleep = lambda s: calls.append(f'等{s}')
    ok('四个模型依次跑完', run('--device', 'cpu', '--dtype', 'float32', '--skip-sanity', '--limit', '4', patch=short) == 0, calls)
    ok('断线后等 20 秒再来', calls[:3] == ['XiaomiMiMo/MiMo-7B-Base', '等20', 'XiaomiMiMo/MiMo-7B-Base']); ok('次序', [c for c in calls if '/' in str(c)][1:] == ['XiaomiMiMo/MiMo-7B-' + x for x in ('Base', 'SFT', 'RL-Zero', 'RL')])
    ok('模型文件夹删掉了', not os.listdir(W + '/models')); import zipfile; z = zipfile.ZipFile(W + '/r22-results.zip').namelist(); ok('压缩包里四个模型各四份', sum(n.endswith('.jsonl') for n in z) == 16, z[:3])
    ok('假模型过不了健全检查（说明检查管用）', run('--local', f'T2={TINY}', '--device', 'cpu', '--dtype', 'float32', '--limit', '2', patch=short) == 1); print(open(W + '/results/T2/sanity.json', encoding='utf-8').read()[:300] if os.path.exists(W + '/results/T2/sanity.json') else '（没写 sanity.json：第一条就没过）')
print('有错 %d 处' % bad if bad else '全过'); sys.exit(1 if bad else 0)
