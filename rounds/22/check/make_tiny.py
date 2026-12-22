# 造一个很小的假 MiMo：结构和真的一样（Qwen2 加一层用不到的 mtp），权重随机，只用来试脚本。用法：python make_tiny.py 输出目录 MiMo的tokenizer.json
import json, os, shutil, sys
import torch
from safetensors.torch import save_file
from transformers import Qwen2Config, Qwen2ForCausalLM
out, tok = sys.argv[1], sys.argv[2]; os.makedirs(out, exist_ok=True)
cfg = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mimo-config.json'), encoding='utf-8'))
cfg.update(hidden_size=64, intermediate_size=128, num_attention_heads=4, head_dim=16, num_hidden_layers=2, max_window_layers=2, num_key_value_heads=2)
json.dump(cfg, open(os.path.join(out, 'config.json'), 'w', encoding='utf-8'), indent=2)
drop = ('auto_map', 'architectures', 'tokenizer_class', 'model_type', 'num_nextn_predict_layers', 'torch_dtype', 'transformers_version', 'use_mrope')
torch.manual_seed(7); m = Qwen2ForCausalLM(Qwen2Config(**{k: v for k, v in cfg.items() if k not in drop}))
with torch.no_grad():
    for p in m.parameters(): p.mul_(6 if p.dim() > 1 else 1)  # 拉开一点，免得概率全平
sd = {k: v.clone().to(torch.bfloat16).contiguous() for k, v in m.state_dict().items()}
sd['model.mtp_layers.0.input_layernorm.weight'] = torch.ones(64, dtype=torch.bfloat16); sd['model.mtp_layers.0.input_proj.weight'] = torch.zeros(64, 128, dtype=torch.bfloat16)
save_file(sd, os.path.join(out, 'model.safetensors'), metadata={'format': 'pt'}); shutil.copy(tok, os.path.join(out, 'tokenizer.json')); print('造好', out, sum(v.numel() for v in sd.values()) / 1e6, '百万个数')
