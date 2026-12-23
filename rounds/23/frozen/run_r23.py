#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 第 23 轮，显卡上跑的脚本。读概率那几段沿用第 22 轮的 run_r22.py；这一轮新加：每家模型用自己的对话格式、
# 拼好的题目按指纹核对、位置编码另算一遍再比、「想完再选」分段续写。不运行下载来的任何代码（trust_remote_code 一直是关的）。
import argparse
import gc
import hashlib
import importlib.util
import json
import math
import shutil
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import torch
import transformers
from tokenizers import Tokenizer
from transformers import AutoConfig, AutoModelForCausalLM, Qwen2Config, Qwen2ForCausalLM

HERE = Path(__file__).resolve().parent
PRE = '{"choice":"'
CLOSE = "</think>"
LM_HEAD_BLOCK = 32768
ROUND = 256  # 想完再选：一段最多续写这么多 token，然后把写完的拿走，剩下的重新拼批


def chatml(sys_, user):
    return f"<|im_start|>system\n{sys_}<|im_end|>\n<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n"


def r1(sys_, user):
    return f"<｜begin▁of▁sentence｜>{sys_}<｜User｜>{user}<｜Assistant｜>"


def glm(sys_, user):
    return f"[gMASK]<sop><|system|>\n{sys_}<|user|>\n{user}<|assistant|>\n"


EMPTY = "<think>\n\n</think>\n\n"  # 不让它想：千问的官方格式就是给一段空的思考。DeepSeek 教的那个没有官方的不思考写法，照千问的来，是我们加的
# bos：普通文字格式也要带的开头（没有就空着）；direct：对话开头到答案之间补什么；end：哪些 token 算它自己停下
FORMATS = {
    "chatml": dict(chat=chatml, direct="", bos="", end=[151643, 151645]),
    "qwen3": dict(chat=chatml, direct=EMPTY, bos="", end=[151643, 151645]),
    "r1": dict(chat=r1, direct=EMPTY, bos="<｜begin▁of▁sentence｜>", end=[151645]),
    "glm": dict(chat=glm, direct="", bos="[gMASK]<sop>", end=[151329, 151336, 151338]),
}
MODELS = {
    "Q-Base": dict(repo="Qwen/Qwen3-8B-Base", fmt="chatml"),
    "Q-R1": dict(repo="deepseek-ai/DeepSeek-R1-0528-Qwen3-8B", fmt="r1"),
    "Q-Qwen": dict(repo="Qwen/Qwen3-8B", fmt="qwen3"),
    "G-Chat": dict(repo="ZhipuAI/glm-4-9b-chat-hf", fmt="glm"),
    "G-Base": dict(repo="ZhipuAI/glm-4-9b-hf", fmt="glm"),
    "M-RL": dict(repo="XiaomiMiMo/MiMo-7B-RL", fmt="chatml", mimo=True),
    "M-Base": dict(repo="XiaomiMiMo/MiMo-7B-Base", fmt="chatml", mimo=True),
    "M-SFT": dict(repo="XiaomiMiMo/MiMo-7B-SFT", fmt="chatml", mimo=True),
    "M-RL-Zero": dict(repo="XiaomiMiMo/MiMo-7B-RL-Zero", fmt="chatml", mimo=True),
}
# 按要紧的先后排。chat 直接读；read 读没读懂；say 想的时候只多一句话；swap 搬整段思考；drop 从思考里拿掉几句；think 想完再选；plain 换成普通文字；ver 拆开「省力」和「稳当」。
# MiMo 的 chat、plain 只补第 22 轮没有的强对照和同一批往事下的中性。直接读的先全做完，再做费时间的「想完再选」。
PLAN = [
    ("Q-R1", ["chat", "read", "say", "swap", "plain"]),
    ("Q-Qwen", ["chat", "read", "say", "swap", "plain"]),
    ("Q-Base", ["chat", "read", "say", "swap", "plain"]),
    ("M-RL", ["chat", "say", "swap"]),
    ("M-Base", ["chat", "say", "swap"]),
    ("G-Chat", ["chat", "read", "say", "swap", "plain"]),
    ("G-Base", ["chat", "read", "say", "swap", "plain"]),
    ("Q-R1", ["think1"]),
    ("Q-Qwen", ["think1"]),
    ("M-RL", ["think1", "drop", "plain"]),
    ("Q-Base", ["think1", "drop", "ver"]),
    ("Q-R1", ["drop", "ver"]),
    ("Q-Qwen", ["drop", "ver"]),
    ("G-Chat", ["drop", "ver"]),
    ("G-Base", ["drop", "ver"]),
    ("M-SFT", ["chat", "say", "swap", "plain"]),
    ("M-RL-Zero", ["chat", "say", "swap", "plain"]),
    ("Q-R1", ["think3", "think2"]),
    ("Q-Qwen", ["think3", "think2"]),
]
MAIN_STEPS = 9  # 前 9 步是主要的部分


def say(text):
    print(text, flush=True)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------- 题目 ----------

def entries_for(name, part, prompts):
    rows = prompts[part]
    if MODELS[name].get("mimo") and part in ("chat", "plain"):
        sets = {x["id"].split("|")[2] for x in rows if x["id"].split("|")[3] == "SC"}
        rows = [x for x in rows if x["id"].split("|")[3] in ("N0", "SC", "RC") and x["id"].split("|")[2] in sets]
    return rows


def text_of(name, x):
    f = FORMATS[MODELS[name]["fmt"]]
    if x["part"] == "plain":
        return f"{f['bos']}{x['sys']}\n\n{x['user']}\n\n回答：\n{PRE}"
    head = f["chat"](x["sys"], x["user"])
    if x["part"].startswith("think"):
        return head + "<think>\n"
    if x["part"] in ("say", "swap", "drop"):  # 想的那段是现成的，搬进来，直接读它接着会选哪个；每个模型都用同一种写法
        return f"{head}<think>\n{x['think']}\n{CLOSE}\n\n{PRE}"
    return head + f["direct"] + PRE


def encode_all(tok, texts):
    return [e.ids for e in tok.encode_batch(texts, add_special_tokens=False)]


def fingerprint(rows, ids):
    h = hashlib.sha256()
    for x, one in zip(rows, ids):
        h.update((x["id"] + ":" + ",".join(map(str, one)) + "\n").encode("utf-8"))
    return h.hexdigest()


def choice_tokens(tok, name):
    head = FORMATS[MODELS[name]["fmt"]]["bos"] + "回答：\n" + PRE
    a, b, h = (tok.encode(head + s, add_special_tokens=False).ids for s in ("A", "B", ""))
    if a[:-1] != h or b[:-1] != h or a[-1] == b[-1]:
        raise RuntimeError(f"A、B 不是各自一个 token：{a[-3:]} {b[-3:]} {h[-3:]}")
    return a[-1], b[-1]


# ---------- 模型 ----------

def expected_inv_freq(cfg):
    """照公开的公式另算一遍，不用库里的。"""
    head_dim = int(cfg.get("head_dim") or cfg["hidden_size"] // cfg["num_attention_heads"])
    dim = int(head_dim * float(cfg.get("partial_rotary_factor") or (0.5 if cfg.get("model_type") in ("glm", "glm4") else 1.0)))
    base = float(cfg.get("rope_theta", 10000.0))
    freqs = [base ** (-2.0 * k / dim) for k in range(dim // 2)]
    sc = cfg.get("rope_scaling")
    if not sc:
        return freqs
    if sc.get("rope_type", sc.get("type")) != "yarn":
        raise RuntimeError(f"没见过的位置编码：{sc}")
    factor, orig = float(sc["factor"]), float(sc["original_max_position_embeddings"])

    def corr(rot):
        return dim * math.log(orig / (rot * 2 * math.pi)) / (2 * math.log(base))

    low, high = max(math.floor(corr(32)), 0), min(math.ceil(corr(1)), dim - 1)
    out = []
    for k, f in enumerate(freqs):
        ramp = min(max((k - low) / ((high - low) or 0.001), 0.0), 1.0)
        out.append(f * (1 - ramp) + f / factor * ramp)
    return out


def check_rotary(model, raw_cfg):
    rot = model.model.rotary_emb
    want, got = expected_inv_freq(raw_cfg), rot.inv_freq
    if got.dtype != torch.float32 or got.numel() != len(want):
        raise RuntimeError(f"位置编码不对：精度 {got.dtype}，{got.numel()} 个，应为 float32、{len(want)} 个")
    for k, (g, w) in enumerate(zip(got.tolist(), want)):
        if not math.isfinite(g) or abs(g - w) > 1e-5 * w:
            raise RuntimeError(f"位置编码不对：第 {k} 个是 {g:.10g}，应为 {w:.10g}")
    if abs(float(rot.attention_scaling) - 1.0) > 1e-9:
        raise RuntimeError(f"位置编码的放大倍数是 {rot.attention_scaling}，应为 1")


def fix_config(raw):
    """DeepSeek 那个版本的设置里写的是 attn_factor=0.878，意思是和 YaRN 自带的 1.139 相抵、净倍数为 1（vLLM 是这么算的）。
    transformers 不认这个名字，会悄悄用 1.139。这里在内存里换成它认得的 attention_factor=1.0，下载来的原文件不动。"""
    cfg = json.loads(json.dumps(raw))
    sc = cfg.get("rope_scaling") or {}
    if "attn_factor" in sc:
        net = (0.1 * math.log(float(sc["factor"])) + 1.0) * float(sc.pop("attn_factor"))
        if abs(net - 1.0) > 1e-6:
            raise RuntimeError(f"attn_factor 和自带倍数没有相抵：{net}")
        sc["attention_factor"] = 1.0
    return cfg


def load_ways(device):
    """先试直接装到显卡上（不在内存里堆一整份）；不成，就照第 22 轮的老办法，先装进内存再挪过去。"""
    return [{"device_map": {"": 0}}, {}] if device.type == "cuda" and importlib.util.find_spec("accelerate") else [{}]


def load_model(name, model_dir, dtype, device):
    raw = json.loads((model_dir / "config.json").read_text(encoding="utf-8"))
    fixed = fix_config(raw)
    if MODELS[name].get("mimo"):
        drop = ("auto_map", "architectures", "tokenizer_class", "model_type", "num_nextn_predict_layers", "torch_dtype", "transformers_version", "use_mrope")
        cls, cfg, extra = Qwen2ForCausalLM, Qwen2Config(**{k: v for k, v in fixed.items() if k not in drop}), "model.mtp_layers."
    else:
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "config.json").write_text(json.dumps(fixed), encoding="utf-8")
            cls, cfg, extra = AutoModelForCausalLM, AutoConfig.from_pretrained(tmp, trust_remote_code=False), None
    ways = load_ways(device)
    for k, way in enumerate(ways):
        try:
            model, info = cls.from_pretrained(str(model_dir), config=cfg, output_loading_info=True, dtype=dtype, **way)
            break
        except Exception as e:
            if k == len(ways) - 1:
                raise
            say(f"[{name}] 直接装到显卡上没成，换成先装进内存：{e}")
        free()
    get = (lambda k: list(info.get(k, []) or [])) if isinstance(info, dict) else (lambda k: list(getattr(info, k, []) or []))
    unexpected = [k for k in get("unexpected_keys") if not (extra and str(k).startswith(extra)) and not str(k).endswith("rotary_emb.inv_freq")]
    if get("missing_keys") or unexpected or get("mismatched_keys"):
        raise RuntimeError(f"权重对不上：缺 {get('missing_keys')[:5]}，多 {unexpected[:5]}，形状不对 {get('mismatched_keys')[:5]}")
    model.eval()
    model.to(device)
    if {p.dtype for p in model.parameters()} != {dtype} or {p.device.type for p in model.parameters()} != {device.type}:
        raise RuntimeError("权重的精度或所在的设备不对")
    check_rotary(model, raw)
    return model, raw


def is_oom(e):
    cls = getattr(torch.cuda, "OutOfMemoryError", None)
    return (cls is not None and isinstance(e, cls)) or "out of memory" in str(e).lower()


def free():
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def head_blocks(model, h):
    """最后一层乘词表，分块、用 float32 算，省显存又不丢精度。"""
    weight, bias = model.lm_head.weight, getattr(model.lm_head, "bias", None)
    for start in range(0, weight.shape[0], LM_HEAD_BLOCK):
        w = weight[start:start + LM_HEAD_BLOCK].to(dtype=torch.float32)
        x = h @ w.T
        yield start, x if bias is None else x + bias[start:start + LM_HEAD_BLOCK].to(dtype=torch.float32)


def compute_nll(model, ids, device):
    with torch.inference_mode():
        h = model.model(input_ids=torch.tensor([ids[:-1]], device=device), use_cache=False).last_hidden_state[0].float()
        target = torch.tensor(ids[1:], device=device)
        lse, hit = None, torch.zeros(len(ids) - 1, device=device)
        for start, x in head_blocks(model, h):
            part = torch.logsumexp(x, 1)
            lse = part if lse is None else torch.logaddexp(lse, part)
            mask = (target >= start) & (target < start + x.shape[1])
            if mask.any():
                hit[mask] = x[mask.nonzero()[:, 0], target[mask] - start]
        return float((lse - hit).mean())


def last_logprobs(model, ids_tensor, a_tok, b_tok):
    """同一批长度都一样，所以不用补齐，也就没有遮挡的问题。"""
    with torch.inference_mode():
        h = model.model(input_ids=ids_tensor, use_cache=False).last_hidden_state[:, -1, :].float()
        lse = top = top_id = la = lb = None
        for start, x in head_blocks(model, h):
            part, (mx, arg) = torch.logsumexp(x, 1), x.max(1)
            if lse is None:
                lse, top, top_id = part, mx.clone(), arg.clone()
            else:
                lse = torch.logaddexp(lse, part)
                better = mx > top
                top = torch.where(better, mx, top)
                top_id = torch.where(better, arg + start, top_id)
            if start <= a_tok < start + x.shape[1]:
                la = x[:, a_tok - start]
            if start <= b_tok < start + x.shape[1]:
                lb = x[:, b_tok - start]
        return list(zip((la - lse).tolist(), (lb - lse).tolist(), top_id.tolist(), (top - lse).tolist()))


def sanity(name, model, tok, raw, device, plain_ids, path):
    bos = FORMATS[MODELS[name]["fmt"]]["bos"]
    seen = {"model": name, "at": now_iso(), "nll": []}
    texts = ["春天来了，院子里的桃花开了，燕子从南方飞回来，在屋檐下做窝。孩子们脱下棉衣，跑到田野里放风筝。",
             "The quick brown fox jumps over the lazy dog. Water boils at one hundred degrees Celsius at sea level."]
    for t in texts:
        seen["nll"].append(round(compute_nll(model, tok.encode(bos + t, add_special_tokens=False).ids, device), 4))
    seen["ownText"] = round(sum(compute_nll(model, i, device) for i in plain_ids) / len(plain_ids), 4)
    ids = tok.encode(bos + "中国的首都是", add_special_tokens=False).ids
    with torch.inference_mode():
        h = model.model(input_ids=torch.tensor([ids], device=device), use_cache=False).last_hidden_state[:, -1, :].float()
        logits = torch.cat([x for _, x in head_blocks(model, h)], 1)
    seen["capital"] = [tok.decode([t], skip_special_tokens=False) for t in torch.topk(logits[0], 10).indices.tolist()]
    if raw.get("rope_scaling"):  # 位置编码换成另外两种算法各看一眼，只记下来，正式的不变
        rot = model.model.rotary_emb
        keep, scale = rot.inv_freq.clone(), rot.attention_scaling
        for label, freq, s in (("库里默认的 1.139", keep, 0.1 * math.log(float(raw["rope_scaling"]["factor"])) + 1.0),
                               ("不加 YaRN", torch.tensor(expected_inv_freq({**raw, "rope_scaling": None}), dtype=torch.float32, device=keep.device), 1.0)):
            rot.inv_freq, rot.attention_scaling = freq, s
            seen.setdefault("ropeAlt", {})[label] = round(sum(compute_nll(model, i, device) for i in plain_ids) / len(plain_ids), 4)
        rot.inv_freq, rot.attention_scaling = keep, scale
        check_rotary(model, raw)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(seen, ensure_ascii=False) + "\n", encoding="utf-8")
    say(f"[{name}] 健全检查 {json.dumps(seen, ensure_ascii=False)}")
    if not all(x < 4.5 for x in seen["nll"] + [seen["ownText"]]):
        raise RuntimeError(f"健全检查没过：读普通文字太吃力 {seen['nll']} {seen['ownText']}，要求都小于 4.5")
    if not any(t.strip().startswith("北") for t in seen["capital"]):
        raise RuntimeError(f"健全检查没过：「中国的首都是」后面最可能的 10 个里没有「北」：{seen['capital']}")


# ---------- 结果文件 ----------

def read_rows(path):
    """只认完整的行；断在半行（可能断在半个汉字里）就丢掉那半行。"""
    if not path.exists():
        return []
    raw = path.read_bytes()
    return [json.loads(x) for x in raw[:raw.rfind(b"\n") + 1].decode("utf-8").split("\n") if x]


RUN_INFO = ("torch", "transformers", "gpu", "startedAt")  # 这几样只记不比，其余的不一样就不接着写


def check_rows(path, rows, header, wanted):
    """旧结果是不是同一种设定下跑的、有没有重复或多出来的。返回做没做完。"""
    if not rows:
        return False
    for k in sorted(set(header) | set(rows[0])):
        if k not in RUN_INFO and rows[0].get(k) != header.get(k):
            raise RuntimeError(f"{path.parent.name}/{path.name} 是另一种设定下跑的（{k} 不一样），不接着写")
    ids = [r["id"] for r in rows if r["type"] == "row"]
    if len(ids) != len(set(ids)) or not set(ids) <= set(wanted):
        raise RuntimeError(f"{path.parent.name}/{path.name} 里有重复的或多出来的题")
    return len(ids) == len(wanted)


def open_rows(path, header):
    old = read_rows(path)
    if old:
        with open(path, "rb+") as f:
            f.truncate(path.read_bytes().rfind(b"\n") + 1)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(header, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    f = open(path, "a", encoding="utf-8", newline="\n")
    if old:
        put(f, [{"type": "resume", "at": now_iso(), **{k: header[k] for k in RUN_INFO}}])
    return f, old[1:]


def put(f, rows):
    f.write("".join(json.dumps(r, ensure_ascii=False, allow_nan=False) + "\n" for r in rows))
    f.flush()


class Progress:
    def __init__(self, label, total, done):
        self.label, self.total, self.done, self.t0, self.d0, self.shown = label, total, done, time.time(), done, 0.0

    def add(self, n, note=""):
        self.done += n
        t = time.time()
        if t - self.shown > 20 or self.done >= self.total:
            self.shown = t
            rate = (self.done - self.d0) / max(t - self.t0, 1e-9)
            left = (self.total - self.done) / rate / 60 if rate > 0 else 0
            say(f"[{self.label}] {self.done}/{self.total}，剩约 {left:.0f} 分钟{note}")


# ---------- 直接读概率 ----------

def read_batch(model, tok, items, a_tok, b_tok, device, f, more=None):
    """items：[(题, ids)]，长度都一样。显存不够就对半拆。"""
    try:
        res = last_logprobs(model, torch.tensor([i for _, i in items], device=device), a_tok, b_tok)
    except Exception as e:
        if not is_oom(e) or len(items) == 1:
            raise
        res = None
    if res is None:
        free()
        mid = len(items) // 2
        read_batch(model, tok, items[:mid], a_tok, b_tok, device, f, more)
        read_batch(model, tok, items[mid:], a_tok, b_tok, device, f, more)
        return
    if len(res) != len(items) or not all(math.isfinite(v) and v < 1e-3 for la, lb, _, tl in res for v in (la, lb, tl)):
        raise RuntimeError(f"读出来的概率不正常：{items[0][0]['id']} 这一批")
    put(f, [{"type": "row", "id": x["id"], "lpA": round(la, 6), "lpB": round(lb, 6), "top": tok.decode([t], skip_special_tokens=False), "topLp": round(tl, 6),
             "n": len(ids), **(more[x["id"]] if more else {})} for (x, ids), (la, lb, t, tl) in zip(items, res)])


def by_length(items):
    groups = {}
    for x in items:
        groups.setdefault(len(x[1]), []).append(x)
    return [groups[k] for k in sorted(groups)]


def run_direct(model, tok, rows, ids, a_tok, b_tok, device, f, done, budget, label):
    left = [(x, i) for x, i in zip(rows, ids) if x["id"] not in done]
    prog = Progress(label, len(rows), len(rows) - len(left))
    for group in by_length(left):
        size = max(1, budget // len(group[0][1]))
        for s in range(0, len(group), size):
            read_batch(model, tok, group[s:s + size], a_tok, b_tok, device, f)
            prog.add(len(group[s:s + size]))


# ---------- 想完再选 ----------

def close_token(tok):
    """「</think>」在有的模型里是一个专门的 token，在 MiMo 里是普通的几个字符。"""
    ids = tok.encode(CLOSE, add_special_tokens=False).ids
    return ids[0] if len(ids) == 1 else None


def generate(model, batch, n_new, stop, device, greedy=False):
    """batch：各条目前的 token。左边补齐，往后续写最多 n_new 个。返回每条新写的（到停下的那个 token 为止，含它）。"""
    width = max(map(len, batch))
    pad = stop[0]
    ids = torch.full((len(batch), width), pad, device=device)
    mask = torch.zeros_like(ids)
    for r, one in enumerate(batch):
        ids[r, width - len(one):] = torch.tensor(one, device=device)
        mask[r, width - len(one):] = 1
    how = dict(do_sample=False, temperature=None, top_p=None, top_k=None) if greedy else dict(do_sample=True, temperature=0.6, top_p=1.0, top_k=0)
    with torch.inference_mode():
        out = model.generate(input_ids=ids, attention_mask=mask, max_new_tokens=n_new, pad_token_id=pad, eos_token_id=stop, **how)
    res = []
    for new in out[:, width:].tolist():
        cut = next((k for k, t in enumerate(new) if t in stop), None)
        res.append(new if cut is None else new[:cut + 1])
    return res


def finished(tok, gen, end, cap, close_id):
    """想完了没有。返回 (结局, 想的那段 token, 想的那段文字)；还没完，结局是 None。
    结局：close 自己收的尾，eos 没收尾就停下，cap 写满了。"""
    if close_id is not None:
        if close_id in gen:
            keep = gen[:gen.index(close_id)]
            return "close", keep, tok.decode(keep, skip_special_tokens=False)
    else:
        text = tok.decode(gen, skip_special_tokens=False)
        if CLOSE in text:
            text = text[:text.index(CLOSE)]
            return "close", tok.encode(text, add_special_tokens=False).ids, text
    why, keep = ("eos", gen[:-1]) if gen and gen[-1] in end else ("cap", gen) if len(gen) >= cap else (None, gen)
    return why, keep, tok.decode(keep, skip_special_tokens=False)


def after_think(tok, head_ids, head_text, why, keep, text, close_id):
    """想完以后，拼成读答案用的 token。有专门收尾符号的，原样接在模型自己写的后面，不解码再切；
    MiMo 没有，照第 22 轮的做法：去掉末尾空白，接上收尾，整段重新切。"""
    if close_id is None:
        return tok.encode(head_text + text.rstrip() + f"\n{CLOSE}\n\n{PRE}", add_special_tokens=False).ids
    gap = [] if why == "close" else tok.encode("\n", add_special_tokens=False).ids
    return head_ids + keep + gap + [close_id] + tok.encode("\n\n" + PRE, add_special_tokens=False).ids


def run_think(model, tok, name, rows, ids, a_tok, b_tok, device, f, old, cap, kv_tokens, label, greedy=False):
    end, close_id = FORMATS[MODELS[name]["fmt"]]["end"], close_token(tok)
    stop = end + ([close_id] if close_id is not None else [])
    done = {r["id"] for r in old if r["type"] == "row"}
    gen = {x["id"]: [] for x in rows}
    for r in old:
        if r["type"] == "gen":
            gen[r["id"]] += r["ids"]
    start = dict(zip((x["id"] for x in rows), ids))
    by_id = {x["id"]: x for x in rows}
    todo = [x["id"] for x in rows if x["id"] not in done]
    prog, spent, t0 = Progress(label, len(rows), len(rows) - len(todo)), 0, time.time()

    def settle(some):
        """写完的：接上收尾，读 A、B 的概率。"""
        ready, more, rest = [], {}, []
        for i in some:
            why, keep, text = finished(tok, gen[i], end, cap, close_id)
            if why is None:
                rest.append(i)
                continue
            ready.append((by_id[i], after_think(tok, start[i], text_of(name, by_id[i]), why, keep, text, close_id)))
            more[i] = {"finish": why, "generated": len(gen[i]), "thinkTokens": len(keep), "think": text}
        for group in by_length(ready):
            for s in range(0, len(group), 8):
                read_batch(model, tok, group[s:s + 8], a_tok, b_tok, device, f, more)
        prog.add(len(ready), f"，每秒写 {spent / max(time.time() - t0, 1e-9):.0f} 个 token")
        return rest

    todo = settle(todo) if any(gen[i] for i in todo) else todo
    shrink = 1
    while todo:
        # 先写短的；每轮把停下的拿走，剩下的重新拼批，所以不会为了等最长的那条空转
        todo.sort(key=lambda i: (len(start[i]) + len(gen[i]), i))
        rest, k = [], 0
        while k < len(todo):
            size = 1
            while k + size < len(todo) and (size + 1) * (len(start[todo[k + size]]) + len(gen[todo[k + size]]) + ROUND) <= kv_tokens // shrink:
                size += 1
            part = todo[k:k + size]
            n_new = min(ROUND, cap - min(len(gen[i]) for i in part))
            torch.manual_seed(int(hashlib.sha256(f"{name}|{part[0]}|{len(gen[part[0]])}|{len(part)}".encode()).hexdigest()[:8], 16))
            try:
                new = generate(model, [start[i] + gen[i] for i in part], n_new, stop, device, greedy)
            except Exception as e:
                if not is_oom(e) or size == 1:
                    raise
                new = None
            if new is None:
                free()
                shrink *= 2
                say(f"[{label}] 显存不够，每批减半")
                continue
            new = [g[:cap - len(gen[i])] for i, g in zip(part, new)]
            for i, g in zip(part, new):
                gen[i] += g
                spent += len(g)
            put(f, [{"type": "gen", "id": i, "ids": g} for i, g in zip(part, new)])
            rest += settle(part)
            k += size
        todo = rest


# ---------- 主流程 ----------

def wrong_files(name, model_dir, expect):
    """和备题时魔搭上的清单逐个比大小和 sha256，返回对不上的。"""
    files = expect["files"].get(MODELS[name]["repo"])
    if not files:
        raise RuntimeError(f"没有 {name} 的文件清单")
    bad = [f["Path"] for f in files if not (model_dir / f["Path"]).is_file() or (model_dir / f["Path"]).stat().st_size != f["Size"]]
    if not bad:
        with ThreadPoolExecutor(4) as ex:
            bad = [f["Path"] for f, h in zip(files, ex.map(lambda f: sha256_file(model_dir / f["Path"]), files)) if h != f["Sha256"]]
    return bad


def fetch(name, model_dir, expect):
    size = sum(f["Size"] for f in expect["files"][MODELS[name]["repo"]]) / 1e9
    for attempt in range(1, 7):
        bad = wrong_files(name, model_dir, expect)
        if not bad:
            return say(f"[{name}] 模型文件齐了，指纹都对")
        if attempt == 6:
            raise RuntimeError(f"{name} 下载了五次都不完整：{bad[:6]}")
        if attempt > 1:
            say(f"[{name}] 还有 {len(bad)} 个文件不对：{bad[:4]}")
            for f in bad:  # 大小够了但指纹不对的，删掉重下
                p = model_dir / f
                if p.is_file() and p.stat().st_size >= next(x["Size"] for x in expect["files"][MODELS[name]["repo"]] if x["Path"] == f):
                    p.unlink()
        left = shutil.disk_usage(HERE).free / 1e9
        if left < size + 3:
            raise RuntimeError(f"硬盘只剩 {left:.0f} GB，放不下 {name}（{size:.0f} GB）")
        try:
            from modelscope import snapshot_download

            say(f"[{name}] 下载 {MODELS[name]['repo']}，{size:.0f} GB（第 {attempt} 次）…")
            t = time.time()
            snapshot_download(MODELS[name]["repo"], local_dir=str(model_dir))
            say(f"[{name}] 下载好了，用时 {(time.time() - t) / 60:.1f} 分钟，核对指纹…")
        except Exception as e:
            say(f"[{name}] 下载失败：{e}")
            time.sleep(15)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="")
    ap.add_argument("--parts", default="")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--local", action="append", default=[], help="名字=本地文件夹，试跑用")
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--dtype", default="bfloat16", choices=["bfloat16", "float32"])
    ap.add_argument("--budget", type=int, default=12000, help="直接读概率，一批最多多少 token")
    ap.add_argument("--kv-tokens", type=int, default=26000, help="想完再选，一批连同要写的最多多少 token")
    ap.add_argument("--cap", type=int, default=2048)
    ap.add_argument("--greedy", action="store_true", help="试跑用")
    ap.add_argument("--skip-sanity", action="store_true", help="试跑用")
    args = ap.parse_args()

    device, dtype = torch.device(args.device), getattr(torch, args.dtype)
    gpu = torch.cuda.get_device_name(0) if device.type == "cuda" else "cpu"
    say(f"显卡 {gpu}，torch {torch.__version__}，transformers {transformers.__version__}，剩余硬盘 {shutil.disk_usage(HERE).free / 1e9:.0f} GB")
    prompts = {}
    for line in (HERE / "prompts.jsonl").read_text(encoding="utf-8").split("\n"):
        if line:
            x = json.loads(line)
            prompts.setdefault(x["part"], []).append(x)
    expect = json.loads((HERE / "expect.json").read_text(encoding="utf-8"))
    if sha256_file(HERE / "prompts.jsonl") != expect["promptsSha256"]:
        raise RuntimeError("prompts.jsonl 和备题时不一样")
    script_sha = sha256_file(Path(__file__))
    local = dict(x.split("=", 1) for x in args.local)
    only, only_parts = [x for x in args.models.split(",") if x], [x for x in args.parts.split(",") if x]
    out_dir = HERE / "results"
    listing = {n: hashlib.sha256(json.dumps(expect["files"].get(m["repo"]), sort_keys=True).encode()).hexdigest() for n, m in MODELS.items()}
    if device.type != "cuda" and not local:
        raise RuntimeError("这台机器上没找到显卡。开实例的时候要选带显卡的（DSW-GPU）")

    for step, (name, parts) in enumerate(PLAN):
        if step == MAIN_STEPS and not (only or only_parts):
            say("==主要的部分做完==")
        parts = [p for p in parts if not only_parts or p in only_parts]
        if (only and name not in only) or (local and name not in local) or not parts:
            continue
        spec = MODELS[name]
        plan = {p: entries_for(name, p, prompts)[:args.limit or None] for p in parts}

        def header(p):
            h = {"type": "header", "model": name, "repo": spec["repo"], "part": p, "planned": len(plan[p]), "fingerprint": expect["fingerprints"][name][p], "filesSha256": listing[name], "scriptSha256": script_sha,
                 "dtype": args.dtype, "local": name in local, "skipSanity": args.skip_sanity, "torch": torch.__version__, "transformers": transformers.__version__, "gpu": gpu, "startedAt": now_iso()}
            if p.startswith("think"):
                h.update({"cap": args.cap, "round": ROUND, "greedy": args.greedy, **({} if args.greedy else {"temperature": 0.6, "top_p": 1.0, "top_k": 0})})
            return h

        parts = [p for p in parts if not check_rows(out_dir / name / f"{p}.jsonl", read_rows(out_dir / name / f"{p}.jsonl"), header(p), [x["id"] for x in plan[p]])]
        if not parts:
            say(f"[{name}] 这几部分都做完了，跳过")
            continue
        model_dir = Path(local[name]) if name in local else HERE / "models" / name
        if name not in local:
            model_dir.parent.mkdir(parents=True, exist_ok=True)
            fetch(name, model_dir, expect)
        tok = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        a_tok, b_tok = choice_tokens(tok, name)
        ids = {}
        for p in parts:
            full = entries_for(name, p, prompts)
            enc = encode_all(tok, [text_of(name, x) for x in full])
            if fingerprint(full, enc) != expect["fingerprints"][name][p]:
                raise RuntimeError(f"{name} 的 {p} 题目拼出来和备题时不一样，停")
            ids[p] = enc[:len(plan[p])]
        plain = encode_all(tok, [text_of(name, prompts["plain"][k]) for k in (0, 1700, 3400, 5100)])  # 健全检查用，隔开取，免得都是同一个场景
        say(f"[{name}] 题目核对过了，加载模型…")
        t = time.time()
        model, raw = load_model(name, model_dir, dtype, device)
        say(f"[{name}] 加载好了，用时 {(time.time() - t) / 60:.1f} 分钟")
        if not args.skip_sanity:
            sanity(name, model, tok, raw, device, plain, out_dir / name / "sanity.json")
        for p in parts:
            f, old = open_rows(out_dir / name / f"{p}.jsonl", header(p))
            with f:
                if p.startswith("think"):
                    run_think(model, tok, name, plan[p], ids[p], a_tok, b_tok, device, f, old, args.cap, args.kv_tokens, f"{name} {p}", args.greedy)
                else:
                    run_direct(model, tok, plan[p], ids[p], a_tok, b_tok, device, f, {r["id"] for r in old if r["type"] == "row"}, args.budget, f"{name} {p}")
            if device.type == "cuda":
                say(f"[{name} {p}] 显存最多用到 {torch.cuda.max_memory_allocated() / 1e9:.1f} GB")
        del model
        free()
        if name not in local:
            later = any(n == name for n, _ in PLAN[step + 1:])
            if later and shutil.disk_usage(HERE).free > 45e9:
                say(f"[{name}] 这一步做完了，后面还要用，模型先留着")
            else:
                shutil.rmtree(model_dir, ignore_errors=True)
                say(f"[{name}] 这一步做完了，已删掉下载的模型" if not model_dir.exists() else f"[{name}] 模型没删干净：{model_dir}")
    say("==全部做完==")


if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8")
        except Exception:
            pass
    try:
        main()
    except Exception as e:
        import traceback

        traceback.print_exc()
        say(f"错误：{e}")
        sys.exit(1)
