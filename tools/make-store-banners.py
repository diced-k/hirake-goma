#!/usr/bin/env python3
"""Generate one store banner per watch model, with the lock list screenshot
shown in that model's official watch frame.

The store dashboard takes a banner per platform tab; each one shows the app's
title and rainbow padlock (from make-brand-assets.py) next to the watch.

Frames are downloaded on first run into .frames-cache/ (gitignored) and are
not committed:
  - Pebble 2, Pebble Time 2, Pebble Round 2: the emulator frames in
    coredevices/PebbleOS (Apache-2.0), pebble/apps/normal/emscripten/frames.
    Pebble 2 uses the Pebble 2 Duo frame.
  - Pebble Classic, Pebble Time: the "App Screenshot Frames" that Pebble's
    developer guide offers for marketing banners (pebble-frames.zip; the
    original link is gone, so it is fetched from the Internet Archive).

Usage: python3 tools/make-store-banners.py   (run from the repo root; needs Pillow,
       and macOS for the Avenir Next font that make-brand-assets.py uses)

Reads:  store-assets/screenshots/<model>/1-list.png
Writes: store-assets/banners/<model>.png   (720x320)
"""
import importlib.util
import io
import math
import os
import random
import urllib.request
import zipfile
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(os.path.dirname(HERE), ".frames-cache")

_spec = importlib.util.spec_from_file_location("brand", os.path.join(HERE, "make-brand-assets.py"))
brand = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(brand)

PEBBLEOS = ("https://raw.githubusercontent.com/coredevices/PebbleOS/main/"
            "pebble/apps/normal/emscripten/frames/")
LEGACY_ZIP = ("https://web.archive.org/web/20161207160610id_/"
              "https://s3.amazonaws.com/developer.getpebble.com/assets/other/pebble-frames.zip")

# model: (frame source, file, screen x, y, w, h, round, screen corner radius)
# Screen rects: PebbleOS from its shell.html; the 2015 frames measured.
MODELS = {
    "pebble-classic": ("legacy", "pebble-black.png", 46, 104, 144, 168, False, 0),
    "pebble-time":    ("legacy", "pebble-time-black.png", 50, 91, 144, 168, False, 6),
    "pebble-2":       ("pebbleos", "flint/p2d-bk.png", 38, 117, 144, 168, False, 0),
    "pebble-time-2":  ("pebbleos", "emery/pt2-bg.png", 46, 102, 200, 228, False, 0),
    "pebble-round-2": ("pebbleos", "gabbro/pr2-bk20.png", 36, 100, 260, 260, True, 0),
}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "hirake-goma-assets"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def frame_path(source, name):
    path = os.path.join(CACHE, source, os.path.basename(name))
    if os.path.exists(path):
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if source == "pebbleos":
        data = fetch(PEBBLEOS + name)
    else:
        with zipfile.ZipFile(io.BytesIO(fetch(LEGACY_ZIP))) as z:
            data = z.read("pebble-frames/" + name)
    with open(path, "wb") as f:
        f.write(data)
    return path


def framed(model):
    """The model's frame with its list screenshot in the screen, and the
    screen's vertical centre."""
    source, name, sx, sy, sw, sh, rnd, corner = MODELS[model]
    frame = Image.open(frame_path(source, name)).convert("RGBA")
    shot = Image.open(f"store-assets/screenshots/{model}/1-list.png").convert("RGBA")
    if shot.size != (sw, sh):
        raise SystemExit(f"{model}: screenshot is {shot.size}, expected {(sw, sh)}")
    mask = Image.new("L", (sw, sh), 0)
    md = ImageDraw.Draw(mask)
    if rnd:
        md.ellipse([0, 0, sw - 1, sh - 1], fill=255)
    else:
        md.rounded_rectangle([0, 0, sw - 1, sh - 1], radius=corner, fill=255)
    if frame.getpixel((sx + sw // 2, sy + sh // 2))[3] == 0:
        # PebbleOS frames: the screen is a transparent hole; the frame goes on top.
        out = Image.new("RGBA", frame.size, (0, 0, 0, 0))
        out.paste(shot, (sx, sy), mask)
        out.alpha_composite(frame)
    else:
        # 2015 developer frames: the screen is painted grey; put the shot over it.
        out = frame.copy()
        out.paste(shot, (sx, sy), mask)
    return out, sy + sh / 2


def background(w, h):
    """Light background, seeds, padlock and title on the left (supersampled)."""
    SS = brand.SS
    W, H = w * SS, h * SS
    img = brand.gradient(W, H, brand.BG_TOP, brand.BG_BOT)
    over = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(over)
    rnd = random.Random(7)
    for _ in range(26):
        x, y = rnd.uniform(0, W), rnd.uniform(0, H)
        if x > 0.62 * W or (0.02 * W < x < 0.20 * W and 0.1 * H < y < 0.9 * H):
            continue  # keep the padlock and the watch clear
        od.polygon(brand.seed_poly(x, y, rnd.uniform(26, 44) * SS, rnd.uniform(0, 2 * math.pi)),
                   fill=brand.FAINT)
    img = Image.alpha_composite(img, over)
    brand.paint_lock(img, W * 0.11, H * 0.40, H * 0.26)
    d = ImageDraw.Draw(img)
    x = W * 0.045
    d.text((x, H * 0.62), "Hirake Goma",
           font=ImageFont.truetype(brand.FONT, 44 * SS, index=0), fill=brand.TEXT)
    d.text((x, H * 0.80), "Open your SESAME from your wrist",
           font=ImageFont.truetype(brand.FONT, 18 * SS, index=7), fill=brand.SUB)
    d.text((x, H * 0.89), "Unofficial client for SESAME smart locks",
           font=ImageFont.truetype(brand.FONT, 13 * SS, index=7), fill=brand.SUB)
    return img.convert("RGB").resize((w, h), Image.LANCZOS).convert("RGBA")


def banner(model, w=720, h=320):
    img = background(w, h)
    watch, screen_cy = framed(model)
    k = min(1.0, 380 / watch.height)  # large frames shrink; straps run off the edges
    if k < 1.0:
        watch = watch.resize((round(watch.width * k), round(watch.height * k)), Image.LANCZOS)
        screen_cy *= k
    pos = (int(w * 0.77) - watch.width // 2, int(h / 2 - screen_cy))

    alpha = Image.new("L", img.size, 0)
    alpha.paste(watch.split()[3], (pos[0] + 4, pos[1] + 6))
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    shadow.putalpha(alpha.filter(ImageFilter.GaussianBlur(8)).point(lambda v: int(v * 0.35)))
    img = Image.alpha_composite(img, shadow)
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    layer.paste(watch, pos)
    return Image.alpha_composite(img, layer).convert("RGB")


if __name__ == "__main__":
    os.makedirs("store-assets/banners", exist_ok=True)
    for model in MODELS:
        banner(model).save(f"store-assets/banners/{model}.png")
        print(f"store-assets/banners/{model}.png")
