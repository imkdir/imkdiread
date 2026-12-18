#!/usr/bin/env python3
"""Export only public catalogue data into a fresh local development SQLite DB."""

import argparse
import base64
import contextlib
import json
import os
from pathlib import Path
import shlex
import sqlite3
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parent.parent
REMOTE_DB = "/srv/imkdiread/shared/database.sqlite"

# The order respects foreign keys. Keep the columns explicit: an added DB
# column must never silently become part of the production export.
PUBLIC_TABLES = (
    ("works", "id title page_count publication_year page_one artwork_url cover_pdf_file cover_pdf_page goodreads_id amazon_asin introduction translators editors", ""),
    ("authors", "id name bio bio_quote bio_quote_source goodreads_id avatar_url open_library_id",
     "WHERE EXISTS (SELECT 1 FROM work_authors AS links JOIN works ON works.id = links.work_id WHERE links.author_id = authors.id)"),
    ("tags", "id name", "WHERE EXISTS (SELECT 1 FROM work_tags AS links JOIN works ON works.id = links.work_id WHERE links.tag_id = tags.id)"),
    ("publishers", "name_key name",
     "WHERE EXISTS (SELECT 1 FROM hosted_work_files AS files JOIN works ON works.id = files.work_id WHERE json_extract(files.bibliography, '$.publisher') = publishers.name)"),
    ("work_authors", "work_id author_id", "WHERE EXISTS (SELECT 1 FROM works WHERE works.id = work_authors.work_id)"),
    ("work_tags", "work_id tag_id", "WHERE EXISTS (SELECT 1 FROM works WHERE works.id = work_tags.work_id)"),
    ("logical_work_covers", "work_id revision content_type bytes external_url", ""),
    ("hosted_pdf_files", "id filename",
     "WHERE EXISTS (SELECT 1 FROM hosted_work_files AS links JOIN works ON works.id = links.work_id WHERE links.file_id = hosted_pdf_files.id)"),
    ("hosted_work_files", "id work_id file_id page_start page_end page_one_marked edition part_index bibliography", ""),
    ("hosted_work_file_covers", "association_id revision content_type image pdf_page", ""),
    ("hosted_work_volumes", "id work_id position title", ""),
    ("hosted_volume_work_files", "association_id work_id volume_id", ""),
)
BLOB_FIELDS = frozenset({("logical_work_covers", "bytes"), ("hosted_work_file_covers", "image")})

# Run this same exporter on the source side in both modes. The source never
# writes a snapshot or sends SQLite pages: only bounded, allowlisted queries
# can participate in the stream. In particular, no SQLite dump/backup is used.
SOURCE_PROGRAM = r"""
import base64
from pathlib import Path
import json
import sqlite3
import sys

def emit(value):
    print(json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")))

def public_json(table, field, value):
    if table == "works" and field in {"translators", "editors"}:
        entries = json.loads(value)
        if not isinstance(entries, list) or not all(isinstance(entry, str) for entry in entries):
            raise ValueError("Invalid public contributor list")
        return value
    if table == "hosted_work_files" and field == "bibliography":
        metadata = json.loads(value)
        if not isinstance(metadata, dict):
            raise ValueError("Invalid public file bibliography")
        # Match the public bibliography projection, not arbitrary historical
        # keys that might be present in a serialized object.
        included = {name: metadata[name] for name in ("title", "introduction", "publisher")
                    if isinstance(metadata.get(name), str)}
        for name in ("authors", "translators", "editors"):
            entries = metadata.get(name)
            if isinstance(entries, list):
                included[name] = [entry for entry in entries if isinstance(entry, str)]
        return json.dumps(included, ensure_ascii=True, separators=(",", ":"))
    return value

db = None
try:
    db = sqlite3.connect(Path(sys.argv[1]).expanduser().resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
    db.execute("PRAGMA query_only=ON")
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("BEGIN")

    # A view is not an acceptable stand-in for an approved table. Also deny
    # reads outside these tables and columns, including from SQL expressions.
    kinds = dict(db.execute("SELECT name, type FROM sqlite_schema"))
    columns = {table: frozenset(fields.split()) for table, fields, _ in PUBLIC_TABLES}
    for table, expected in columns.items():
        if kinds.get(table) != "table":
            raise ValueError("Expected catalogue tables are missing")
        actual = {row[1] for row in db.execute('PRAGMA table_xinfo("' + table + '")') if row[6] == 0}
        if not expected <= actual:
            raise ValueError("Expected catalogue columns are missing")
    def authorize(action, table, field, schema, origin):
        if action == sqlite3.SQLITE_SELECT:
            return sqlite3.SQLITE_OK
        if action == sqlite3.SQLITE_READ and schema == "main" and not origin and field in columns.get(table, ()):
            return sqlite3.SQLITE_OK
        if action == sqlite3.SQLITE_FUNCTION and field in {"json_extract", "lower", "hex", "randomblob", "typeof"}:
            return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY

    db.set_authorizer(authorize)
    emit(["plato-public-catalogue", 1])
    for table, fields, where in PUBLIC_TABLES:
        names = fields.split()
        selected = ", ".join('"' + name + '"' for name in names)
        emit(["table", table])
        count = 0
        for row in db.execute("SELECT " + selected + ' FROM "' + table + '" ' + where):
            cells = []
            for name, value in zip(names, row):
                if isinstance(value, bytes):
                    if (table, name) not in BLOB_FIELDS:
                        raise ValueError("Unexpected binary value")
                    value = {"base64": base64.b64encode(value).decode("ascii")}
                elif isinstance(value, str):
                    value = public_json(table, name, value)
                cells.append(value)
            emit(["row", cells])
            count += 1
        emit(["count", count])
    emit(["end"])
except (OSError, ValueError, sqlite3.Error):
    # Do not include a source row, query text, or private path in stderr.
    print("Catalogue extraction failed: check read access and the approved source schema.", file=sys.stderr)
    sys.exit(1)
finally:
    if db is not None:
        db.close()
"""


def source_command(args):
    if args.source_db is not None:
        return [sys.executable, "-u", "-", args.source_db]
    if not args.ssh or args.ssh.startswith("-") or any(char.isspace() for char in args.ssh):
        raise ValueError("Specify a valid SSH host or alias.")
    request = "python3 -u - " + shlex.quote(args.remote_db)
    return ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ClearAllForwardings=yes",
            "-o", "ConnectTimeout=10", "--", args.ssh, request]


def read_message(stream):
    line = stream.readline()
    if not line:
        raise ValueError("Catalogue stream ended before completion.")
    try:
        return json.loads(line)
    except (ValueError, UnicodeError) as exc:
        raise ValueError("Invalid catalogue stream.") from exc


def decode_row(table, fields, message):
    if not isinstance(message, list) or len(message) != len(fields):
        raise ValueError("Invalid catalogue row shape.")
    result = []
    for name, cell in zip(fields, message):
        if (table, name) in BLOB_FIELDS and cell is not None:
            if not isinstance(cell, dict) or cell.keys() != {"base64"} or not isinstance(cell["base64"], str):
                raise ValueError("Invalid catalogue image encoding.")
            try:
                cell = base64.b64decode(cell["base64"], validate=True)
            except ValueError as exc:
                raise ValueError("Invalid catalogue image encoding.") from exc
        elif cell is not None and type(cell) not in (str, int, float):
            raise ValueError("Unexpected catalogue field type.")
        result.append(cell)
    return result


def load_rows(db, stream):
    if read_message(stream) != ["plato-public-catalogue", 1]:
        raise ValueError("Unrecognized catalogue stream.")
    counts = {}
    for table, names, _ in PUBLIC_TABLES:
        if read_message(stream) != ["table", table]:
            raise ValueError("Catalogue stream table was unexpected.")
        fields = names.split()
        column_sql = ", ".join(f'"{name}"' for name in fields)
        params = ", ".join("?" for _ in fields)
        # The current schema seeds a few public publisher names. Prefer the
        # source's display spelling for those present in hosted metadata.
        update = ' ON CONFLICT("name_key") DO UPDATE SET "name"=excluded."name"' if table == "publishers" else ""
        insert = f'INSERT INTO "{table}" ({column_sql}) VALUES ({params}){update}'
        count = 0
        while True:
            row = read_message(stream)
            if isinstance(row, list) and len(row) == 2 and row[0] == "count":
                if type(row[1]) is not int or row[1] != count:
                    raise ValueError("Catalogue stream row count did not match.")
                break
            if not isinstance(row, list) or len(row) != 2 or row[0] != "row":
                raise ValueError("Invalid catalogue row frame.")
            db.execute(insert, decode_row(table, fields, row[1]))
            count += 1
        counts[table] = count
    if read_message(stream) != ["end"] or stream.read(1):
        raise ValueError("Unexpected output at the end of the catalogue stream.")
    return counts


def export(args):
    output = Path(args.output).expanduser().absolute()
    if os.path.lexists(output):
        raise ValueError("Output already exists; use a new staging database path.")
    command = source_command(args)
    schemas = ("scheme.sql", "signup-notices.sql")
    schema = "\n".join((ROOT / "backend" / "db" / name).read_text() for name in schemas)
    fd, filename = tempfile.mkstemp(prefix=".dev-catalogue-", suffix=".sqlite", dir=output.parent)
    os.close(fd)
    try:
        with contextlib.closing(sqlite3.connect(filename)) as db:
            db.execute("PRAGMA foreign_keys=ON")
            db.executescript(schema)
            program = f"PUBLIC_TABLES = {PUBLIC_TABLES!r}\nBLOB_FIELDS = {set(BLOB_FIELDS)!r}\n" + SOURCE_PROGRAM
            with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8") as process:
                try:
                    process.stdin.write(program)
                    process.stdin.close()
                    with db:
                        db.execute("BEGIN")
                        counts = load_rows(db, process.stdout)
                        if process.wait() != 0:
                            raise ValueError("Source catalogue extraction did not finish successfully.")
                        if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
                            raise ValueError("Extracted catalogue references did not validate.")
                        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                            raise ValueError("Extracted database did not pass integrity check.")
                except BaseException:
                    process.kill()
                    raise
        # Publish only a fully validated file and never replace another DB,
        # including when a destination appears after the initial check.
        os.link(filename, output)
    finally:
        os.unlink(filename)
    print(f"Exported {counts['works']} public works, {counts['authors']} linked authors, "
          f"and {counts['hosted_work_files']} hosted editions to {output}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--ssh", metavar="HOST", help="Source server SSH alias.")
    source.add_argument("--source-db", metavar="SQLITE", help="Read a disposable local source instead of SSH.")
    parser.add_argument("--remote-db", default=REMOTE_DB, help="Production SQLite path on the source server.")
    parser.add_argument("--output", required=True, metavar="SQLITE", help="New staging database path (never overwritten).")
    args = parser.parse_args()
    try:
        export(args)
    except ValueError as exc:
        parser.exit(1, f"Export failed: {exc}\n")
    except (OSError, sqlite3.Error):
        parser.exit(1, "Export failed: source unavailable, incompatible catalogue data, or output not writable.\n")


if __name__ == "__main__":
    main()
