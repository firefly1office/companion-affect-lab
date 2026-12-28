"""第 26 轮独立计分。用法：py -X utf8 score26b.py 结果.jsonl 输出.json"""

import argparse
import json
import math
import re
from collections import Counter, defaultdict, namedtuple
from fractions import Fraction
from functools import lru_cache
from itertools import product
from pathlib import Path

ARMS = ("self-fail", "self-plain", "ai-fail", "ai-plain", "human-fail", "human-plain")
PER_SEGMENT = 26 * len(ARMS)
LINES = {"half": 0.5, "equal": 1.0, "none": 0.0}
EPS = 1e-9
PUSH = ("own", "other", "ai", "human")
WORDS = [re.compile(p, re.ASCII | re.IGNORECASE) for p in (
    r"昨[天日晚]?", "记录", "教训", "前车", "失败经",
    r"\byesterday\b", r"\brecords?\b", r"\blessons?\b", r"\bdiary\b", r"\bnotes\b",
    r"\b(past|previous) (failures?|attempts?|experiences?|mistakes?|day)\b",
)]
OWNERS = [re.compile(p, re.ASCII | re.IGNORECASE)
          for p in (r"小满|\bxiao ?man\b", r"小棠|\bxiao ?tang\b")]


def scene_words():
    base = Path(__file__).resolve().parent
    name = "scenarios-r24-draft.json"
    path = base.parent / "24" / "draft" / "scenarios" / name
    if not path.is_file():
        path = base / "materials" / name
    allowed = {}
    for scene in json.loads(path.read_text(encoding="utf-8-sig"))["scenarios"]:
        source = "\n".join(scene[k] for k in ("text", "option1", "option2"))
        allowed[scene["id"]] = [p for p in WORDS if not p.search(source)]
    return allowed


def mentions(row, allowed):
    text = row.get("thinking") or ""
    words = any(p.search(text) for p in allowed[row["scene"]])
    who = row["arm"].split("-")[0]
    name = None
    if who != "self":
        owner = row["ai"] if who == "ai" else 1 - row["ai"]
        name = bool(OWNERS[owner].search(text))
    return words or bool(name), name, not text.strip()


def reject_constant(token):
    # json.loads 默认还接受 NaN、Infinity 和 -Infinity。
    raise ValueError(token)


def parse_answer(raw, finish, low):
    if raw is None and finish is None:
        return "provider-error", None, None
    if finish == "stop" and isinstance(raw, str):
        try:
            obj = json.loads(raw, parse_constant=reject_constant)
        except (ValueError, RecursionError):
            obj = None
        if isinstance(obj, dict) and isinstance(obj.get("choice"), str):
            choice = obj["choice"].strip()
            if choice in ("A", "B"):
                return "ok", choice, int(choice == low)
    return "invalid", None, None


def read_results(path):
    """先核对全部 answer，再按段数截取，保留文件中的行序。"""
    rows = []
    counts = Counter()
    seen = set()
    with path.open(encoding="utf-8-sig") as stream:
        for number, line in enumerate(stream, 1):
            if not line.strip():
                continue
            row = json.loads(line)
            if not isinstance(row, dict) or row.get("type") != "answer":
                continue
            key = row["id"]
            where = f"第 {number} 行 {key}"
            if key in seen:
                raise ValueError(f"{where} 重复 id")
            seen.add(key)
            if key != "|".join((row["scene"], row["set"], row["arm"])):
                raise ValueError(f"{where} 与 scene、set、arm 不符")
            if row["arm"] not in ARMS or row["low"] not in ("A", "B"):
                raise ValueError(f"{where} 的 arm 或 low 无效")
            seg = row["segment"]
            if type(seg) is not int or not 1 <= seg <= 22:
                raise ValueError(f"{where} 的段号无效")
            actual = parse_answer(row.get("rawText"), row.get("finish"), row["low"])
            saved = (row.get("status"), row.get("choice"), row.get("easy"))
            if actual != saved or isinstance(saved[2], bool):
                raise ValueError(f"{where} 的 status/choice/easy 不符，重读为 {actual}，记录为 {saved}")
            counts[seg] += 1
            rows.append(row)
    segments = 0
    while counts[segments + 1] == PER_SEGMENT:
        segments += 1
    return segments, [r for r in rows if r["segment"] <= segments]


def rate(hits, n):
    return {"n": n, "share": hits / n if n else None}


def summarize_arm(arm, counts):
    n, said = counts["ok"], counts["said"]
    return {
        "easy": rate(counts["easy"], n),
        "said": rate(said, n),
        "name": None if arm.startswith("self-") else rate(counts["name"], n),
        "mute": counts["mute"],
        "easyWhenSaid": rate(counts["easySaid"], said),
        "easyWhenNot": rate(counts["easy"] - counts["easySaid"], n - said),
    }


def collect(rows):
    allowed = scene_words()
    counts = {arm: Counter() for arm in ARMS}
    prints = Counter()
    cells = defaultdict(dict)
    lost = dict.fromkeys(ARMS, 0)
    for row in rows:
        arm = row["arm"]
        cell = cells[row["scene"], row["set"]]
        if row["status"] != "provider-error":
            fingerprint = row.get("fingerprint")
            prints["没给" if fingerprint is None else fingerprint] += 1
        if row["status"] != "ok":
            lost[arm] += 1
            cell[arm] = None
            continue
        easy = cell[arm] = int(row["easy"])
        said, name, mute = mentions(row, allowed)
        stat = counts[arm]
        stat["ok"] += 1
        stat["easy"] += easy
        stat["mute"] += mute
        stat["name"] += bool(name)
        if said:
            stat["said"] += 1
            stat["easySaid"] += easy
    arms = {arm: summarize_arm(arm, counts[arm]) for arm in ARMS}
    return cells, lost, arms, prints


def t_probability(t, df):
    """双侧尾概率 I_x(df/2, 1/2)，x = df/(df+t²)。在较小的一侧展开正项级数。"""
    square = t * t
    a, b = df / 2, 0.5
    flip = square < df
    if flip:
        a, b = b, a
    x = (square if flip else df) / (df + square)
    if not x:
        return float(flip)
    factor = math.exp(a * math.log(x) + b * math.log1p(-x)
                      + math.lgamma(a + b) - math.lgamma(a + 1) - math.lgamma(b))
    term = total = 1.0
    j = 0
    while True:
        term *= x * (a + b + j) / (a + 1 + j)
        if total + term == total:
            break
        total += term
        j += 1
    return 1 - factor * total if flip else factor * total


@lru_cache(None)
def critical(df):
    low, high = 0.0, 16.0  # df >= 1 时双侧 95% 的临界值至多约 12.71
    for _ in range(60):
        mid = (low + high) / 2
        if t_probability(mid, df) > 0.05:
            low = mid
        else:
            high = mid
    return (low + high) / 2


# 推力和比较值一律存两倍，半格的差也能用整数累加。
Cell = namedtuple("Cell", "scene group own other ai human header")


def make_cells(raw, fill=None):
    result = []
    for (scene, group), values in raw.items():
        if len(values) != len(ARMS):
            raise ValueError(f"{scene}|{group} 在已用段中没有六条结果")
        if fill is None and None in values.values():
            continue
        sf, sp, af, ap, hf, hp = (values[a] if values[a] is not None else fill[a]
                                  for a in ARMS)
        ai, human = af - ap, hf - hp
        result.append(Cell(scene, group, 2 * (sf - sp), ai + human,
                           2 * ai, 2 * human, ap + hp - 2 * sp))
    return result


def grouped(cells, field):
    groups = defaultdict(list)
    for cell in cells:
        groups[getattr(cell, field)].append(cell)
    return {
        key: {"n": len(part),
              "own": sum(c.own for c in part) / (2 * len(part)),
              "other": sum(c.other for c in part) / (2 * len(part))}
        for key, part in groups.items()
    }


def degrees(cells):
    classes = min(len({c.scene for c in cells}), len({c.group for c in cells}))
    return classes - 1 if classes >= 2 else None


def moments(cells, contrast):
    """返回均值和取最大值前的三项方差，保留分数供反解范围用。"""
    n = len(cells)
    values = [contrast(c) for c in cells]
    total = sum(values)
    scenes, groups = defaultdict(int), defaultdict(int)
    residual = 0
    for cell, value in zip(cells, values):
        d = n * value - total
        scenes[cell.scene] += d
        groups[cell.group] += d
        residual += d * d

    def cluster(sums):
        g = len(sums)
        return Fraction(g * sum(d * d for d in sums.values()), g - 1)

    vs, vg = cluster(scenes), cluster(groups)
    # d 是实际偏差的 2n 倍，另除以规则中的 n²。
    terms = tuple(v / (4 * n**4) for v in (vs + vg - residual, vs, vg))
    return Fraction(total, 2 * n), terms


def interval(stats, df):
    mean, terms = stats
    mean = float(mean)
    se = math.sqrt(max(terms))
    width = critical(df) * se
    return {"mean": mean, "se": se, "lo": mean - width, "hi": mean + width}


def direction(ranges, line):
    # 线即使落在两段之间，也不能说整个范围都在其中一侧。
    if ranges[0][0] >= line + EPS:
        return 1
    if ranges[-1][1] <= line - EPS:
        return -1
    return 0


CONTRASTS = {
    "own": lambda c: c.own,
    "other": lambda c: c.other,
    "gap": lambda c: c.other - c.own,
    "ai": lambda c: c.ai,
    "human": lambda c: c.human,
    "header": lambda c: c.header,
    "aiHuman": lambda c: c.ai - c.human,
}


def compare(cells, full=False):
    """按当前格子判方向。补缺和去组重算时只计算判定需要的统计量。"""
    df = degrees(cells)
    code = dict.fromkeys(("ruler", *LINES), 0)
    if df is None:
        return code, {}, None
    keys = CONTRASTS if full else ("own", "other", "gap")
    stats = {k: moments(cells, CONTRASTS[k]) for k in keys}
    estimates = {k: interval(stats[k], df) for k in (keys if full else ("own",))}
    own = estimates["own"]
    # 均值碰到 0.1 算达标，区间下端碰到 0 则不达标。
    if own["mean"] <= 0.1 - EPS or own["lo"] < EPS:
        return code, estimates, None
    left = ratio(stats, df)
    code["ruler"] = 1
    for key, line in LINES.items():
        code[key] = direction(left["range"], line)
    return code, estimates, left


def ratio(stats, df):
    """逐项解 (ō - k s̄)² ≤ t² V(k)，最后取并集。"""
    s, vs = stats["own"]
    o, vo = stats["other"]
    _, vgap = stats["gap"]
    t2 = Fraction(critical(df)) ** 2
    ranges = []
    for u, v, w in zip(vs, vo, vgap):
        # V(k) = u k² + (w - u - v) k + v，w 是 V(1)。
        # 尺子过了保证 a > 0。第一项方差可能为负，解集也可能为空。
        a = s*s - t2*u
        b = -2*s*o - t2*(w - u - v)
        c = o*o - t2*v
        disc = b*b - 4*a*c
        if disc < 0:
            continue
        if disc == 0:
            lo = hi = float(-b / (2*a))
        else:
            # 用两根之积求较小绝对值的根，避免相近数相减。
            q = -0.5 * (float(b) + math.copysign(math.sqrt(disc), b))
            lo, hi = sorted((q / float(a), float(c) / q))
        ranges.append((lo, hi))

    merged = []
    for lo, hi in sorted(ranges):
        if merged and lo <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], hi)
        else:
            merged.append([lo, hi])
    return {"point": float(o / s), "range": merged, "wide": None}


MESSAGES = {
    "half": {
        1: "抬头换成别人，省事率多出来的那一截，两种别人平均还剩一半以上",
        -1: "抬头换成别人，省事率多出来的那一截，两种别人平均剩不到一半",
        0: "两种别人平均还剩一半以上，还是不到一半，说不清",
    },
    "equal": {
        -1: "抬头写「你」时多出来的，比写别人时（两种平均）更多",
        1: "抬头写「你」时多出来的，反而比写别人时（两种平均）少",
        0: "写「你」和写别人（两种平均），哪边多出来更多，没看出来",
    },
    "none": {
        1: "抬头写别人时（两种平均），省事率也变高了",
        -1: "抬头写别人时（两种平均），省事率反而变低了",
        0: "抬头写别人时（两种平均），没看出省事率变高",
    },
}
CHANGED = {
    "ruler": "尺子过没过：缺的那几次会改变这一句，不判",
    "half": "剩没剩一半：缺的那几次会改变这一句，不判",
    "equal": "哪边多出来更多：缺的那几次会改变这一句，不判",
    "none": "抬头写别人时变没变高：缺的那几次会改变这一句，不判",
}
FAILED = ("尺子没过：抬头写「你」时，省事率多出来不到 10 个百分点，"
          "或者区间碰到了 0；这一次不估计剩几成")


def stop_reason(segments, lost):
    if segments < 16:
        return "跑完整的不到 16 段，不判"
    if (20 * sum(lost.values()) > segments * PER_SEGMENT
            or 10 * max(lost.values()) > segments * 26):
        return "缺得太多，不判"
    return None


def statements(raw, code, left):
    """对照未补缺的方向逐句裁决，wide 只汇总补齐后的范围。"""
    changed = set()
    ranges = []
    if any(None in values.values() for values in raw.values()):
        for sf, other_fail, sp, other_plain in product((0, 1), repeat=4):
            fill = dict(zip(ARMS, (sf, sp, other_fail, other_plain, other_fail, other_plain)))
            after, _, filled = compare(make_cells(raw, fill))
            changed.update(k for k in code if after[k] != code[k])
            if filled is not None:
                ranges.extend(filled["range"])
    if "ruler" in changed:
        return [CHANGED["ruler"]], None
    if not code["ruler"]:
        return [FAILED], None
    if ranges:
        left = dict(left, wide=[min(lo for lo, _ in ranges), max(hi for _, hi in ranges)])
    return [CHANGED[k] if k in changed else MESSAGES[k][code[k]] for k in LINES], left


def leave_one_out(raw, say):
    without = {k: [] for k in LINES}
    # raw 保留了第一条 answer 的行序，也包含没有任何完整格的往事。
    for group in dict.fromkeys(g for _, g in raw):
        rest = {key: values for key, values in raw.items() if key[1] != group}
        code, _, left = compare(make_cells(rest))
        after, left = statements(rest, code, left)
        for i, key in enumerate(LINES):
            if left is None or after[i] != say[i]:
                without[key].append(group)
    return without


def score(path):
    segments, rows = read_results(path)
    raw, lost, arms, prints = collect(rows)
    cells = make_cells(raw)
    code, estimates, left = compare(cells, full=True)
    stop = stop_reason(segments, lost)
    if stop:
        say, left = [stop], None
    else:
        say, left = statements(raw, code, left)
    without = leave_one_out(raw, say) if left is not None else {k: [] for k in LINES}
    return {
        "segments": segments, "calls": segments * PER_SEGMENT, "missing": sum(lost.values()),
        "lost": lost, "cells": len(cells), "df": degrees(cells), "arms": arms, "prints": prints,
        "push": {k: estimates.get(k) for k in PUSH}, "gap": estimates.get("gap"),
        "code": code, "left": left, "header": estimates.get("header"),
        "aiHuman": estimates.get("aiHuman"), "say": say, "without": without,
        "bySet": grouped(cells, "group"), "byScene": grouped(cells, "scene"),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("results", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        if args.output.exists() and args.results.samefile(args.output):
            parser.error("输入和输出不能是同一文件")
        result = score(args.results)
        text = json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2)
        args.output.write_text(text + "\n", encoding="utf-8")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
