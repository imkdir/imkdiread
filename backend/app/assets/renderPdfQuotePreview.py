"""Render the matching words from a single PDF page as a share preview."""

import io
import json
import math
import os
import subprocess
import sys
import unicodedata
import xml.etree.ElementTree as ET
from itertools import groupby
from statistics import median

from PIL import Image

from renderQuotePreview import H, SURFACE, W


def match_text(text):
    # Ignore line wrapping, discretionary hyphens, and typographic punctuation.
    return "".join(
        char for char in unicodedata.normalize("NFKC", text).casefold()
        if unicodedata.category(char)[0] in "LNM"
    )


def locate_passage(layout, quote, match_only=False):
    page = ET.fromstring(layout).find(".//{*}page")
    if page is None:
        return None
    width, height = (float(page.attrib[key]) for key in ("width", "height"))
    if not all(math.isfinite(size) and 0 < size <= 20000 for size in (width, height)):
        return None

    words, starts, ends, text = [], {}, {}, []
    offset = 0
    for line_index, line in enumerate(page.iterfind(".//{*}line")):
        for word in line.iterfind("{*}word"):
            normalized = match_text("".join(word.itertext()))
            if normalized:
                starts[offset] = len(words)
                offset += len(normalized)
                ends[offset] = len(words)
                words.append((line_index, word))
                text.append(normalized)

    target = match_text(quote)
    if not target:
        return None
    page_text = "".join(text)
    match = None
    offset = page_text.find(target)
    while offset != -1:
        end = offset + len(target)
        if offset in starts and end in ends:
            if match_only:
                return True
            if match is not None:
                return None
            match = words[starts[offset]:ends[end] + 1]
        offset = page_text.find(target, offset + 1)
    if match is None:
        return None

    strips = []
    for _, line in groupby(match, key=lambda entry: entry[0]):
        boxes = [tuple(float(word.attrib[key]) for key in ("xMin", "yMin", "xMax", "yMax")) for _, word in line]
        if any(not all(map(math.isfinite, box)) or box[0] >= box[2] or box[1] >= box[3] for box in boxes):
            return None
        vertical = min(4, median(bottom - top for _, top, _, bottom in boxes) * 0.2)
        left = max(0, min(box[0] for box in boxes) - 2)
        top = max(0, min(box[1] for box in boxes) - vertical)
        right = min(width, max(box[2] for box in boxes) + 2)
        bottom = min(height, max(box[3] for box in boxes) + vertical)
        if right <= left or bottom <= top:
            return None
        strips.append((left, top, right, bottom))
    return strips


def render_excerpt(file, page, strips):
    left = min(box[0] for box in strips)
    top = min(box[1] for box in strips)
    right = max(box[2] for box in strips)
    bottom = max(box[3] for box in strips)
    margin = 36
    # Target the preview canvas at rasterization time and cap zoom for short quotes.
    dpi = min(432, int(72 * min((W - 2 * margin) / (right - left), (H - 2 * margin) / (bottom - top))))
    if dpi < 1:
        return None
    scale = dpi / 72
    x, y = math.floor(left * scale), math.floor(top * scale)
    width, height = math.ceil(right * scale) - x, math.ceil(bottom * scale) - y
    result = subprocess.run([
        os.environ.get("PLATO_PREVIEW_PDFTOPPM") or "pdftoppm",
        "-f", str(page), "-l", str(page), "-cropbox", "-hide-annotations", "-r", str(dpi),
        "-x", str(x), "-y", str(y), "-W", str(width), "-H", str(height),
        "-png", "-singlefile", file,
    ], check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5)
    with Image.open(io.BytesIO(result.stdout)) as crop:
        excerpt = crop.convert("RGB")
        if len(strips) > 1:
            # Preserve line positions while excluding text outside the selection.
            colors = [excerpt.getpixel((int(x * (excerpt.width - 1) / 8), y))
                      for x in range(9) for y in (0, excerpt.height - 1)]
            paper = tuple(int(median(channel)) for channel in zip(*colors))
            snippet = Image.new("RGB", excerpt.size, paper)
            for strip_left, strip_top, strip_right, strip_bottom in strips:
                box = (
                    math.floor(strip_left * scale) - x, math.floor(strip_top * scale) - y,
                    math.ceil(strip_right * scale) - x, math.ceil(strip_bottom * scale) - y,
                )
                snippet.paste(excerpt.crop(box), box[:2])
            excerpt = snippet
        excerpt.thumbnail((W - 2 * margin, H - 2 * margin))
        image = Image.new("RGB", (W, H), SURFACE)
        image.paste(excerpt, ((W - excerpt.width) // 2, (H - excerpt.height) // 2))
        return image


def main():
    data = json.load(sys.stdin)
    match_only = data.get("matchOnly", False)
    strips = locate_passage(data["layout"], data["quote"], match_only)
    if match_only:
        if strips:
            sys.stdout.write("1")
        return
    if strips:
        image = render_excerpt(data["file"], data["page"], strips)
        if image is not None:
            image.save(sys.stdout.buffer, format="PNG")


if __name__ == "__main__":
    main()
