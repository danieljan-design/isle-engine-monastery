"""Serve the Isle Engine on http://localhost:5197 without browser caching.

Run from the repo folder:  python3 tools/serve.py [port]   (default 5197)
A plain `python3 -m http.server` lets Chrome cache the JS modules, so edits can look like they did nothing.
"""
import functools
import http.server
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Server(http.server.ThreadingHTTPServer):
    # the page loads about a hundred modules at once; the default backlog of 5 made macOS reset some connections
    request_queue_size = 128
    daemon_threads = True


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5197
    print(f"Isle Engine on http://localhost:{port}")
    # localhost only, so the dev server is not reachable from the rest of the network
    Server(("127.0.0.1", port), functools.partial(Handler, directory=str(ROOT))).serve_forever()
