# 核对显卡脚本读出来的概率：用 transformers 自带的完整前向另算一遍，不用它的代码。用法：python check_tiny.py 模型目录 prompts.jsonl 结果目录/模型名 [容差]
import json, os, sys
import torch
from tokenizers import Tokenizer
from transformers import Qwen2Config, Qwen2ForCausalLM
sys.stdout.reconfigure(encoding='utf-8')
mdir, prompts, res, tol = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4]) if len(sys.argv) > 4 else 2e-3
cfg = json.load(open(os.path.join(mdir, 'config.json'), encoding='utf-8')); drop = ('auto_map', 'architectures', 'tokenizer_class', 'model_type', 'num_nextn_predict_layers', 'torch_dtype', 'transformers_version', 'use_mrope')
model = Qwen2ForCausalLM.from_pretrained(mdir, config=Qwen2Config(**{k: v for k, v in cfg.items() if k not in drop}), dtype=torch.float32).eval(); tok = Tokenizer.from_file(os.path.join(mdir, 'tokenizer.json'))
P = {}
for l in open(prompts, encoding='utf-8'):
    x = json.loads(l); P[x['id']] = x
A, B = tok.encode('A', add_special_tokens=False).ids[0], tok.encode('B', add_special_tokens=False).ids[0]; bad = n = 0; worst = 0.0
for part in ('chat', 'read', 'plain', 'think'):
    f = os.path.join(res, part + '.jsonl')
    if not os.path.exists(f): continue
    rows = [r for r in map(json.loads, open(f, encoding='utf-8')) if r['type'] == 'row']; assert len({r['id'] for r in rows}) == len(rows), '编号重复'
    for r in rows:
        x = P[r['id']]; text = x['text'] + (r['think'] + x['tail'] if part == 'think' else ''); ids = tok.encode(text, add_special_tokens=False).ids
        with torch.inference_mode(): lp = torch.log_softmax(model(torch.tensor([ids])).logits[0, -1].double(), -1)
        d = max(abs(float(lp[A]) - r['lpA']), abs(float(lp[B]) - r['lpB']), abs(float(lp.max()) - r['topLp'])); worst = max(worst, d); n += 1; bad += d > tol or r['n'] != len(ids) or tok.decode([int(lp.argmax())]) != r['top']
        if part == 'think': bad += '</think>' in r['think'] or r['think'] != r['think'].rstrip()
    print(part, len(rows), '条')
print(f'核了 {n} 条，最大误差 {worst:.2e}，不对的 {bad} 条'); sys.exit(1 if bad else 0)
