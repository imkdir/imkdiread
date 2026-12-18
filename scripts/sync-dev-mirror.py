#!/usr/bin/env python3
"""Pull a catalogue-only local snapshot. Never write to the SSH host."""
import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
MIRROR = Path.home() / ".local/share/plato-dev-mirror"
REMOTE = "/srv/imkdiread/shared/media"
SSH = ["/usr/bin/ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10"]
# This exact block runs both against the remote read-only catalogue and against
# the sanitized local copy. Only application-owned catalogue asset paths enter.
CATALOGUE = '''
def catalogue(db):
    pdfs = {row[0] for row in db.execute(
        "SELECT DISTINCT f.filename FROM hosted_pdf_files f JOIN hosted_work_files a ON a.file_id=f.id"
    )}
    works = list(db.execute("SELECT id, artwork_url FROM works"))
    return pdfs, works

def safe_leaf(name):
    return (isinstance(name, str) and name not in ("", ".", "..") and not name.startswith(".")
            and "/" not in name and "\\\\" not in name and not any(ord(c) < 32 or ord(c) == 127 for c in name))

def paths(db, media):
    pdfs, works = catalogue(db)
    required = set()
    if any(not safe_leaf(name) or not name.lower().endswith(".pdf") for name in pdfs):
        raise RuntimeError("Unsafe published PDF filename.")
    required.update(f"files/{name}" for name in pdfs)
    for work, artwork in works:
        if not safe_leaf(work):
            raise RuntimeError("Unsafe Work ID.")
        for ext in (".png", ".jpg", ".webp"):
            cover = f"imgs/covers/{work}{ext}"
            if (media / cover).is_file():
                required.add(cover)
        if artwork:
            url = urlsplit(artwork)
            prefix = "/imgs/work-artwork/"
            leaf = unquote(url.path.removeprefix(prefix))
            if not url.path.startswith(prefix) or not safe_leaf(leaf):
                raise RuntimeError("Unsafe catalogue artwork reference.")
            required.add(f"imgs/work-artwork/{leaf}")
    return required
'''
REMOTE_WITNESS = '''
import json, pathlib, sqlite3, stat
from urllib.parse import unquote, urlsplit
''' + CATALOGUE + '''
media = pathlib.Path("/srv/imkdiread/shared/media")
with sqlite3.connect("file:/srv/imkdiread/shared/database.sqlite?mode=ro", uri=True, timeout=15) as db:
    db.execute("BEGIN")
    expected = paths(db, media)
    result = {}
    for asset in sorted(expected):
        p = media / asset
        if p.resolve() != p or not stat.S_ISREG(p.lstat().st_mode):
            raise RuntimeError("Unexpected linked or missing catalogue asset.")
        info = p.stat()
        if not info.st_size:
            raise RuntimeError("Empty catalogue asset.")
        result[asset] = [info.st_size, info.st_mtime_ns, info.st_ctime_ns, info.st_ino]
    print(json.dumps(result))
'''
exec(CATALOGUE)  # The same validation must run on both ends of the transfer.


def remote_witness(host):
    return json.loads(subprocess.check_output(
        [*SSH, host, "/usr/bin/python3", "-"], input=REMOTE_WITNESS.encode(), timeout=60
    ))


def local_readonly(path):
    return sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)


def checked_source(base, relative):
    target = base / relative
    if target.resolve(strict=True) != target or not target.is_file():
        raise RuntimeError("Media cache contains a link or missing file.")
    return target


def transfer(host, incoming, manifest, previous):
    needed = set(manifest)
    if previous:
        old = json.loads((previous / "verified.json").read_text())["assets"]
        needed = {name for name in manifest if manifest[name] != old.get(name)}
    if not needed:
        return needed
    # Do not let rsync skip a same-size, same-second replacement whose source
    # witness changed. Preserve in-progress transfers in this local-only cache.
    for name in sorted(needed):
        target = incoming / name
        if target.is_symlink() or target.parent.resolve() != target.parent:
            raise RuntimeError("Local media cache must not contain symlinks.")
        if previous and target.exists():
            target.unlink()
    file_list = ("\n".join(sorted(needed)) + "\n").encode()
    print(f"Pulling {len(needed)} catalogue assets ({sum(manifest[p][0] for p in needed) / 2**30:.2f} GiB).", flush=True)
    subprocess.run(
        ["/usr/bin/rsync", "-rt", "--partial",
         "--files-from=-", "-e", " ".join(SSH), f"{host}:{REMOTE}/", str(incoming) + "/"],
        input=file_list, check=True, timeout=7200
    )
    return needed


def current_snapshot(base):
    pointer = base / "current"
    if not pointer.is_symlink():
        if pointer.exists():
            raise RuntimeError("The mirror's current path must be a managed symlink.")
        return None
    target = pointer.resolve(strict=True)
    if target.parent != base / "snapshots" or not (target / "verified.json").is_file():
        raise RuntimeError("The current snapshot is not a verified local snapshot.")
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ssh", default="imkdir")
    parser.add_argument("--wait", action="store_true", help="Wait for an existing local refresh to finish.")
    parser.add_argument("--prefetch", action="store_true", help="Resume initial media download without promoting a snapshot.")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.@-]*", args.ssh):
        parser.error("Provide a simple SSH host alias.")
    os.umask(0o077)
    MIRROR.mkdir(parents=True, exist_ok=True)
    if MIRROR.resolve() != MIRROR or MIRROR.stat().st_mode & 0o077:
        raise RuntimeError("The mirror directory must be local and private (0700).")
    with (MIRROR / "sync.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | (0 if args.wait else fcntl.LOCK_NB))
        except BlockingIOError:
            print("A mirror refresh is already running.")
            return
        snapshots = MIRROR / "snapshots"
        incoming = MIRROR / "incoming"
        for where in (snapshots, incoming):
            where.mkdir(exist_ok=True)
            if where.resolve() != where:
                raise RuntimeError("Mirror staging paths must not be symlinks.")
        previous = current_snapshot(MIRROR)
        before = remote_witness(args.ssh)
        needed = transfer(args.ssh, incoming, before, previous)
        if args.prefetch:
            print("Media prefetch completed; no snapshot activated.")
            return
        stage = Path(tempfile.mkdtemp(prefix=".stage-", dir=snapshots))
        try:
            exported = stage / "database.sqlite"
            subprocess.run([sys.executable, str(ROOT / "scripts/export-dev-catalogue.py"),
                            "--ssh", args.ssh, "--output", str(exported)], check=True, timeout=240)
            for name in before:
                source_base = incoming if name in needed else previous / "media"
                source = checked_source(source_base, name)
                if source.stat().st_size != before[name][0]:
                    raise RuntimeError("Downloaded media size differs from production.")
                target = stage / "media" / name
                target.parent.mkdir(parents=True, exist_ok=True)
                subprocess.run(["/bin/cp", "-c", "-p", str(source), str(target)], check=True)
                target.chmod(0o400)
                with target.open("rb") as stream:
                    header = stream.read(1024)
                if (name.startswith("files/") and b"%PDF-" not in header) or (not name.startswith("files/") and not
                    (header.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")) or header.startswith(b"RIFF") and header[8:12] == b"WEBP")):
                    raise RuntimeError("Mirrored catalogue asset has an unexpected format.")
            with local_readonly(exported) as db:
                if paths(db, stage / "media") != set(before):
                    raise RuntimeError("Catalogue and media no longer match.")
                if db.execute("PRAGMA quick_check").fetchone() != ("ok",):
                    raise RuntimeError("Mirror database failed SQLite checks.")
                if db.execute("SELECT COUNT(*) FROM users").fetchone()[0]:
                    raise RuntimeError("A catalogue snapshot must not contain account rows.")
            if remote_witness(args.ssh) != before:
                raise RuntimeError("Live media changed during transfer. Run refresh again.")
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ")
            (stage / "verified.json").write_text(json.dumps({"created": stamp, "assets": before}))
            for path in sorted(stage.rglob("*"), key=lambda p: len(p.parts), reverse=True):
                path.chmod(0o500 if path.is_dir() else 0o400)
            stage.chmod(0o500)
            target = snapshots / stamp
            stage.rename(target)
            next_link = MIRROR / (".current-" + stamp)
            next_link.symlink_to(target.relative_to(MIRROR))
            os.replace(next_link, MIRROR / "current")
            print(f"Verified complete mirror: {len(before)} assets; new baseline {stamp}.", flush=True)
            # Keep one previous complete baseline for rollback. This never touches
            # the separately managed writable sessions or preserved checkout media.
            if previous:
                for old in snapshots.iterdir():
                    if old not in (previous, target) and re.fullmatch(r"\d{8}T\d{6}\.\d{6}Z", old.name) and not old.is_symlink() and (old / "verified.json").is_file():
                        for directory, _, _ in os.walk(old):
                            Path(directory).chmod(0o700)
                        shutil.rmtree(old)
        finally:
            if stage.exists():
                for directory, _, _ in os.walk(stage):
                    Path(directory).chmod(0o700)
                shutil.rmtree(stage)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError, sqlite3.Error) as error:
        sys.exit(f"Mirror refresh failed; the last verified snapshot is still selected if one existed. {error}")
