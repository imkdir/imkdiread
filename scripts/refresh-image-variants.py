#!/usr/bin/env python3
"""Create small WebP copies of public images without changing their originals."""

import argparse
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from PIL import Image, ImageOps, features


IMAGE_PROFILES = {
    "covers": ((690, 1048), 86),
    "screensavers": ((1800, 1800), 83),
    "avatars": ((640, 640), 85),
    "users/avatars": ((640, 640), 85),
    "users/banners": ((1600, 1600), 85),
}
THUMBNAIL_BOUNDS = {"covers": (384, 512), "screensavers": (384, 384)}
RASTER_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}
MIN_SOURCE_BYTES = 96 * 1024
MAX_PIXELS = 24_000_000


def create_variant(source, variant, original, bounds, quality, square=False):
    skipped = variant.with_name(f".{variant.name}.skip")
    for candidate, state in ((variant, "current"), (skipped, "original")):
        if candidate.exists() and candidate.stat().st_mtime_ns == original.st_ctime_ns:
            return state

    def keep_original():
        skipped.touch()
        os.utime(skipped, ns=(original.st_ctime_ns, original.st_ctime_ns))
        return "original"

    # Drop a stale derivative if a replacement cannot be decoded or resized.
    variant.unlink(missing_ok=True)
    with Image.open(source) as image:
        if image.format in {"JPEG", "MPO"}:
            # Reduce large camera originals during decoding to cap peak memory.
            orientation = image.getexif().get(274)
            width, height = reversed(bounds) if orientation in {5, 6, 7, 8} else bounds
            scale = (min(width, height) / min(image.size) if square
                     else min(width / image.width, height / image.height))
            scale = min(1, scale)
            image.draft(image.mode, (max(1, int(image.width * scale)), max(1, int(image.height * scale))))
        # A JPEG with auxiliary MPO frames displays its primary photo on the web.
        animated = getattr(image, "is_animated", False) and image.format != "MPO"
        if image.width * image.height > MAX_PIXELS or animated:
            return keep_original()

        ImageOps.exif_transpose(image, in_place=True)
        profile = image.info.get("icc_profile") if image.mode in {"RGB", "RGBA"} else None
        has_alpha = "A" in image.getbands() or "transparency" in image.info
        if image.mode not in {"RGB", "RGBA"}:
            image = image.convert("RGBA" if has_alpha else "RGB")
        if square:
            side = min(*image.size, bounds[0])
            image = ImageOps.fit(image, (side, side), Image.Resampling.LANCZOS)
        else:
            image.thumbnail(bounds, Image.Resampling.LANCZOS)

        with NamedTemporaryFile(dir=variant.parent, prefix=".resize-", delete=False) as temporary:
            temp_path = Path(temporary.name)
        try:
            image.save(temp_path, format="WEBP", quality=quality, method=3, icc_profile=profile)
            if source.stat().st_ctime_ns != original.st_ctime_ns:
                return "original"
            if temp_path.stat().st_size >= original.st_size:
                return keep_original()

            temp_path.chmod(0o644)
            os.utime(temp_path, ns=(original.st_ctime_ns, original.st_ctime_ns))
            temp_path.replace(variant)
            skipped.unlink(missing_ok=True)
        finally:
            temp_path.unlink(missing_ok=True)

    return "written"


def refresh(public, variants):
    for subdir, (bounds, quality) in IMAGE_PROFILES.items():
        source_dir = public / "imgs" / subdir
        variant_dir = variants / "imgs" / subdir
        if not source_dir.is_dir():
            continue
        variant_dir.mkdir(parents=True, exist_ok=True)
        expected = set()
        counts = dict.fromkeys(("written", "current", "original", "failed"), 0)
        for source in sorted(source_dir.iterdir()):
            if source.name.startswith(".") or source.suffix.lower() not in RASTER_SUFFIXES:
                continue
            if source.is_symlink() or not source.is_file():
                continue
            try:
                stat = source.stat()
                candidates = []
                if stat.st_size >= MIN_SOURCE_BYTES and source.suffix.lower() != ".webp":
                    candidates.append((f"{source.name}.webp", bounds, quality, False))
                if subdir in THUMBNAIL_BOUNDS:
                    candidates.append((f"{source.name}.thumb.webp", THUMBNAIL_BOUNDS[subdir], 80, subdir == "screensavers"))
                for name, dimensions, compression, square in candidates:
                    expected.update((name, f".{name}.skip"))
                    counts[create_variant(source, variant_dir / name, stat, dimensions, compression, square)] += 1
            except (OSError, ValueError, Image.DecompressionBombError) as error:
                print(f"{subdir}/{source.name}: {error}", flush=True)
                counts["failed"] += 1

        for variant in (*variant_dir.glob("*.webp"), *variant_dir.glob(".*.webp.skip")):
            if variant.name not in expected:
                variant.unlink(missing_ok=True)
        print(f"{subdir}: {counts}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("public", type=Path, help="Public root with imgs/ subfolders")
    parser.add_argument("variants", type=Path, help="Separate root for generated images")
    args = parser.parse_args()
    if not features.check("webp"):
        parser.error("Pillow needs WebP support")
    if not (args.public / "imgs").is_dir():
        parser.error("Public root is missing imgs/")
    if args.variants.resolve().is_relative_to(args.public.resolve()):
        parser.error("Store generated files outside the public root")
    refresh(args.public, args.variants)


if __name__ == "__main__":
    main()
