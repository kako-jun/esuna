#!/usr/bin/env python3
"""検証ページ用の静的サーバー（標準ライブラリのみ）。
CORS 許可・資産に長期キャッシュヘッダを付ける。常駐するので timeout で包んで起動すること:
  timeout 3600 python3 serve.py 8765          # 127.0.0.1 のみ
  timeout 3600 python3 serve.py 8765 --lan    # LAN に公開（必要なときだけ）
"""
import http.server
import socketserver
import sys
from pathlib import Path

args = [a for a in sys.argv[1:] if not a.startswith("--")]
PORT = int(args[0]) if args else 8765
# 既定は自分の PC だけ（127.0.0.1）。同一 Wi-Fi の他端末に見せるときだけ --lan を付ける
HOST = "0.0.0.0" if "--lan" in sys.argv else "127.0.0.1"
ROOT = Path(__file__).resolve().parent


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".json": "application/json",
        ".onnx": "application/octet-stream",
    }

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Timing-Allow-Origin", "*")
        if self.path.split("?")[0].startswith("/assets/"):
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    request_queue_size = 256  # 既定の5だと、モジュール数十本の同時取得で接続が切られる
    daemon_threads = True


if __name__ == "__main__":
    with Server((HOST, PORT), Handler) as s:
        print(f"serving {ROOT} on {HOST}:{PORT}", flush=True)
        s.serve_forever()
