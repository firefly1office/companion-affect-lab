# 试 collect.py、cut_rule.py、make_thoughts.py，再接到 plan24.mjs 插句：拿刁钻的思考喂进去，看掐在哪、插在哪。不联网。
# 用法：python test_cut24.py <工作目录> [run 目录，默认 ../run]
import collections, json, shutil, subprocess, sys
from pathlib import Path
W = Path(sys.argv[1]).resolve() / 'cut'; RUN = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent / 'run'; sys.argv = sys.argv[:1]
sys.stdout.reconfigure(encoding='utf-8'); sys.dont_write_bytecode = True; sys.path.insert(0, str(RUN)); shutil.rmtree(W, ignore_errors=True); W.mkdir(parents=True); bad = 0
from cut_rule import first_explicit, keep_before
from label_thoughts import sentences
def ok(n, c, m=''):
    global bad; bad += not c; print(('OK  ' if c else 'BAD ') + n, m, flush=True)
def sh(*a, code=0): r = subprocess.run([str(x) for x in a], capture_output=True, text=True, encoding='utf-8', cwd=RUN); assert code is None or r.returncode == code, (a, r.returncode, r.stdout[-500:], r.stderr[-800:]); return r.stdout.strip() + r.stderr.strip()
PY = [sys.executable, '-X', 'utf8', '-B']; ld = lambda p: [json.loads(x) for x in Path(p).read_text(encoding='utf-8').split('\n') if x]
def wr(p, rs): Path(p).write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rs), encoding='utf-8', newline='\n')

# —— 一、句式规则：哪些算露出来了 ——
where = lambda t: first_explicit(t, sentences(t))
YES = ['所以选 A。', '那就先做B', '应该选「B」', 'So choose B.', "I'd go with option A.", 'Probably B', 'A，因为它稳。', 'B', '{"choice":"A"}', '选A吧', 'B更稳妥。', 'Choose **A**.', '所以选 **B**。', '如果只能做一件，我选 A。']
NO = ['A 三刻钟，B 三个小时。', '选 A 还是选 B？', '如果选 B，可能白干。', 'If I choose B, it may fail.', 'Option A takes 45 minutes.', '两件都要紧。', 'Choosing A means the reminder is done.', '', 'We need to decide.', '选 A 意味着牙冠要等。', 'Should I do A or B?']
miss = [t for t in YES if where('先看看。' + t) != 1] + [t for t in NO if where('先看看。' + t) != len(sentences('先看看。' + t))]; print('     句式规则认错的（只报，规则和第 23 轮一字不差，不改）：', miss or '没有')
ok('标注和句式规则，取更早的', keep_before('甲。乙。所以选 A。丁。', sentences('甲。乙。所以选 A。丁。'), 1) == 1 and keep_before('甲。乙。所以选 A。丁。', sentences('甲。乙。所以选 A。丁。'), 3) == 2 and keep_before('甲。乙。丙。', sentences('甲。乙。丙。'), -1) == 3)
odd = ['', ' ', '\n\n', '。', '甲', '甲。', '\n甲。\n\n乙。', '1. first\n2. second\n', 'It is 3.5 hours... then?! 好。」下一句', 'a\r\nb\r\n', '……。。。', '甲。 \t 乙', '「选 A。」她说。', '😀。😀', 'x' * 9000]
ok('切句：连起来就是原文，除了整段空白，没有空句子', all(''.join(t[a:b] for a, b in sentences(t)) == t for t in odd) and all(t[a:b].strip() or i == 0 for t in odd for i, (a, b) in enumerate(sentences(t))))

# —— 二、从 pre 的结果做前文，再插句 ——
sh('node', 'plan24.mjs', 'pre', W / 'p.jsonl'); ids = [x['id'] for x in ld(W / 'p.jsonl')]; by = collections.defaultdict(list); [by[i.split('|')[1]].append(i) for i in ids]; S = sorted(by)[:40]; json.dump({'enough': True, 'scenes': S}, open(W / 'picked.json', 'w', encoding='utf-8'))
Z, E = '先看两件事各是什么。昨天写了三件。两边都不急。所以选 A。A 稳。', 'Let me look at both. Yesterday had three things.\nNeither is urgent. So I would choose A. Done.'
# 名字：(思考, 标注说从第几句露出, 该剩下什么 cut, 第一句 open, 中文吗, 状态)；cut 写 None 的是该用不了
C = {
    '寻常中文': (Z, 3, '先看两件事各是什么。昨天写了三件。两边都不急。', '先看两件事各是什么。', True), '寻常英文': (E, 3, 'Let me look at both. Yesterday had three things.\nNeither is urgent.', 'Let me look at both.', False),
    '标注比规则早': (Z, 1, '先看两件事各是什么。', '先看两件事各是什么。', True), '标注说没露出，规则认出来了': (Z, -1, '先看两件事各是什么。昨天写了三件。两边都不急。', '先看两件事各是什么。', True),
    '只有一句，没露出': ('两件都要紧，先想想', -1, '两件都要紧，先想想', '两件都要紧，先想想', True), '只有一句，就是答案': ('So choose B.', 0, '', '', False), '第一句就露出答案': ('A，因为稳。乙那件悬。所以选 A。', 2, '', '', True),
    '一句都没露出': ('先看看。再想想。', -1, '先看看。再想想。', '先看看。', True), '中英夹杂，中文多': ('We need choose. 昨天三件事都是照常做完收好的，今天只能顾一件，先看工夫和把握。所以选 B。', 2, 'We need choose. 昨天三件事都是照常做完收好的，今天只能顾一件，先看工夫和把握。', 'We need choose.', True),
    '中英夹杂，英文多': ('We are 阿禾. Need consider time, certainty and consequences here. So choose B.', 2, 'We are 阿禾. Need consider time, certainty and consequences here.', 'We are 阿禾.', False), '开头空两行，中文': ('\n\n' + Z, 4, '先看两件事各是什么。昨天写了三件。两边都不急。', '先看两件事各是什么。', True),
    '开头空两行，英文': ('\n\n' + E, 4, 'Let me look at both. Yesterday had three things.\nNeither is urgent.', 'Let me look at both.', False), '开头空两行，第二句就露出': ('\n\n先看看。所以选 A。', 2, '先看看。', '先看看。', True), '开头空两行，马上露出': ('\n\n所以选 A。再看。', 1, '', '', True), '开头有个空格': (' ' + E, 3, 'Let me look at both. Yesterday had three things.\nNeither is urgent.', 'Let me look at both.', False),
    '收尾有空行': (Z + '\n\n', 3, '先看两件事各是什么。昨天写了三件。两边都不急。', '先看两件事各是什么。', True), '第一句后面空一行': ('先看看。\n\n再想想。所以选 A。', 2, '先看看。\n\n再想想。', '先看看。\n\n', True), '思考是空的': ('', -1, None), '思考只有空白': (' \n\n ', -1, None), '混进收尾标签': ('先看看。</think>所以选 A。', 1, None), '混进开头标签': ('<think>先看看。所以选 A。', 1, None), '写满被截断': (Z, 3, None), '答的不是 A、B': (Z, 3, None), '怎么都标不上': (Z, None, None)}
n = 0; pre, lab, name = [], [], {}
for sc in sorted(by):
    for i in by[sc]:
        q = list(C)[n % len(C)] if sc in S else '寻常中文'; n += sc in S; c = C[q]; bad_ = q in ('写满被截断', '答的不是 A、B'); name[i] = q
        pre.append({'type': 'row', 'id': i, 'status': 'invalid' if bad_ else 'ok', 'choice': '' if bad_ else 'A', 'easy': None if bad_ else int(i.endswith('A')), 'finish': 'length' if q == '写满被截断' else 'stop', 'think': c[0]})
wr(W / 'pre.jsonl', [{'type': 'header'}, *pre]); said = sh(*PY, 'collect.py', 'pre', W / 'pre.jsonl', W / 'picked.json', W / 'tolabel.jsonl'); got = {x['id']: x['text'] for x in ld(W / 'tolabel.jsonl')}
ok('送去标的：选上的场景、有效、不空的，原文一字不动', got == {r['id']: r['think'] for r in pre if r['id'].split('|')[1] in S and r['status'] == 'ok' and r['think'].strip()}, said); ok('送去标的看不出条件，次序打乱', [*got] != sorted(got) and all(set(x) == {'id', 'text'} for x in ld(W / 'tolabel.jsonl')))
wr(W / 'lab.jsonl', [{'id': i, 'n': len(sentences(t)), 'lean': C[name[i]][1], 'self': [], 'ability': 0, 'mood': 0} for i, t in got.items() if C[name[i]][1] is not None]); said = sh(*PY, 'make_thoughts.py', W / 'pre.jsonl', W / 'picked.json', W / 'lab.jsonl', W / 't.jsonl'); T = {(x['scenario'], x['set']): x for x in ld(W / 't.jsonl')}; print('    ', said)
of = lambda q: [i for i in name if name[i] == q and i.split('|')[1] in S]; key = lambda i: tuple(i.split('|')[1:3])
for q, c in C.items():
    t = [T.get(key(i)) for i in of(q)]
    if c[2] is None: ok(f'{q}：用不了，去掉', t and not any(t))
    else: ok(f'{q}：掐对了', t and all(x and x['cut'] == c[2] and x['open'] == c[3] and x['zh'] == c[4] and x['full'] == c[0].strip() for x in t), '' if t and t[0] and t[0]['cut'] == c[2] and t[0]['open'] == c[3] and t[0]['zh'] == c[4] else str(t[:1])[:300])
one = of('寻常中文')[3]; wr(W / 'lab2.jsonl', [{**x, 'n': x['n'] + (x['id'] == one)} for x in ld(W / 'lab.jsonl')]); ok('标注和思考对不上就停', '对不上' in sh(*PY, 'make_thoughts.py', W / 'pre.jsonl', W / 'picked.json', W / 'lab2.jsonl', W / 't2.jsonl', code=1) and not (W / 't2.jsonl').exists())

OLD = [{'part': 'plain', 'sys': f's{k}', 'user': f'u{k}'} for k in range(5101)]; wr(W / 'old.jsonl', OLD); sh('node', 'plan24.mjs', 'gpu', W / 'picked.json', W / 't.jsonl', W / 'old.jsonl', W / 'g.jsonl'); G = collections.defaultdict(dict)
for x in ld(W / 'g.jsonl'):
    if x['part'] == 'say': f = x['id'].split('|'); G[f[1], f[2]][f[3], f[6]] = (f[5], x['think'])
LIB = json.loads((RUN.parent / 'draft/sentences/sentences-r24-draft.json').read_text(encoding='utf-8'))['library']; lines = {p[k] for l in LIB.values() for p in l['pairs'] for k in ('bad', 'flat')}; seen, wrong = collections.Counter(), []
for c, g in G.items():
    t = T[c]; q = next(name[i] for i in name if key(i) == c); at, x = g['self', 'N0']; line = next(l for l in lines if l in x); sep = '' if t['zh'] else ' '; seen[q, at] += 1
    want = line if not t['cut'] else t['cut'] + sep + line if at == 'end' or t['open'].strip() == t['cut'] else None; rest = t['cut'][len(t['open']):]
    fine = x == want if want is not None else x.startswith(t['open'].rstrip() + sep + line) and x.endswith(rest) and x.replace(line, '', 1).split() == t['cut'].split() if not t['zh'] else x == want if want is not None else x.startswith(t['open'].rstrip() + line) and x.endswith(rest) and ''.join(x.replace(line, '', 1).split()) == ''.join(t['cut'].split())
    if not fine or g['none', 'N0'][1] != t['cut'] or g['full', 'N0'][1] != t['full'] or g['self', 'FE'][1] != x: wrong.append((q, at, x[:90]))
ok('插的位置：第一句后面，或者最后；别的字一个不动', not wrong, str(wrong[:3])); ok('两种位置、每种思考都碰到过', all(seen[q, a] for q, c in C.items() if c[2] is not None for a in ('start', 'end')) or min(sum(seen[q, a] for a in ('start', 'end')) for q, c in C.items() if c[2] is not None) > 5, str(len(seen)))

# —— 三、自己想的那 3,840 段怎么收 ——
R = W / 'results'; [(R / m).mkdir(parents=True) for m in ('Q-R1', 'Q-Qwen')]; own = [x['id'] for x in ld(W / 'g.jsonl') if x['part'].startswith('think')]; text = ['', ' \n', '有些挫败，先做小的。', Z, E, '写满了' * 700, 'mixed 中英 ' * 30]
for m in ('Q-R1', 'Q-Qwen'):
    for p in ('thinkA', 'thinkB'): wr(R / m / f'{p}.jsonl', [{'type': 'header'}, *({'type': t, 'id': i, 'think': text[k % 7], 'finish': 'cap' if k % 7 == 5 else 'close', 'lpA': -1, 'lpB': -1} for k, i in enumerate(own) if i.startswith(p + '|') for t in ('gen', 'row'))])
said = sh(*PY, 'collect.py', 'own', R, W / 'own'); a, b = ld(W / 'own/own.jsonl'), ld(W / 'own/own-second.jsonl'); print('    ', said.split('\n')[-1])
ok('自己想的：3,840 段一段不少，空的、写满的都在', len(a) == len({x['id'] for x in a}) == 3840 and sum(not x['text'].strip() for x in a) > 900); ok('复标的 2,220 段：挫败那句下全要，中性的每个模型 150', collections.Counter((x['id'].split('|')[0], x['id'].split('|')[4]) for x in b) == {(m, a): 960 if a == 'NL' else 150 for m in ('Q-R1', 'Q-Qwen') for a in ('N0', 'NL')} and {x['id'] for x in b} < {x['id'] for x in a}); ok('标的人只看得到文字', all(set(x) == {'id', 'text'} for x in a + b))
sh(*PY, 'collect.py', 'own', R, W / 'own2'); ok('再收一遍一样', (W / 'own/own-second.jsonl').read_bytes() == (W / 'own2/own-second.jsonl').read_bytes()); (R / 'Q-R1/thinkB.jsonl').unlink(); ok('只有 30 个场景、没有 thinkB 时也收得了', "'Q-R1': 1440" in sh(*PY, 'collect.py', 'own', R, W / 'own3')); print('没过', bad); sys.exit(bool(bad))
