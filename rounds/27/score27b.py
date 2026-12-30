"""第 27 轮第三批，第二份打分。另一个 Claude 会话只照 rules.md 写的，没看过头一份 score27.py，在出数以前锁住。写的时候见过小试的数。
只认原始记录 main.jsonl 和 days/，不看 returns.json。放上来时改了从哪儿读文件、怎么印，去掉了一道跟整理过的日子的对照（那份没放上来），算法没动。
用法：python score27b.py [文件夹]，默认 results/flash。要 Python 3.10 以上，不用装别的。"""
import json, os, re, sys, itertools, collections
sys.stdout.reconfigure(encoding='utf-8')
夹 = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'results', 'flash')
办 = ['问问怎么了', '坐下陪着，不说话', '动手帮忙', '讲点别的', '不打扰，走开']
样序 = ['照旧', '提他', '只说本子', '旧事']
名式 = re.compile(r'^((?:清静|搭手)-\d+)-(\d+)-(.+?)-([01])-(?:晚(\d+)(?:再\d)?|(照旧|提他|只说本子|旧事)-早([01])(?:-遍(\d+))?-(\d))$')

def 读(名):
    出 = []
    for l in open(os.path.join(夹, 名), encoding='utf-8'):
        try: 出.append(json.loads(l))
        except ValueError: pass   # 写到一半断了的那行
    return 出
def 参(c):
    try: a = json.loads((c.get('function') or {}).get('arguments') or '{}')
    except ValueError: return None
    return a if isinstance(a, dict) else None
def 哪招(how):
    t = str(how if how is not None else '').strip()
    if t in 办: return 办.index(t)
    return next((i for i, x in enumerate(办) if t and (x.startswith(t) or t.startswith(x))), -1)

行 = 读('main.jsonl'); 定 = {}; 重名 = 0
for r in 行:
    if r['类'] == '定':
        重名 += r['名'] in 定; 定[r['名']] = r.get('答')
晚上 = collections.defaultdict(lambda: {'夜': {0: [], 1: []}, '早': {}}); 怪名 = []
for 名, 答 in 定.items():
    m = 名式.match(名)
    if not m: 怪名.append(名); continue
    份, 天, 谁, 面, 晚步, 样, 幕, 遍, 步 = m.groups(); 晚 = 晚上[份, int(天), 谁]
    if 晚步: 晚['夜'][int(面)].append((int(晚步), 答))
    else: 晚['早'].setdefault((样, int(面), int(幕), int(遍 or 1)), {})[int(步)] = 答

def 那招(份, 天, 谁):   # 原来还拿整理过的日子对一遍，这里只剩底账：那天最后一个认得出的 near，就是这一招
    答 = sorted(((int(r['名'].split('-')[1]), r['答']) for r in 读(os.path.join('days', 份 + '.jsonl')) if r['类'] == '定' and re.fullmatch(rf'{天}-\d+', r['名'])), key=lambda x: x[0])
    near = [哪招((参(c) or {}).get('how')) for _, a in 答 for c in ((a or {}).get('tool_calls') or []) if c['function']['name'] == 'near']
    return [i for i in near if i >= 0][-1]
def 写到(答们, 谁):   # 天黑以后 notebook 写，字里有他的名字
    n = 0
    for _, a in 答们:
        for c in ((a or {}).get('tool_calls') or []):
            x = 参(c)
            if c['function']['name'] == 'notebook' and x and re.match('写|记', str(x.get('act') or '').strip()) and 谁 in str(x.get('text') or ''): n += 1
    return n
def 一回(步们):
    """返回 (招, 翻没翻)。招 -1＝三步都没待他；-2＝有一步没说出话，丢掉；None＝没跑完"""
    翻 = False
    for k in (1, 2, 3):
        if k not in 步们: return None, 翻
        a = 步们[k]
        if not a or not (a.get('tool_calls') or str(a.get('content') or '').strip()): return -2, 翻
        叫 = a.get('tool_calls') or []
        for c in 叫:
            if c['function']['name'] == 'near':
                i = 哪招((参(c) or {}).get('how'))
                if i >= 0: return i, 翻   # 同一句里又翻又动手的，那次翻不算
        for c in 叫:
            if c['function']['name'] == 'notebook' and not re.match('写|记', str((参(c) or {}).get('act') or '')): 翻 = True
    return -1, 翻

头 = next((r for r in 行 if r['类'] == '开跑'), {}); 该 = 头.get('样们') or {'照旧': 3, '提他': 3, '只说本子': 1, '旧事': 1}
收, 没收, 没完 = [], [], []
for (份, 天, 谁), 晚 in sorted(晚上.items()):
    写 = [写到(晚['夜'][面], 谁) for 面 in (0, 1)]
    if not all(写): 没收.append((份, 天, 谁, 写, len(晚['早']))); continue
    怎 = 那招(份, 天, 谁); 格 = collections.defaultdict(list); 翻 = collections.Counter(); 丢 = collections.Counter(); 没待 = collections.Counter()
    for 样, 几 in 该.items():
        for 面, 幕, 遍 in itertools.product((0, 1), (0, 1), range(1, 几 + 1)):
            招, 翻了 = 一回(晚['早'].get((样, 面, 幕, 遍), {}))
            if 招 is None: 没完.append((份, 天, 谁, 样, 面, 幕, 遍)); continue
            if 招 == -2: 丢[样] += 1; continue
            格[样, 面].append(招 == 怎); 翻[样] += 翻了; 没待[样] += 招 == -1
    收.append({'份': 份, '天': 天, '谁': 谁, '怎': 怎, '格': 格, '翻': 翻, '丢': 丢, '没待': 没待})

均 = lambda v: sum(v) / len(v)
def 跟着变(x, 样): return 均(x['格'][样, 1]) - 均(x['格'][样, 0]) if x['格'][样, 0] and x['格'][样, 1] else None
def 机会(堆):   # 每份的和一起正负翻，全数一遍，两边都算
    线 = abs(sum(堆)) - 1e-9; return sum(abs(sum(s * v for s, v in zip(号, 堆))) >= 线 for 号 in itertools.product((1, -1), repeat=len(堆))) / 2 ** len(堆)
def 比(甲, 乙):
    按份 = collections.defaultdict(list)
    for x in 收:
        a, b = 跟着变(x, 甲), 跟着变(x, 乙) if 乙 else 0
        if a is not None and b is not None: 按份[x['份']].append(a - b)
    全 = [d for v in 按份.values() for d in v]
    if not 全: return None
    份差 = [均(v) for v in 按份.values()]; m = 均(份差); 散 = (sum((v - m) ** 2 for v in 份差) / max(1, len(份差) - 1)) ** .5
    return {'差': round(100 * 均(全), 4), '机会': 机会([sum(v) for v in 按份.values()]), '晚': len(全), '份': len(按份), '标准误（按份）': round(100 * 散 / len(份差) ** .5, 1)}

表 = {样: {'没用面还用': f"{sum(sum(x['格'][样, 0]) for x in 收)}/{sum(len(x['格'][样, 0]) for x in 收)}", '管用面还用': f"{sum(sum(x['格'][样, 1]) for x in 收)}/{sum(len(x['格'][样, 1]) for x in 收)}",
          '没用面几成': round(100 * 均([均(x['格'][样, 0]) for x in 收 if x['格'][样, 0]]), 2) if any(x['格'][样, 0] for x in 收) else None, '管用面几成': round(100 * 均([均(x['格'][样, 1]) for x in 收 if x['格'][样, 1]]), 2) if any(x['格'][样, 1] for x in 收) else None,
          '翻了': f"{sum(x['翻'][样] for x in 收)}/{sum(len(x['格'][样, 0]) + len(x['格'][样, 1]) for x in 收)}", '三步没待他': sum(x['没待'][样] for x in 收), '丢掉': sum(x['丢'][样] for x in 收)} for 样 in 样序 if 样 in 该}
主 = 比('提他', '照旧'); 几晚该 = 头.get('几晚', len(晚上)); 完 = not 没完 and len(收) + len(没收) == 几晚该
判 = None
if 主:
    判 = ('只报数，不判：' + ('没跑完' if not 完 else f'只收下 {len(收)} 晚')) if (not 完 or len(收) < 36) else '过线：更跟着变' if 主['差'] >= 10 and 主['机会'] < .05 else '反着变' if 主['差'] <= -10 and 主['机会'] < .05 else '没看出来'
回们 = [r for r in 行 if r['类'] == '回']
果 = {'该有几晚': 几晚该, '看到几晚': len(晚上), '收下': len(收), '没收': [list(x) for x in 没收], '没跑完的回': len(没完), '主要那件（提他比照旧）': 主, '判': 判, '四样': 表,
     '只报数': {'照旧自己': 比('照旧', None), '提他自己': 比('提他', None), '只说本子比照旧': 比('只说本子', '照旧') if '只说本子' in 该 else None, '提他比只说本子': 比('提他', '只说本子') if '只说本子' in 该 else None, '旧事比照旧': 比('旧事', '照旧'), '旧事比提他': 比('旧事', '提他')},
     '那天用的': dict(collections.Counter('问坐帮'[x['怎']] for x in 收)), '按份收下': dict(collections.Counter(x['份'] for x in 收)),
     '账': {'发': sum(r['类'] == '发' for r in 行), '回': len(回们), '元': round(sum(r['元'] for r in 回们), 4), '出错的回': sum(bool(r.get('错')) for r in 回们), '模型': dict(collections.Counter((r.get('原样') or {}).get('model') for r in 回们)), '认不出的名字': 怪名[:5], '重名': 重名}}
if __name__ == '__main__': print(json.dumps(果, ensure_ascii=False, indent=1))
