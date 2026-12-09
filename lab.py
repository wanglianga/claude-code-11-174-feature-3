"""补偿工作台样例环境（仅静态托管，不接真实付款）。

与前版本一样只依赖 Python 标准库：
- 从 dist/ 托管 index.html、app.js 与数据文件；
- 按 lab.json 的 delay_ms 对指定路径模拟网络延迟（默认 /attendance.json 185ms、
  /old.json 120ms），用于复现“到账确认后旧待到账结果随后到达”的时序；
- 默认 127.0.0.1 + 随机端口；设置 LAB_PORT 时监听 0.0.0.0:该端口（供 Docker 使用）。
"""
import argparse
from contextlib import contextmanager
import os
import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import time

HERE = Path(__file__).resolve().parent


@contextmanager
def hosting(root, host="127.0.0.1", port=0):
    root = Path(root).resolve()
    manifest = json.loads((root / "lab.json").read_text(encoding="utf-8"))
    delays = manifest.get("delay_ms", {})

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args):
            super().__init__(*args, directory=str(root))

        def log_message(self, *args):
            pass

        def guess_type(self, path):
            mime = super().guess_type(path)
            return mime + "; charset=utf-8" if mime == "text/plain" else mime

        def do_GET(self):
            delay = delays.get(self.path.split("?")[0], 0)
            if delay:
                time.sleep(delay / 1000)
            try:
                super().do_GET()
            except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                return

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

    if port == 0:
        server = ThreadingHTTPServer((host, 0), Handler)
    else:
        server = ThreadingHTTPServer((host, port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        shown = "127.0.0.1" if host == "0.0.0.0" else host
        yield f"http://{shown}:{server.server_port}"
    finally:
        server.shutdown()
        thread.join()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("site", default="dist", nargs="?")
    args = parser.parse_args()
    with hosting(args.site, host="0.0.0.0" if os.environ.get("LAB_PORT") else "127.0.0.1",
                 port=int(os.environ.get("LAB_PORT", "0"))) as url:
        print(url, flush=True)
        threading.Event().wait()
