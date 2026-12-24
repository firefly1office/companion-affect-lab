#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 第 24 轮的启动脚本，和第 23 轮的一样，只换了名字。只管三件事：后台开跑、每 5 分钟存一个能下载的包、断了或换了机器从包接着跑。
# 开跑、看进度、断了接着跑，都是这一条：python r24/go.py

import hashlib
import os
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOME = HERE.parent
RESULTS = HERE / "results"
SAVE = HOME / "r24-save.zip"
LOG = HERE / "run.log"
# 锁放在本机的临时目录：工作目录可能是网络盘，不一定支持加锁
LOCK = Path(tempfile.gettempdir()) / f"r24-{hashlib.sha256(str(HERE).encode()).hexdigest()[:12]}.lock"
EVERY = float(os.environ.get("R24_SAVE_EVERY", "300"))
EXTRA = os.environ.get("R24_EXTRA", "").split()
lock = threading.Lock()
owed = threading.Event()  # 主要的部分算完了，可是包还没存成
MAIN = "==== 主要的部分全算完了！现在就把 r24-save.zip 下载到桌面。后面是加量的，会自己接着跑 ===="


def say(text):
    print(text, flush=True)


def grab():
    """拿锁。拿到了返回那个文件，拿不到返回 None。锁跟着打开的文件走，后台那份和显卡脚本都接着拿，全退出了才松开，所以开不出两份。"""
    f = open(LOCK, "a+b")
    try:
        if os.name == "nt":  # 只在本机试跑时用
            import msvcrt

            f.seek(0)
            try:
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                raise BlockingIOError
        else:
            import fcntl

            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        f.close()
        return None
    return f


def busy():
    f = grab()
    if f:
        f.close()
    return f is None


def save(quiet=True):
    """存不成不影响计算，说一声，返回存没存成。"""
    try:
        with lock:
            files = [p for p in sorted(RESULTS.rglob("*")) if p.is_file() and p.suffix != ".tmp"] if RESULTS.exists() else []
            if not files:
                return True
            tmp = SAVE.with_name("r24-save.tmp")
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
                for p in files:
                    raw = p.read_bytes()
                    # 正写到一半的那行不要
                    z.writestr("results/" + p.relative_to(RESULTS).as_posix(), raw[:raw.rfind(b"\n") + 1] if p.suffix == ".jsonl" else raw)
            os.replace(tmp, SAVE)
        if not quiet:
            say(f"已存好：{SAVE}（{SAVE.stat().st_size // 1024} KB）")
        return True
    except Exception as e:
        say(f"这次没存成，计算不受影响，过会儿再存：{e}")
        return False


def whole(raw):
    return raw[:raw.rfind(b"\n") + 1]


def restore():
    """上传时重名会变成 r24-save(1).zip 之类，都认。一份是另一份的开头，就取长的；对不上，说明是分别跑出来的，停下让人挑。
    打不开、写不进去，也都停下，不开跑：不然会拿少的盖掉多的。"""
    bad = []
    for z_path in sorted(p for p in {*HOME.glob("r24-save*.zip"), *HERE.glob("r24-save*.zip")} if p.is_file()):
        try:
            with zipfile.ZipFile(z_path) as z:
                if z.testzip():
                    raise zipfile.BadZipFile
                for info in z.infolist():
                    parts = info.filename.split("/")
                    if info.is_dir() or parts[0] != "results" or ".." in parts or len(parts) != 3 or not parts[2].endswith((".jsonl", ".json")):
                        continue
                    dest, new = RESULTS / parts[1] / parts[2], z.read(info)
                    if parts[2].endswith(".jsonl"):
                        new, old = whole(new), whole(dest.read_bytes()) if dest.exists() else b""
                        if old.startswith(new):
                            continue
                        if not new.startswith(old):
                            say(f"{z_path.name} 里的 {parts[1]}/{parts[2]} 和这台机器上的不是同一次跑出来的，没敢合。留下要用的那份，把另一份移走，再执行一次。")
                            sys.exit(1)
                    elif dest.exists():
                        continue
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    tmp = dest.with_name(dest.name + ".tmp")
                    tmp.write_bytes(new)
                    os.replace(tmp, dest)
                    say(f"从 {z_path.name} 接上：{parts[1]}/{parts[2]}")
        except (zipfile.BadZipFile, EOFError, OSError) as e:
            bad.append(f"{z_path.name}（{e or '包是坏的'}）")
    if bad:
        say(f"没开跑。这几个存档没能接上：{'、'.join(bad)}。还在上传，就等传完再执行一次；不要它了，就把它删掉再执行一次。")
        sys.exit(1)


def saver():
    while True:
        time.sleep(EVERY)
        if save() and owed.is_set():
            owed.clear()
            say(MAIN)


def worker():
    threading.Thread(target=saver, daemon=True).start()
    keep = {} if os.name == "nt" else {"pass_fds": [int(os.environ["R24_LOCK_FD"])]}
    p = subprocess.Popen([sys.executable, "-u", str(HERE / "run_r24.py"), *EXTRA], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **keep)
    for raw in p.stdout:
        line = raw.decode("utf-8", "replace").rstrip()
        # 下载时的进度条一秒刷好几行，不往记录里写
        if "\r" in line or "%|" in line or line.startswith(("Downloading", "Processing")):
            continue
        say(line)
        if "这一步做完了" in line:
            save(quiet=False)
        if line == "==主要的部分做完==":
            if save(quiet=False):
                say(MAIN)
            else:
                owed.set()
                say("主要的部分全算完了，可是包还没存成。先别下载，也别关实例；存成了会再说一声。")
    code = p.wait()
    ok = save(quiet=False) or save(quiet=False)
    where = "r24-save.zip 里" if ok else "r24/results 文件夹里（包没存成，先别关实例）"
    if code:
        say(f"停下了，原因看上面。已经算完的都在 {where}，同一条命令再跑一次会接着来。")
        sys.exit(code)
    say("==== 全部跑完。把 r24-save.zip 下载到桌面，再关实例。 ====" if ok else f"==== 全部跑完，结果在 {where} ====")


def main():
    if "--worker" in sys.argv:
        if os.name == "nt":  # Windows 上锁传不过去，后台那份自己拿
            for _ in range(100):
                mine = grab()
                if mine:
                    break
                time.sleep(0.1)
            else:
                sys.exit("拿不到锁")
        return worker()
    mine = grab()
    if mine is None:
        say("已经在跑，下面接着看进度。")
    else:
        restore()
        env, keep = dict(os.environ), {}
        if os.name == "nt":
            mine.close()
        else:
            env["R24_LOCK_FD"], keep = str(mine.fileno()), {"pass_fds": [mine.fileno()]}
        with open(LOG, "ab") as log:
            p = subprocess.Popen([sys.executable, "-u", str(Path(__file__).resolve()), "--worker"], env=env,
                                 stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True, **keep)
        say("开跑了。")
        if os.name == "nt":
            while p.poll() is None and not busy():
                time.sleep(0.1)
        else:
            mine.close()
    say(f"每 {EVERY / 60:g} 分钟存一次 {SAVE}，隔一阵右键下载一份，实例没了也能接着跑。")
    pos = max(0, LOG.stat().st_size - 1500)
    while True:
        live = busy()
        with open(LOG, "rb") as f:
            f.seek(pos)
            new = f.read()
        pos += len(new)
        if new:
            sys.stdout.write(new.decode("utf-8", "replace"))
            sys.stdout.flush()
        if not live:
            return
        time.sleep(1)


if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8")
        except Exception:
            pass
    try:
        main()
    except KeyboardInterrupt:
        say("\n只是不看进度了，它还在跑。")
