# 交包之前再看一眼：魔搭上那七个模型的文件，还是不是记指纹时的那一份。只读公开的文件清单，不下模型。用法：python files24.py <包的目录，里面有 expect.json>
# 换过一个，显卡那边就会反复重下、最后停下，白开一次机器。退出码 0 才交。
import json, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.stdout.reconfigure(encoding='utf-8'); want = json.loads((Path(sys.argv[1]) / 'expect.json').read_text(encoding='utf-8'))['files']
def listing(repo):
    for i in range(5):
        try: return {f['Path']: f for f in json.loads(urllib.request.urlopen(urllib.request.Request(f'https://www.modelscope.cn/api/v1/models/{repo}/repo/files?Revision=master&Recursive=true', headers={'User-Agent': 'curl/8'}), timeout=30).read())['Data']['Files']}
        except Exception as e: err = e; time.sleep(1 + i)
    raise err
with ThreadPoolExecutor(4) as ex: now = dict(zip(want, ex.map(listing, want)))
bad = 0
for r, fs in want.items(): off = [f['Path'] for f in fs if (now[r].get(f['Path'], {}).get('Sha256'), now[r].get(f['Path'], {}).get('Size')) != (f['Sha256'], f['Size'])]; bad += len(off); print('OK ' if not off else 'BAD', r, f"{len(fs)} 个文件，{sum(f['Size'] for f in fs) / 1e9:.1f} GB", '换过的：' + '、'.join(off) if off else '')
print('没过', bad); sys.exit(bool(bad))
