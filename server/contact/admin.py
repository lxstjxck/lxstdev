"""Local operator commands. Run under the protected contact service account."""
import argparse
import json
import os
from pathlib import Path
import re
import sqlite3
import time

from .store import Refused, configured_store


def request_id(value):
    if not re.fullmatch(r"[a-f0-9]{32}", value):
        raise argparse.ArgumentTypeError("expected a 32-character contact request ID")
    return value


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    recent = commands.add_parser("list", help="list recent request IDs and statuses")
    recent.add_argument("--limit", type=int, choices=range(1, 101), metavar="1–100", default=20)
    show = commands.add_parser("show", help="display a single request including personal data")
    show.add_argument("id", type=request_id)
    delete = commands.add_parser("delete", help="delete one request from SQLite and record the event")
    delete.add_argument("id", type=request_id)
    delete.add_argument("--confirm", type=request_id, required=True, metavar="ID")
    delete.add_argument("--reason", choices=("completed", "withdrawal", "request", "test"), required=True)
    log = commands.add_parser("deletion-log", help="export SQLite deletion events by UTC Unix timestamp")
    log.add_argument("--since", type=int, required=True, metavar="UNIX_SECONDS")
    args = parser.parse_args(argv)
    if args.command == "delete" and args.confirm != args.id:
        parser.error("--confirm must match the request ID")
    db_path = Path(os.environ.get("CONTACT_DB", ""))
    if not db_path.is_absolute() or not db_path.is_file():
        parser.exit(1, "CONTACT_DB must point to an existing absolute database path\n")

    os.umask(0o077)
    try:
        store = configured_store()
        now = int(time.time())
        if args.command == "list":
            result = store.recent(now, args.limit)
        elif args.command == "show":
            result = store.get(args.id, now)
            if result is None:
                parser.exit(1, "Request not found or expired\n")
            result["payload"] = json.loads(result["payload"])
        elif args.command == "delete":
            if not store.delete(args.id, now, args.reason):
                parser.exit(1, "Request not found\n")
            result = {"request_id": args.id, "deleted_from": "sqlite"}
        else:
            result = store.deletion_events(args.since)
    except Refused as exc:
        parser.exit(1, f"Delivery in progress. Try again in {exc.retry} seconds after checking the worker.\n")
    except (sqlite3.Error, ValueError):
        parser.exit(1, "Unable to complete operation. Check database access, integrity and retention.\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
