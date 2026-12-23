#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 第 22 轮重跑用的启动脚本。run_r22.py 一个字没改，这里只管：先算主要的、边跑边存一个能下载的包、换了机器从包接着跑。
# 开跑、看进度、断了接着跑，都是这一条：python r22/go.py

import os
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOME = HERE.parent
RESULTS = HERE / "results"
SAVE = HOME / "r22-save.zip"
LOG = HERE / "run.log"
PID = HERE / "go.pid"
EVERY = float(os.environ.get("R22_SAVE_EVERY", "300"))
EXTRA = os.environ.get("R22_EXTRA", "").split()
STAGES = [("主要的部分", ["--parts", "chat,read,plain"]), ("想完再选（次要）", [])]
lock = threading.Lock()


def say(text):
    print(text, flush=True)


def save(quiet=True):
    with lock:
        files = [p for p in sorted(RESULTS.rglob("*")) if p.is_file()] if RESULTS.exists() else []
        if not files:
            return
        tmp = SAVE.with_name("r22-save.tmp")
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
            for p in files:
                z.writestr("results/" + p.relative_to(RESULTS).as_posix(), p.read_bytes())
        os.replace(tmp, SAVE)
    if not quiet:
        say(f"已存好：{SAVE}（{SAVE.stat().st_size // 1024} KB）")


def restore():
    # 上传时重名会变成 r22-save(1).zip 之类，都认；同一个文件取最长的那份。
    for z_path in sorted({*HOME.glob("r22-save*.zip"), *HERE.glob("r22-save*.zip")}):
        try:
            z = zipfile.ZipFile(z_path)
            bad = z.testzip()
        except zipfile.BadZipFile:
            bad = "整个包"
        if bad:
            say(f"{z_path.name} 是坏的（{bad}），没用它。可能还没传完，传完再执行一次。")
            sys.exit(1)
        with z:
            for info in z.infolist():
                parts = info.filename.split("/")
                if info.is_dir() or parts[0] != "results" or ".." in parts or len(parts) != 3:
                    continue
                dest = RESULTS / parts[1] / parts[2]
                if dest.exists() and dest.stat().st_size >= info.file_size:
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(z.read(info))
                say(f"从 {z_path.name} 接上：{parts[1]}/{parts[2]}")


def saver():
    while True:
        time.sleep(EVERY)
        try:
            save()
        except Exception as e:
            say(f"这次没存成，过会儿再存：{e}")


def worker():
    threading.Thread(target=saver, daemon=True).start()
    for i, (name, extra) in enumerate(STAGES):
        say(f"==== 开始：{name} ====")
        p = subprocess.Popen([sys.executable, "-u", str(HERE / "run_r22.py"), *extra, *EXTRA],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        for raw in p.stdout:
            line = raw.decode("utf-8", "replace").rstrip()
            if line.startswith("全部跑完"):
                continue
            say(line)
            if "已删除模型文件夹" in line:
                save(quiet=False)
        code = p.wait()
        save(quiet=False)
        if code:
            say("停下了，原因看上面。已经算完的都在 r22-save.zip 里，同一条命令再跑一次会接着来。")
            sys.exit(code)
        if i == 0:
            say("==== 主要的部分全算完了！现在就把 r22-save.zip 下载到桌面，后面的是次要的，会自己接着跑 ====")
    say("==== 全部跑完。把 r22-save.zip 下载到桌面，再关实例。 ====")


def alive():
    try:
        cmd = Path(f"/proc/{PID.read_text().strip()}/cmdline").read_bytes()
    except OSError:
        return False
    return b"go.py" in cmd and b"--worker" in cmd


def old_run_alive():
    try:
        return b"run_r22.py" in Path(f"/proc/{(HERE / 'run.pid').read_text().strip()}/cmdline").read_bytes()
    except OSError:
        return False


def main():
    if "--worker" in sys.argv:
        return worker()
    if old_run_alive():
        say("昨晚那一份还在跑，别开第二份。看它的进度用：bash /mnt/workspace/r22/run.sh")
        return
    if alive():
        say("已经在跑，下面接着看进度。")
    else:
        restore()
        with open(LOG, "ab") as log:
            p = subprocess.Popen([sys.executable, "-u", str(Path(__file__).resolve()), "--worker"],
                                 stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
        PID.write_text(str(p.pid))
        say("开跑了。")
    say(f"每 {EVERY / 60:g} 分钟存一次 {SAVE}，隔一阵右键下载一份，实例没了也能接着跑。")
    pos = max(0, LOG.stat().st_size - 1500)
    while True:
        live = alive()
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
