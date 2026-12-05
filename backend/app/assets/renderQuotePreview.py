"""Rasterize Plato's saved-quote presentation for link unfurls (no network access)."""
import io
import json
import math
import re
import random
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont, ImageFilter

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


def fit_quote(draw, text, body, opening, width, height, size_limit=0, spacing=128, opening_scale=1.36):
    smallest, largest = (size_limit, size_limit) if size_limit else (28, 76)
    best = None
    while smallest <= largest:
        size = (smallest + largest) // 2
        body_face = body.font_variant(size=size)
        opening_face = opening.font_variant(size=round(size * opening_scale))
        ascent, descent = body_face.getmetrics()
        first_ascent = max(ascent, opening_face.getmetrics()[0])
        last_descent = max(descent, opening_face.getmetrics()[1])
        line_height = max(ascent + descent, math.ceil(size * spacing / 100))
        limit = 1 + (height - first_ascent - last_descent) // line_height
        wrapped, clipped = lines(draw, text, body_face, opening_face, width, limit)
        layout = wrapped, opening_face, first_ascent, last_descent, line_height
        if not clipped:
            best = layout
            smallest = size + 1
        else:
            if size == (size_limit or 28) and best is None:
                best = layout
            largest = size - 1
    return best


# Fontconfig chooses an installed face from these ordered print-inspired families.
# No font binary is embedded in the preview or supplied by the user.
FAMILIES = {
    "classic": "Inter,DejaVu Sans,sans-serif",
    "garamond": "EB Garamond,Garamond,Libre Baskerville,DejaVu Serif,serif",
    "baskerville": "Libre Baskerville,Baskerville,GFS Baskerville,DejaVu Serif,serif",
    "roman": "Nimbus Roman,Liberation Serif,Times New Roman,DejaVu Serif,serif",
    "charter": "Bitstream Charter,Charter,DejaVu Serif,serif",
    "sans": "Nimbus Sans,Liberation Sans,DejaVu Sans,sans-serif",
    "mono": "Courier Prime,Nimbus Mono PS,Liberation Mono,DejaVu Sans Mono,monospace",
}
WEIGHTS = {"regular": 80, "medium": 100, "bold": 200}
PAPERS = {
    "dark": (SURFACE, TEXT, MUTED),
    "white": ("#fafafa", "#151515", "#303030"),
    "eink": ("#d8d9d3", "#20211f", "#363834"),
    "ivory": ("#f5eedb", "#342c23", "#4d4032"),
    "parchment": ("#e8d8b7", "#33271d", "#49392a"),
    "linen": ("#ece6d9", "#332e28", "#474039"),
}


def paper_surface(paper):
    background, _, _ = PAPERS[paper]
    image = Image.new("RGB", (W, H), background)
    if paper not in ("parchment", "linen", "eink"):
        return image
    # Stable, procedurally generated paper grain; no downloaded texture assets.
    rng = random.Random(721 if paper == "parchment" else 193)
    noise = Image.frombytes("L", (W, H), rng.randbytes(W * H))
    grain = Image.merge("RGB", (noise, noise, noise))
    image = Image.blend(image, grain, 0.055 if paper == "eink" else 0.075)
    if paper == "parchment":
        low = Image.frombytes("L", (24, 13), rng.randbytes(24 * 13))
        low = low.resize((W, H), Image.Resampling.BICUBIC).filter(ImageFilter.GaussianBlur(18))
        image = Image.blend(image, Image.merge("RGB", (low, low, low)), 0.12)
    elif paper == "linen":
        weave = Image.new("RGB", (W, H), background)
        strokes = ImageDraw.Draw(weave)
        for y in range(0, H, 4):
            strokes.line((0, y, W, y), fill="#b6ad9e")
        for x in range(0, W, 5):
            strokes.line((x, 0, x, H), fill="#fcf8ef")
        image = Image.blend(image, weave, 0.17)
    return image


def text_style(style):
    # Older capabilities omit style entirely. Keep their original raster layout.
    match = re.fullmatch(r"text-([a-z]+)-([a-z]+)-(\d+)-(\d+)-([a-z]+)", style or "")
    if match:
        family, weight, size, spacing, paper = match.groups()
        size, spacing = int(size), int(spacing)
        if family in FAMILIES and weight in WEIGHTS and paper in PAPERS and (size == 0 or 28 <= size <= 76) and 100 <= spacing <= 180:
            return family, weight, size, spacing, paper
    return "classic", "regular", 0, 128, "dark"


def main():
    data = json.load(sys.stdin)
    quote = data["quote"].strip()
    family, weight, size, spacing, paper = text_style(data.get("style"))
    img = paper_surface(paper)
    draw = ImageDraw.Draw(img)
    _, primary, muted = PAPERS[paper]
    first = re.search(r"\S+", quote)
    if family == "classic" and weight == "regular":
        body = font(FAMILIES[family], 36, quote)
    else:
        body = font(FAMILIES[family] + f":weight={WEIGHTS[weight]}", 36, quote)
    opening = (font("Libre Baskerville,DejaVu Serif,serif:style=Bold", 53, first.group() if first else "")
               if family == "classic" else body)
    # The link metadata supplies publication attribution outside this image.
    # Give the passage the entire card, with balanced vertical margins.
    top, bottom = 54, H - 54
    wrapped, opening, ascent, descent, line_height = fit_quote(draw, quote, body, opening, W - 144, bottom - top, size, spacing, 1.36 if family == "classic" else 1.0)
    text_height = ascent + descent + max(0, len(wrapped) - 1) * line_height
    baseline = top + (bottom - top - text_height) // 2 + ascent
    for row in wrapped:
        x = 72
        for text, face, gap in row:
            x += gap
            draw.text((x, baseline), text, font=face, fill=primary if family != "classic" or face is opening else muted, anchor="ls")
            x += draw.textlength(text, font=face)
        baseline += line_height
    buffer = io.BytesIO()
    img.save(buffer, format="PNG")
    sys.stdout.buffer.write(buffer.getvalue())


if __name__ == "__main__":
    main()
