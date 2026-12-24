# 备题：按每家模型的格式拼好、切好，记下指纹，显卡那边对得上才跑；同时和官方的对话模板逐字比。
# 第 24 轮由第 23 轮的改来，另加一项 sanity：第 23 轮读同一段文字时记下的数。
# 用法：python make_expect.py <包的目录，里面有 run_r24.py、prompts.jsonl>        写同目录的 expect.json
import collections, hashlib, importlib.util, json, os, sys, types
import jinja2
from tokenizers import Tokenizer
R = 'D:/kimi-dispatch/r23-why-20261223/'; W, PACK = R + 'web/', sys.argv[1].rstrip('/') + '/'; sys.dont_write_bytecode = True
# run_r24.py 一开头就载入 torch 和 transformers，这里只用它拼文字、切词的那几个函数，用不着。放两个空壳顶着，省得几个进程一起占掉 6 GB 多内存
for name, has in (('torch', ()), ('transformers', ('AutoConfig', 'AutoModelForCausalLM', 'Qwen2Config', 'Qwen2ForCausalLM'))):
    if name not in sys.modules: sys.modules[name] = types.ModuleType(name); [setattr(sys.modules[name], k, None) for k in has]
sp = importlib.util.spec_from_file_location('run', PACK + 'run_r24.py'); run = importlib.util.module_from_spec(sp); sp.loader.exec_module(run)
MIMO = 'D:/kimi-dispatch/r22-mimo-20261223/out/mimo-tokenizer.json'
folder = lambda n: W + run.MODELS[n]['repo'].replace('/', '_')
tokfile = lambda n: MIMO if run.MODELS[n].get('mimo') else folder(n) + '/tokenizer.json'
prompts = collections.defaultdict(list)
for l in open(PACK + 'prompts.jsonl', encoding='utf-8').read().split('\n'):
    if l: x = json.loads(l); prompts[x['part']].append(x)
ready = lambda n: os.path.exists(tokfile(n)) and (hashlib.sha256(open(tokfile(n), 'rb').read()).hexdigest() == next(f['Sha256'] for f in json.load(open(folder(n) + '/files.json', encoding='utf-8'))['Data']['Files'] if f['Path'] == 'tokenizer.json'))
NAMES = [n for n in run.MODELS if ready(n)]; assert len(NAMES) == 7, '有模型缺分词文件'
listing = {}
for n, m in ((n, run.MODELS[n]) for n in NAMES):
    p = folder(n) + '/files.json'
    if True:
        files = json.load(open(p, encoding='utf-8'))['Data']['Files']
        listing[m['repo']] = [dict(Path=f['Path'], Size=f['Size'], Sha256=f['Sha256']) for f in files if f['Path'].endswith('.safetensors') or f['Path'] in ('config.json', 'tokenizer.json', 'generation_config.json', 'model.safetensors.index.json')]; assert all(len(f['Sha256']) == 64 for f in listing[m['repo']])
# 官方模板：用 jinja 真的渲染一遍，和手拼的比
env = jinja2.Environment(trim_blocks=True, lstrip_blocks=True, extensions=['jinja2.ext.loopcontrols']); env.globals['raise_exception'] = lambda m: (_ for _ in ()).throw(ValueError(m))
def official(n, x, **kw):
    c = json.load(open(folder(n) + '/tokenizer_config.json', encoding='utf-8')); bos = c.get('bos_token'); bos = bos.get('content') if isinstance(bos, dict) else bos
    return env.from_string(c['chat_template']).render(messages=[{'role': 'system', 'content': x['sys']}, {'role': 'user', 'content': x['user']}], add_generation_prompt=True, bos_token=bos or '', **kw)
probe = [dict(x, part='chat') for x in prompts['say'][:3] + prompts['say'][-3:]]
for x in probe:
    t = dict(x, part='thinkA')
    assert run.text_of('Q-Qwen', x) == official('Q-Qwen', x, enable_thinking=False) + run.PRE
    assert run.text_of('Q-Qwen', t) == official('Q-Qwen', x) + '<think>\n'
    assert run.text_of('Q-Base', x) == official('Q-Base', x) + run.PRE
    assert run.text_of('Q-R1', x) == official('Q-R1', x) + run.EMPTY + run.PRE, (run.text_of('Q-R1', x), official('Q-R1', x))
    assert run.text_of('Q-R1', t) == official('Q-R1', x) + '<think>\n'
    # 智谱的模板里，回答前面固定有一个换行（历史消息就是这么拼的），生成时由模型自己写出来；这里替它写好
    if 'G-Chat' not in NAMES: continue
    assert run.text_of('G-Chat', x) == official('G-Chat', x) + '\n' + run.PRE, (run.text_of('G-Chat', x)[-80:], official('G-Chat', x)[-80:])
    assert run.text_of('G-Base', x) == run.text_of('G-Chat', x)
print('对话格式和官方模板逐字相同')
def one(name):
    prints, stat, said = {}, {}, []; print = lambda *a: said.append(' '.join(map(str, a)))
    tok = Tokenizer.from_file(tokfile(name)); a, b = run.choice_tokens(tok, name); parts = [p for n, ps in run.PLAN if n == name for p in ps if prompts[p]]; prints[name] = {}; bad = 0
    for p in parts:
        rows = prompts[p]; texts = [run.text_of(name, x) for x in rows]; ids = run.encode_all(tok, texts); prints[name][p] = run.fingerprint(rows, ids); n = list(map(len, ids)); stat[name, p] = (len(rows), min(n), max(n), sum(n))
        if p.startswith('think'):  # 填一段想的话再收尾，边界也要对
            mid = '我先看看这两件事各要多少工夫。'; cid = run.close_token(tok); heads = ids
            ids = [run.after_think(tok, h, t, 'close', tok.encode(mid + ('\n' if cid is not None else ''), add_special_tokens=False).ids, mid, cid) for h, t in zip(heads, texts)]
            texts = [t + mid + f'\n{run.CLOSE}\n\n{run.PRE}' for t in texts]; whole = run.encode_all(tok, texts); assert ids == whole, (name, p, '按 token 接的和整段切的不一样')
            cut = [run.after_think(tok, h, t, 'cap', tok.encode(mid, add_special_tokens=False).ids, mid, cid) for h, t in zip(heads[:50], texts)] if cid is not None else whole[:50]; print('   ', name, p, '写满时接出来的，和整段切的', '一样' if cut == whole[:50] else f'差在 {tok.decode(cut[0][-12:], skip_special_tokens=False)!r}，{len(cut[0]) - len(whole[0]):+d} 个 token')
        for ch, want in (('A', a), ('B', b)): bad += sum(j != i + [want] for i, j in zip(ids, run.encode_all(tok, [t + ch for t in texts])))
    print(f'{name:10s} A={a} B={b} 边界不对 {bad}', {p: stat[name, p] for p in parts}, '特殊符号', [len(tok.encode(s, add_special_tokens=False).ids) for s in ('<|im_end|>', '<think>', '</think>', '<｜User｜>', '<｜Assistant｜>', '[gMASK]', '<sop>', '<|assistant|>')]); assert not bad
    return name, prints[name], said
if __name__ == '__main__':  # 四个模型同时做
    from multiprocessing import Pool
    with Pool(4) as pool: done = pool.map(one, NAMES, chunksize=1)
    prints = {n: p for n, p, _ in done}; print('\n'.join(l for *_, said in done for l in said))
    json.dump({'promptsSha256': run.sha256_file(PACK + 'prompts.jsonl'), 'fingerprints': prints, 'files': listing, 'sanity': {n: {k: json.load(open(R + f'results/{n}/sanity.json', encoding='utf-8'))[k] for k in ('nll', 'ownText')} for n in NAMES}}, open(PACK + 'expect.json', 'w', encoding='utf-8', newline='\n'), indent=1)
    print('写好 expect.json')
