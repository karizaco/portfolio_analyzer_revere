"""The Discord message payloads, OUTSIDE the catalog.

``discord_messages.raw_json`` is the full Discord API payload of a message,
kept for the fields the other columns do not carry (attachments, embeds,
edits, replies). It was 23.8 of the 29 MiB the table took in
``state.sqlite`` (measured 2026-12-12, 19,943 messages), against a 60 MiB
budget for the whole catalog: the same "source text in the catalog" that
Seeking Alpha's article bodies were.

So the payloads live in tracked text files, one line per message:

    data/discord_pipeline/raw/<source name>/<YYYY-MM>.jsonl
    {"id":"<discord_message_id>","posted_at":"<iso>","raw":{...payload...}}

sorted by (posted_at, id), so a re-write of unchanged data is byte-identical
and a new message is a one-line diff. The catalog row keeps every other
column and an EMPTY raw_json.

The writers keep inserting raw_json exactly as before, and then call
``offload_raw_json``, which moves every non-empty raw_json into the files and
blanks the column. Keeping that ONE function as the writer of the files means
a writer that forgets to call it loses nothing: the next offload, by any
tool, sweeps its rows. A non-empty raw_json is the NEWER payload, so it
replaces the file's entry (clement's ingest refreshes known rows that way).
A row is blanked only after its payload has been read back from the file and
compared, and only if the column still holds the string that was moved.

    py -3 -m tools.discord_pipeline.raw_store --db data/video_pipeline/state.sqlite --dry-run
    py -3 -m tools.discord_pipeline.raw_store --db data/video_pipeline/state.sqlite --vacuum

The JS side reads the files through src/discord/rawStore.js.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = REPO_ROOT / "data" / "discord_pipeline" / "raw"
_SOURCE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")


def month_of(posted_at: object) -> str:
    text = str(posted_at or "")
    if re.match(r"^\d{4}-\d{2}", text):
        return text[:7]
    return "undated"


def month_file(raw_dir: Path, source_name: str, month: str) -> Path:
    if not _SOURCE_NAME.fullmatch(source_name or ""):
        raise ValueError(f"unsafe Discord source name for a path: {source_name!r}")
    return Path(raw_dir) / source_name / f"{month}.jsonl"


def _sort_key(entry: dict) -> tuple:
    mid = str(entry["id"])
    # Snowflakes are decimal strings of varying length: order them as numbers.
    return (str(entry.get("posted_at") or ""), len(mid) if mid.isdigit() else 0, mid)


def encode_line(entry: dict) -> str:
    return json.dumps(
        {"id": str(entry["id"]), "posted_at": str(entry.get("posted_at") or ""), "raw": entry["raw"]},
        ensure_ascii=False, separators=(",", ":"),
    )


def read_month(path: Path) -> dict[str, dict]:
    entries: dict[str, dict] = {}
    if not path.exists():
        return entries
    with open(path, encoding="utf-8") as handle:
        for number, line in enumerate(handle, 1):
            line = line.strip()
            if not line:
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError as exc:
                raise ValueError(f"{path}:{number}: not JSON ({exc.msg})") from exc
            entries[str(entry["id"])] = entry
    return entries


def write_month(path: Path, entries: dict[str, dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    body = "".join(encode_line(e) + "\n" for e in sorted(entries.values(), key=_sort_key))
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(body)
    os.replace(tmp, path)


def load_source(raw_dir: Path, source_name: str) -> dict[str, dict]:
    """Every stored payload of one source, by discord_message_id."""
    folder = Path(raw_dir) / source_name
    out: dict[str, dict] = {}
    if folder.is_dir():
        for path in sorted(folder.glob("*.jsonl")):
            out.update(read_month(path))
    return out


def offload_raw_json(conn: sqlite3.Connection, *, raw_dir: Path | str = RAW_DIR,
                     source_ids: list[int] | None = None, dry_run: bool = False) -> dict:
    """Move every non-empty raw_json into the files and blank the column."""
    raw_dir = Path(raw_dir)
    sql = (
        "SELECT m.id, m.discord_message_id, m.posted_at, m.raw_json, s.name AS source_name "
        "FROM discord_messages m JOIN discord_sources s ON s.id = m.source_id "
        "WHERE coalesce(m.raw_json, '') <> ''"
    )
    params: list = []
    if source_ids:
        sql += f" AND m.source_id IN ({','.join('?' for _ in source_ids)})"
        params.extend(int(s) for s in source_ids)
    rows = conn.execute(sql, params).fetchall()

    report = {"rows": len(rows), "files": 0, "offloaded": 0, "unparsable": [], "mismatched": [], "dry_run": dry_run}
    groups: dict[Path, list] = defaultdict(list)
    for row_id, mid, posted_at, raw_json, source_name in rows:
        try:
            payload = json.loads(raw_json)
        except json.JSONDecodeError:
            # Left in the catalog: nothing is blanked that could not be kept.
            report["unparsable"].append(str(mid))
            continue
        groups[month_file(raw_dir, source_name, month_of(posted_at))].append(
            (row_id, str(mid), str(posted_at or ""), raw_json, payload))
    report["files"] = len(groups)
    report["would_offload"] = sum(len(v) for v in groups.values())
    if dry_run or not groups:
        return report

    blank: list[tuple[int, str]] = []
    for path, items in groups.items():
        entries = read_month(path)
        for _row_id, mid, posted_at, _raw_json, payload in items:
            entries[mid] = {"id": mid, "posted_at": posted_at, "raw": payload}
        write_month(path, entries)
        stored = read_month(path)
        for row_id, mid, _posted_at, raw_json, payload in items:
            if mid in stored and stored[mid]["raw"] == payload:
                blank.append((row_id, raw_json))
            else:
                report["mismatched"].append(mid)

    with conn:
        for row_id, raw_json in blank:
            # Only if the column still holds what was moved: a writer that
            # refreshed it in between keeps its newer payload for next time.
            cur = conn.execute(
                "UPDATE discord_messages SET raw_json = '' WHERE id = ? AND raw_json = ?",
                (row_id, raw_json))
            report["offloaded"] += cur.rowcount
    return report


def offload_after_ingest(conn: sqlite3.Connection, source_ids: list[int] | None = None) -> None:
    """What a writer calls after it commits. A failure leaves the payloads in
    the catalog (nothing is lost) and says so; it never fails the ingest."""
    try:
        report = offload_raw_json(conn, source_ids=source_ids)
        print(f"[discord] raw payloads offloaded to data/discord_pipeline/raw: "
              f"{report['offloaded']} of {report['rows']}", file=sys.stderr)
        if report["unparsable"] or report["mismatched"]:
            print(f"[discord] WARNING: kept in the catalog: unparsable={len(report['unparsable'])} "
                  f"mismatched={len(report['mismatched'])}", file=sys.stderr)
    except Exception as exc:  # noqa: BLE001 -- the ingest's rows are already committed
        print(f"[discord] WARNING: raw payload offload failed, payloads stay in the catalog: {exc}",
              file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--db", default=str(REPO_ROOT / "data" / "video_pipeline" / "state.sqlite"))
    parser.add_argument("--raw-dir", default=str(RAW_DIR))
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--vacuum", action="store_true", help="VACUUM the catalog afterwards")
    args = parser.parse_args(argv)
    conn = sqlite3.connect(args.db, timeout=30)
    try:
        report = offload_raw_json(conn, raw_dir=Path(args.raw_dir), dry_run=args.dry_run)
        if args.vacuum and not args.dry_run:
            conn.execute("VACUUM")
            report["vacuumed"] = True
    finally:
        conn.close()
    print(json.dumps(report, indent=2))
    return 0 if not (report["unparsable"] or report["mismatched"]) else 3


if __name__ == "__main__":
    raise SystemExit(main())
