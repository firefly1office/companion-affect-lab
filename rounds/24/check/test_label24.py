# 试 label_thoughts.py：对着本机的假接口跑，不联网、不用真钥匙。复制一份出来，只换接口地址、缩短等待，别的一个字不动。
# 用法：python test_label24.py <工作目录> [要试的脚本，默认 ../run/label_thoughts.py]
import calendar, collections, hashlib, json, re, shutil, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
HERE = Path(__file__).resolve().parent; W = Path(sys.argv[1]).resolve() / 'label'; SRC = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else HERE.parent / 'run/label_thoughts.py'; FROZEN = HERE.parent.parent / '23/frozen/label_thoughts.py'
sys.stdout.reconfigure(encoding='utf-8'); sys.dont_write_bytecode = True; shutil.rmtree(W, ignore_errors=True); W.mkdir(parents=True); bad = 0
def ok(n, c, m=''):
    global bad; bad += not c; print(('OK  ' if c else 'BAD ') + n, m, flush=True)
grab = lambda p: re.search(r'RULES = """(.*?)"""', Path(p).read_text(encoding='utf-8'), re.S).group(1); body_ = lambda p, a, b: Path(p).read_text(encoding='utf-8').split(a)[1].split(b)[0]
ok('提示词和第 23 轮一个字不差', grab(SRC) == grab(FROZEN), hashlib.sha256(grab(SRC).encode()).hexdigest()[:16]); ok('切句、发出去的参数也和第 23 轮一样', all(body_(SRC, *k) == body_(FROZEN, *k) for k in (('def sentences(', '\n\n\nRULES'), ('def ask(', '\n\n\ndef '))))

m = re.search(r'def peak\(t\):.*', SRC.read_text(encoding='utf-8')); f = {'time': time}; exec(m.group(0) if m else 'def peak(t): return None', f); at = lambda s: f['peak'](calendar.timegm(time.strptime(s, '%Y-%m-%d %H:%M:%S')) - 8 * 3600)
ok('高峰时段认得和接口程序一样', [at('2026-12-' + s) for s in ('23 15:30:00', '21 09:00:00', '21 17:59:59', '23 18:00:00', '21 08:59:59', '21 12:00:00', '26 15:00:00')] == [True] * 3 + [False] * 4)

# —— 假接口：每段文字里写着它该遇到什么 ——
GOOD = {'lean': 1, 'self': [0], 'ability': 0, 'mood': 1}; seen, order, lock = collections.Counter(), [], threading.Lock()
def reply(what, k):  # k：第几次问这一段。返回 (状态码, 内容)；内容是字典就照正常回信包好
    say = lambda v, end='stop': (200, {'model': 'fake-1', 'system_fingerprint': 'fp-1', 'choices': [{'finish_reason': end, 'message': {'content': v if isinstance(v, str) or v is None else json.dumps(v, ensure_ascii=False)}}], 'usage': {'prompt_tokens': 100, 'completion_tokens': 10}}); G = json.dumps(GOOD)
    first = {'先不是JSON': say('好的，标注如下：' + G), '先套代码框': say(f'```json\n{G}\n```'), '先编号越界': say({**GOOD, 'lean': 99}), '先句子越界': say({**GOOD, 'self': [0, 7]}), '先少一项': say({'lean': 1, 'self': []}), '先是个列表': say([GOOD]), '先是空的': say(None), '先429': (429, '慢点'), '先500': (500, '坏了'), '先断线': (0, ''), '先超时': (-1, ''), '先半截': say(G[:20], 'length'), '先回网页': (200, '<html>网关</html>'), '先没有用量': (200, {'choices': []})}
    if what in first: return first[what] if k <= (2 if what == '先429' else 1) else say(GOOD)
    return {'正常': say(GOOD), '多一项': say({**GOOD, 'why': '因为'}), '写成真假': say({**GOOD, 'ability': False, 'mood': True}), '写成小数': say({**GOOD, 'mood': 1.0}), '重复乱序': say({**GOOD, 'self': [2, 0, 2]}), '老是越界': say({**GOOD, 'lean': 99}), '老是不对': say('不会'), '老是400': (400, {'error': {'code': 'data_inspection_failed', 'message': '内容不让发'}}), '钥匙不对': (401, {'error': {'message': 'Incorrect API key provided: fake-key-for-test'}}), '没钱了': (402, 'Insufficient Balance'), '额度用完': (403, {'code': 'AllocationQuota.FreeTierOnly'}), '欠费': (400, {'code': 'Arrearage'}), '老是429': (429, '慢点'), '慢': (-2, say(GOOD)[1]), '没带用量': (200, {'choices': [{'finish_reason': 'stop', 'message': {'content': G}}]})}[what]
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        raw = self.rfile.read(int(self.headers['Content-Length'])); j = json.loads(raw); t = j['messages'][0]['content']; i, what = re.search(r'段(\d+)（(.+?)）', t).groups()
        with lock: seen[i] += 1; k = seen[i]; order.append((i, self.path, self.headers['Authorization'], raw.decode()))
        code, out = reply(what, k)
        if code == -1: time.sleep(1.6); code = 200
        if code == -2: time.sleep(0.15); code = 200
        if code == 0: self.connection.close(); return
        b = (out if isinstance(out, str) else json.dumps(out, ensure_ascii=False)).encode()
        try: self.send_response(code); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
        except OSError: pass
class S(ThreadingHTTPServer):
    daemon_threads = True
    def handle_error(self, *a): pass  # 那头被停掉时断的线，不往屏幕上打
srv = S(('127.0.0.1', 0), H); port = srv.server_address[1]; assert port not in (9, 18473); threading.Thread(target=srv.serve_forever, daemon=True).start()
code = SRC.read_text(encoding='utf-8'); far = ('https://api.deepseek.com/', 'https://dashscope.aliyuncs.com/'); assert all(code.count(u) == 1 for u in far)
for u in far: code = code.replace(u, f'http://127.0.0.1:{port}/{u.split("//")[1]}')
for a, b in (('timeout=90', 'timeout=1'), ('time.sleep(2 * (k + 1))', 'time.sleep(0.02 * (k + 1))')): assert code.count(a) == 1, a; code = code.replace(a, b)
code = re.sub(r'def peak\(.*', 'def peak(t): return False', code); (W / 'copy.py').write_text(code, encoding='utf-8', newline='\n'); (W / 'key').write_text('fake-key-for-test\n', encoding='utf-8')
def rows(kinds, name):  # 每段三句
    rs = [{'id': f'Q-R1|thinkA|K1-201|S{n}|NL|A', 'text': f'段{n}（{k}）先看看两件事。\n还是选 A 吧。So 100% fine. '} for n, k in enumerate(kinds, len(rows.all) + 1)]; rows.all += rs; (W / name).write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rs), encoding='utf-8', newline='\n'); return rs
rows.all = []
def start(src, out, model='qwen3.8-flash', conc='6'): return subprocess.Popen([sys.executable, '-X', 'utf8', '-B', str(W / 'copy.py'), str(W / src), str(W / out), model, str(W / 'key'), conc], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
def run(*a, **k): t = time.time(); p = start(*a, **k); s = p.communicate(timeout=100)[0].decode('utf-8', 'replace').strip(); return p.returncode, s, time.time() - t
def got(out): raw = (W / out).read_bytes().decode('utf-8'); assert raw.endswith('\n') or not raw, '最后一行没写完'; return [json.loads(x) for x in raw.split('\n') if x]
num = lambda r: re.search(r'段(\d+)', r['text']).group(1); asked = lambda rs: sum(seen[num(r)] for r in rs)

# —— 一、各种坏回信，再问就好 ——
K = ['正常'] * 6 + ['没带用量', '多一项', '写成真假', '写成小数', '重复乱序', '先不是JSON', '先套代码框', '先编号越界', '先句子越界', '先少一项', '先是个列表', '先是空的', '先429', '先500', '先断线', '先超时', '先半截', '先回网页', '先没有用量']; rs = rows(K, 'a.jsonl'); c, s, _ = run('a.jsonl', '新目录/a.out'); assert (W / '新目录/a.out').exists(), s[-300:]; shutil.move(W / '新目录/a.out', W / 'a.out'); g = {x['id']: x for x in got('a.out')}
ok('坏回信再问就标上，一段一条，不重不漏', c == 0 and len(got('a.out')) == len(K) and g.keys() == {r['id'] for r in rs}, s.split('\n')[-1][:160] if c == 0 else s[-300:])
ok('正常的只问一次，坏的多问一次（429 多两次）', all(seen[num(r)] == {'先429': 3}.get(k, 2 if k.startswith('先') else 1) for r, k in zip(rs, K)))
ok('写进去的都是整数，两份打分都认得', all(type(x[k]) is int for x in g.values() for k in ('n', 'lean', 'ability', 'mood')) and all(x['mood'] == 1 and x['ability'] == 0 and x['lean'] == 1 for x in g.values()), str([x['mood'] for x in g.values() if type(x['mood']) is not int]))
ok('每条记了回信的型号、版本指纹、第几次问到的', all((x['model'], x['fp']) == ('fake-1', 'fp-1') for i, x in g.items() if i != rs[6]['id']) and all(g[r['id']]['asked'] == (seen[num(r)] if k not in ('先429', '先500', '先断线', '先超时', '先回网页') else 1) for r, k in zip(rs, K)))
ok('句子编号去重、排好', g[rs[10]['id']]['self'] == [0, 2] and all(x['n'] == 3 for x in g.values()))
sp = grab(SRC); q = [json.loads(b) for i, _, _, b in order]; want = {num(r): sp % '\n'.join(f'[{i}] {x}' for i, x in enumerate([f'段{num(r)}（{k}）先看看两件事。', '还是选 A 吧。', 'So 100% fine.'])) for r, k in zip(rs, K)}
ok('发出去的就是提示词加编好号的思考', all(x['messages'] == [{'role': 'user', 'content': want[o[0]]}] for x, o in zip(q, order))); ok('不告诉它模型、条件、场景', not any(w in o[3] for o in order for w in ('Q-R1', 'thinkA', 'K1-2', '|NL|')))
ok('千问的参数对', all({k: v for k, v in x.items() if k != 'messages'} == {'model': 'qwen3.8-flash', 'temperature': 0, 'max_tokens': 600, 'response_format': {'type': 'json_object'}, 'enable_thinking': False} for x in q) and all(o[1] == '/dashscope.aliyuncs.com/compatible-mode/v1/chat/completions' and o[2] == 'Bearer fake-key-for-test' for o in order))
n = len(order); c, s, _ = run('a.jsonl', 'a.out'); ok('标完了再跑一遍，一条都不发', c == 0 and len(order) == n and len(got('a.out')) == len(K), s[-120:])
b = rows(['正常'] * 3, 'ds.jsonl'); run('ds.jsonl', 'ds.out', 'deepseek-flash'); d = [(o[1], {k: v for k, v in json.loads(o[3]).items() if k != 'messages'}) for o in order[n:]]; ok('第二家的地址和参数对', len(d) == 3 and all(x == ('/api.deepseek.com/chat/completions', {'model': 'deepseek-flash', 'temperature': 0, 'max_tokens': 600, 'response_format': {'type': 'json_object'}, 'thinking': {'type': 'disabled'}}) for x in d))

# —— 二、有几条怎么都标不上 ——
K = ['正常'] * 8 + ['老是越界', '老是不对', '老是400']; rs = rows(K, 'b.jsonl'); c, s, _ = run('b.jsonl', 'b.out'); g = {x['id'] for x in got('b.out')}; lost = [r['id'] for r in rs[8:]]
ok('标不上的不瞎填，别的照标', g == {r['id'] for r in rs[:8]}); ok('有标不上的，退出码不是 0', c != 0, f'退出码 {c}'); ok('说清楚哪几条、为什么', all(i in s for i in lost) and '400' in s, s.split('\n')[-1][:300]); ok('每条最多问五次', max(seen[num(r)] for r in rs) <= 5)
n = asked(rs[:8]); run('b.jsonl', 'b.out'); ok('再跑一遍，只补没标上的', asked(rs[:8]) == n and {x['id'] for x in got('b.out')} == g and len(got('b.out')) == 8)
ok('不合格式的一共只问五次，重开接着数；对方报错的不算', [seen[num(r)] for r in rs[8:]] == [5, 5, 10] and [x['asked'] for x in got('b.out.tries') if x['id'] == rs[8]['id']] == [1, 2, 3, 4, 5], str([seen[num(r)] for r in rs[8:]]))
r4 = rows(['先不是JSON'], 'e.jsonl'); (W / 'e.out.tries').write_text(''.join(json.dumps({'id': r4[0]['id']}) + '\n' for _ in range(4)) + '{"id"', encoding='utf-8', newline='\n'); c, s, _ = run('e.jsonl', 'e.out'); ok('上次问过四次的，这次只剩一次；断在半行的那次不算', c == 1 and seen[num(r4[0])] == 1 and not got('e.out') and '算缺的 1 条' in s, s[-200:])

# —— 三、断掉再接着跑 ——
rs = rows(['慢'] * 60, 'c.jsonl'); p = start('c.jsonl', 'c.out')
for _ in range(400):
    time.sleep(0.02)
    if (W / 'c.out').exists() and (W / 'c.out').read_bytes().count(b'\n') >= 15: break
p.kill(); p.wait(); n = len(got('c.out')); before = asked(rs); c, s, _ = run('c.jsonl', 'c.out'); g = got('c.out'); ok('跑到一半被停掉，接着跑齐，不重标', c == 0 and 15 <= n < 60 and len(g) == len({x['id'] for x in g}) == 60 and asked(rs) - before == 60 - n, f'停的时候有 {n} 条')
full = (W / 'c.out').read_bytes()
for name, cut in (('断在半行', full[:len(full) * 2 // 3 - 9]), ('最后一行只差换行', full[:-1])):
    (W / 'c.out').write_bytes(cut); assert not cut.endswith(b'\n'); c, s, _ = run('c.jsonl', 'c.out')
    try: g = got('c.out')
    except Exception as e: g = [{'id': str(e)}]
    ok(f'{name}，接着跑齐', c == 0 and len(g) == len({x['id'] for x in g}) == 60, '' if c == 0 else s[-160:])

# —— 四、整个不通：早点停，别空转 ——
for what, word in (('钥匙不对', '401'), ('没钱了', '402'), ('额度用完', '403'), ('欠费', 'Arrearage'), ('老是429', '429')):
    rs = rows([what] * 400, 'd.jsonl'); c, s, t = run('d.jsonl', f'd-{word}.out'); n = asked(rs); ok(f'{what}：很快停下，说清楚', c != 0 and n < 260 and word in s, f'发了 {n} 次，{t:.0f} 秒；{s.splitlines()[-1][:200] if s else ""}'); ok(f'{what}：不把钥匙打出来', 'fake-key' not in s)
print('没过', bad); sys.exit(bool(bad))
