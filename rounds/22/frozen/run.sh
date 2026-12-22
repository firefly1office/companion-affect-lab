#!/bin/bash
# 开跑、看进度、断了接着跑，都是这一条。已经在跑就只看进度，不会开两份。
cd "$(dirname "$0")" || exit 1
PY=$(command -v python || command -v python3)
OWN=$(command -v setsid)  # 单独开一个会话，关页面、关终端都不影响它
touch run.log
if [ -f run.pid ] && grep -qa run_r22.py "/proc/$(cat run.pid)/cmdline" 2>/dev/null; then
  echo "已经在跑，下面接着看进度。"
else
  nohup $OWN "$PY" run_r22.py >> run.log 2>&1 &
  echo $! > run.pid
  echo "开跑了。关掉这个页面它也接着跑；再执行同一条命令可以回来看进度。"
fi
tail -n 15 --pid="$(cat run.pid)" -f run.log
