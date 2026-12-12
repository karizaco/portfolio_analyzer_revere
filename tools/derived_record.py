"""derived.sqlite is REBUILT FROM TEXT: data/derived/ is the record.

WHY. derived.sqlite (the interpretations: signals, setups, readings, the
consensus ledger, the Asym Market Monitor tape, ...) was a tracked binary.
Git cannot diff or merge a SQLite file, so every commit stored a whole new
copy (26 versions, 302 MiB of the repository's history by 2026-12-12), and
the file was at 58.7 of its 60 MiB budget, growing ~6 MiB a week.

So the record is text, the way the X archive already works (the JSONL
archive is the record, the SQLite index is rebuilt):

    data/derived/_meta.json      format, pragmas, AUTOINCREMENT counters,
                                 and every table's row count and sha256
    data/derived/_schema.json    every CREATE statement, exactly as SQLite
                                 stores it in sqlite_master
    data/derived/<table>.jsonl   one row per line, columns in table order,
                                 rows in primary-key order

and data/video_pipeline/derived.sqlite is an UNTRACKED build of it.

EXACT, NOT APPROXIMATE. Python's sqlite3 returns each value with its storage
class (int, float, str, bytes, None) and json keeps them apart (5, 5.0, "5",
null); a BLOB is {"$blob": base64}, a non-finite REAL {"$real": "inf"}. A
rebuild is accepted only if the rebuilt database exports to the very same
bytes as the record, and `verify` also compares every value with SQL's own
typeof(), independently of this serializer.

THE STATES. data/video_pipeline/derived.record-sync.json (untracked) remembers
which record the database last matched, so the tool can tell

    in_sync     the database exports to exactly the record
    ahead       the database changed since, the record did not -> export
    behind      the record changed (a pull), the database did not -> rebuild
    diverged    both changed -> a person decides (--force, with backups)
    unknown     no sync note and they differ (e.g. a fresh, empty database)

and it REFUSES the two writes that would lose data: an export when the record
moved on (it would overwrite the pulled rows), and a rebuild when the database
has rows the record lacks. A rebuild always keeps a backup of the database it
replaces (data/video_pipeline/derived_backups/, the newest five).

    py -3 tools/derived_record.py status
    py -3 tools/derived_record.py export
    py -3 tools/derived_record.py rebuild
    py -3 tools/derived_record.py verify      round trip + typeof() comparison
"""

from __future__ import annotations

import argparse
import base64
import datetime as _dt
import hashlib
import json
import math
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

FORMAT = "derived-record-1"
META = "_meta.json"
SCHEMA = "_schema.json"
KEEP_BACKUPS = 5
_TABLE_NAME = re.compile(r"[A-Za-z0-9_]+")
_TYPE_ORDER = {"table": 0, "index": 1, "view": 2, "trigger": 3}


class RecordError(Exception):
    pass


class Paths:
    def __init__(self, root: Path, db: Path | None = None, record: Path | None = None,
                 sync: Path | None = None):
        self.root = Path(root)
        self.db = Path(db) if db else self.root / "data" / "video_pipeline" / "derived.sqlite"
        self.record = Path(record) if record else self.root / "data" / "derived"
        self.sync = Path(sync) if sync else self.db.with_name("derived.record-sync.json")
        self.backups = self.db.parent / "derived_backups"


def qi(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha1(path: Path) -> str:
    h = hashlib.sha1()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- values

def encode_value(value):
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, bool):
        raise RecordError("a bool cannot come out of SQLite")
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else {"$real": repr(value)}
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"$blob": base64.b64encode(bytes(value)).decode("ascii")}
    raise RecordError(f"unsupported value type {type(value).__name__}")


def decode_value(value):
    if isinstance(value, dict):
        if set(value) == {"$blob"}:
            return base64.b64decode(value["$blob"])
        if set(value) == {"$real"}:
            return float(value["$real"])
        raise RecordError(f"unknown value marker {sorted(value)}")
    if isinstance(value, list):
        raise RecordError("a list is not a SQLite value")
    return value


def encode_line(obj: dict) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


# ---------------------------------------------------------------- snapshot

def connect_ro(path: Path) -> sqlite3.Connection:
    uri = "file:" + str(Path(path).resolve()).replace("\\", "/") + "?mode=ro"
    conn = sqlite3.connect(uri, uri=True, timeout=60, isolation_level=None)
    return conn


def schema_objects(conn) -> list[dict]:
    rows = conn.execute(
        "SELECT type, name, tbl_name, sql FROM sqlite_master "
        "WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").fetchall()
    objects = [{"type": t, "name": n, "tbl_name": tb, "sql": s} for t, n, tb, s in rows]
    objects.sort(key=lambda o: (_TYPE_ORDER.get(o["type"], 9), o["name"]))
    return objects


def table_columns(conn, table: str) -> tuple[list[str], str]:
    info = conn.execute(f"PRAGMA table_info({qi(table)})").fetchall()
    cols = [r[1] for r in info]
    pk = sorted((r for r in info if r[5]), key=lambda r: r[5])
    keys = [r[1] for r in pk] if pk else cols
    order = ", ".join(f"{qi(c)} COLLATE BINARY" for c in keys)
    return cols, order


def table_bytes(conn, table: str) -> bytes:
    cols, order = table_columns(conn, table)
    sql = f"SELECT {', '.join(qi(c) for c in cols)} FROM {qi(table)} ORDER BY {order}"
    out = []
    for row in conn.execute(sql):
        out.append(encode_line({c: encode_value(v) for c, v in zip(cols, row)}))
        out.append("\n")
    return "".join(out).encode("utf-8")


def snapshot(conn) -> dict:
    """Everything the record holds, from one consistent read of the database."""
    conn.execute("BEGIN")
    try:
        objects = schema_objects(conn)
        tables = [o["name"] for o in objects if o["type"] == "table"]
        for name in tables:
            if not _TABLE_NAME.fullmatch(name):
                raise RecordError(f"table name {name!r} cannot be a file name")
        files = {f"{t}.jsonl": table_bytes(conn, t) for t in tables}
        has_seq = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").fetchone()
        seq = dict(conn.execute("SELECT name, seq FROM sqlite_sequence").fetchall()) if has_seq else {}
        pragmas = {
            "user_version": conn.execute("PRAGMA user_version").fetchone()[0],
            "application_id": conn.execute("PRAGMA application_id").fetchone()[0],
        }
    finally:
        conn.execute("COMMIT")
    schema_bytes = (json.dumps(objects, indent=1, ensure_ascii=False) + "\n").encode("utf-8")
    meta = {
        "format": FORMAT,
        "pragmas": pragmas,
        "schema_sha256": sha256(schema_bytes),
        "sqlite_sequence": {k: seq[k] for k in sorted(seq)},
        "tables": {
            t: {"file": f"{t}.jsonl", "rows": files[f"{t}.jsonl"].count(b"\n"),
                "sha256": sha256(files[f"{t}.jsonl"])}
            for t in sorted(tables)
        },
    }
    meta_bytes = (json.dumps(meta, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")
    return {"meta": meta, "meta_bytes": meta_bytes, "schema": objects,
            "schema_bytes": schema_bytes, "files": files, "hash": sha256(meta_bytes)}


def db_snapshot(path: Path) -> dict:
    conn = connect_ro(path)
    try:
        return snapshot(conn)
    finally:
        conn.close()


# ---------------------------------------------------------------- record

def read_record(record_dir: Path, check_files: bool = True) -> dict:
    meta_path = record_dir / META
    if not meta_path.exists():
        raise RecordError(f"no record: {meta_path} is missing")
    meta_bytes = meta_path.read_bytes()
    meta = json.loads(meta_bytes)
    if meta.get("format") != FORMAT:
        raise RecordError(f"unknown record format {meta.get('format')!r}")
    record = {"meta": meta, "meta_bytes": meta_bytes, "hash": sha256(meta_bytes), "problems": []}
    if not check_files:
        return record
    schema_bytes = (record_dir / SCHEMA).read_bytes() if (record_dir / SCHEMA).exists() else b""
    if sha256(schema_bytes) != meta["schema_sha256"]:
        record["problems"].append(f"{SCHEMA} does not match {META}")
    record["schema_bytes"] = schema_bytes
    record["schema"] = json.loads(schema_bytes) if schema_bytes else []
    files = {}
    for table, entry in meta["tables"].items():
        path = record_dir / entry["file"]
        data = path.read_bytes() if path.exists() else None
        if data is None:
            record["problems"].append(f"{entry['file']} is missing")
            continue
        if sha256(data) != entry["sha256"] or data.count(b"\n") != entry["rows"]:
            record["problems"].append(f"{entry['file']} does not match {META}")
        files[entry["file"]] = data
    record["files"] = files
    listed = {e["file"] for e in meta["tables"].values()}
    for path in record_dir.glob("*.jsonl"):
        if path.name not in listed:
            record["problems"].append(f"{path.name} is not listed in {META}")
    return record


def write_record(record_dir: Path, snap: dict) -> list[str]:
    """Write the record; only files whose bytes changed are rewritten, and
    _meta.json goes LAST, so an interrupted export leaves a record whose
    files disagree with its meta -- which `status` reports."""
    record_dir.mkdir(parents=True, exist_ok=True)
    wanted = dict(snap["files"])
    wanted[SCHEMA] = snap["schema_bytes"]
    changed = []
    for name in sorted(wanted):
        path = record_dir / name
        if path.exists() and path.read_bytes() == wanted[name]:
            continue
        tmp = path.with_name(name + ".tmp")
        tmp.write_bytes(wanted[name])
        os.replace(tmp, path)
        changed.append(name)
    for path in sorted(record_dir.glob("*.jsonl")):
        if path.name not in wanted:
            path.unlink()
            changed.append(f"-{path.name}")
    meta_path = record_dir / META
    if not meta_path.exists() or meta_path.read_bytes() != snap["meta_bytes"]:
        tmp = meta_path.with_name(META + ".tmp")
        tmp.write_bytes(snap["meta_bytes"])
        os.replace(tmp, meta_path)
        changed.append(META)
    return changed


def build_db(target: Path, record: dict) -> None:
    """A new database from the record. The target must not exist."""
    if target.exists():
        raise RecordError(f"refusing to overwrite {target}")
    meta = record["meta"]
    conn = sqlite3.connect(str(target), isolation_level=None)
    try:
        conn.execute("PRAGMA journal_mode = DELETE")
        objects = record["schema"]
        for obj in objects:
            if obj["type"] == "table":
                conn.execute(obj["sql"])
        conn.execute("BEGIN")
        for table, entry in meta["tables"].items():
            cols = [r[1] for r in conn.execute(f"PRAGMA table_info({qi(table)})")]
            if not cols:
                raise RecordError(f"the schema has no table {table}")
            insert = (f"INSERT INTO {qi(table)} ({', '.join(qi(c) for c in cols)}) "
                      f"VALUES ({', '.join('?' for _ in cols)})")
            rows = []
            for number, line in enumerate(record["files"][entry["file"]].decode("utf-8").split("\n"), 1):
                if not line:
                    continue
                obj = json.loads(line)
                if list(obj.keys()) != cols:
                    raise RecordError(f"{entry['file']}:{number}: columns {list(obj.keys())} != table {cols}")
                rows.append(tuple(decode_value(v) for v in obj.values()))
            conn.executemany(insert, rows)
        if meta["sqlite_sequence"]:
            for name, seq in meta["sqlite_sequence"].items():
                cur = conn.execute("UPDATE sqlite_sequence SET seq = ? WHERE name = ?", (seq, name))
                if cur.rowcount == 0:
                    conn.execute("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", (name, seq))
        conn.execute("COMMIT")
        for obj in objects:
            if obj["type"] != "table":
                conn.execute(obj["sql"])
        conn.execute(f"PRAGMA user_version = {int(meta['pragmas']['user_version'])}")
        conn.execute(f"PRAGMA application_id = {int(meta['pragmas']['application_id'])}")
        check = conn.execute("PRAGMA integrity_check").fetchone()[0]
        if check != "ok":
            raise RecordError(f"the rebuilt database fails integrity_check: {check}")
    finally:
        conn.close()


def typed_compare(left: Path, right: Path) -> list[str]:
    """Every value of every table, compared with SQL's own typeof() -- a check
    that does not trust this module's serializer."""
    problems = []
    a, b = connect_ro(left), connect_ro(right)
    try:
        sa = [(o["type"], o["name"], o["sql"]) for o in schema_objects(a)]
        sb = [(o["type"], o["name"], o["sql"]) for o in schema_objects(b)]
        if sa != sb:
            problems.append("the schemas differ")
        for t, name, _ in sa:
            if t != "table":
                continue
            cols, order = table_columns(a, name)
            sel = ", ".join(f"typeof({qi(c)}), {qi(c)}" for c in cols)
            sql = f"SELECT {sel} FROM {qi(name)} ORDER BY {order}"
            if a.execute(sql).fetchall() != b.execute(sql).fetchall():
                problems.append(f"table {name} differs")
        for q in ("SELECT name, seq FROM sqlite_sequence ORDER BY name",
                  "PRAGMA user_version", "PRAGMA application_id"):
            try:
                if a.execute(q).fetchall() != b.execute(q).fetchall():
                    problems.append(f"{q} differs")
            except sqlite3.OperationalError:
                pass
    finally:
        a.close()
        b.close()
    return problems


# ---------------------------------------------------------------- sync note

def fingerprint(path: Path) -> dict:
    return {"size": path.stat().st_size, "sha1": file_sha1(path)}


def load_json(path: Path) -> dict | None:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def load_sync(paths: Paths) -> dict | None:
    return load_json(paths.sync)


def save_sync(paths: Paths, record_hash: str, db_meta_hash: str, db_file: dict | None) -> None:
    """db_file is the database's fingerprint taken BEFORE its snapshot and
    unchanged after it, or None. A fingerprint taken after the snapshot could
    belong to a file a writer changed in between, and pairing it with the
    older content is how rows would later be called in_sync and lost."""
    note = {
        "record_sha256": record_hash,
        "db_meta_sha256": db_meta_hash,
        "db_file": db_file,
        "at": _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds"),
    }
    paths.sync.write_text(json.dumps(note, indent=2) + "\n", encoding="utf-8")


def _cache_path(paths: Paths) -> Path:
    return paths.db.with_name("derived.record-cache.json")


def db_hash(paths: Paths, sync: dict | None) -> tuple[str, dict | None]:
    """The record hash the database would export to, and the fingerprint it
    belongs to (None if the file changed while it was read). An unchanged
    file is not re-serialized: the sync note and a small cache remember the
    hash against the file's sha1."""
    before = fingerprint(paths.db)
    for known in (sync, load_json(_cache_path(paths))):
        if known and known.get("db_file") == before and known.get("db_meta_sha256"):
            return known["db_meta_sha256"], before
    current = db_snapshot(paths.db)["hash"]
    if fingerprint(paths.db) != before:
        return current, None
    _cache_path(paths).write_text(json.dumps({"db_file": before, "db_meta_sha256": current}) + "\n",
                                  encoding="utf-8")
    return current, before


def status(paths: Paths) -> dict:
    out = {"db": str(paths.db), "record": str(paths.record)}
    if not (paths.record / META).exists():
        out["state"] = "no_record"
        return out
    record = read_record(paths.record)
    out["record_sha256"] = record["hash"]
    if record["problems"]:
        out["state"] = "record_inconsistent"
        out["problems"] = record["problems"]
        return out
    if not paths.db.exists():
        out["state"] = "missing_db"
        return out
    sync = load_sync(paths)
    current, print_ = db_hash(paths, sync)
    out["db_sha256"] = current
    if current == record["hash"]:
        out["state"] = "in_sync"
        if print_ and (not sync or sync.get("record_sha256") != current
                       or sync.get("db_meta_sha256") != current or sync.get("db_file") != print_):
            save_sync(paths, current, current, print_)
        return out
    if not sync:
        out["state"] = "unknown"
        return out
    record_moved = sync.get("record_sha256") != record["hash"]
    db_moved = sync.get("db_meta_sha256") != current
    if db_moved and not record_moved:
        out["state"] = "ahead"
    elif record_moved and not db_moved:
        out["state"] = "behind"
    elif record_moved and db_moved:
        out["state"] = "diverged"
    else:
        out["state"] = "unknown"
    return out


# ---------------------------------------------------------------- commands

ADVICE = {
    "ahead": "derived.sqlite has rows the record lacks: npm run derived:export, then commit data/derived",
    "behind": "the record changed (a pull?) and derived.sqlite did not: npm run derived:rebuild",
    "diverged": "BOTH changed since they last matched: decide which wins (export --force or rebuild --force; "
                "a rebuild keeps a backup)",
    "unknown": "derived.sqlite differs from the record and nothing says which is newer (a fresh, empty "
               "database?): npm run derived:rebuild if the record is the truth",
    "missing_db": "derived.sqlite is missing: npm run derived:rebuild",
    "record_inconsistent": "data/derived/ disagrees with its own _meta.json (an interrupted export or a "
                           "partial merge): re-export from a database you trust",
}


def cmd_export(paths: Paths, force: bool) -> dict:
    st = status(paths)
    allowed = {"no_record", "in_sync", "ahead"}
    if st["state"] not in allowed and not force:
        raise RecordError(f"refusing to export: state {st['state']}. {ADVICE.get(st['state'], '')}")
    if not paths.db.exists():
        raise RecordError(f"no database to export: {paths.db}")
    before = fingerprint(paths.db)
    snap = db_snapshot(paths.db)
    unchanged = fingerprint(paths.db) == before
    changed = write_record(paths.record, snap)
    check = read_record(paths.record)
    if check["problems"] or check["hash"] != snap["hash"]:
        raise RecordError(f"the written record does not read back: {check['problems']}")
    save_sync(paths, snap["hash"], snap["hash"], before if unchanged else None)
    tables = snap["meta"]["tables"]
    return {"state_before": st["state"], "changed_files": changed, "tables": len(tables),
            "rows": sum(t["rows"] for t in tables.values()), "record_sha256": snap["hash"]}


def _prune_backups(paths: Paths) -> None:
    olds = sorted(paths.backups.glob("derived-*.sqlite"))
    for path in olds[:-KEEP_BACKUPS]:
        path.unlink()


def cmd_rebuild(paths: Paths, force: bool) -> dict:
    st = status(paths)
    if st["state"] == "in_sync" and not force:
        return {"state_before": "in_sync", "rebuilt": False}
    allowed = {"missing_db", "behind"}
    if st["state"] not in allowed and not force:
        raise RecordError(f"refusing to rebuild: state {st['state']}. {ADVICE.get(st['state'], '')}")
    record = read_record(paths.record)
    if record["problems"]:
        raise RecordError(f"the record is inconsistent: {record['problems']}")
    for suffix in ("-journal", "-wal", "-shm"):
        side = paths.db.with_name(paths.db.name + suffix)
        if side.exists():
            raise RecordError(f"{side.name} exists: a writer is open or crashed; it would be replayed "
                              f"onto the new file. Close the tools that use derived.sqlite first.")
    paths.db.parent.mkdir(parents=True, exist_ok=True)
    tmp = paths.db.with_name(f"derived.rebuild-{os.getpid()}.sqlite")
    if tmp.exists():
        tmp.unlink()
    try:
        build_db(tmp, record)
        built = db_snapshot(tmp)
        if built["meta_bytes"] != record["meta_bytes"]:
            raise RecordError("the rebuilt database does not export to the record; nothing was replaced")
        built_print = fingerprint(tmp)
        backup = None
        if paths.db.exists():
            paths.backups.mkdir(parents=True, exist_ok=True)
            stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
            backup = paths.backups / f"derived-{stamp}.sqlite"
            shutil.copy2(paths.db, backup)
        try:
            os.replace(tmp, paths.db)
        except PermissionError as exc:
            raise RecordError(f"derived.sqlite is open in another process; close it and retry ({exc})") from exc
        if backup:
            _prune_backups(paths)
    finally:
        if tmp.exists():
            tmp.unlink()
    save_sync(paths, record["hash"], record["hash"], built_print)
    return {"state_before": st["state"], "rebuilt": True,
            "backup": str(backup) if backup else None, "record_sha256": record["hash"]}


def cmd_verify(paths: Paths) -> dict:
    record = read_record(paths.record)
    if record["problems"]:
        raise RecordError(f"the record is inconsistent: {record['problems']}")
    tmp = paths.db.with_name(f"derived.verify-{os.getpid()}.sqlite")
    if tmp.exists():
        tmp.unlink()
    try:
        build_db(tmp, record)
        built = db_snapshot(tmp)
        out = {"rebuild_exports_to_record": built["meta_bytes"] == record["meta_bytes"]}
        if paths.db.exists():
            live = db_snapshot(paths.db)
            out["db_exports_to_record"] = live["hash"] == record["hash"]
            out["typeof_differences"] = typed_compare(paths.db, tmp)
        out["ok"] = out["rebuild_exports_to_record"] and out.get("db_exports_to_record", True) \
            and not out.get("typeof_differences")
        return out
    finally:
        if tmp.exists():
            tmp.unlink()


def _git(root: Path, *args: str) -> list[str]:
    try:
        out = subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return []
    return [line for line in out.splitlines() if line.strip()]


def cmd_hook_pre_commit(paths: Paths) -> int:
    staged = _git(paths.root, "diff", "--cached", "--name-only", "--diff-filter=ACMR")
    if "data/video_pipeline/derived.sqlite" in staged:
        print("pre-commit: derived.sqlite is not tracked any more; its record is data/derived/.\n"
              "            run: git restore --staged data/video_pipeline/derived.sqlite", file=sys.stderr)
        return 1
    if not (paths.record / META).exists():
        return 0
    deleted = _git(paths.root, "diff", "--cached", "--name-only", "--diff-filter=D", "--", "data/derived")
    staged_record = [p for p in staged if p.startswith("data/derived/")] + deleted
    st = status(paths)
    if staged_record:
        partial = (_git(paths.root, "diff", "--name-only", "--", "data/derived")
                   + _git(paths.root, "ls-files", "--others", "--exclude-standard", "--", "data/derived"))
        if partial:
            print("pre-commit: only part of data/derived/ is staged; the record is one unit.\n"
                  "            run: git add -A data/derived", file=sys.stderr)
            return 1
        if st["state"] != "in_sync":
            print(f"pre-commit: the staged record does not match derived.sqlite (state {st['state']}).\n"
                  f"            {ADVICE.get(st['state'], '')}", file=sys.stderr)
            return 1
        return 0
    if st["state"] not in ("in_sync", "no_record"):
        print(f"pre-commit: note: {ADVICE.get(st['state'], st['state'])}", file=sys.stderr)
    return 0


def cmd_hook_post_merge(paths: Paths) -> int:
    if not (paths.record / META).exists():
        return 0
    st = status(paths)
    if st["state"] in ("behind", "missing_db"):
        try:
            result = cmd_rebuild(paths, force=False)
            print(f"post-merge: derived.sqlite rebuilt from data/derived/ (backup: {result.get('backup')})",
                  file=sys.stderr)
        except RecordError as exc:
            print(f"post-merge: derived.sqlite was NOT rebuilt: {exc}", file=sys.stderr)
    elif st["state"] != "in_sync":
        print(f"post-merge: note: {ADVICE.get(st['state'], st['state'])}", file=sys.stderr)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("command", choices=["status", "export", "rebuild", "verify",
                                            "hook-pre-commit", "hook-post-merge", "hook-post-checkout"])
    parser.add_argument("hook_args", nargs="*")
    parser.add_argument("--root", default=str(Path(__file__).resolve().parents[1]))
    parser.add_argument("--db")
    parser.add_argument("--record")
    parser.add_argument("--sync")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args(argv)
    paths = Paths(Path(args.root), args.db, args.record, args.sync)
    try:
        if args.command == "hook-pre-commit":
            return cmd_hook_pre_commit(paths)
        if args.command == "hook-post-merge":
            return cmd_hook_post_merge(paths)
        if args.command == "hook-post-checkout":
            # A branch checkout (flag 1) can move the record; say so, change nothing.
            if len(args.hook_args) >= 3 and args.hook_args[2] == "1" and (paths.record / META).exists():
                st = status(paths)
                if st["state"] not in ("in_sync",):
                    print(f"post-checkout: note: {ADVICE.get(st['state'], st['state'])}", file=sys.stderr)
            return 0
        if args.command == "status":
            result = status(paths)
            if result["state"] in ADVICE:
                result["advice"] = ADVICE[result["state"]]
        elif args.command == "export":
            result = cmd_export(paths, args.force)
        elif args.command == "rebuild":
            result = cmd_rebuild(paths, args.force)
        else:
            result = cmd_verify(paths)
            print(json.dumps(result, indent=2))
            return 0 if result["ok"] else 3
        print(json.dumps(result, indent=2))
        return 0
    except RecordError as exc:
        print(f"derived_record: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
