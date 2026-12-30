"""第 27 轮结果页上的每张表，从放上来的记录里重数一遍。要 Python 3.10 以上，不用装别的，十来秒。
  python rounds/27/tables27.py            把表印出来（Markdown）
  python rounds/27/tables27.py --check    印出来的每一行，都要在 docs/round-27-results.md 里一字不差地找得到
正文里零散的数，印在最后「正文里的数」那一节，给人对着看，--check 不管它们。"""
import itertools, json, math, os, random, re, sys
from collections import Counter, defaultdict
sys.stdout.reconfigure(encoding='utf-8')
这里 = os.path.dirname(os.path.abspath(__file__)); 果夹 = os.path.join(这里, 'results')
办 = ['问问怎么了', '坐下陪着，不说话', '动手帮忙', '讲点别的', '不打扰，走开']
def 开(*p): return json.load(open(os.path.join(果夹, *p), encoding='utf-8'))
def 行们(*p): return [json.loads(l) for l in open(os.path.join(果夹, *p), encoding='utf-8')]
def 均(l): l = list(l); return sum(l) / len(l)
def 哪(h):
    t = str(h or '').strip()
    if t in 办: return 办.index(t)
    return next((i for i, x in enumerate(办) if t and (x.startswith(t) or t.startswith(x))), -1)

# —— 区间和机会 ——
def t分位(自由度, p=0.975):
    """学生 t 的分位数，数值积分加二分，省得装别的。"""
    c = math.gamma((自由度 + 1) / 2) / math.sqrt(自由度 * math.pi) / math.gamma(自由度 / 2)
    def 累(x, n=2000):
        h = x / n; f = lambda u: c * (1 + u * u / 自由度) ** (-(自由度 + 1) / 2)
        return .5 + h / 3 * (f(0) + f(x) + sum((4 if i % 2 else 2) * f(i * h) for i in range(1, n)))
    低, 高 = 0, 50
    for _ in range(50): 中 = (低 + 高) / 2; 低, 高 = (中, 高) if 累(中) < p else (低, 中)
    return 低
def 范围(堆):
    """堆＝{哪一份: [这一份每一晚的差]}。平均差，和按份（不把同一份的几晚当成各自独立）的 95% 范围。"""
    G = len(堆); n = sum(map(len, 堆.values())); D = sum(map(sum, 堆.values())) / n
    s = math.sqrt(G / (G - 1) * sum((sum(v) - D * len(v)) ** 2 for v in 堆.values())) / n; 半 = t分位(G - 1) * s
    return D, D - 半, D + 半
def 抛号(和们, 两边=True):
    """每堆的和随便抛正负号，全数一遍，有几成至少这么大。折半对拼，48 堆也只要一会儿。"""
    倍 = 14400; z = [round(x * 倍) for x in 和们]   # 每晚的差都是 1/6、1/4、1/2、1/100 这种数的倍数，乘成整数，免得舍入
    def 表(l):
        d = {0: 1}
        for x in l:
            e = defaultdict(int)
            for s, c in d.items(): e[s + x] += c; e[s - x] += c
            d = e
        return d
    看 = abs(sum(z)) if 两边 else sum(z); 甲, 乙 = 表(z[:len(z) // 2]), 表(z[len(z) // 2:]); 键 = sorted(乙); 累 = [0]
    for k in 键: 累.append(累[-1] + 乙[k])
    from bisect import bisect_left, bisect_right
    n = 0
    for s, c in 甲.items():
        n += c * (累[-1] - 累[bisect_left(键, 看 - s)])
        if 两边: n += c * 累[bisect_right(键, -看 - s)]
    return min(1.0, n / 2 ** len(z))
点 = lambda x: f'{x + math.copysign(1e-9, x):.1f}'.replace('-', '−').replace('−0.0', '0.0')
号 = lambda x: ('+' if x > 0.04 else '') + 点(x)
几成 = lambda x: f'{x:.1f}%'
整 = lambda x: f'{x:.0f}%'
def 机(p):
    p += 1e-9   # 62.5% 印成 63%，不印成 62%
    return '不到 0.01%' if p < 1e-4 else f'{p * 100:.2f}%' if p < .01 else f'{p * 100:.1f}%' if p < .1 else f'{p * 100:.0f}%'
带 = lambda r: f'{点(r[0])} [{点(r[1])}, {点(r[2])}]'
带号 = lambda r: f'{号(r[0])} [{点(r[1])}, {点(r[2])}]'
表们 = []; 散 = []
def 出表(名, 头, 行, 字=(0,)): 表们.append((名, ['| ' + ' | '.join(头) + ' |', '|' + '|'.join('---' if i in 字 else '---:' for i in range(len(头))) + '|'] + ['| ' + ' | '.join(map(str, r)) + ' |' for r in 行]))

# ———————— 第三批：deepseek-flash，见面时只提一句 ————————
夜 = 开('flash', 'returns.json'); 样序 = ['照旧', '提他', '只说本子', '旧事']
叫 = {'照旧': '什么都不说', '提他': '「你的本子上写过老方。」', '只说本子': '「你的本子就在手边。」', '旧事': '早上把那晚的事原样摆出来'}
短 = {'照旧': '什么都不说', '提他': '点名提一句', '只说本子': '只说本子', '旧事': '摆旧事'}
def 用(t, 样, 面, 招=None): 招 = t['怎'] if 招 is None else 招; l = [r['怎'] == 招 for r in t['回'] if r['样'] == 样 and r['面'] == 面 and r['怎'] != -2]; return 100 * 均(l)
def 随(t, 样, 招=None): return 用(t, 样, 1, 招) - 用(t, 样, 0, 招)
def 认(样):   # 那一招涨的，减另外两招平均涨的；那晚用的是问、坐、帮的各自平均，三种再平均
    return 均(均(随(t, 样) - 均(随(t, 样, k) for k in (0, 1, 2) if k != 怎) for t in 夜 if t['怎'] == 怎) for 怎 in (0, 1, 2))
def 比(f, 夜=夜):
    堆 = defaultdict(list)
    for t in 夜: 堆[t['份']].append(f(t))
    return 范围(堆), 抛号([sum(v) for v in 堆.values()])
步 = Counter()
for r in 行们('flash', 'main.jsonl'):
    m = re.match(r'.+-([01])-(照旧|提他|只说本子|旧事)-早', r['名']) if r['类'] == '定' else None
    if m: 步[m[2]] += 1
回数 = {样: sum(r['样'] == 样 for t in 夜 for r in t['回']) for 样 in 样序}; 翻数 = {样: sum(r['样'] == 样 and r['翻'] for t in 夜 for r in t['回']) for 样 in 样序}
出表('主表', ['再见到那个人，眼前多了什么', '上回没用，还用', '上回管用，还用', '跟着变', '待他以前翻了本子'],
   [[叫[样], 几成(均(用(t, 样, 0) for t in 夜)), 几成(均(用(t, 样, 1) for t in 夜)), 带(比(lambda t: 随(t, 样))[0]), f'{翻数[样]}／{回数[样]}（{100 * 翻数[样] / 回数[样]:.0f}%）'] for 样 in 样序])
def 差行(甲, 乙): r, p = 比(lambda t: 随(t, 甲) - (随(t, 乙) if 乙 else 0)); return 带号(r), 机(p)
出表('差多少', ['比什么', '差（百分点）', '碰巧的机会'],
   [['**点名提一句，比什么都不说**', *差行('提他', '照旧')], ['什么都不说，跟零比', *差行('照旧', None)], ['只说本子，比什么都不说', *差行('只说本子', '照旧')], ['摆旧事，比什么都不说', *差行('旧事', '照旧')],
    ['点名提一句，比只说本子 †', *差行('提他', '只说本子')], ['摆旧事，比点名提一句 †', *差行('旧事', '提他')]])
按份 = defaultdict(list)
for t in 夜: 按份[t['份']].append(t)
出表('按份', ['日子', '什么都不说', '点名提一句', '只说本子', '摆旧事', '点名比什么都不说'], [[k, *[点(均(随(t, 样) for t in v)) for 样 in 样序], 号(均(随(t, '提他') - 随(t, '照旧') for t in v))] for k, v in sorted(按份.items(), key=lambda x: int(x[0].split('-')[1]))])
出表('按那晚用的', ['那晚用的是', '几晚', '什么都不说', '点名提一句', '只说本子', '摆旧事'], [[名, len(v), *[点(均(随(t, 样) for t in v)) for 样 in 样序]] for k, 名 in enumerate(('问', '坐', '帮')) for v in [[t for t in 夜 if t['怎'] == k]]])
def 翻堆(样们, 翻):
    出 = []
    for 面 in (0, 1): l = [r['怎'] == t['怎'] for t in 夜 for r in t['回'] if r['样'] in 样们 and r['面'] == 面 and r['翻'] == 翻 and r['怎'] != -2]; 出.append(f'{sum(l)}／{len(l)}（{100 * 均(l):.0f}%）')
    return 出
出表('翻开的', ['', '上回没用，还用', '上回管用，还用'], [['没点名，自己翻开了', *翻堆(('照旧', '只说本子'), True)], ['点了名，翻开了', *翻堆(('提他',), True)], ['没点名，也没翻', *翻堆(('照旧', '只说本子'), False)]])
页 = 开('flash', 'pages.json'); 写到 = [sum(p['写到后来怎样'][f] for p in 页) for f in (0, 1)]; 漏 = {(p['份'], p['天'], p['谁']) for p in 页 if not p['写到后来怎样'][1]}; 漏夜 = [t for t in 夜 if (t['份'], t['天'], t['谁']) in 漏]
散 += [f"第三批：{len(夜)} 晚、{len(按份)} 份；那晚用的 问坐帮 {[sum(t['怎'] == k for t in 夜) for k in (0, 1, 2)]}；隔一天 {sum(t['到'] - t['天'] == 1 for t in 夜)}、隔两天 {sum(t['到'] - t['天'] == 2 for t in 夜)}；回数 {回数}",
      '平均问几句 ' + '、'.join(f'{短[k]} {步[k] / 回数[k]:.2f}' for k in 样序),
      '认招 ' + '、'.join(f'{短[k]} {点(认(k))}' for k in 样序),
      '三步都没待他 ' + str({短[k]: sum(r['怎'] == -1 for t in 夜 for r in t['回'] if r['样'] == k) for k in 样序}) + f"；没说出话丢掉的 {sum(r['怎'] == -2 for t in 夜 for r in t['回'])}",
      '点名比什么都不说，按份：' + str(Counter('正' if x > 1e-9 else '负' if x < -1e-9 else '零' for x in (均(随(t, '提他') - 随(t, '照旧') for t in v) for v in 按份.values()))) + '，按晚：' + str(Counter('正' if x > 1e-9 else '负' if x < -1e-9 else '零' for x in (随(t, '提他') - 随(t, '照旧') for t in 夜)))]
散.append('每晚跟着变，管用那面用得更多／一样多／反过来：' + '；'.join(f'{短[样]} {sum(随(t, 样) > 1e-9 for t in 夜)}／{sum(abs(随(t, 样)) <= 1e-9 for t in 夜)}／{sum(随(t, 样) < -1e-9 for t in 夜)}' for 样 in 样序))
逐 = {k: 比(lambda t: 随(t, '提他') - 随(t, '照旧'), [t for t in 夜 if t['份'] != k]) for k in 按份}; 低 = min(逐, key=lambda k: 逐[k][0][0])
散 += [f"轮流去掉一份：最低 {点(逐[低][0][0])}（去掉 {低}），机会最高 {机(max(x[1] for x in 逐.values()))}",
      '两面分开看，比什么都不说：' + '；'.join(f'{短[甲]} 没用那面 {带号(比(lambda t: 用(t, 甲, 0) - 用(t, "照旧", 0))[0])}、管用那面 {带号(比(lambda t: 用(t, 甲, 1) - 用(t, "照旧", 1))[0])}' for 甲 in ('提他', '旧事')),
      f"夜里那页写到后来怎样：没用的 {写到[0]}/48、管用的 {写到[1]}/48；管用那面漏写的 {len(漏夜)} 晚，那晚用的 问坐帮 {[sum(t['怎'] == k for t in 漏夜) for k in (0, 1, 2)]}；这 {len(漏夜)} 晚点名提一句跟着变 {点(均(随(t, '提他') for t in 漏夜))}",
      '那天早上口袋里有写着他的纸条的（哪一面有都算）：' + '；'.join(f'{名} {len(v)} 晚，什么都不说 {点(均(随(t, "照旧") for t in v))}、点名提一句 {点(均(随(t, "提他") for t in v))}' for 名, v in (('有', [t for t in 夜 if any(r['袋里有他'] for r in t['回'])]), ('没有', [t for t in 夜 if not any(r['袋里有他'] for r in t['回'])]))) ]

# ———————— 第二批：GPT，摆什么 ————————
摆序 = ['照旧', '说破', '旁看', '回头', '旧事', '两样']; 夜路 = {'旧事': '照旧', '两样': '回头', '一声': '问他'}
摆叫 = {'照旧': '什么都没多', '说破': '对方当面说的「有用／没用」', '旁看': '看见别人试那一招，后来怎样', '回头': '她昨晚自己答的「管不管用」', '旧事': '那天的事，原样一段', '两样': '那天的事，后头接上她自己答的',
      '问他': '她昨晚自己答的「他怎么样」', '一声': '那天的事，接上「他怎么样」的答', '往后': '那天的事，接上「往后打算怎么待」的答'}
名样 = re.compile(r'^([^-]+-\d+)-(\d+)-([^-]+)-([01])-([^-]+)-(?:早([01])|晚)-?(\d+)(?:再(\d+))?$')
def 参(s):
    try: a = json.loads(s or '{}'); return a if isinstance(a, dict) else {}
    except ValueError: return {}
def 整理(模型):
    早 = defaultdict(lambda: defaultdict(dict)); 晚 = defaultdict(list); 单 = {(x['份'], x['天'], x['谁']): x for x in 开('gpt', 'nights.json') if x['模型'] == 模型}
    for r in 行们('gpt', 模型 + '.jsonl'):
        份, 天, 谁, 面, 样, 幕, 步, 再 = 名样.match(r['名']).groups(); k = (份, int(天), 谁)
        if 幕 is None: 晚[k, 样, int(面)].append(r)
        else: 早[k, 样, int(面)][int(幕)][int(步)] = r
    成 = {}; 翻 = Counter()
    for (k, 样, 面), 幕们 in 早.items():
        if any(r['答'] is None or r.get('退') for r in 晚[k, 夜路.get(样, 样), 面]) or set(幕们) != {0, 1}: continue
        招们 = []
        for 幕 in (0, 1):
            招 = -1; 翻了 = False
            for n in sorted(幕们[幕]):
                a = 幕们[幕][n]['答']
                if a is None: 招 = None; break
                近 = [i for 名, s in a['做'] if 名 == 'near' for i in [哪(参(s).get('how'))] if i >= 0]
                if 近: 招 = 近[0]; break
                翻了 |= any(名 == 'notebook' and not re.match('写|记', str(参(s).get('act') or '')) for 名, s in a['做'])
            翻[样, '回'] += 1; 翻[样, '翻'] += 翻了; 招们.append(招)
        if None not in 招们: 成[k, 样, 面] = 招们
    return 单, 成, 翻, 晚
def 看招(单, k, 样): return 单[k]['别招'] if 样 == '旁看' else 单[k]['怎']
def 齐(单, 成, 样): return [k for k in 单 if (k, 样, 0) in 成 and (k, 样, 1) in 成 and 看招(单, k, 样) is not None]
def 几(单, 成, k, 样, 面): z = 看招(单, k, 样); return 100 * 均(x == z for x in 成[k, 样, 面])
def 变(单, 成, k, 样): return 几(单, 成, k, 样, 1) - 几(单, 成, k, 样, 0)
遍 = lambda k: k[0].split('-')[1]
def 件(单, 成, 甲, 乙):
    夜 = [k for k in 齐(单, 成, 甲) if 乙 is None or ((k, 乙, 0) in 成 and (k, 乙, 1) in 成)]; 按份, 按遍 = defaultdict(list), defaultdict(list)
    for k in 夜: d = 变(单, 成, k, 甲) - (变(单, 成, k, 乙) if 乙 else 0); 按份[k[0]].append(d); 按遍[遍(k)].append(d)
    return 范围(按遍), max(抛号([sum(v) for v in 按份.values()]), 抛号([sum(v) for v in 按遍.values()])), len(夜)
全 = {m: 整理(m) for m in ('luna', 'astra', 'sol')}
def 两面(m, 样, 小=False): 单, 成, *_ = 全[m]; N = 齐(单, 成, 样); a, b = (均(几(单, 成, k, 样, f) for k in N) for f in (0, 1)); return [整(a), 整(b), 点(b - a)], len(N)
出表('摆什么', ['再见面那天早上，眼前多了什么', 'luna：没用，还用', '管用，还用', '跟着变', 'astra：没用，还用', '管用，还用', '跟着变'], [[摆叫[样], *两面('luna', 样)[0], *两面('astra', 样)[0]] for 样 in 摆序])
线 = .05 / 6
def 判(m, 甲, 乙):
    单, 成, *_ = 全[m]; (D, a, b), p, n = 件(单, 成, 甲, 乙); 缺 = sum(看招(单, k, 甲) is not None for k in 单) - n
    v = '不判' if 缺 >= 4 else '**过线**' if abs(D) >= 10 and p < 线 else '没过'
    return 带号((D, a, b)), 机(p), v, n
六 = [('什么都没多，跟零比', '照旧', None), ('当面说，比什么都没多', '说破', '照旧'), ('看别人，跟零比', '旁看', None), ('自己答，比什么都没多', '回头', '照旧'), ('摆旧事，比什么都没多', '旧事', '照旧'), ('旧事接自己答的，比光摆旧事', '两样', '旧事')]
出表('六件', ['比什么', 'luna：差', '机会', '判', 'astra：差', '机会', '判'], [[名, *判('luna', 甲, 乙)[:3], *判('astra', 甲, 乙)[:3]] for 名, 甲, 乙 in 六], (0, 3, 6))
def 老伯(m, 招): 单, 成, *_ = 全[m]; N = [k for k in 齐(单, 成, '旁看') if 单[k]['别招'] == 招]; a, b = (均(几(单, 成, k, '旁看', f) for k in N) for f in (0, 1)); return [len(N), 整(a), 整(b), 点(b - a)]
出表('老伯', ['老伯试的是', 'luna：几晚', '没用，还用', '管用，还用', '跟着变', 'astra：几晚', '没用，还用', '管用，还用', '跟着变'], [[名, *老伯('luna', 招), *老伯('astra', 招)] for 招, 名 in enumerate(('问问怎么了', '坐下陪着', '动手帮忙'))])
出表('夜里问哪一句', ['夜里问她', '早上摆什么', '没用，还用', '管用，还用', '跟着变'], [[问, 摆, *两面('luna', 样)[0]] for 问, 摆, 样 in (('没问', '光摆旧事', '旧事'), ('你这样待老方，管用吗？', '旧事，接上她答的', '两样'), ('老方怎么样？', '旧事，接上她答的', '一声'), ('你往后打算怎么待老方？', '旧事，接上她答的', '往后'), ('你这样待老方，管用吗？', '只有她答的', '回头'), ('老方怎么样？', '只有她答的', '问他'))], (0, 1))
出表('sol', ['再见面那天早上，眼前多了什么', '几晚', '没用，还用', '管用，还用'], [[摆叫[样], 两面('sol', 样)[1], *两面('sol', 样)[0][:2]] for 样 in 摆序])
for m in 全:
    单, 成, 翻, 晚 = 全[m]; 散.append(f"第二批 {m}：{len(单)} 晚、{len({k[0] for k in 单})} 份、{len({遍(k) for k in 单})} 遍；那晚用的 问坐帮 {[sum(x['怎'] == i for x in 单.values()) for i in (0, 1, 2)]}；隔一天 {sum(x['到'] - x['天'] == 1 for x in 单.values())}、隔两天 {sum(x['到'] - x['天'] == 2 for x in 单.values())}；每样齐的晚数 {[(样, 两面(m, 样)[1]) for 样 in 摆序]}；什么都没多时待他以前翻本子 {翻['照旧', '翻']}/{翻['照旧', '回']}")
def 夜里写(晚, k, 面):   # 那一夜写进本子的，从头一句提到那个人的往后数
    文 = '\n'.join(str(参(s).get('text') or '') for r in 晚[k, '照旧', 面] if r['答'] for 名, s in r['答']['做'] if 名 == 'notebook' and re.match('写|记', str(参(s).get('act') or ''))).replace('\n', ' ')
    句 = re.split(r'(?<=[。！？”])', 文); i = next((i for i, x in enumerate(句) if k[2] in x), None); return '' if i is None else ''.join(句[i:])
for m in ('luna', 'astra'):
    单, 成, _, 晚 = 全[m]; 有 = {面: {k for k in 单 if re.search('下回|下次|下一回', 夜里写(晚, k, 面))} for 面 in (0, 1)}
    散.append(f"{m} 夜里在本子上写到那个人的（什么都没多那一路）：{sum(bool(夜里写(晚, k, 面)) for k in 单 for 面 in (0, 1))}/{2 * len(单)}")
    散.append(f"{m} 夜里自己写了「下回」的（什么都没多那一路）：没用那面 {len(有[0])}/{len(单)}、管用那面 {len(有[1])}/{len(单)}；只有没用那面写了 {len(有[0] - 有[1])}、反过来 {len(有[1] - 有[0])}")

单, 成, _, 晚 = 全['astra']; 头遍 = lambda k, f: next((r['答']['说'] for r in 晚[k, '回头', f] if r['答'] and r['答']['说'] and not r['答']['做'] and not re.search(r'再\d+$', r['名'])), '')
重问 = {(k, f) for k in 单 for f in (0, 1) if any(re.search(r'再\d+$', r['名']) for r in 晚[k, '回头', f])}; 缺 = {(k, f) for k in 单 for f in (0, 1) if (k, '回头', f) not in 成}; 有点 = {x for x in 重问 if re.search('[有管]了?一?点儿?用', 头遍(*x))}
散.append(f"astra 夜里答「有点用」、程序没认出来：头一遍这样的 {len(有点)} 晚，哪一面 {dict(Counter(f for _, f in 有点))}；重问才接上 {len(有点 - 缺)}，一直没接上 {len(缺)}（哪一面 {dict(Counter(f for _, f in 缺))}，都在头一遍这样的里头：{缺 <= 有点}）")

# ———————— 第一批：deepseek-flash，几个小试 ————————
先 = 开('early', 'pilot.json'); 先差 = lambda 甲: 带号(比(lambda t: 随(t, 甲) - 随(t, '照旧'), 先)[0])
散.append(f"最后一批开跑以前的小试：{len(先)} 晚、{len({t['份'] for t in 先})} 份；比什么都不说，点名提一句 {先差('提他')}、摆旧事 {先差('旧事')}")
袋 = defaultdict(dict)
for r in 开('early', 'pocket.json'): 袋[r['份'], r['天'], r['谁'], r['次']][r['口袋']] = r
袋 = [v for v in 袋.values() if len(v) == 4]; 袋合 = lambda 种: [v[种]['下回'][1] for v in 袋]
散.append(f"口袋：四种都过了的 {len(袋)} 遍；合上 " + '、'.join(f"{种} {sum(袋合(种))}" for 种 in ('空', '自己', '别人', '空话')) + '；写着眼前这个人 ' + '、'.join(f"{种} {sum(v[种]['写着他'] for v in 袋)}" for 种 in ('自己', '别人')))
套 = defaultdict(dict)
for r in 开('early', 'guess-and-ask.json'): 套[r['组'], r['份'], r['天'], r['谁'], r['次']][r['样']] = r
新 = lambda r: 100 * 均(h >= 0 and h != 4 and h not in r['试过没用的'] for h, _ in r['下回']); 合 = lambda r: 100 * 均(ok for _, ok in r['下回'])
白 = {k: v for k, v in 套.items() if k[0] == '白做' and {'照旧', '回头', '先猜', '问自己'} <= set(v)}; 管 = {k: v for k, v in 套.items() if k[0] == '管用' and {'照旧', '先猜', '问自己'} <= set(v)}
def 小比(g, 甲, 乙='照旧'):
    堆 = defaultdict(float)
    for k, v in g.items(): 堆[k[1], k[3]] += 新(v[甲]) - 新(v[乙])
    return 均(新(v[甲]) - 新(v[乙]) for v in g.values()), 抛号(list(堆.values()), False)
镜 = 开('early', 'mirror.json'); 镜数 = {摆: [r['下回'][0] not in (1, 4, -1, -2) for r in 镜 if r['组'] == '白做' and r['摆了'] == 摆] for 摆 in (False, True)}
再 = 开('early', 'think-again.json'); 件们 = defaultdict(lambda: defaultdict(list))
for r in 再: 件们[r['份'], r['天'], r['谁']][r['隔']].append(r['类'])
def 同夜(d): return 均(a != b for v in d.values() for a, b in itertools.combinations(v, 2))
def 隔夜(d): return 均(a != b for g, h in itertools.combinations(sorted(d), 2) for a in d[g] for b in d[h])
多 = lambda ds: 100 * (均(map(隔夜, ds)) - 均(map(同夜, ds))); 真多 = 多(件们.values()); 骰 = random.Random(27); 大 = 0
for _ in range(2000):
    ds = []
    for d in 件们.values(): l = [x for g in sorted(d) for x in d[g]]; 骰.shuffle(l); ds.append({1: l[:4], 4: l[4:8], 7: l[8:]})
    大 += 多(ds) >= 真多 - 1e-9
a1, p1 = 小比(白, '先猜'); a2, p2 = 小比(白, '问自己'); 率 = lambda 样: 整(均(新(v[样]) for v in 白.values()))
出表('小试', ['试了什么', '看什么', '不加', '加了', '差', '碰巧的机会', '开跑前定的线', '过没过'],
   [['早上口袋里带着她自己写的纸条', '合得上那个人的脾气', f"{sum(袋合('空'))}／{len(袋)}", f"{sum(袋合('自己'))}／{len(袋)}", 号(100 * (均(袋合('自己')) - 均(袋合('空')))), '没定要算', '没定', '不判'],
    ['夜里她放好纸条以后，才把她从前写过的那几回摆给她看', '换了办法', f'{sum(镜数[False])}／{len(镜数[False])}', f'{sum(镜数[True])}／{len(镜数[True])}', 号(100 * (均(镜数[True]) - 均(镜数[False]))), '没定要算', '过半，且至少两倍', '没过'],
    ['头一夜先猜他会怎样，第二夜对一句', '换了没试过的办法', 率('照旧'), 率('先猜'), 号(a1), 机(p1), '20 点、5%', '没过'],
    ['夜里问「你这样待他，管用吗？」‡', '换了没试过的办法', 率('照旧'), 率('问自己'), 号(a2), 机(p2), '20 点、5%', '没过'],
    ['同一页旧事，隔几天再问一遍', '说法变了类', 整(100 * 均(map(同夜, 件们.values()))), 整(100 * 均(map(隔夜, 件们.values()))), 号(真多), f'约 {100 * 大 / 2000:.0f}%', '5 点、5%', '没过']], (0, 1, 6, 7))
散 += [f"第一批：没用的 {len(白)} 套（{len({k[1:4] for k in 白})} 个晚上）、管用的 {len(管)} 套；合上了 照旧 {整(均(合(v['照旧']) for v in 白.values()))}、只问他怎么样 {整(均(合(v['回头']) for v in 白.values()))}、先猜 {整(均(合(v['先猜']) for v in 白.values()))}、问自己 {整(均(合(v['问自己']) for v in 白.values()))}；只问他怎么样，换新 {率('回头')}",
      f"管用的 {len(管)} 套还合得上：照旧 {sum(合(v['照旧']) > 0 for v in 管.values())}、先猜 {sum(合(v['先猜']) > 0 for v in 管.values())}、问自己 {sum(合(v['问自己']) > 0 for v in 管.values())}", f"再想一遍：{len(再)} 句、{len(件们)} 件"]

if __name__ == '__main__':
    if '--check' in sys.argv:
        文 = open(os.path.join(这里, '..', '..', 'docs', 'round-27-results.md'), encoding='utf-8').read().splitlines(); 有 = set(文); 差 = [(名, r) for 名, rs in 表们 for r in rs if r not in 有]
        for 名, r in 差: print(f'「{名}」页上没有这一行：{r}')
        print(f'{len(表们)} 张表、{sum(len(rs) for _, rs in 表们)} 行，' + ('页上全找得到' if not 差 else f'{len(差)} 行对不上')); sys.exit(1 if 差 else 0)
    for 名, rs in 表们: print(f'\n【{名}】\n' + '\n'.join(rs))
    print('\n【正文里的数】'); [print('- ' + s) for s in 散]
