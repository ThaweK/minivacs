"""Generates the vacs mini logo and app icons.

Run from the repo root:  python3 tools/make_logo.py
Writes docs/logo.png (512 px), src-tauri/icons/icon.png (256 px) and src-tauri/icons/icon.ico (16-256 px).
Needs Pillow and a bold sans font (Arial Rounded Bold on macOS, otherwise DejaVu Sans Bold / Arial Bold).
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

S = 1024                      # drawing size, downscaled for anti-aliasing
TOP = (21, 84, 176)           # gradient top
BOTTOM = (9, 45, 112)         # gradient bottom
WHITE = (255, 255, 255, 255)

FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
]


def font(size):
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    sys.exit("no bold font found, edit FONT_CANDIDATES")


def draw_logo():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # Rounded square with a vertical gradient.
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / (S - 1)
        gd.line([(0, y), (S, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)) + (255,))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([24, 24, S - 24, S - 24], radius=210, fill=255)
    img.paste(grad, (0, 0), mask)

    d = ImageDraw.Draw(img)
    stroke = 54

    # Headband: upper half of a circle.
    cx, cy, r = S // 2, 560, 330
    d.arc([cx - r, cy - r, cx + r, cy + r], start=180, end=360, fill=WHITE, width=stroke)
    # Band continues straight down into the ear cups.
    d.rectangle([cx - r, cy - 2, cx - r + stroke, cy + 40], fill=WHITE)
    d.rectangle([cx + r - stroke, cy - 2, cx + r, cy + 40], fill=WHITE)

    # Ear cups (outlined, rounded).
    cup_w, cup_h = 150, 250
    for x0 in (cx - r - 46, cx + r + 46 - cup_w):
        d.rounded_rectangle([x0, 540, x0 + cup_w, 540 + cup_h], radius=60, outline=WHITE, width=stroke)

    # "MINI" between the cups.
    f = font(178)
    text = "MINI"
    bold = 5  # extra stroke keeps the letters readable at 24-32 px
    l, t, rr, b = d.textbbox((0, 0), text, font=f, stroke_width=bold)
    tw, th = rr - l, b - t
    d.text((cx - tw / 2 - l, 665 - th / 2 - t), text, font=f, fill=WHITE, stroke_width=bold, stroke_fill=WHITE)
    return img


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    big = draw_logo()
    os.makedirs(os.path.join(root, "docs"), exist_ok=True)
    big.resize((512, 512), Image.LANCZOS).save(os.path.join(root, "docs", "logo.png"))
    icons = os.path.join(root, "src-tauri", "icons")
    big.resize((256, 256), Image.LANCZOS).save(os.path.join(icons, "icon.png"))
    big.save(os.path.join(icons, "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("written: docs/logo.png, src-tauri/icons/icon.png, src-tauri/icons/icon.ico")


if __name__ == "__main__":
    main()
