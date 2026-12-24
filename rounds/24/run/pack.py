# 第 24 轮：给显卡那边打包。用法：python pack.py <gpu 题目.jsonl> <包的目录（新的）> <输出.zip>
# 先记指纹（make_expect.py），再把 go.py、run_r24.py、prompts.jsonl、expect.json 装进 r24/，装完逐个字节核一遍。
import hashlib, shutil, subprocess, sys, zipfile
from pathlib import Path
SRC, D, Z = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]); HERE = Path(__file__).resolve().parent; FILES = ("go.py", "run_r24.py", "prompts.jsonl", "expect.json")
if D.exists() or Z.exists(): sys.exit("包的目录或 zip 已经有了，换个名字，不覆盖")
D.mkdir(parents=True); shutil.copy(SRC, D / "prompts.jsonl")
for f in ("go.py", "run_r24.py"): (D / f).write_bytes((HERE / f).read_bytes().replace(b"\r\n", b"\n"))  # Windows 上检出来可能带回车，显卡那边是 Linux
subprocess.run([sys.executable, "-X", "utf8", "-B", str(HERE / "make_expect.py"), D.as_posix()], check=True)
with zipfile.ZipFile(Z, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for f in FILES: z.write(D / f, "r24/" + f)
with zipfile.ZipFile(Z) as z:
    if z.testzip() or any(z.read("r24/" + f) != (D / f).read_bytes() for f in FILES) or any(b"\r\n" in z.read("r24/" + f) for f in FILES): sys.exit("包里的和原件对不上，或者带着回车")
print("打好了", Z, Z.stat().st_size // 1024, "KB", hashlib.sha256(Z.read_bytes()).hexdigest()[:16])
