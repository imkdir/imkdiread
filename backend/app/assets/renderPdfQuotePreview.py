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

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

MAX_IMAGE_EDGE = 1200
EFFECT_COLORS = {
    "red": (214, 59, 59), "orange": (232, 139, 54), "yellow": (230, 196, 59),
    "green": (72, 170, 88), "blue": (67, 141, 221), "purple": (137, 99, 201),
    "pink": (217, 97, 155),
}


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

    coordinates = ("xMin", "yMin", "xMax", "yMax")
    lines = list(page.iterfind(".//{*}line"))
    words, starts, ends, text = [], {}, {}, []
    offset = 0
    for line_index, line in enumerate(lines):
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

    line_bounds = [tuple(float(line.attrib[key]) for key in coordinates) for line in lines]

    def padded_line(index, box, glyph_height):
        left, top, right, bottom = box
        if not all(map(math.isfinite, box)) or right <= left or bottom <= top:
            return None
        # Scanned PDF text layers can have tighter bounds than the visible ink.
        vertical = min(8, glyph_height * 0.48)
        left, right = max(0, left - 2), min(width, right + 2)
        neighbors = [(y_min, y_max) for i, (x_min, y_min, x_max, y_max) in enumerate(line_bounds)
                     if i != index and x_min < right and x_max > left]
        above = max((end for _, end in neighbors if end <= top), default=0)
        below = min((start for start, _ in neighbors if start >= bottom), default=height)
        top = max(0, top - min(vertical, (top - above) / 2))
        bottom = min(height, bottom + min(vertical, (below - bottom) / 2))
        return (left, top, right, bottom) if right > left and bottom > top else None

    quote_strips, matched_lines, quote_bounds = [], [], []
    for index, line in groupby(match, key=lambda entry: entry[0]):
        boxes = [tuple(float(word.attrib[key]) for key in coordinates) for _, word in line]
        if any(not all(map(math.isfinite, box)) or box[0] >= box[2] or box[1] >= box[3] for box in boxes):
            return None
        bounds = (min(box[0] for box in boxes), min(box[1] for box in boxes),
                  max(box[2] for box in boxes), max(box[3] for box in boxes))
        strip = padded_line(index, bounds, median(bottom - top for _, top, _, bottom in boxes))
        if not strip:
            return None
        quote_strips.append(strip)
        quote_bounds.append(bounds)
        matched_lines.append(index)

    def nearby_lines(index, above):
        left, top, right, bottom = line_bounds[index]
        max_gap = max(36, (bottom - top) * 6)
        candidates = []
        for i, (x_min, y_min, x_max, y_max) in enumerate(line_bounds):
            overlap = min(right, x_max) - max(left, x_min)
            gap = top - y_max if above else y_min - bottom
            if (i not in matched_lines and 0 <= gap <= max_gap and overlap > 0 and
                    overlap >= min(right - left, x_max - x_min) * 0.4):
                candidates.append((gap, i))
        return [i for _, i in sorted(candidates)[:2]]

    context_strips = []
    surrounding = nearby_lines(matched_lines[0], above=True) + matched_lines + nearby_lines(matched_lines[-1], above=False)
    for index in dict.fromkeys(surrounding):
        bounds = line_bounds[index]
        strip = padded_line(index, bounds, bounds[3] - bounds[1])
        if strip:
            context_strips.append(strip)
    return quote_strips, context_strips, quote_bounds


def style_context(snippet, paper, scale, style, line_boxes=()):
    # Unstyled capabilities keep the historical renderer exactly as it was.
    if not style:
        return snippet.filter(ImageFilter.GaussianBlur(max(1.5, min(4, scale))))
    effect, strength, *_ = style.split("-")
    amount = max(0, min(100, int(strength))) / 100
    if amount == 0:
        return snippet
    blank = Image.new("RGB", snippet.size, paper)
    if effect == "blur":
        return snippet.filter(ImageFilter.GaussianBlur(min(7, scale * 1.4) * amount))
    if effect == "fade":
        return Image.blend(snippet, blank, amount * .88)
    if effect == "erase":
        # Fade all the way to the sampled paper, leaving the excerpt intact.
        return Image.blend(snippet, blank, amount)
    if effect == "ink":
        # A ghost of the surrounding ink remains, even at maximum strength.
        ghost = Image.blend(snippet.filter(ImageFilter.GaussianBlur(scale * .65)), blank, .96)
        return Image.blend(snippet, ghost, amount)
    if effect == "sepia":
        tinted = ImageOps.colorize(ImageOps.grayscale(snippet), (119, 95, 70), paper)
        return Image.blend(snippet, Image.blend(tinted, blank, .38), amount)
    if effect == "spotlight":
        # A soft wash of paper and defocus, not a hard-edged rectangle.
        softened = snippet.filter(ImageFilter.GaussianBlur(scale * amount))
        return Image.blend(softened, blank, amount * .65)
    if effect in ("redact", "ruling"):
        # Replace actual typeset line spans, rather than painting across the page.
        treated = blank.copy()
        draw = ImageDraw.Draw(treated)
        for left, top, right, bottom in line_boxes:
            center = (top + bottom) / 2
            if effect == "redact":
                half = max(1, (bottom - top) * .28)
                draw.rounded_rectangle((left, center - half, right, center + half), radius=max(1, round(scale * .5)), fill=(40, 39, 37))
            else:
                draw.line((left, center, right, center), fill=(153, 139, 111), width=max(1, round(scale * .4)))
        return Image.blend(snippet, treated, amount)
    if effect == "blueprint":
        treated = ImageOps.colorize(ImageOps.grayscale(snippet), (30, 86, 125), paper)
        return Image.blend(snippet, treated, amount)
    if effect == "graphite":
        gray = ImageOps.grayscale(snippet)
        # Retain the contours of the letterforms rather than their solid ink.
        edges = gray.filter(ImageFilter.FIND_EDGES)
        edges = ImageOps.autocontrast(edges)
        # Discard artificial edges at the raster boundary.
        mask = Image.new("L", snippet.size, 0)
        ImageDraw.Draw(mask).rectangle((1, 1, snippet.width - 2, snippet.height - 2), fill=255)
        edges = ImageChops.multiply(edges, mask)
        sketch = Image.composite(Image.new("RGB", snippet.size, (103, 99, 92)), blank, edges)
        return Image.blend(snippet, sketch, amount)
    return snippet


def annotate_quote(snippet, quote_bounds, padded_bounds, scale, style):
    if not style:
        return snippet
    effect, strength, *colors = style.split("-")
    if effect not in ("underline", "marker") or not colors or colors[0] not in EFFECT_COLORS:
        return snippet
    amount = int(strength) / 100
    if not amount:
        return snippet
    color = EFFECT_COLORS[colors[0]]
    size = float(colors[1]) if len(colors) > 1 else (0.65 if effect == "underline" else 100)
    if effect == "underline":
        overlay = snippet.copy()
        draw = ImageDraw.Draw(overlay)
        for left, top, right, bottom in quote_bounds:
            # Use the actual word bounds, not the padded context rectangle.
            y = round(bottom)
            draw.line((left, y, right, y), fill=color, width=max(1, round(scale * min(4, max(.25, size)))))
    else:
        # Multiplicative pigment keeps dark printed ink legible through the strip.
        # Limit the multiplication to the selected bounds, leaving paper elsewhere unchanged.
        pigment = Image.new("RGB", snippet.size, (255, 255, 255))
        pigment_draw = ImageDraw.Draw(pigment)
        for (left, top, right, bottom), (_, padded_top, _, padded_bottom) in zip(quote_bounds, padded_bounds):
            center = (top + bottom) / 2
            half = (bottom - top) * min(150, max(25, size)) / 200
            # Respect the already computed clearance to adjacent lines.
            strip_top = max(padded_top, center - half)
            strip_bottom = min(padded_bottom, center + half)
            pigment_draw.rectangle((left, strip_top, right, strip_bottom), fill=color)
        overlay = ImageChops.multiply(snippet, pigment)
    return Image.blend(snippet, overlay, amount)


def render_excerpt(file, page, quote_strips, context_strips, quote_bounds, style=None):
    strips = quote_strips + context_strips
    left = min(box[0] for box in strips)
    top = min(box[1] for box in strips)
    right = max(box[2] for box in strips)
    bottom = max(box[3] for box in strips)
    # Bound rasterization cost while preserving the excerpt's proportions.
    dpi = min(432, int(72 * MAX_IMAGE_EDGE / max(right - left, bottom - top)))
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
        colors = [excerpt.getpixel((int(column * (excerpt.width - 1) / 8), row))
                  for column in range(9) for row in (0, excerpt.height - 1)]
        paper = tuple(int(median(channel)) for channel in zip(*colors))
        margin = max(18, min(40, round(excerpt.width * 0.045)))
        snippet = Image.new("RGB", (excerpt.width + 2 * margin, excerpt.height + 2 * margin), paper)

        def paste_strips(destination, strips):
            for strip_left, strip_top, strip_right, strip_bottom in strips:
                box = (
                    math.floor(strip_left * scale) - x, math.floor(strip_top * scale) - y,
                    math.ceil(strip_right * scale) - x, math.ceil(strip_bottom * scale) - y,
                )
                destination.paste(excerpt.crop(box), (box[0] + margin, box[1] + margin))

        paste_strips(snippet, context_strips)
        line_boxes = [(math.floor(a * scale) - x + margin, math.floor(b * scale) - y + margin,
                       math.ceil(c * scale) - x + margin, math.ceil(d * scale) - y + margin)
                      for a, b, c, d in context_strips]
        snippet = style_context(snippet, paper, scale, style, line_boxes)
        paste_strips(snippet, quote_strips)
        annotation_boxes = [(math.floor(a * scale) - x + margin, math.floor(b * scale) - y + margin,
                             math.ceil(c * scale) - x + margin, math.ceil(d * scale) - y + margin)
                            for a, b, c, d in quote_bounds]
        padded_annotation_boxes = [(math.floor(a * scale) - x + margin, math.floor(b * scale) - y + margin,
                                    math.ceil(c * scale) - x + margin, math.ceil(d * scale) - y + margin)
                                   for a, b, c, d in quote_strips]
        snippet = annotate_quote(snippet, annotation_boxes, padded_annotation_boxes, scale, style)
        snippet.thumbnail((MAX_IMAGE_EDGE, MAX_IMAGE_EDGE), Image.Resampling.LANCZOS)
        return snippet


def main():
    data = json.load(sys.stdin)
    match_only = data.get("matchOnly", False)
    strips = locate_passage(data["layout"], data["quote"], match_only)
    if match_only:
        if strips:
            sys.stdout.write("1")
        return
    if strips:
        image = render_excerpt(data["file"], data["page"], *strips, style=data.get("style"))
        if image is not None:
            image.save(sys.stdout.buffer, format="PNG")


if __name__ == "__main__":
    main()
