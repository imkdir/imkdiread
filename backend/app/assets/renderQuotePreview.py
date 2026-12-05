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


def ellipsize(draw, text, face, width):
    if draw.textlength(text, font=face) <= width:
        return text
    while text and draw.textlength(text + "…", font=face) > width:
        text = text[:-1]
    return text.rstrip() + "…"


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
    title = data["title"]
    attribution = " · ".join(part for part in (data.get("subtitle"), data.get("authors")) if part)
    footer = font("Inter,DejaVu Sans,sans-serif", 28, title)
    secondary = font("Inter,DejaVu Sans,sans-serif", 22, attribution)
    label = font("Inter,DejaVu Sans,sans-serif", 24)
    top, bottom = 54, 498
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
    draw.line((72, 533, W - 72, 533), fill="#3a3a3d", width=1)
    draw.text((72, 570 if attribution else 577), ellipsize(draw, title, footer, W - 300), font=footer, fill=TEXT, anchor="ls")
    if attribution:
        draw.text((72, 602), ellipsize(draw, attribution, secondary, W - 300), font=secondary, fill=MUTED, anchor="ls")
    page = data.get("page")
    mark = f"p. {page}" if isinstance(page, int) and page > 0 else "Plato"
    draw.text((W - 72, 577), mark, font=label, fill=MUTED, anchor="rs")
    buffer = io.BytesIO()
    img.save(buffer, format="PNG")
    sys.stdout.buffer.write(buffer.getvalue())


if __name__ == "__main__":
    main()
