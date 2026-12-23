# 造几个很小的假模型：结构、设置和真的一样（层数、宽度缩小），权重随机，只用来在本机试脚本。
# 用法：python make_tiny.py <输出根目录>
import json, os, shutil, sys
import torch
from safetensors.torch import save_file
from transformers import AutoConfig, AutoModelForCausalLM, Qwen2Config, Qwen2ForCausalLM
OUT, W = sys.argv[1], 'D:/kimi-dispatch/r23-why-20261223/web/'
SRC = {'Q-Base': 'Qwen_Qwen3-8B-Base', 'Q-R1': 'deepseek-ai_DeepSeek-R1-0528-Qwen3-8B', 'Q-Qwen': 'Qwen_Qwen3-8B', 'G-Chat': 'ZhipuAI_glm-4-9b-chat-hf', 'G-Base': 'ZhipuAI_glm-4-9b-hf'}
for name, src in SRC.items():
    d = f'{OUT}/{name}'
    if not os.path.exists(W + src + '/tokenizer.json') or os.path.exists(d + '/model.safetensors'): continue
    os.makedirs(d, exist_ok=True); cfg = json.load(open(W + src + '/config.json', encoding='utf-8'))
    small = dict(hidden_size=128, intermediate_size=192, num_attention_heads=4, num_hidden_layers=2, num_key_value_heads=2, head_dim=128)  # 每个头的宽度和真的一样，位置编码才试得准
    if 'max_window_layers' in cfg: small['max_window_layers'] = 2
    cfg.update(small); json.dump(cfg, open(d + '/config.json', 'w', encoding='utf-8'), indent=2)
    c = AutoConfig.from_pretrained(d); torch.manual_seed(len(name) * 7 + ord(name[-1])); m = AutoModelForCausalLM.from_config(c)
    with torch.no_grad():
        for p in m.parameters(): p.mul_(6 if p.dim() > 1 else 1)  # 拉开一点，免得概率全平
    save_file({k: v.clone().to(torch.bfloat16).contiguous() for k, v in m.state_dict().items()}, d + '/model.safetensors', metadata={'format': 'pt'})
    shutil.copy(W + src + '/tokenizer.json', d + '/tokenizer.json'); print('造好', name, type(m).__name__)
for name in ('M-RL', 'M-Base'):
    d = f'{OUT}/{name}'
    if os.path.exists(d + '/model.safetensors'): continue
    os.makedirs(d, exist_ok=True); s = 'D:/kimi-dispatch/r22-mimo-20261223/out/tiny/'
    for f in ('config.json', 'model.safetensors', 'tokenizer.json'): shutil.copy(s + f, d + '/' + f)
    print('造好', name, '（第 22 轮的假 MiMo）')
