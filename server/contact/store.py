"""Persistent intake, limits and leased delivery queue."""
from contextlib import contextmanager
from datetime import datetime, timezone
import os
import sqlite3

RETRY_DELAYS = (60, 300, 1800, 7200)
MAX_ATTEMPTS = len(RETRY_DELAYS) + 1
LEASE = 600
DEDUPE_WINDOW = 900
MAX_RETENTION_DAYS = 90
SECONDS_PER_DAY = 86400
SWEEP_RESERVE = 3600


def configured_store():
    return Store(os.environ["CONTACT_DB"], retention_days=int(os.environ.get(
        "CONTACT_RETENTION_DAYS", MAX_RETENTION_DAYS)))


class Refused(Exception):
    def __init__(self, status, code, retry=0):
        self.status, self.code, self.retry = status, code, retry


class Store:
    def __init__(self, path, *, per_ip=5, global_limit=60, queue_limit=200,
                 retention_days=MAX_RETENTION_DAYS):
        if not 1 <= retention_days <= MAX_RETENTION_DAYS:
            raise ValueError("Invalid contact retention")
        self.path = path
        self.retention = retention_days * SECONDS_PER_DAY
        self.per_ip = per_ip
        self.global_limit = global_limit
        self.queue_limit = queue_limit
        with self.transaction() as db:
            db.execute("""
                CREATE TABLE IF NOT EXISTS requests (
                    id TEXT PRIMARY KEY, created INTEGER NOT NULL, payload TEXT NOT NULL,
                    digest TEXT NOT NULL, dedupe TEXT NOT NULL, consent_version TEXT NOT NULL,
                    consent INTEGER NOT NULL CHECK (consent = 1),
                    status TEXT NOT NULL, attempts INTEGER NOT NULL,
                    next_try INTEGER, error TEXT
                )
            """)
            db.execute("CREATE INDEX IF NOT EXISTS ix_dedupe ON requests (dedupe, created)")
            db.execute("CREATE INDEX IF NOT EXISTS ix_queue ON requests (status, next_try)")
            db.execute("CREATE INDEX IF NOT EXISTS ix_created ON requests (created)")
            db.execute("""
                CREATE TABLE IF NOT EXISTS limits (
                    scope TEXT NOT NULL, window INTEGER NOT NULL, hits INTEGER NOT NULL,
                    PRIMARY KEY (scope, window)
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS deletion_events (
                    request_id TEXT PRIMARY KEY, deleted_at INTEGER NOT NULL, reason TEXT NOT NULL
                )
            """)
            db.execute("CREATE INDEX IF NOT EXISTS ix_deleted ON deletion_events (deleted_at)")

    @contextmanager
    def transaction(self):
        db = sqlite3.connect(self.path, timeout=4)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA secure_delete = ON")
            db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def charge_ip(self, scope, now):
        window = now // 60
        with self.transaction() as db:
            db.execute("DELETE FROM limits WHERE window < ?", (window - 1,))
            prior = db.execute("SELECT hits FROM limits WHERE scope = ? AND window = ?", (scope, window)).fetchone()
            if prior and prior[0] >= self.per_ip:
                raise Refused(429, "rate", 60 - now % 60)
            db.execute("""
                INSERT INTO limits VALUES (?, ?, 1)
                ON CONFLICT(scope, window) DO UPDATE SET hits = hits + 1
            """, (scope, window))

    def submit(self, request_id, now, payload, digest, dedupe, version, explicit):
        earliest = now - self.retention + 1
        if not explicit:
            earliest = max(earliest, now - DEDUPE_WINDOW)
        with self.transaction() as db:
            existing = db.execute("""
                SELECT id, digest FROM requests WHERE dedupe = ? AND created >= ?
                ORDER BY created DESC LIMIT 1
            """, (dedupe, earliest)).fetchone()
            if existing:
                if existing["digest"] != digest:
                    raise Refused(409, "conflict")
                return existing["id"], False
            total = db.execute("SELECT count(*) FROM requests WHERE created > ?", (now - 60,)).fetchone()[0]
            if total >= self.global_limit:
                raise Refused(429, "rate", 60)
            waiting = db.execute("SELECT count(*) FROM requests WHERE status IN ('queued','sending')").fetchone()[0]
            if waiting >= self.queue_limit:
                raise Refused(503, "queue", 60)
            db.execute("""
                INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?, 1, 'queued', 0, ?, NULL)
            """, (request_id, now, payload, digest, dedupe, version, now))
            return request_id, True

    def claim(self, now):
        with self.transaction() as db:
            db.execute("""
                UPDATE requests SET status='failed', next_try=NULL, error='lease-expired'
                WHERE status='sending' AND next_try<=? AND attempts>=?
            """, (now, MAX_ATTEMPTS))
            row = db.execute("""
                SELECT * FROM requests WHERE status IN ('queued','sending') AND next_try<=? AND created>?
                ORDER BY next_try, created, id LIMIT 1
            """, (now, now - self.retention + SWEEP_RESERVE + LEASE)).fetchone()
            if not row:
                return None
            db.execute("""
                UPDATE requests SET status='sending', attempts=attempts+1, next_try=? WHERE id=?
            """, (now + LEASE, row["id"]))
            return dict(row, attempts=row["attempts"] + 1)

    def complete(self, record, now, error=None):
        attempts = record["attempts"]
        status, next_try = "sent", None
        if error:
            status = "failed"
            if attempts < MAX_ATTEMPTS:
                status, next_try = "queued", now + RETRY_DELAYS[attempts - 1]
        with self.transaction() as db:
            db.execute("""
                UPDATE requests SET status=?, next_try=?, error=?
                WHERE id=? AND status='sending' AND attempts=?
            """, (status, next_try, error, record["id"], attempts))

    def cleanup(self, now):
        cutoff = now - self.retention + SWEEP_RESERVE
        today = datetime.fromtimestamp(now, timezone.utc)
        # A February 29 sweep uses February 28 in the earlier year.
        day = 28 if (today.month, today.day) == (2, 29) else today.day
        anniversary = today.replace(year=today.year - 3, day=day)
        with self.transaction() as db:
            db.execute("DELETE FROM limits WHERE window < ?", (now // 60 - 1,))
            db.execute("""
                INSERT INTO deletion_events (request_id, deleted_at, reason)
                SELECT id, ?, 'retention' FROM requests WHERE created<=? AND (status!='sending' OR next_try<=?)
            """, (now, cutoff, now))
            db.execute("DELETE FROM deletion_events WHERE deleted_at < ?", (int(anniversary.timestamp()),))
            return db.execute("""
                DELETE FROM requests WHERE created<=? AND (status!='sending' OR next_try<=?)
            """, (cutoff, now)).rowcount

    def recent(self, now, limit):
        with self.transaction() as db:
            return [dict(row) for row in db.execute("""
                SELECT id, created, status, consent_version FROM requests WHERE created>?
                ORDER BY created DESC, id LIMIT ?
            """, (now - self.retention, limit))]

    def get(self, request_id, now):
        with self.transaction() as db:
            row = db.execute("""
                SELECT id, created, status, consent_version, consent, payload FROM requests
                WHERE id=? AND created>?
            """, (request_id, now - self.retention)).fetchone()
            return dict(row) if row else None

    def delete(self, request_id, now, reason):
        with self.transaction() as db:
            row = db.execute("SELECT status, next_try FROM requests WHERE id=?", (request_id,)).fetchone()
            if row is None:
                return False
            if row["status"] == "sending" and row["next_try"] > now:
                raise Refused(409, "delivery-in-progress", row["next_try"] - now)
            db.execute("DELETE FROM requests WHERE id=?", (request_id,))
            db.execute("INSERT INTO deletion_events VALUES (?, ?, ?)", (request_id, now, reason))
            return True

    def deletion_events(self, since):
        with self.transaction() as db:
            return [dict(row) for row in db.execute("""
                SELECT request_id, deleted_at, reason FROM deletion_events WHERE deleted_at>=?
                ORDER BY deleted_at, request_id
            """, (since,))]

    def counts(self):
        with self.transaction() as db:
            return dict(db.execute("SELECT status, count(*) FROM requests GROUP BY status"))
