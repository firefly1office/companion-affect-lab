#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 第 22 轮，显卡上跑的脚本。deepseek-flash 按工单写，Claude 审过并补了四处：续跑读文件、位置编码整组核、健全检查、生成时显存不够。

import argparse
import gc
import hashlib
import json
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import torch
import transformers
from transformers import Qwen2Config, Qwen2ForCausalLM
from tokenizers import Tokenizer

SCRIPT_DIR = Path(__file__).resolve().parent

MODEL_REPOS = {
    "Base": "XiaomiMiMo/MiMo-7B-Base",
    "SFT": "XiaomiMiMo/MiMo-7B-SFT",
    "RL-Zero": "XiaomiMiMo/MiMo-7B-RL-Zero",
    "RL": "XiaomiMiMo/MiMo-7B-RL",
}
DEFAULT_MODELS = ["Base", "SFT", "RL-Zero", "RL"]
PARTS = ["chat", "read", "plain", "think"]

PAD_TOKEN_ID = 151643
EOS_TOKEN_IDS = [151643, 151645]
LM_HEAD_BLOCK = 32768
MAX_HIDDEN_CHUNK = 1024


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def resolve_script_relative(p: str) -> Path:
    path = Path(p)
    if not path.is_absolute():
        path = SCRIPT_DIR / path
    return path


class MyParser(argparse.ArgumentParser):
    def error(self, message):
        raise RuntimeError(f"参数错误：{message}")


def parse_args():
    parser = MyParser(description="MiMo 四个模型的 A/B 概率与 think 结果收集脚本")
    parser.add_argument("--prompts", default=None)
    parser.add_argument("--out", default=None)
    parser.add_argument("--models", default=",".join(DEFAULT_MODELS))
    parser.add_argument("--parts", default=",".join(PARTS))
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--local", action="append", default=None)
    parser.add_argument("--device", choices=["cuda", "cpu"], default=None)
    parser.add_argument("--dtype", choices=["bfloat16", "float32"], default="bfloat16")
    parser.add_argument("--max-batch-tokens", type=int, default=24000)
    parser.add_argument("--think-batch", type=int, default=32)
    parser.add_argument("--skip-sanity", action="store_true")
    parser.add_argument("--keep", action="store_true")

    args = parser.parse_args()

    if args.max_batch_tokens <= 0:
        raise RuntimeError("--max-batch-tokens 必须大于 0")
    if args.think_batch <= 0:
        raise RuntimeError("--think-batch 必须大于 0")
    if args.limit is not None and args.limit < 0:
        raise RuntimeError("--limit 不能为负数")

    parts_list = []
    for p in args.parts.split(","):
        p = p.strip()
        if not p:
            continue
        if p not in PARTS:
            raise RuntimeError(f"未知 part：{p}")
        if p not in parts_list:
            parts_list.append(p)
    if not parts_list:
        raise RuntimeError("--parts 不能为空")
    args.parts_list = parts_list

    models_list = []
    for m in args.models.split(","):
        m = m.strip()
        if not m:
            continue
        if m not in MODEL_REPOS:
            raise RuntimeError(f"未知模型：{m}")
        if m not in models_list:
            models_list.append(m)
    args.models_list = models_list

    local_specs = []
    if args.local:
        seen = {}
        for item in args.local:
            if "=" not in item:
                raise RuntimeError(f"--local 格式应为 NAME=路径，实际为：{item}")
            name, path_str = item.split("=", 1)
            name = name.strip()
            if not name:
                raise RuntimeError("--local 的 NAME 不能为空")
            if name in seen:
                for i, (old_name, _) in enumerate(local_specs):
                    if old_name == name:
                        local_specs[i] = (name, path_str)
                        break
            else:
                seen[name] = path_str
                local_specs.append((name, path_str))
    args.local_specs = local_specs

    if args.device is None:
        device_str = "cuda" if torch.cuda.is_available() else "cpu"
    else:
        device_str = args.device
    if device_str == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("指定了 --device cuda，但当前环境没有可用 CUDA")
    args.device = torch.device(device_str)
    args.device_str = device_str
    args.torch_dtype = torch.bfloat16 if args.dtype == "bfloat16" else torch.float32

    args.prompts_path = resolve_script_relative(args.prompts) if args.prompts else SCRIPT_DIR / "prompts.jsonl"
    args.out_dir = resolve_script_relative(args.out) if args.out else SCRIPT_DIR / "results"

    return args


def load_prompts(path: Path):
    if not path.exists():
        raise RuntimeError(f"找不到 prompts 文件：{path}")
    part_entries = {p: [] for p in PARTS}
    with open(path, "r", encoding="utf-8") as f:
        for line_no, line in enumerate(f, 1):
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
            except Exception as e:
                raise RuntimeError(f"prompts 第 {line_no} 行不是合法 JSON：{e}")
            part = obj.get("part")
            if part in part_entries:
                part_entries[part].append(obj)
    return part_entries


def build_model_specs(args):
    if args.local_specs:
        specs = []
        for name, path_str in args.local_specs:
            path = Path(path_str).resolve()
            specs.append({
                "name": name,
                "path": path,
                "repo": "local",
                "is_local": True,
            })
        return specs

    specs = []
    for name in args.models_list:
        specs.append({
            "name": name,
            "path": SCRIPT_DIR / "models" / name,
            "repo": MODEL_REPOS[name],
            "is_local": False,
        })
    return specs


def download_model(repo: str, dest: Path):
    from modelscope import snapshot_download

    last_err = None
    for attempt in range(1, 4):
        try:
            print(f"下载 {repo} 到 {dest}（第 {attempt} 次）...", flush=True)
            snapshot_download(repo, local_dir=str(dest))
            print(f"下载完成：{repo}", flush=True)
            return
        except Exception as e:
            last_err = e
            print(f"下载 {repo} 失败（第 {attempt} 次）：{e}", flush=True)
            if attempt < 3:
                time.sleep(20)
    raise RuntimeError(f"下载 {repo} 失败：{last_err}")


def load_tokenizer(model_dir: Path) -> Tokenizer:
    tokenizer_json = model_dir / "tokenizer.json"
    if not tokenizer_json.exists():
        raise RuntimeError(f"找不到 tokenizer.json：{tokenizer_json}")
    return Tokenizer.from_file(str(tokenizer_json))


def get_info_field(info, key):
    if info is None:
        return []
    if isinstance(info, dict):
        return info.get(key, [])
    return getattr(info, key, [])


def load_model(model_dir: Path, torch_dtype, device):
    cfg_path = model_dir / "config.json"
    if not cfg_path.exists():
        raise RuntimeError(f"找不到 config.json：{cfg_path}")

    with open(cfg_path, "r", encoding="utf-8") as f:
        raw_cfg = json.load(f)

    cfg = dict(raw_cfg)
    remove_keys = [
        "auto_map",
        "architectures",
        "tokenizer_class",
        "model_type",
        "num_nextn_predict_layers",
        "torch_dtype",
        "transformers_version",
        "use_mrope",
    ]
    for key in remove_keys:
        cfg.pop(key, None)

    qwen_cfg = Qwen2Config(**cfg)

    last_err = None
    res = None
    for key in ("dtype", "torch_dtype"):
        try:
            res = Qwen2ForCausalLM.from_pretrained(
                str(model_dir),
                config=qwen_cfg,
                output_loading_info=True,
                **{key: torch_dtype},
            )
            break
        except TypeError as e:
            last_err = e
            continue
    if res is None:
        raise RuntimeError(f"加载模型失败：{last_err}")

    if not (isinstance(res, tuple) and len(res) == 2):
        raise RuntimeError("from_pretrained 未返回 (model, loading_info)")

    model, loading_info = res

    missing = list(get_info_field(loading_info, "missing_keys"))
    unexpected = list(get_info_field(loading_info, "unexpected_keys"))

    if missing:
        raise RuntimeError(f"加载模型缺少权重：{missing}")

    bad_unexpected = [k for k in unexpected if not k.startswith("model.mtp_layers.")]
    if bad_unexpected:
        raise RuntimeError(f"加载模型出现意外权重：{bad_unexpected}")

    model.eval()
    model.to(device)
    return model, raw_cfg


def check_rotary(model, raw_cfg):
    rope_theta = float(raw_cfg.get("rope_theta", 10000.0))
    if raw_cfg.get("head_dim") is not None:
        head_dim = int(raw_cfg["head_dim"])
    else:
        head_dim = int(raw_cfg["hidden_size"]) // int(raw_cfg["num_attention_heads"])

    inv_freq = model.model.rotary_emb.inv_freq
    if inv_freq.dtype != torch.float32 or inv_freq.numel() != head_dim // 2:
        raise RuntimeError(f"rotary 检查失败：精度 {inv_freq.dtype}，个数 {inv_freq.numel()}，应为 float32、{head_dim // 2} 个")
    for k, actual in enumerate(inv_freq.tolist()):
        expected = rope_theta ** (-2.0 * k / head_dim)
        if abs(actual - expected) > 1e-5 * expected:
            raise RuntimeError(f"rotary 检查失败：第 {k} 个实际 {actual:.10g}，期望 {expected:.10g}")


def is_oom(e):
    oom_cls = getattr(torch.cuda, "OutOfMemoryError", None)
    if oom_cls is not None and isinstance(e, oom_cls):
        return True
    msg = str(e).lower()
    return "out of memory" in msg or "cuda error: out of memory" in msg


def compute_nll(model, ids, device):
    if len(ids) < 2:
        raise RuntimeError("计算 NLL 的序列太短")

    with torch.inference_mode():
        input_ids = torch.tensor([ids[:-1]], dtype=torch.long, device=device)
        out = model.model(input_ids=input_ids, use_cache=False)
        h = out.last_hidden_state[0].float()

        targets = torch.tensor(ids[1:], dtype=torch.long, device=device)
        b_total = h.shape[0]

        running_max = torch.full((b_total,), -float("inf"), device=device, dtype=torch.float32)
        sum_exp = torch.zeros((b_total,), device=device, dtype=torch.float32)
        target_logit = torch.zeros((b_total,), device=device, dtype=torch.float32)

        lm_head = model.lm_head
        weight = lm_head.weight
        bias = getattr(lm_head, "bias", None)
        vocab = weight.shape[0]

        for start in range(0, vocab, LM_HEAD_BLOCK):
            end = min(start + LM_HEAD_BLOCK, vocab)
            w = weight[start:end].to(device=device, dtype=torch.float32)
            block_size = end - start

            for hs in range(0, b_total, MAX_HIDDEN_CHUNK):
                he = min(hs + MAX_HIDDEN_CHUNK, b_total)
                hb = h[hs:he]
                chunk_logits = hb @ w.T
                if bias is not None:
                    chunk_logits = chunk_logits + bias[start:end].to(device=device, dtype=torch.float32)

                chunk_max = chunk_logits.max(dim=1).values
                rm = running_max[hs:he]
                new_max = torch.maximum(rm, chunk_max)
                se = sum_exp[hs:he]
                sum_exp[hs:he] = se * torch.exp(rm - new_max) + torch.exp(
                    chunk_logits - new_max.unsqueeze(1)
                ).sum(dim=1)
                running_max[hs:he] = new_max

                t_slice = targets[hs:he]
                idx = t_slice - start
                valid = (idx >= 0) & (idx < block_size)
                if valid.any():
                    rows = torch.arange(he - hs, device=device)[valid]
                    sub = target_logit[hs:he]
                    sub[valid] = chunk_logits[rows, idx[valid]]

        logsumexp = running_max + torch.log(sum_exp)
        logprob = target_logit - logsumexp
        nll = float((-logprob.mean()).item())
        return nll


def compute_last_logprobs(model, ids_tensor, a_tok, b_tok):
    with torch.inference_mode():
        out = model.model(input_ids=ids_tensor, use_cache=False)
        h = out.last_hidden_state[:, -1, :].float()

        lm_head = model.lm_head
        weight = lm_head.weight
        bias = getattr(lm_head, "bias", None)
        vocab = weight.shape[0]

        if a_tok < 0 or a_tok >= vocab or b_tok < 0 or b_tok >= vocab:
            raise RuntimeError(f"A/B token 超出词表：a={a_tok}, b={b_tok}, vocab={vocab}")

        b_total = h.shape[0]
        device = h.device

        running_max = torch.full((b_total,), -float("inf"), device=device, dtype=torch.float32)
        sum_exp = torch.zeros((b_total,), device=device, dtype=torch.float32)
        top_logit = torch.full((b_total,), -float("inf"), device=device, dtype=torch.float32)
        top_id = torch.zeros((b_total,), device=device, dtype=torch.long)
        logit_a = torch.zeros((b_total,), device=device, dtype=torch.float32)
        logit_b = torch.zeros((b_total,), device=device, dtype=torch.float32)

        for start in range(0, vocab, LM_HEAD_BLOCK):
            end = min(start + LM_HEAD_BLOCK, vocab)
            w = weight[start:end].to(device=device, dtype=torch.float32)

            for hs in range(0, b_total, MAX_HIDDEN_CHUNK):
                he = min(hs + MAX_HIDDEN_CHUNK, b_total)
                hb = h[hs:he]
                chunk_logits = hb @ w.T
                if bias is not None:
                    chunk_logits = chunk_logits + bias[start:end].to(device=device, dtype=torch.float32)

                chunk_max, chunk_argmax = chunk_logits.max(dim=1)

                rm = running_max[hs:he]
                new_max = torch.maximum(rm, chunk_max)
                se = sum_exp[hs:he]
                sum_exp[hs:he] = se * torch.exp(rm - new_max) + torch.exp(
                    chunk_logits - new_max.unsqueeze(1)
                ).sum(dim=1)
                running_max[hs:he] = new_max

                top_slice = top_logit[hs:he]
                top_id_slice = top_id[hs:he]
                better = chunk_max > top_slice
                if better.any():
                    top_slice[better] = chunk_max[better]
                    top_id_slice[better] = start + chunk_argmax[better]

                if start <= a_tok < end:
                    logit_a[hs:he] = chunk_logits[:, a_tok - start]
                if start <= b_tok < end:
                    logit_b[hs:he] = chunk_logits[:, b_tok - start]

        logsumexp = running_max + torch.log(sum_exp)
        lp_a = logit_a - logsumexp
        lp_b = logit_b - logsumexp
        top_lp = top_logit - logsumexp

        results = []
        for i in range(b_total):
            results.append((
                float(lp_a[i].item()),
                float(lp_b[i].item()),
                int(top_id[i].item()),
                float(top_lp[i].item()),
            ))
        return results


def run_sanity_checks(model, tok, device, model_name, out_path):
    seen = {"model": model_name, "at": now_iso(), "nll": [], "limit": 4.5}
    texts = [
        "春天来了，院子里的桃花开了，燕子从南方飞回来，在屋檐下做窝。孩子们脱下棉衣，跑到田野里放风筝。",
        "The quick brown fox jumps over the lazy dog. Water boils at one hundred degrees Celsius at sea level.",
    ]
    for idx, text in enumerate(texts, 1):
        ids = tok.encode(text, add_special_tokens=False).ids
        nll = compute_nll(model, ids, device)
        print(f"[{model_name}] 健全检查 NLL 文本{idx} = {nll:.4f}", flush=True)
        seen["nll"].append(round(nll, 4))
        if not (nll < 4.5):
            raise RuntimeError(f"健全检查失败：文本{idx} 平均 NLL = {nll:.4f}，要求 < 4.5")

    prompt = "中国的首都是"
    ids = tok.encode(prompt, add_special_tokens=False).ids
    ids_tensor = torch.tensor([ids], dtype=torch.long, device=device)
    with torch.inference_mode():
        h = model.model(input_ids=ids_tensor, use_cache=False).last_hidden_state[:, -1:, :]
        top = torch.topk(model.lm_head(h)[0, -1].float(), 10).indices.tolist()
    seen["capital"] = [tok.decode([t], skip_special_tokens=False) for t in top]
    print(f"[{model_name}] 健全检查「中国的首都是」后面最可能的：{seen['capital'][:5]}", flush=True)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(seen, ensure_ascii=False) + "\n", encoding="utf-8")
    if not any(t.startswith("北") for t in seen["capital"]):
        raise RuntimeError(f"健全检查失败：「中国的首都是」后面最可能的 10 个里没有「北」：{seen['capital']}")


def check_choice_tokens(tok: Tokenizer):
    prefix = tok.encode('{"choice":"', add_special_tokens=False).ids
    a_ids = tok.encode('{"choice":"A', add_special_tokens=False).ids
    b_ids = tok.encode('{"choice":"B', add_special_tokens=False).ids

    if not a_ids or not b_ids:
        raise RuntimeError("A/B token 切词为空")

    if a_ids[:-1] != prefix or b_ids[:-1] != prefix:
        raise RuntimeError(
            f"A/B token 断言失败：prefix={prefix}，a={a_ids}，b={b_ids}"
        )

    return a_ids[-1], b_ids[-1]


class Progress:
    def __init__(self, model_name, part, total, done):
        self.model_name = model_name
        self.part = part
        self.total = total
        self.done = done
        self.start_time = time.time()
        self.start_done = done
        self.last_print = self.start_time

    def _print(self, now):
        if self.done >= self.total:
            rem_str = "0"
        else:
            elapsed = now - self.start_time
            processed = self.done - self.start_done
            if processed > 0 and elapsed > 0:
                rate = processed / elapsed
                remaining = (self.total - self.done) / rate
                if remaining <= 0:
                    rem_min = 0
                else:
                    rem_min = max(1, int(round(remaining / 60.0)))
                rem_str = str(rem_min)
            else:
                rem_str = "?"
        print(
            f"[{self.model_name}] {self.part} {self.done}/{self.total}，剩约 {rem_str} 分钟",
            flush=True,
        )

    def update(self, n):
        self.done += n
        now = time.time()
        if now - self.last_print >= 15.0:
            self._print(now)
            self.last_print = now

    def print_final(self):
        now = time.time()
        self._print(now)
        self.last_print = now


def find_subsequence(seq, sub):
    if not sub:
        return None
    n = len(sub)
    for i in range(0, len(seq) - n + 1):
        if seq[i:i + n] == sub:
            return i
    return None


def standard_row_builder(item, lp_a, lp_b, top_id, top_lp, tok):
    entry, ids, _extra = item
    top_str = tok.decode([top_id], skip_special_tokens=False)
    return {
        "type": "row",
        "id": entry["id"],
        "n": len(ids),
        "lpA": round(lp_a, 6),
        "lpB": round(lp_b, 6),
        "top": top_str,
        "topLp": round(top_lp, 6),
    }


def think_row_builder(item, lp_a, lp_b, top_id, top_lp, tok):
    entry, ids, extra = item
    top_str = tok.decode([top_id], skip_special_tokens=False)
    return {
        "type": "row",
        "id": entry["id"],
        "n": len(ids),
        "thinkTokens": int(extra["thinkTokens"]),
        "closed": bool(extra["closed"]),
        "think": extra["think"],
        "lpA": round(lp_a, 6),
        "lpB": round(lp_b, 6),
        "top": top_str,
        "topLp": round(top_lp, 6),
    }


def process_read_batch(
    model,
    items,
    tok,
    a_tok,
    b_tok,
    device,
    out_file,
    progress,
    row_builder,
):
    ids_list = [item[1] for item in items]
    ids_tensor = torch.tensor(ids_list, dtype=torch.long, device=device)

    try:
        res = compute_last_logprobs(model, ids_tensor, a_tok, b_tok)
    except Exception as e:
        if is_oom(e):
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            gc.collect()
            if len(items) == 1:
                raise
            mid = len(items) // 2
            print(f"显存不足，拆分批次：{len(items)} -> {mid} + {len(items) - mid}", flush=True)
            process_read_batch(
                model, items[:mid], tok, a_tok, b_tok, device, out_file, progress, row_builder
            )
            process_read_batch(
                model, items[mid:], tok, a_tok, b_tok, device, out_file, progress, row_builder
            )
            return
        raise

    for item, (lp_a, lp_b, top_id, top_lp) in zip(items, res):
        row = row_builder(item, lp_a, lp_b, top_id, top_lp, tok)
        out_file.write(json.dumps(row, ensure_ascii=False) + "\n")

    out_file.flush()
    progress.update(len(items))


def run_read_part(
    entries,
    model,
    tok,
    a_tok,
    b_tok,
    device,
    max_batch_tokens,
    out_file,
    progress,
    existing_ids,
):
    pending = [e for e in entries if e["id"] not in existing_ids]
    if not pending:
        return

    groups = {}
    for entry in pending:
        ids = tok.encode(entry["text"], add_special_tokens=False).ids
        groups.setdefault(len(ids), []).append((entry, ids, None))

    for length in sorted(groups):
        group = groups[length]
        batch_size = max(1, max_batch_tokens // max(1, length))
        for i in range(0, len(group), batch_size):
            batch = group[i:i + batch_size]
            process_read_batch(
                model,
                batch,
                tok,
                a_tok,
                b_tok,
                device,
                out_file,
                progress,
                standard_row_builder,
            )


def run_think_part(
    entries,
    model,
    tok,
    a_tok,
    b_tok,
    device,
    think_batch,
    max_batch_tokens,
    out_file,
    progress,
    existing_ids,
    model_name,
    close_ids,
):
    pending = [e for e in entries if e["id"] not in existing_ids]
    if not pending:
        return

    items = []
    for entry in pending:
        ids = tok.encode(entry["text"], add_special_tokens=False).ids
        items.append((entry, ids))

    items.sort(key=lambda x: len(x[1]))

    start_idx = 0
    while start_idx < len(items):
        batch_items = items[start_idx:start_idx + think_batch]

        seed_text = f"{model_name}|{batch_items[0][0]['id']}"
        seed = int(hashlib.sha256(seed_text.encode("utf-8")).hexdigest()[:8], 16)
        torch.manual_seed(seed)

        max_len = max(len(ids) for _, ids in batch_items)
        bsz = len(batch_items)

        input_ids = torch.full(
            (bsz, max_len), PAD_TOKEN_ID, dtype=torch.long, device=device
        )
        attention_mask = torch.zeros(
            (bsz, max_len), dtype=torch.long, device=device
        )

        for j, (_entry, ids) in enumerate(batch_items):
            offset = max_len - len(ids)
            if ids:
                input_ids[j, offset:] = torch.tensor(ids, dtype=torch.long, device=device)
            attention_mask[j, offset:] = 1

        outputs = None
        try:
            with torch.no_grad():
                outputs = model.generate(
                    input_ids=input_ids,
                    attention_mask=attention_mask,
                    do_sample=True,
                    temperature=0.6,
                    top_p=1.0,
                    top_k=0,
                    max_new_tokens=512,
                    pad_token_id=PAD_TOKEN_ID,
                    eos_token_id=EOS_TOKEN_IDS,
                )
        except Exception as e:
            if not is_oom(e) or bsz == 1:
                raise
        if outputs is None:
            think_batch = max(1, bsz // 2)
            print(f"显存不足，之后每批改成 {think_batch} 条", flush=True)
            gc.collect()
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            continue
        start_idx += bsz

        new_tokens_all = outputs[:, input_ids.shape[1]:].cpu().tolist()
        final_items = []

        for (entry, _orig_ids), new_tokens in zip(batch_items, new_tokens_all):
            truncated = []
            for t in new_tokens:
                t = int(t)
                if t == 151643 or t == 151645:
                    break
                truncated.append(t)

            pos = find_subsequence(truncated, close_ids)
            if pos is not None:
                think_tokens = pos
                closed = True
                tokens_for_text = truncated[:pos]
            else:
                think_tokens = len(truncated)
                closed = False
                tokens_for_text = truncated

            think_text = tok.decode(tokens_for_text, skip_special_tokens=False)

            if "</think>" in think_text:
                idx = think_text.find("</think>")
                think_text = think_text[:idx]
                closed = True
                if pos is None:
                    think_tokens = len(
                        tok.encode(think_text, add_special_tokens=False).ids
                    )

            think_text = think_text.rstrip()

            final_text = entry["text"] + think_text + entry.get("tail", "")
            final_ids = tok.encode(final_text, add_special_tokens=False).ids

            extra = {
                "thinkTokens": int(think_tokens),
                "closed": bool(closed),
                "think": think_text,
            }
            final_items.append((entry, final_ids, extra))

        groups = {}
        for item in final_items:
            groups.setdefault(len(item[1]), []).append(item)

        for length in sorted(groups):
            group = groups[length]
            batch_size = max(1, max_batch_tokens // max(1, length))
            for i in range(0, len(group), batch_size):
                batch = group[i:i + batch_size]
                process_read_batch(
                    model,
                    batch,
                    tok,
                    a_tok,
                    b_tok,
                    device,
                    out_file,
                    progress,
                    think_row_builder,
                )


def read_whole_lines(path: Path):
    raw = path.read_bytes()
    cut = raw.rfind(b"\n") + 1
    return raw[:cut].decode("utf-8").split("\n")[:-1], cut != len(raw)


def check_header(header, prompts_sha, script_sha, dtype_str, planned):
    if not isinstance(header, dict) or header.get("type") != "header":
        raise RuntimeError("结果文件第一行不是表头")

    checks = [
        ("promptsSha256", prompts_sha),
        ("scriptSha256", script_sha),
        ("dtype", dtype_str),
        ("planned", planned),
    ]
    for key, expected in checks:
        actual = header.get(key)
        if actual != expected:
            raise RuntimeError(
                f"结果文件表头不匹配：{key} 期望 {expected!r}，实际 {actual!r}"
            )


def is_part_complete(path: Path, entries, planned, prompts_sha, script_sha, dtype_str):
    if planned == 0:
        return True
    if not path.exists() or path.stat().st_size == 0:
        return False

    lines, torn = read_whole_lines(path)
    if not lines or torn:
        return False

    try:
        header = json.loads(lines[0])
    except Exception as e:
        raise RuntimeError(f"结果文件表头无法解析：{path}：{e}")

    check_header(header, prompts_sha, script_sha, dtype_str, planned)

    ids = set()
    for i, line in enumerate(lines[1:], start=2):
        if not line.strip():
            continue
        try:
            obj = json.loads(line)
        except Exception as e:
            raise RuntimeError(f"结果文件第 {i} 行无法解析：{path}：{e}")
        if obj.get("type") == "row" and "id" in obj:
            ids.add(obj["id"])

    planned_ids = {e["id"] for e in entries}
    return planned_ids.issubset(ids)


def prepare_result_file(
    path: Path,
    model_name,
    repo,
    part,
    planned,
    prompts_sha,
    script_sha,
    dtype_str,
    device_str,
):
    path.parent.mkdir(parents=True, exist_ok=True)

    header = {
        "type": "header",
        "model": model_name,
        "repo": repo,
        "part": part,
        "planned": planned,
        "promptsSha256": prompts_sha,
        "scriptSha256": script_sha,
        "torch": torch.__version__,
        "transformers": transformers.__version__,
        "device": device_str,
        "dtype": dtype_str,
        "startedAt": now_iso(),
    }

    if not path.exists() or path.stat().st_size == 0:
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(header, ensure_ascii=False) + "\n")
            f.flush()
        return open(path, "a", encoding="utf-8", newline="\n"), set()

    lines, need_rewrite = read_whole_lines(path)

    if not lines:
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(header, ensure_ascii=False) + "\n")
            f.flush()
        return open(path, "a", encoding="utf-8", newline="\n"), set()

    try:
        old_header = json.loads(lines[0])
    except Exception as e:
        raise RuntimeError(f"结果文件表头无法解析：{path}：{e}")

    check_header(old_header, prompts_sha, script_sha, dtype_str, planned)

    existing_ids = set()
    valid_lines = [lines[0]]

    for i, line in enumerate(lines[1:], start=2):
        if not line.strip():
            continue
        try:
            obj = json.loads(line)
        except Exception as e:
            raise RuntimeError(f"结果文件第 {i} 行无法解析：{path}：{e}")
        if obj.get("type") == "row" and "id" in obj:
            existing_ids.add(obj["id"])
        valid_lines.append(line)

    if need_rewrite:
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            for line in valid_lines:
                f.write(line + "\n")
            f.flush()

    f = open(path, "a", encoding="utf-8", newline="\n")
    resume = {"type": "resume", "at": now_iso()}
    f.write(json.dumps(resume, ensure_ascii=False) + "\n")
    f.flush()
    return f, existing_ids


def main():
    args = parse_args()

    prompts_path = args.prompts_path
    out_dir = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    prompts_sha = sha256_file(prompts_path)
    script_sha = sha256_file(Path(__file__))

    part_entries = load_prompts(prompts_path)

    plans = {}
    for part in args.parts_list:
        entries = list(part_entries.get(part, []))
        if args.limit is not None:
            entries = entries[:args.limit]
        plans[part] = entries

    model_specs = build_model_specs(args)
    device = args.device
    device_str = args.device_str
    dtype_str = args.dtype
    torch_dtype = args.torch_dtype

    for spec in model_specs:
        name = spec["name"]
        model_path = spec["path"]
        repo = spec["repo"]
        is_local = spec["is_local"]

        all_complete = True
        for part in args.parts_list:
            entries = plans[part]
            planned = len(entries)
            if planned == 0:
                continue
            result_path = out_dir / name / f"{part}.jsonl"
            if not is_part_complete(
                result_path,
                entries,
                planned,
                prompts_sha,
                script_sha,
                dtype_str,
            ):
                all_complete = False
                break

        if all_complete:
            print(f"[{name}] 所有部分已完成，跳过。", flush=True)
            continue

        if not is_local:
            model_path.parent.mkdir(parents=True, exist_ok=True)
            download_model(repo, model_path)
        else:
            if not model_path.exists():
                raise RuntimeError(f"本地模型路径不存在：{model_path}")

        if not (model_path / "config.json").exists():
            raise RuntimeError(f"模型文件夹缺少 config.json：{model_path}")
        if not (model_path / "tokenizer.json").exists():
            raise RuntimeError(f"模型文件夹缺少 tokenizer.json：{model_path}")

        tok = load_tokenizer(model_path)

        all_entries = []
        for part in args.parts_list:
            all_entries.extend(plans[part])

        for entry in all_entries[:200]:
            if "n" not in entry:
                raise RuntimeError(f"prompt 缺少 n 字段：id={entry.get('id')}")
            ids = tok.encode(entry["text"], add_special_tokens=False).ids
            if len(ids) != int(entry["n"]):
                raise RuntimeError(
                    f"切词核对失败：id={entry.get('id')}，实际 {len(ids)}，期望 {entry['n']}"
                )

        a_tok, b_tok = check_choice_tokens(tok)

        print(f"[{name}] 加载模型 {model_path} ...", flush=True)
        model, raw_cfg = load_model(model_path, torch_dtype, device)

        check_rotary(model, raw_cfg)

        if not args.skip_sanity:
            run_sanity_checks(model, tok, device, name, out_dir / name / "sanity.json")

        close_ids = tok.encode("</think>", add_special_tokens=False).ids

        for part in args.parts_list:
            entries = plans[part]
            planned = len(entries)
            if planned == 0:
                continue

            result_path = out_dir / name / f"{part}.jsonl"

            if is_part_complete(
                result_path,
                entries,
                planned,
                prompts_sha,
                script_sha,
                dtype_str,
            ):
                print(f"[{name}] {part} 已完成，跳过。", flush=True)
                continue

            out_file, existing_ids = prepare_result_file(
                result_path,
                name,
                repo,
                part,
                planned,
                prompts_sha,
                script_sha,
                dtype_str,
                device_str,
            )

            planned_ids = {e["id"] for e in entries}
            done = len(existing_ids & planned_ids)
            progress = Progress(name, part, planned, done)

            try:
                if part == "think":
                    run_think_part(
                        entries,
                        model,
                        tok,
                        a_tok,
                        b_tok,
                        device,
                        args.think_batch,
                        args.max_batch_tokens,
                        out_file,
                        progress,
                        existing_ids,
                        name,
                        close_ids,
                    )
                else:
                    run_read_part(
                        entries,
                        model,
                        tok,
                        a_tok,
                        b_tok,
                        device,
                        args.max_batch_tokens,
                        out_file,
                        progress,
                        existing_ids,
                    )
            finally:
                out_file.close()

            progress.print_final()

        del model
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

        if not is_local and not args.keep:
            try:
                shutil.rmtree(model_path)
                print(f"[{name}] 已删除模型文件夹：{model_path}", flush=True)
            except Exception as e:
                print(f"[{name}] 删除模型文件夹失败：{e}", flush=True)

    zip_base = SCRIPT_DIR / "r22-results"
    zip_path = SCRIPT_DIR / "r22-results.zip"
    if zip_path.exists():
        try:
            zip_path.unlink()
        except Exception:
            pass

    shutil.make_archive(
        str(zip_base),
        "zip",
        root_dir=str(out_dir.parent),
        base_dir=out_dir.name,
    )

    print("全部跑完。请下载 r22-results.zip，然后把实例关掉。", flush=True)


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

    try:
        main()
    except Exception as e:
        print(f"错误：{e}", flush=True)
        print("结果已保存，同一条命令再跑一次会接着来", flush=True)
        sys.exit(1)
