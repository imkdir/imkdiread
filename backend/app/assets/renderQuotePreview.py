"""Rasterize Plato's saved-quote presentation for link unfurls (no network access)."""
import io
import json
import math
import re
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
SURFACE, TEXT, MUTED = "#1d1d1f", "#f1f1f3", "#b7b7bd"


def font(family, size, sample=""):
    # Match locally installed fonts; prefer Plato's actual families when present.
    charset = sorted({ord(c) for c in sample if ord(c) > 127 and not c.isspace()})
    pattern = family + (":charset=" + " ".join(f"{c:x}" for c in charset[:256]) if charset else "")
    match = subprocess.run(["fc-match", "-f", "%{file}", pattern], check=True,
                           stdout=subprocess.PIPE, timeout=2).stdout.decode()
    return ImageFont.truetype(match, size)


def lines(draw, text, body, opening, width, limit):
    # Keep the original characters; only wrap whitespace and clip a long preview.
    words = re.findall(r"\S+|\n", text)
    output, current, used = [], [], 0
    clipped = False
    for index, word in enumerate(words):
        face = opening if index == 0 and draw.textlength(word, font=opening) <= width else body
        if word == "\n":
            if current:
                output.append(current)
                current, used = [], 0
            if len(output) >= limit:
                clipped = index < len(words) - 1
                break
            continue
        gap = draw.textlength(" ", font=body) if current else 0
        length = draw.textlength(word, font=face)
        if current and used + gap + length > width:
            output.append(current)
            current, used, gap = [], 0, 0
        if len(output) >= limit:
            clipped = True
            break
        if length > width:
            # Long unbroken CJK passages and URLs still fit within the image.
            for char in word:
                length = draw.textlength(char, font=face)
                if current and used + length > width:
                    output.append(current)
                    current, used = [], 0
                    if len(output) >= limit:
                        clipped = True
                        break
                current.append((char, face, 0))
                used += length
            if clipped:
                break
        else:
            current.append((word, face, gap))
            used += gap + length
    if current and len(output) < limit:
        output.append(current)
    if clipped and output:
        last = output[-1]
        while last and sum(draw.textlength(s, font=f) + g for s, f, g in last) + draw.textlength("…", font=body) > width:
            last.pop()
        last.append(("…", body, 0))
    return output, clipped


def fit_quote(draw, text, body, opening, width, height):
    smallest, largest = 28, 76
    best = None
    while smallest <= largest:
        size = (smallest + largest) // 2
        body_face = body.font_variant(size=size)
        opening_face = opening.font_variant(size=round(size * 1.36))
        ascent, descent = body_face.getmetrics()
        first_ascent = max(ascent, opening_face.getmetrics()[0])
        last_descent = max(descent, opening_face.getmetrics()[1])
        line_height = max(ascent + descent, math.ceil(size * 1.28))
        limit = 1 + (height - first_ascent - last_descent) // line_height
        wrapped, clipped = lines(draw, text, body_face, opening_face, width, limit)
        layout = wrapped, opening_face, first_ascent, last_descent, line_height
        if not clipped:
            best = layout
            smallest = size + 1
        else:
            if size == 28 and best is None:
                best = layout
            largest = size - 1
    return best


def main():
    data = json.load(sys.stdin)
    quote = data["quote"].strip()
    img = Image.new("RGB", (W, H), SURFACE)
    draw = ImageDraw.Draw(img)
    body = font("Inter,DejaVu Sans,sans-serif", 36, quote)
    first = re.search(r"\S+", quote)
    opening = font("Libre Baskerville,DejaVu Serif,serif:style=Bold", 53, first.group() if first else "")
    # The link metadata supplies publication attribution outside this image.
    # Give the passage the entire card, with balanced vertical margins.
    top, bottom = 54, H - 54
    wrapped, opening, ascent, descent, line_height = fit_quote(draw, quote, body, opening, W - 144, bottom - top)
    text_height = ascent + descent + max(0, len(wrapped) - 1) * line_height
    baseline = top + (bottom - top - text_height) // 2 + ascent
    for row in wrapped:
        x = 72
        for text, face, gap in row:
            x += gap
            draw.text((x, baseline), text, font=face, fill=TEXT if face is opening else MUTED, anchor="ls")
            x += draw.textlength(text, font=face)
        baseline += line_height
    buffer = io.BytesIO()
    img.save(buffer, format="PNG")
    sys.stdout.buffer.write(buffer.getvalue())


if __name__ == "__main__":
    main()
