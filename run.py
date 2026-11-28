"""一键启动：跑起 Web 服务并自动打开浏览器。

用法：
    .venv\\Scripts\\python.exe run.py
    或双击 run.bat
"""
import threading
import time
import urllib.error
import urllib.request
import webbrowser

import uvicorn

HOST = "127.0.0.1"
PORT = 8000
URL = f"http://{HOST}:{PORT}/"


def wait_and_open(timeout=30.0):
    """轮询直到服务真的能响应，再打开浏览器。

    固定延迟在慢机器上会打开过早、显示无法连接；
    这里改为等 /api/config 返回后再开，最多等 timeout 秒。
    """
    probe = URL + "api/config"
    deadline = time.monotonic() + timeout

    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(probe, timeout=1) as resp:
                if resp.status == 200:
                    webbrowser.open(URL)
                    return
        except (urllib.error.URLError, OSError, ValueError):
            pass
        time.sleep(0.25)

    # 超时也打开，至少让人看到错误页面而不是无声无息
    webbrowser.open(URL)


def main():
    threading.Thread(target=wait_and_open, daemon=True).start()
    uvicorn.run("app.web.server:app", host=HOST, port=PORT)


if __name__ == "__main__":
    main()
