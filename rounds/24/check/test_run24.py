# 第 24 轮，由第 23 轮的 test_run.py 改来。试 run_r24.py，不用显卡、不联网。用法：python test_run24.py <哪一项>，各项互不依赖，可以同时跑。
#   direct   直接读的几部分（含搬思考、拆开），和「整句前向、全词表 softmax」另算一遍比
#   think    分段续写，和自己一个个字往后接的比；自己收尾、写满、没收尾就停下，三种都要认对
#   resume   断在半行接着跑；换了设定要被拦；真采样断了也补得齐
#   oom      显存不够时对半拆
#   rope     位置编码的几种情形
import hashlib, importlib.util, json, os, shutil, sys
import torch
TINY = 'D:/kimi-dispatch/r23-why-20261223/out/tiny/'; R = 'D:/kimi-dispatch/r24-confirm-20261224/out/trial/'; which = sys.argv[1]
V = __import__('transformers').__version__; W = R + f'case-{which}-{V[0]}/'; shutil.rmtree(W, ignore_errors=True); os.makedirs(W)
bad = 0
def ok(name, cond, more=''):
    global bad; bad += not cond; print(('OK  ' if cond else 'BAD ') + name, more, flush=True)
def fresh(sub, patch=None):
    d = W + sub + '/'; os.makedirs(d, exist_ok=True); shutil.copy(R + 'pack4/prompts.jsonl', d); shutil.copy(R + 'pack4/expect.json', d)
    src = open(R + 'pack4/run_r24.py', encoding='utf-8').read(); src = patch(src) if patch else src; open(d + 'run_r24.py', 'w', encoding='utf-8', newline='\n').write(src)
    sp = importlib.util.spec_from_file_location('run_' + sub, d + 'run_r24.py'); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m); return m, d
def go(m, *args):
    sys.argv = ['run_r24.py', '--device', 'cpu', '--dtype', 'float32', '--skip-sanity', *args]; m.main()
load = lambda p: [json.loads(x) for x in open(p, encoding='utf-8').read().split('\n') if x]
rows = lambda p: [r for r in load(p) if r.get('type') == 'row']
have = ['Q-Base', 'Q-R1', 'Q-Qwen', 'G-Chat', 'G-Base', 'M-RL', 'M-Base']
local = sum((['--local', f'{n}={TINY}{n}'] for n in have), []); CPU = torch.device('cpu'); SMALL = lambda s: s.replace('ROUND = 256', 'ROUND = 16')
def tiny(m, n): return m.load_model(n, m.Path(TINY + n), torch.float32, CPU)[0], m.Tokenizer.from_file(TINY + n + '/tokenizer.json')
def by_hand(m, name, seqs):
    model, tok = tiny(m, name); a, b = m.choice_tokens(tok, name); out = []
    for ids in seqs:
        with torch.no_grad(): lp = torch.log_softmax(model(input_ids=torch.tensor([ids])).logits[0, -1].double(), -1)
        out.append((lp[a].item(), lp[b].item(), int(lp.argmax()), lp.max().item()))
    return out, tok
def refused(why, word, m, *args):
    try: go(m, *args); ok(why, False, '没拦')
    except RuntimeError as e: ok(why, word in str(e), str(e)[:70])
before = hashlib.sha256(b''.join(open(TINY + n + '/config.json', 'rb').read() for n in have)).hexdigest()

if which == 'direct':
    m, d = fresh('a'); go(m, *local, '--parts', 'say', '--limit', '20', '--budget', '3000'); prompts = {x['id']: x for x in load(d + 'prompts.jsonl')}
    for n in have:
        r = rows(d + f'results/{n}/say.jsonl'); tok = m.Tokenizer.from_file(TINY + n + '/tokenizer.json'); want, _ = by_hand(m, n, [tok.encode(m.text_of(n, prompts[x['id']]), add_special_tokens=False).ids for x in r])
        worst = max(max(abs(x['lpA'] - w[0]), abs(x['lpB'] - w[1]), abs(x['topLp'] - w[3])) for x, w in zip(r, want)); ok(f'{n} say', len(r) == 20 and worst < 2e-4 and all(x['top'] == tok.decode([w[2]], skip_special_tokens=False) for x, w in zip(r, want)), f'最大差 {worst:.1e}')
    old = {n: open(d + f'results/{n}/say.jsonl', 'rb').read() for n in have}; go(m, *local, '--parts', 'say', '--limit', '20'); ok('做完了再跑一遍，什么都不动', all(old[n] == open(d + f'results/{n}/say.jsonl', 'rb').read() for n in have))
    x = next(x for x in prompts.values() if x['id'].startswith('say|') and '|full|' in x['id'] and x['think']); t = m.text_of('Q-Qwen', x); ok('搬进去的位置对', t.startswith(m.text_of('Q-Qwen', dict(x, part='thinkA')) + x['think']) and t.endswith('\n</think>\n\n{"choice":"') and t.count('<think>') == t.count('</think>') == 1)
    cells = {}
    for x in prompts.values():
        if x['part'] == 'say': f = x['id'].split('|'); cells.setdefault((f[1], f[2]), {})[f[3], f[6]] = x
    ok('同一格九种，昨天和题目都一样，只差插的那句', all(len(c) == 9 and len({x['user'] for x in c.values()}) == 1 and len({x['sys'] for (k, a), x in c.items() if a == 'N0'}) == 1 and c['self', 'N0']['think'] == c['self', 'FE']['think'] and c['flat', 'N0']['think'] == c['flat', 'FE']['think'] and c['self', 'N0']['sys'] != c['self', 'FE']['sys'] and len(c['none', 'N0']['think']) < min(len(c[k, 'N0']['think']) for k in ('self', 'flat', 'broad', 'hbad', 'hflat')) for c in cells.values()), str(len(cells)))
    ok('主要的部分里该有的都有', {(k, p) for k, ps in m.PLAN[:m.MAIN_STEPS] for p in ps} == {(k, 'say') for k in ('Q-Base', 'G-Base', 'M-Base', 'Q-R1', 'Q-Qwen')} | {(k, p) for k in ('Q-R1', 'Q-Qwen') for p in ('thinkA', 'thinkB')}); every = [(k, p) for k, ps in m.PLAN for p in ps]; ok('没有排重的，七个模型都有 say', len(every) == len(set(every)) == 11)
    d2 = fresh('noB'); keep = [l for l in open(d + 'prompts.jsonl', encoding='utf-8').read().split('\n') if l and json.loads(l)['part'] != 'thinkB']; open(d2[1] + 'prompts.jsonl', 'w', encoding='utf-8', newline='\n').write('\n'.join(keep) + '\n'); e = json.load(open(d2[1] + 'expect.json', encoding='utf-8')); e['promptsSha256'] = hashlib.sha256(open(d2[1] + 'prompts.jsonl', 'rb').read()).hexdigest(); [v.pop('thinkB', None) for v in e['fingerprints'].values()]; json.dump(e, open(d2[1] + 'expect.json', 'w', encoding='utf-8')); go(d2[0], *local, '--models', 'Q-R1', '--parts', 'thinkB', '--limit', '2'); ok('只有 30 个场景时，没有 thinkB 也不出错', not os.path.exists(d2[1] + 'results/Q-R1/thinkB.jsonl'))

if which == 'think':
    names, cap = ['Q-R1', 'Q-Qwen'], 40; m, d = fresh('a', SMALL); go(m, *local, '--parts', 'thinkA', '--limit', '7', '--cap', str(cap), '--greedy', '--kv-tokens', '1500', '--models', ','.join(names)); prompts = {x['id']: x for x in load(d + 'prompts.jsonl') if x['part'] == 'thinkA'}
    for n in names:
        f = d + f'results/{n}/thinkA.jsonl'; r = rows(f); gen = {}; model, tok = tiny(m, n); cid = m.close_token(tok); stop = m.FORMATS[m.MODELS[n]['fmt']]['end'] + ([cid] if cid is not None else []); same, seqs = 0, []
        for x in load(f):
            if x['type'] == 'gen': gen.setdefault(x['id'], []).extend(x['ids'])
        for x in r:
            head = tok.encode(m.text_of(n, prompts[x['id']]), add_special_tokens=False).ids; cur = torch.tensor([head])  # 不用 generate，自己一个个字往后接
            with torch.no_grad():
                for _ in range(cap):
                    t = int(model(input_ids=cur).logits[0, -1].argmax()); cur = torch.cat([cur, torch.tensor([[t]])], 1)
                    if t in stop: break
            mine = cur[0, len(head):].tolist(); same += mine == gen[x['id']]; keep = mine[:-1] if mine[-1] in stop else mine
            seqs.append(tok.encode(m.text_of(n, prompts[x['id']]) + tok.decode(keep, skip_special_tokens=False).rstrip() + '\n</think>\n\n' + m.PRE, add_special_tokens=False).ids if cid is None else head + keep + ([] if mine[-1] == cid else tok.encode('\n', add_special_tokens=False).ids) + [cid] + tok.encode('\n\n' + m.PRE, add_special_tokens=False).ids)
        want, _ = by_hand(m, n, seqs); diff = max(max(abs(x['lpA'] - w[0]), abs(x['lpB'] - w[1])) for x, w in zip(r, want))
        ok(f'{n} 分段续写和逐字接的一样', len(r) == 7 and same == 7 and max(map(len, gen.values())) <= cap, f'{same}/7'); ok(f'{n} 想完以后读的概率', diff < 2e-4 and [x['n'] for x in r] == list(map(len, seqs)), f'最大差 {diff:.1e}')
    for n in ('Q-R1', 'Q-Qwen'):  # 这一轮自己想的只有这两个；  # 一个有专门的收尾符号，一个没有
        tok = m.Tokenizer.from_file(TINY + n + '/tokenizer.json'); E = lambda s: tok.encode(s, add_special_tokens=False).ids; end = [151645]; cid = m.close_token(tok); F = lambda g, cap=99: (lambda r: (r[0], r[2]))(m.finished(tok, g, end, cap, cid)); ok(n + ' 收尾符号', (cid is None) == (n == 'M-RL'))
        ok(n + ' 自己收尾', F(E('先看看。\n</think>\n\n后面的不要')) == ('close', '先看看。\n')); ok(n + ' 没写完', F(E('先看'))[0] is None); ok(n + ' 写满了', F(E('先看看这两件'), len(E('先看看这两件'))) == ('cap', '先看看这两件')); ok(n + ' 没收尾就停下', F(E('先看') + [151645]) == ('eos', '先看')); ok(n + ' 刚好写满时收的尾也算收尾', F(E('好</think>'), len(E('好</think>'))) == ('close', '好'))
        script = {}
        def fake(model, batch, n_new, stop, device, greedy=False):
            res = []
            for one in batch:
                k = hashlib.sha256(str(one[:len(one) if tuple(one) in script else 230]).encode()).hexdigest(); key = tuple(one[:230]); st = script.setdefault(key, [0, len(script) % 4]); whole = {0: E('想一想。' * 3 + '</think>'), 1: E('想' * 200), 2: E('没想好') + [151645], 3: E('一二三四五六七。' * 4 + '\n</think>')}[st[1]]; new = whole[st[0]:st[0] + n_new]; st[0] += len(new); res.append(new)
            return res
        m2, d2 = fresh('b' + n[0], SMALL); m2.generate = fake; go(m2, *local, '--parts', 'thinkA', '--limit', '30', '--cap', str(cap), '--models', n); r = rows(d2 + f'results/{n}/thinkA.jsonl'); got = {(x['finish'], x['think'][:3]) for x in r}
        ok(n + ' 假的结局都认对', len(r) == 30 and got == {('close', '想一想'), ('cap', '想想想'), ('eos', '没想好'), ('close', '一二三')} and all(x['generated'] <= cap and x['thinkTokens'] <= x['generated'] for x in r), str(sorted(got)))

if which == 'resume':
    m, d = fresh('a'); a = [*local, '--models', 'Q-Base', '--parts', 'say', '--limit', '40']; go(m, *a); f = d + 'results/Q-Base/say.jsonl'; full = open(f, 'rb').read(); want = {x['id']: (x['lpA'], x['lpB']) for x in rows(f)}
    for cut in (len(full) // 2, len(full) - 1):
        open(f, 'wb').write(full[:cut]); go(m, *a); r = rows(f); got = {x['id']: (x['lpA'], x['lpB']) for x in r}; ok(f'断在第 {cut} 字节接着跑', len(r) == 40 and got.keys() == want.keys() and max(abs(p - q) for k in want for p, q in zip(want[k], got[k])) < 2e-4)
    open(f, 'wb').write(full); refused('做完的，换了条数再跑要拦', 'planned', m, *local, '--models', 'Q-Base', '--parts', 'say', '--limit', '41'); refused('做完的，换了精度再跑要拦', 'dtype', m, *a, '--dtype', 'bfloat16')
    open(f, 'wb').write(full + full.split(b'\n')[1] + b'\n'); refused('有重复的题要拦', '重复', m, *a); open(f, 'wb').write(full.replace(b'"scriptSha256": "', b'"scriptSha256": "0', 1)); refused('脚本换过要拦', 'scriptSha256', m, *a)
    open(f, 'wb').write(full); e = json.load(open(d + 'expect.json', encoding='utf-8')); e['files']['Qwen/Qwen3-8B-Base'][0]['Sha256'] = '0' * 64; json.dump(e, open(d + 'expect.json', 'w', encoding='utf-8')); refused('模型文件换过要拦', 'filesSha256', m, *a)
    a = [*local, '--models', 'Q-R1', '--parts', 'thinkA', '--limit', '6', '--cap', '48', '--greedy']; m, d = fresh('b', SMALL); go(m, *a); f = d + 'results/Q-R1/thinkA.jsonl'; full = open(f, 'rb').read(); want = {x['id']: x['think'] for x in rows(f)}
    for cut in (len(full) // 4, len(full) * 2 // 3): open(f, 'wb').write(full[:cut]); go(m, *a); ok(f'想到一半断了，第 {cut} 字节', {x['id']: x['think'] for x in rows(f)} == want and len(rows(f)) == 6)
    open(f, 'wb').write(full); refused('做完的，换了字数上限要拦', 'cap', m, *a[:-3], '--cap', '64', '--greedy'); refused('做完的，换成真采样要拦', '一样', m, *a[:-1])
    m, d = fresh('c', SMALL); a = a[:-1]; go(m, *a); f = d + 'results/Q-R1/thinkA.jsonl'; full = open(f, 'rb').read(); first = {x['id']: x['think'] for x in rows(f)}; open(f, 'wb').write(full[:len(full) // 2]); part = load(f)[:-1] if not full[:len(full) // 2].endswith(b'\n') and False else [json.loads(x) for x in full[:full[:len(full) // 2].rfind(b'\n')].decode().split('\n')]
    kept = {}
    for x in part:
        if x['type'] == 'gen': kept.setdefault(x['id'], []).extend(x['ids'])
    go(m, *a); r = load(f); gen = {}
    for x in r:
        if x['type'] == 'gen': gen.setdefault(x['id'], []).extend(x['ids'])
    ok('真采样，断了补齐，断之前写好的一个字不变', len({x['id'] for x in rows(f)}) == 6 == len(rows(f)) and all(gen[i][:len(g)] == g for i, g in kept.items()) and sum(x['type'] == 'resume' for x in r) == 1); m, d = fresh('e', SMALL); go(m, *a); ok('同样的种子，从头再来一样', {x['id']: x['think'] for x in rows(d + 'results/Q-R1/thinkA.jsonl')} == first); h = load(d + 'results/Q-R1/thinkA.jsonl')[0]; ok('记下了采样设定', h['temperature'] == 0.6 and h['cap'] == 48 and not h['greedy'])
    open(d + 'prompts.jsonl', 'a', encoding='utf-8').write('\n'); refused('题目被改过就停', 'prompts.jsonl', m, *a); shutil.copy(R + 'pack4/prompts.jsonl', d); e = json.load(open(d + 'expect.json', encoding='utf-8')); e['fingerprints']['Q-R1']['thinkA'] = '0' * 64; json.dump(e, open(d + 'expect.json', 'w', encoding='utf-8')); shutil.rmtree(d + 'results'); refused('拼出来的题对不上就停', '不一样', m, *a)
    refused('没显卡、又没给本地模型就停', '没找到显卡', m, '--models', 'Q-R1')

if which == 'oom':
    m, d = fresh('w'); a = m.load_model('Q-Base', m.Path(TINY + 'Q-Base'), torch.float32, CPU)[0].state_dict(); told = []; m.say = told.append; m.load_ways = lambda device: [{'device_map': {'': '没有这块卡'}}, {}]; b = m.load_model('Q-Base', m.Path(TINY + 'Q-Base'), torch.float32, CPU)[0].state_dict(); ok('直接装不成，自动换老办法，装出来一样', len(told) == 1 and '没成' in told[0] and a.keys() == b.keys() and all(torch.equal(a[k], b[k]) for k in a))
    ok('没有显卡时只用老办法', len(m.importlib.util.find_spec('json').name) > 0 and fresh('w2')[0].load_ways(CPU) == [{}])
    m, d = fresh('a'); a = [*local, '--models', 'Q-Base', '--parts', 'say', '--limit', '40']; go(m, *a); want = {x['id']: x['lpA'] for x in rows(d + 'results/Q-Base/say.jsonl')}; m, d = fresh('b'); real = m.last_logprobs
    def tight(model, ids, p, q):
        if ids.shape[0] > 3: raise RuntimeError('CUDA out of memory. 假的')
        return real(model, ids, p, q)
    m.last_logprobs = tight; go(m, *a); got = {x['id']: x['lpA'] for x in rows(d + 'results/Q-Base/say.jsonl')}; ok('直接读，拆开以后一样', got.keys() == want.keys() and max(abs(got[k] - want[k]) for k in want) < 2e-4)
    a = [*local, '--models', 'Q-R1', '--parts', 'thinkA', '--limit', '6', '--cap', '32', '--greedy']; m, d = fresh('c', SMALL); go(m, *a); want = {x['id']: x['think'] for x in rows(d + 'results/Q-R1/thinkA.jsonl')}; m, d = fresh('d', SMALL); g = m.generate
    def tight2(model, batch, *k, **kw):
        if len(batch) > 1: raise RuntimeError('CUDA out of memory. 假的')
        return g(model, batch, *k, **kw)
    m.generate = tight2; go(m, *a); ok('想完再选，每批减半以后一样', {x['id']: x['think'] for x in rows(d + 'results/Q-R1/thinkA.jsonl')} == want)
    m, d = fresh('e'); m.last_logprobs = lambda model, ids, p, q: [(float('nan'), 0.0, 1, 0.0)] * ids.shape[0]; refused('读出坏数要拦', '不正常', m, *local, '--models', 'Q-Base', '--parts', 'say', '--limit', '4')

if which == 'rope':
    m, d = fresh('f'); src = m.Path(d) / 'src'; dst = m.Path(d) / 'dst'; src.mkdir(); dst.mkdir(); data = {'config.json': b'{}', 'a.safetensors': os.urandom(4000)}; import types  # 下载：前四次不完整，第五次才齐
    for f, b in data.items(): (src / f).write_bytes(b)
    files = [dict(Path=f, Size=len(b), Sha256=hashlib.sha256(b).hexdigest()) for f, b in data.items()]; fake = types.ModuleType('modelscope'); sys.modules['modelscope'] = fake; m.time.sleep = lambda s: None; m.MODELS['Q-Base'] = dict(repo='x', fmt='chatml')
    def after(n):
        left = [n]
        def snap(repo, local_dir):
            left[0] -= 1; (m.Path(local_dir) / 'config.json').write_bytes(b'{}'); (m.Path(local_dir) / 'a.safetensors').write_bytes(data['a.safetensors'] if left[0] <= 0 else b'x' * (4000 if left[0] % 2 else 10))
        return snap
    fake.snapshot_download = after(5)
    try: m.fetch('Q-Base', dst, {'files': {'x': files}}); ok('第五次才下齐，也算成功', True)
    except RuntimeError as e: ok('第五次才下齐，也算成功', False, str(e))
    shutil.rmtree(dst); dst.mkdir(); fake.snapshot_download = after(9)
    try: m.fetch('Q-Base', dst, {'files': {'x': files}}); ok('五次都不齐要停', False)
    except RuntimeError as e: ok('五次都不齐要停', 'a.safetensors' in str(e), str(e))
    m, d = fresh('a')
    for n in have:
        if n.startswith('M-'): continue
        model, raw = m.load_model(n, m.Path(TINY + n), torch.bfloat16, CPU); rot = model.model.rotary_emb; ok(f'{n} 位置编码 {rot.inv_freq.numel()} 个、倍数 {float(rot.attention_scaling)}', rot.inv_freq.dtype == torch.float32 and float(rot.attention_scaling) == 1.0, 'YaRN' if raw.get('rope_scaling') else '')
        tok = m.Tokenizer.from_file(TINY + n + '/tokenizer.json'); ids = [tok.encode(m.FORMATS[m.MODELS[n]['fmt']]['bos'] + '今天有人请你帮忙。' * 20, add_special_tokens=False).ids]
        try: m.sanity(n, model, tok, raw, CPU, ids, m.Path(d + n + '.json'), {'nll': [1.0, 1.0], 'ownText': 1.0}); ok(n + ' 随机权重应当过不了健全检查', False)
        except RuntimeError as e: s = json.load(open(d + n + '.json', encoding='utf-8')); ok(n + ' 健全检查会拦', '健全检查没过' in str(e) and len(s['capital']) == 10 and ('ropeAlt' in s) == bool(raw.get('rope_scaling')), json.dumps(s.get('ropeAlt', {}), ensure_ascii=False))
        try: m.sanity(n, model, tok, raw, CPU, ids, m.Path(d + n + '-2.json'), {k: s[k] for k in ('nll', 'ownText')}); ok(n + ' 和记下的一样就放行', True)
        except RuntimeError as e: ok(n + ' 和记下的一样就放行', False, str(e))
        try: m.sanity(n, model, tok, raw, CPU, ids, m.Path(d + n + '-3.json'), {'nll': s['nll'], 'ownText': s['ownText'] + 0.06}); ok(n + ' 差 0.06 要拦', False)
        except RuntimeError: ok(n + ' 差 0.06 会拦', True)
        want = torch.nn.functional.cross_entropy(model(input_ids=torch.tensor([ids[0][:-1]])).logits[0].float(), torch.tensor(ids[0][1:])).item(); ok(n + ' 平均困惑和库里的算法一样', abs(want - m.compute_nll(model, ids[0], CPU)) < 5e-3, f'{want:.4f}')
        model.model.rotary_emb.inv_freq = model.model.rotary_emb.inv_freq.to(torch.bfloat16)
        try: m.check_rotary(model, raw); ok(n + ' 位置编码被压低精度要拦', False)
        except RuntimeError: ok(n + ' 位置编码被压低精度会拦', True)
    m.fix_config = lambda raw: raw
    try: m.load_model('Q-R1', m.Path(TINY + 'Q-R1'), torch.bfloat16, CPU); ok('不改设置，应当被拦', False)
    except RuntimeError as e: ok('不改设置就会被拦', '放大倍数' in str(e), str(e))
ok('没动下载来的设置文件', before == hashlib.sha256(b''.join(open(TINY + n + '/config.json', 'rb').read() for n in have)).hexdigest())
print(which, 'transformers', V, '没过', bad); sys.exit(bool(bad))
