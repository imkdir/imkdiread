#!/usr/bin/env python3
"""Vendor Princeton WordNet 3.0 exception tables from the pinned NLTK package.

Run from any directory: python3 scripts/vendor-wordnet-exceptions.py
Or pass an already downloaded wordnet.zip as the sole argument.
Only the four unmodified exception tables and their upstream license are kept.
The backend does not download anything at runtime.
"""
import argparse
import hashlib
import io
from pathlib import Path
import tempfile
import urllib.request
import zipfile

URL = "https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/wordnet.zip"
# NLTK data package index, id=wordnet, version=3.0:
# https://github.com/nltk/nltk_data/blob/gh-pages/index.xml
SHA256 = "cbda5ea6eef7f36a97a43d4a75f85e07fccbb4f23657d27b4ccbc93e2646ab59"
ARCHIVE_SIZE = 10775600
FILES = ("noun.exc", "verb.exc", "adj.exc", "adv.exc", "LICENSE")
DESTINATION = Path(__file__).resolve().parents[1] / "backend/app/assets/wordnet-3.0"


def vendor(archive):
    if len(archive) != ARCHIVE_SIZE or hashlib.sha256(archive).hexdigest() != SHA256:
        raise ValueError("Unexpected WordNet archive size or SHA-256; no files installed.")
    with zipfile.ZipFile(io.BytesIO(archive)) as package:
        contents = {name: package.read(f"wordnet/{name}") for name in FILES}
    if not all(contents.values()):
        raise ValueError("WordNet archive contains an empty required file.")
    if DESTINATION.exists():
        if all((DESTINATION / name).is_file() and
               (DESTINATION / name).read_bytes() == data for name, data in contents.items()):
            print("WordNet 3.0 exception tables are already installed.")
            return
        raise ValueError(f"Existing WordNet directory differs: {DESTINATION}; no files overwritten.")
    # Install as a single directory, never a partial set of exception tables.
    with tempfile.TemporaryDirectory(dir=DESTINATION.parent) as temporary:
        staging = Path(temporary) / "wordnet-3.0"
        staging.mkdir()
        for name, data in contents.items():
            (staging / name).write_bytes(data)
        staging.rename(DESTINATION)
    print(f"Installed WordNet 3.0 exception tables and license: {DESTINATION}")
    for name in FILES[:-1]:
        print(f"  {name}: {len(contents[name].splitlines())} rows")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", nargs="?", type=Path, help="Local pinned wordnet.zip")
    args = parser.parse_args()
    if args.archive:
        with args.archive.open("rb") as stream:
            archive = stream.read(ARCHIVE_SIZE + 1)
    else:
        with urllib.request.urlopen(URL, timeout=60) as response:
            archive = response.read(ARCHIVE_SIZE + 1)
    vendor(archive)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
        raise SystemExit(f"WordNet import failed: {error}") from error
