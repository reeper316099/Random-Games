#!/usr/bin/env python3
"""Draws the app icon (needs Pillow): build/appicon.png and build/windows/icon.ico."""
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
S = 4  # supersampling
N = 1024 * S

def box(x0, y0, x1, y1):
    return [x0 * S, y0 * S, x1 * S, y1 * S]

def layer():
    return Image.new("RGBA", (N, N), (0, 0, 0, 0))

def mask(draw):
    m = Image.new("L", (N, N), 0)
    draw(ImageDraw.Draw(m))
    return m

def gradient(top, bottom):
    g = Image.new("RGBA", (1, 2))
    g.putpixel((0, 0), top)
    g.putpixel((0, 1), bottom)
    # stretch two pixels into a smooth vertical blend
    return g.resize((N, N * 2), Image.BILINEAR).crop((0, N // 2, N, N // 2 + N))

def shadow(img, shape, dy, blur, alpha):
    a = ImageChops.offset(shape, 0, dy * S).filter(ImageFilter.GaussianBlur(blur * S))
    s = layer()
    s.putalpha(a.point(lambda v: v * alpha // 255))
    img.alpha_composite(s)

img = layer()

# rounded tile, inset the way macOS icons are
tile = mask(lambda d: d.rounded_rectangle(box(100, 100, 924, 924), 186 * S, fill=255))
shadow(img, tile, 12, 16, 90)
img.paste(gradient((108, 150, 255, 255), (112, 62, 196, 255)), (0, 0), tile)

# gamepad body: a bar plus two round grips
def pad_shape(d):
    d.rounded_rectangle(box(232, 360, 792, 620), 128 * S, fill=255)
    d.ellipse(box(196, 450, 446, 726), fill=255)
    d.ellipse(box(578, 450, 828, 726), fill=255)

pad = mask(pad_shape)
shadow(img, pad, 22, 22, 120)
img.paste(gradient((255, 255, 255, 255), (222, 228, 247, 255)), (0, 0), pad)

d = ImageDraw.Draw(img)
# d-pad
ink = (46, 40, 96, 255)
d.rounded_rectangle(box(292, 478, 440, 530), 14 * S, fill=ink)
d.rounded_rectangle(box(340, 430, 392, 578), 14 * S, fill=ink)
# four buttons in the launcher's category colours
for cx, cy, colour in [(660, 446, (245, 165, 36)), (602, 504, (56, 189, 248)),
                       (718, 504, (239, 79, 106)), (660, 562, (34, 197, 94))]:
    d.ellipse(box(cx - 33, cy - 33, cx + 33, cy + 33), fill=colour + (255,))

out = img.resize((1024, 1024), Image.LANCZOS)
out.save(ROOT / "build/appicon.png")
out.save(ROOT / "build/windows/icon.ico", sizes=[(n, n) for n in (256, 128, 64, 48, 32, 16)])
print("wrote build/appicon.png and build/windows/icon.ico")
