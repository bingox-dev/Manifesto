"""Draws the toolbar icons: a rounded square with the Manifesto mark
(three playlist lines and a play triangle).

on-*.png  - detection enabled (blue)
off-*.png - detection disabled (grey)

Usage: python make-icons.py <output folder>
"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw

SIZES = [16, 32, 48, 128]
COLORS = {"on": (47, 102, 216), "off": (128, 136, 148)}
SCALE = 8  # draw large, then downsample for clean edges


def line(d, x0, x1, y, w, fill):
    d.rounded_rectangle((x0, y - w / 2, x1, y + w / 2), radius=w / 2, fill=fill)


def draw(size: int, color) -> Image.Image:
    s = size * SCALE
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    pad = round(s * 0.03)
    d.rounded_rectangle((pad, pad, s - pad, s - pad), radius=round(s * 0.25), fill=color + (255,))

    white = (255, 255, 255, 255)
    small = size <= 16
    w = s * (0.11 if small else 0.085)  # stroke width
    left = s * (0.22 if small else 0.235)

    if small:
        # two lines and the triangle: three lines blur together at 16 px
        line(d, left, s * 0.66, s * 0.34, w, white)
        line(d, left, s * 0.46, s * 0.62, w, white)
        tri = [(s * 0.55, s * 0.50), (s * 0.55, s * 0.80), (s * 0.82, s * 0.65)]
    else:
        line(d, left, s * 0.62, s * 0.30, w, white)
        line(d, left, s * 0.62, s * 0.48, w, white)
        line(d, left, s * 0.45, s * 0.66, w, white)
        tri = [(s * 0.555, s * 0.565), (s * 0.555, s * 0.795), (s * 0.775, s * 0.68)]
    d.polygon(tri, fill=white)

    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out.mkdir(parents=True, exist_ok=True)
    for state, color in COLORS.items():
        for size in SIZES:
            draw(size, color).save(out / f"{state}-{size}.png")
    print(f"icons written to {out}")


if __name__ == "__main__":
    main()
