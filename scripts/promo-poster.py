#!/usr/bin/env python3
"""Turn a wide piece of artwork into a square Ayiti P2P poster for the board.

The agency posters people send us are square, so ours have to match or the
board jumps about as it flips. This crops to a square around whatever matters
in the picture, sizes it, and stamps the Ayiti P2P badge in the corner.

  python3 scripts/promo-poster.py art.png public/img/promo/agent.jpg --cx 0.45

--cx is where the subject sits across the width (0 = far left, 0.5 = middle).
"""
import argparse, sys
from PIL import Image, ImageDraw, ImageFont

BRAND = (61, 220, 151)
FONTS = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
         '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf']


def font_at(size):
    for path in FONTS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def square(img, cx):
    """Crop the shorter side out of the longer one, keeping cx in view."""
    w, h = img.size
    if w == h:
        return img
    if w > h:
        left = min(max(round(cx * w - h / 2), 0), w - h)
        return img.crop((left, 0, left + h, h))
    top = min(max(round(cx * h - w / 2), 0), h - w)
    return img.crop((0, top, w, top + w))


def badge(img, text='AYITI P2P'):
    """A small pill in the top-left corner, so the poster is ours at a glance."""
    w = img.size[0]
    pad, size = round(w * 0.028), max(11, round(w * 0.028))
    f = font_at(size)
    d = ImageDraw.Draw(img, 'RGBA')
    tw, th = d.textbbox((0, 0), text, font=f)[2:]
    dot = size * 0.42
    bw, bh = tw + dot + pad * 2.6, th + pad * 1.3
    x, y = pad * 1.4, pad * 1.4
    d.rounded_rectangle((x, y, x + bw, y + bh), radius=bh / 2, fill=(6, 21, 14, 215))
    cy = y + bh / 2
    d.ellipse((x + pad, cy - dot / 2, x + pad + dot, cy + dot / 2), fill=BRAND)
    d.text((x + pad * 1.7 + dot, cy - th * 0.78), text, font=f, fill=(255, 255, 255))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('src'); p.add_argument('dst')
    p.add_argument('--cx', type=float, default=0.5, help='where the subject sits across the width, 0 to 1')
    p.add_argument('--size', type=int, default=900)
    p.add_argument('--badge', default='AYITI P2P', help='empty string for no badge')
    p.add_argument('--quality', type=int, default=86)
    a = p.parse_args()
    if not 0 <= a.cx <= 1:
        raise SystemExit('--cx must be between 0 and 1')
    img = square(Image.open(a.src).convert('RGB'), a.cx).resize((a.size, a.size), Image.LANCZOS)
    if a.badge:
        badge(img, a.badge)
    img.save(a.dst, quality=a.quality, optimize=True, progressive=True)
    print(f'{a.dst}  {img.size[0]}x{img.size[1]}')


if __name__ == '__main__':
    sys.exit(main())
