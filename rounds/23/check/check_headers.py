# 不下整个模型，只取每个权重文件开头那张清单（名字和形状），和库里按设置搭出来的空模型比：名字、形状都对得上，显卡那边才装得进去。
# 用法：python check_headers.py      （PYTHONPATH 指到另一版 transformers 可以再比一遍）
import concurrent.futures as cf, json, os, struct, sys, time, urllib.request
import torch, transformers
from transformers import AutoConfig, AutoModelForCausalLM
W = 'D:/kimi-dispatch/r23-why-20261223/web/'
REPOS = ['Qwen/Qwen3-8B-Base', 'Qwen/Qwen3-8B', 'deepseek-ai/DeepSeek-R1-0528-Qwen3-8B', 'ZhipuAI/glm-4-9b-hf', 'ZhipuAI/glm-4-9b-chat-hf']


def ranged(url, a, b):
    for i in range(8):
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'curl/8', 'Range': f'bytes={a}-{b}'}), timeout=40)
            assert r.status == 206, r.status
            return r.read()
        except Exception as e: err = e; time.sleep(1 + i)
    raise err


def header(repo, name):
    p = W + repo.replace('/', '_') + '/head-' + name + '.json'
    if os.path.exists(p): return json.load(open(p))
    u = f'https://www.modelscope.cn/models/{repo}/resolve/master/{name}'
    n = struct.unpack('<Q', ranged(u, 0, 7))[0]; assert n < 5e6
    h = json.loads(ranged(u, 8, 7 + n)); h.pop('__metadata__', None); json.dump(h, open(p, 'w')); return h


jobs = [(r, f['Path']) for r in REPOS for f in json.load(open(W + r.replace('/', '_') + '/files.json', encoding='utf-8'))['Data']['Files'] if f['Path'].endswith('.safetensors')]
with cf.ThreadPoolExecutor(8) as ex: heads = list(ex.map(lambda j: header(*j), jobs))
bad = 0
for r in REPOS:
    have = {}
    for (rr, _), h in zip(jobs, heads):
        if rr == r: have.update({k: (tuple(v['shape']), v['dtype']) for k, v in h.items()})
    with torch.device('meta'): m = AutoModelForCausalLM.from_config(AutoConfig.from_pretrained(W + r.replace('/', '_')))
    want = {k: tuple(v.shape) for k, v in m.state_dict().items()}
    miss, more, shape = sorted(set(want) - set(have)), sorted(set(have) - set(want)), [k for k in want if k in have and have[k][0] != want[k]]
    bad += bool(miss or more or shape); print(('OK ' if not (miss or more or shape) else 'BAD'), r, type(m).__name__, len(want), '个权重', {v[1] for v in have.values()}, '缺', miss[:3], '多', more[:3], '形状不同', shape[:3])
print('transformers', transformers.__version__, '不对的', bad)
