#!/usr/bin/env python3
"""Hide the contact details on an agency poster before it goes on the board.

Every poster an agency sends us carries their WhatsApp number and their own
website. We take those off. Not to hurt the agency: the board sends people to
the agency's page inside Ayiti P2P, where the money is locked and nobody can
run away with it. A phone number on the poster sends people outside, where
nothing protects them.

Each hidden strip is blurred, darkened, and stamped with where to find the
agency instead.

  python3 scripts/poster.py in.jpg out.jpg --box 0.02,0.855,0.98,0.935
  python3 scripts/poster.py in.jpg out.jpg --box ... --text "Jwenn yo sou ayitip2p.com"

--box takes x1,y1,x2,y2 as fractions of the width and height (0 to 1), so the
same numbers work whatever size the poster is. Repeat --box for more strips.
"""
import argparse, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

BRAND = (61, 220, 151)            # the green from style.css, dark mode
FONTS = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
         '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf']


def font_at(size):
    for path in FONTS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def hide(img, box, text):
    """Blur one strip and write where to find the agency instead."""
    w, h = img.size
    x1, y1, x2, y2 = (round(box[0] * w), round(box[1] * h), round(box[2] * w), round(box[3] * h))
    if x2 <= x1 or y2 <= y1:
        raise SystemExit('box is empty: ' + repr(box))
    strip = img.crop((x1, y1, x2, y2))
    # Blur by a share of the strip's height, so a tall strip blurs as hard as a short one.
    strip = strip.filter(ImageFilter.GaussianBlur(max(8, (y2 - y1) // 3)))
    dark = Image.new('RGB', strip.size, (8, 16, 12))
    img.paste(Image.blend(strip, dark, 0.72), (x1, y1))
    if not text:
        return
    draw = ImageDraw.Draw(img)
    size = max(12, int((y2 - y1) * 0.42))
    while size > 10:                                  # shrink until the line fits the strip
        f = font_at(size)
        tw = draw.textbbox((0, 0), text, font=f)[2]
        if tw <= (x2 - x1) * 0.9:
            break
        size -= 2
    f = font_at(size)
    bb = draw.textbbox((0, 0), text, font=f)
    draw.text(((x1 + x2 - bb[2]) / 2, (y1 + y2 - bb[3]) / 2 - bb[1] / 2), text, font=f, fill=BRAND)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('src'); p.add_argument('dst')
    p.add_argument('--box', action='append', required=True, help='x1,y1,x2,y2 as fractions, repeatable')
    p.add_argument('--text', default='Jwenn yo sou ayitip2p.com')
    p.add_argument('--quality', type=int, default=88)
    a = p.parse_args()
    img = Image.open(a.src).convert('RGB')
    for raw in a.box:
        nums = [float(n) for n in raw.split(',')]
        if len(nums) != 4:
            raise SystemExit('--box needs four numbers: ' + raw)
        hide(img, nums, a.text)
        a.text = ''                                   # stamp the line once, on the first strip
    img.save(a.dst, quality=a.quality, optimize=True, progressive=True)
    print(f'{a.dst}  {img.size[0]}x{img.size[1]}  {len(a.box)} strip(s) hidden')


if __name__ == '__main__':
    sys.exit(main())
