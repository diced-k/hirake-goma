#!/usr/bin/env python3
"""Generate Hirake Goma's icons and store banner.

Motif: an open padlock ("open sesame") whose keyhole is a sesame seed, filled
with tilted rainbow bands, on a light background with faint scattered seeds.
This is an original design; it does not use CANDY HOUSE / SESAME logos.

Usage: python3 tools/make-brand-assets.py   (run from the repo root; needs Pillow,
       and macOS for the Avenir Next font at FONT below)

Writes:
  store-assets/banner.png              720x320 store banner
  store-assets/icon-144.png            store icon (large)
  store-assets/icon-80.png             store icon (small)
  resources/images/store_icon.png      copy of icon-144
  resources/images/store_icon_small.png copy of icon-80
  resources/images/menu_icon.png       25x25 black launcher icon (built into the app)
"""
import colorsys
import math
import random
from PIL import Image, ImageDraw, ImageFont

SS = 4  # supersampling factor
FONT = "/System/Library/Fonts/Avenir Next.ttc"  # macOS; index 0 = Bold, 7 = Regular

BG_TOP, BG_BOT = (250, 250, 248), (236, 236, 232)
SEED = (255, 255, 255)
TEXT, SUB = (38, 40, 44), (96, 98, 104)
FAINT = (120, 120, 120, 30)
HUES = [0.99, 0.07, 0.14, 0.33, 0.52, 0.62, 0.78]  # red orange yellow green cyan blue violet


def seed_poly(cx, cy, h, angle=0.0, fat=0.66, n=160):
    """Sesame seed: flat oval, slightly pointed at the top. h = full height."""
    pts = []
    for i in range(n):
        t = 2 * math.pi * i / n
        y = -math.cos(t)
        w = math.sin(t) * (0.55 + 0.45 * ((1 + y) / 2) ** 0.6)
        x, y = w * fat * h / 2, y * h / 2
        ca, sa = math.cos(angle), math.sin(angle)
        pts.append((cx + x * ca - y * sa, cy + x * sa + y * ca))
    return pts


def gradient(w, h, top, bot):
    img = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):
        f = y / max(1, h - 1)
        d.line([(0, y), (w, y)], fill=tuple(int(top[i] + (bot[i] - top[i]) * f) for i in range(3)) + (255,))
    return img


def draw_lock(d, cx, cy, s, lock, seed):
    """Open padlock whose silhouette is centred at (cx, cy); s = body width."""
    bw, bh = s, s * 0.80
    sw, so, leg, lift = s * 0.14, s * 0.66, s * 0.22, s * 0.16
    top = cy - (bh + leg + so / 2 + lift) / 2
    arc_cy = top + so / 2
    d.arc([cx - so / 2, top, cx + so / 2, top + so], 180, 360, fill=lock, width=int(sw))
    by0 = arc_cy + leg + lift
    d.rectangle([cx - so / 2, arc_cy - 1, cx - so / 2 + sw, by0 + 2], fill=lock)
    d.rectangle([cx + so / 2 - sw, arc_cy - 1, cx + so / 2, arc_cy + leg * 0.45], fill=lock)
    bx0 = cx - bw / 2
    d.rounded_rectangle([bx0, by0, bx0 + bw, by0 + bh], radius=s * 0.17, fill=lock)
    d.polygon(seed_poly(cx, by0 + bh * 0.5, bh * 0.50), fill=seed)


def bands(w, h, sat=0.70, val=0.97, tilt=0.35):
    """Rainbow stripes, red at the top to violet at the bottom, slightly tilted."""
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        for x in range(w):
            i = min(len(HUES) - 1, int((y + tilt * x) / (h + tilt * w) * len(HUES)))
            r, g, b = colorsys.hsv_to_rgb(HUES[i], sat, val)
            px[x, y] = (int(r * 255), int(g * 255), int(b * 255))
    return img.convert("RGBA")


def paint_lock(img, cx, cy, s):
    body = Image.new("L", img.size, 0)
    draw_lock(ImageDraw.Draw(body), cx, cy, s, 255, 0)
    seed = Image.new("L", img.size, 0)
    draw_lock(ImageDraw.Draw(seed), cx, cy, s, 0, 255)
    x0, y0, x1, y1 = body.getbbox()
    fill = Image.new("RGBA", img.size, (0, 0, 0, 0))
    fill.paste(bands(x1 - x0, y1 - y0), (x0, y0))
    img.paste(fill, (0, 0), body)
    img.paste(Image.new("RGBA", img.size, SEED + (255,)), (0, 0), seed)


def icon(size):
    S = size * SS
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=S * 0.22, fill=255)
    img.paste(gradient(S, S, BG_TOP, BG_BOT), (0, 0), mask)
    paint_lock(img, S * 0.5, S * 0.5, S * 0.52)
    return img.resize((size, size), Image.LANCZOS)


def banner(w=720, h=320):
    W, H = w * SS, h * SS
    img = gradient(W, H, BG_TOP, BG_BOT)
    over = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(over)
    rnd = random.Random(7)
    for _ in range(26):
        x, y = rnd.uniform(0, W), rnd.uniform(0, H)
        if 0.05 * W < x < 0.40 * W and 0.1 * H < y < 0.9 * H:
            continue  # keep the lock area clear
        od.polygon(seed_poly(x, y, rnd.uniform(26, 44) * SS, rnd.uniform(0, 2 * math.pi)), fill=FAINT)
    img = Image.alpha_composite(img, over)
    paint_lock(img, W * 0.22, H * 0.5, H * 0.42)
    d = ImageDraw.Draw(img)
    x = W * 0.42
    d.text((x, H * 0.27), "Hirake Goma", font=ImageFont.truetype(FONT, 60 * SS, index=0), fill=TEXT)
    d.text((x, H * 0.53), "Open your SESAME from your wrist", font=ImageFont.truetype(FONT, 23 * SS, index=7), fill=SUB)
    d.text((x, H * 0.70), "Unofficial client for SESAME smart locks", font=ImageFont.truetype(FONT, 16 * SS, index=7), fill=SUB)
    return img.convert("RGB").resize((w, h), Image.LANCZOS)


def menu_icon(n=25, ss=16):
    """Black padlock with a transparent sesame-seed keyhole, hard-edged for 1-bit screens."""
    S = n * ss
    body = Image.new("L", (S, S), 0)
    draw_lock(ImageDraw.Draw(body), S * 0.5, S * 0.5, S * 0.74, 255, 0)
    alpha = body.resize((n, n), Image.LANCZOS).point(lambda v: 255 if v >= 128 else 0)
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    img.paste(Image.new("RGBA", (n, n), (0, 0, 0, 255)), (0, 0), alpha)
    return img


if __name__ == "__main__":
    banner().save("store-assets/banner.png")
    for size, store, res in ((144, "store-assets/icon-144.png", "resources/images/store_icon.png"),
                             (80, "store-assets/icon-80.png", "resources/images/store_icon_small.png")):
        im = icon(size)
        im.save(store)
        im.save(res)
    menu_icon().save("resources/images/menu_icon.png")
