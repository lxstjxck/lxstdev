"""Local-only HTTP fixture for Playwright. No SMTP worker is started."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from wsgiref.simple_server import WSGIRequestHandler, make_server

from server.contact.app import Settings, create_app
from server.contact.store import Store
from server.contact.validation import OPTIONS


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *_):
        pass


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        store = Store(Path(folder) / "fixture.sqlite3", per_ip=120)
        settings = Settings(sys.argv[1], "synthetic-browser-qa-only-" * 2, OPTIONS["policyVersion"], True)
        with make_server("127.0.0.1", 0, create_app(store, settings), handler_class=QuietHandler) as server:
            print(server.server_port, flush=True)
            def shutdown_on_eof():
                sys.stdin.read()
                server.shutdown()

            Thread(target=shutdown_on_eof, daemon=True).start()
            server.serve_forever()
