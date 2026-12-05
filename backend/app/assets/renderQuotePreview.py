"""Rasterize Plato's saved-quote presentation for link unfurls (no network access)."""
import io
import json
import math
import re
import random
import subprocess
import sys
import unicodedata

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


def lines(draw, text, body, opening, width, limit, preserve_breaks=False):
    # Keep the original characters; only wrap whitespace and clip a long preview.
    words = re.findall(r"\S+|\n", text)
    output, current, used = [], [], 0
    clipped = False
    for index, word in enumerate(words):
        face = opening if index == 0 and draw.textlength(word, font=opening) <= width else body
        if word == "\n":
            if current or preserve_breaks:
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


def fit_quote(draw, text, body, opening, width, height, size_limit=0, spacing=128, opening_scale=1.36, preserve_breaks=False):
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
        wrapped, clipped = lines(draw, text, body_face, opening_face, width, limit, preserve_breaks)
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
    match = re.fullmatch(r"text[23456]?-([a-z]+)-([a-z]+)-(\d+)-(\d+)-([a-z]+)", style or "")
    if match:
        family, weight, size, spacing, paper = match.groups()
        size, spacing = int(size), int(spacing)
        if family in FAMILIES and weight in WEIGHTS and paper in PAPERS and (size == 0 or 28 <= size <= 76) and 100 <= spacing <= 180:
            return family, weight, size, spacing, paper
    return "classic", "regular", 0, 128, "dark"


def split_initial(text):
    # Keep opening quotation marks with the initial, and combining marks with
    # their base character. Never enlarge the rest of the opening word.
    end = 0
    while end < len(text) and (unicodedata.category(text[end]) in ("Pi", "Ps") or text[end] in "\"'“‘"):
        end += 1
    if end == len(text) or (end and text[end].isspace()):
        end = 0
    end = min(len(text), end + 1)
    while end < len(text) and unicodedata.category(text[end]).startswith("M"):
        end += 1
    return text[:end], text[end:]


def wrap_around_initial(draw, text, face, width, insets, limit, preserve_breaks=False):
    rows, current = [], ""
    clipped = False

    def available():
        return width - (insets[len(rows)] if len(rows) < len(insets) else 0)

    # The first fragment may be the continuation of the initial's word. No
    # artificial space is inserted between that fragment and the drop cap.
    for token in re.findall(r"\S+|\n", text):
        if token == "\n":
            if len(rows) >= limit:
                clipped = True
                break
            if current or preserve_breaks:
                rows.append(current)
                current = ""
            continue
        if len(rows) >= limit:
            clipped = True
            break
        candidate = current + (" " if current else "") + token
        if draw.textlength(candidate, font=face) <= available():
            current = candidate
            continue
        if current:
            rows.append(current)
            current = ""
        if len(rows) >= limit:
            clipped = True
            break
        # Unbroken text (including CJK) can wrap within a word.
        for char in token:
            if current and draw.textlength(current + char, font=face) > available():
                rows.append(current)
                current = ""
            if len(rows) >= limit:
                clipped = True
                break
            current += char
        if clipped:
            break
    if current and len(rows) < limit:
        rows.append(current)
    if clipped and rows:
        last_width = width - (insets[len(rows) - 1] if len(rows) <= len(insets) else 0)
        last = rows[-1]
        while last and draw.textlength(last + "…", font=face) > last_width:
            last = last[:-1]
        rows[-1] = last.rstrip() + "…"
    return rows, clipped


def contour_insets(initial, cap, box, face, line_height):
    # Match the exact placement used by draw_drop_cap. Measure the rightmost
    # ink in each body's actual ink band (including descenders), not its em box.
    glyph = Image.new("L", (max(1, box[2] - box[0]), max(1, box[3] - box[1])))
    ImageDraw.Draw(glyph).text((-box[0], -box[1]), initial, font=cap, fill=255, anchor="ls")
    top = 2 * line_height - glyph.height
    upper, lower = face.getbbox("HgjÁyp", anchor="ls")[1::2]
    gap = math.ceil(face.size * .18)
    result = []
    for index in range(3):
        lo = max(0, index * line_height + upper - top)
        hi = min(glyph.height, index * line_height + lower - top + 1)
        bounds = glyph.crop((0, lo, glyph.width, hi)).getbbox() if hi > lo else None
        result.append(bounds[2] + gap if bounds else 0)
    return result


def enclosing_insets(initial, edges, width, centered=False):
    # Match the browser's conservative affine outer envelope. Avoid letting
    # text enter a T's crossbar, the bowl of a letter, or any other concavity.
    if initial not in ("A", "L", "M", "P", "V", "W", "Y"):
        return [width] * 3
    best = [width] * 3
    for slope in (0, edges[1] - edges[0], edges[2] - edges[1], (edges[2] - edges[0]) / 2):
        start = max(edge - i * slope for i, edge in enumerate(edges))
        candidate = [start + i * slope for i in range(3)]
        if centered:
            shift = max(0, width - max(candidate))
            candidate = [edge + shift for edge in candidate]
        if any(edge < 0 or edge > width + 1e-6 for edge in candidate):
            continue
        if sum(candidate) < sum(best):
            best = candidate
    return [math.ceil(edge) for edge in best]


def centered_footprint(initial, cap, box, sample, target, size):
    # Match the browser's reference cell and center the *ink*, not its advance.
    reference = 0
    for letter in ("W", "M"):
        bounds = sample.getmask(letter).getbbox()
        if bounds:
            reference = max(reference, target * (bounds[2] - bounds[0]) / max(1, bounds[3] - bounds[1]))
    glyph = Image.new("L", (max(1, box[2] - box[0]), max(1, box[3] - box[1])))
    ImageDraw.Draw(glyph).text((-box[0], -box[1]), initial, font=cap, fill=255, anchor="ls")
    bounds = glyph.getbbox() or (0, 0, glyph.width, glyph.height)
    ink = bounds[2] - bounds[0]
    gap = size * .18 + 2 * 96 / 72
    cell = math.ceil(max(reference, ink) + gap)
    shift = (cell - gap - ink) / 2 - bounds[0]
    return cell, shift, gap


def fit_drop_cap(draw, text, body, opening, width, height, size_limit, spacing, contour=False, short_align=False, envelope=False, centered=False):
    initial, remainder = split_initial(text)
    if not initial:
        return None
    smallest, largest = (size_limit, size_limit) if size_limit else (28, 76)
    best = None
    while smallest <= largest:
        size = (smallest + largest) // 2
        face = body.font_variant(size=size)
        ascent, descent = face.getmetrics()
        line_height = max(ascent + descent, math.ceil(size * spacing / 100))
        limit = 1 + (height - ascent - descent) // line_height
        # Align the ink top with the first body line's capitals and the ink
        # bottom with the third baseline. Use actual glyph bounds, not em size.
        cap_height = max(1, -face.getbbox("H", anchor="ls")[1])
        target = cap_height + 2 * line_height
        sample = opening.font_variant(size=100)
        box = sample.getbbox(initial, anchor="ls")
        cap = opening.font_variant(size=min(1024, max(1, round(100 * target / max(1, box[3] - box[1])))))
        box = cap.getbbox(initial, anchor="ls")
        inset = math.ceil(max(box[2] - box[0], cap.getlength(initial)) + size * .18)
        insets = contour_insets(initial, cap, box, face, line_height) if contour else [inset] * 3
        x_shift = 0
        if centered:
            cell, x_shift, gap = centered_footprint(initial, cap, box, sample, target, size)
            # contour_insets includes the legacy gap; replace it with the
            # current clearance and translate the measured ink into its cell.
            old_gap = math.ceil(size * .18)
            insets = [min(cell, max(0, edge - old_gap + x_shift + gap)) if edge else 0 for edge in insets]
            insets = enclosing_insets(initial, insets, cell, centered=True)
        elif envelope:
            insets = enclosing_insets(initial, insets, max(inset, *insets))
        if limit < 3 or width - max(insets) < size * 2:
            largest = size - 1
            continue
        rows, clipped = wrap_around_initial(draw, remainder, face, width, insets, limit, contour)
        # A short passage can share the cap's bottom baseline. Re-wrap at
        # the actual lower contour widths before accepting the shifted layout.
        if short_align and not clipped and 0 < len(rows) < 3:
            for leading in (2, 1):
                shifted, overflow = wrap_around_initial(draw, remainder, face, width, insets[leading:], 3 - leading, contour)
                if not overflow and len(shifted) == 3 - leading:
                    rows = [""] * leading + shifted
                    break
        layout = (initial, rows, face, cap, box, insets, ascent, descent, line_height, x_shift)
        if not clipped:
            best = layout
            smallest = size + 1
        else:
            if size == (size_limit or 28) and best is None:
                best = layout
            largest = size - 1
    return best


def draw_drop_cap(draw, layout, top, bottom, primary, muted):
    initial, rows, face, cap, box, insets, ascent, descent, line_height, x_shift = layout
    height = ascent + descent + (max(3, len(rows)) - 1) * line_height
    baseline = top + (bottom - top - height) // 2 + ascent
    draw.text((72 - box[0] + x_shift, baseline + 2 * line_height - box[3]), initial,
              font=cap, fill=primary, anchor="ls")
    for index, row in enumerate(rows):
        draw.text((72 + (insets[index] if index < 3 else 0), baseline + index * line_height),
                  row, font=face, fill=muted, anchor="ls")


def dark_card_border(image):
    # Inset luminous hairline: the effect is part of the image itself, not
    # the external publication subtitle or dialog chrome.
    mask = Image.new("L", image.size)
    ImageDraw.Draw(mask).rounded_rectangle((3, 3, W - 4, H - 4), radius=15, outline=255, width=2)
    light = Image.new("RGB", image.size, "#a4b5d0")
    halo = mask.filter(ImageFilter.GaussianBlur(7)).point(lambda value: round(value * .48))
    image = Image.composite(light, image, halo)
    return Image.composite(light, image, mask.point(lambda value: round(value * .62)))


def main():
    data = json.load(sys.stdin)
    quote = data["quote"].strip()
    family, weight, size, spacing, paper = text_style(data.get("style"))
    style = data.get("style") or ""
    centered = style.startswith("text6-")
    envelope = centered or style.startswith("text5-")
    short_align = envelope or style.startswith("text4-")
    contour = short_align or style.startswith("text3-")
    modern_layout = contour or style.startswith("text2-")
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
    drop_cap = (fit_drop_cap(draw, quote, body, opening, W - 144, bottom - top, size, spacing, contour, short_align, envelope, centered)
                if modern_layout and family == "classic" else None)
    if drop_cap is not None:
        draw_drop_cap(draw, drop_cap, top, bottom, primary, muted)
    else:
        wrapped, opening, ascent, descent, line_height = fit_quote(draw, quote, body, opening, W - 144, bottom - top, size, spacing, 1.36 if family == "classic" else 1.0, contour)
        text_height = ascent + descent + max(0, len(wrapped) - 1) * line_height
        baseline = top + (bottom - top - text_height) // 2 + ascent
        for row in wrapped:
            x = 72
            for text, face, gap in row:
                x += gap
                draw.text((x, baseline), text, font=face, fill=primary if family != "classic" or face is opening else muted, anchor="ls")
                x += draw.textlength(text, font=face)
            baseline += line_height
    if modern_layout and not contour and paper == "dark" and family in ("classic", "sans"):
        img = dark_card_border(img)
    buffer = io.BytesIO()
    img.save(buffer, format="PNG")
    sys.stdout.buffer.write(buffer.getvalue())


if __name__ == "__main__":
    main()
