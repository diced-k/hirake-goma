#!/usr/bin/env python3
"""Generate the padlock icons used on the control screen.

White silhouette on a transparent background so the watch can draw them on any
state-colored background (and they read on black-and-white watches too). Run:

    python3 tools/gen-icons.py
"""

import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), "..", "resources", "images")
W, H = 56, 62
WHITE = (255, 255, 255, 255)
CLEAR = (0, 0, 0, 0)
STROKE = 7


def draw_body(d):
    # Rounded lock body, bottom-centered.
    d.rounded_rectangle([(9, 28), (47, 58)], radius=6, fill=WHITE)
    # Keyhole (punched out as transparent).
    d.ellipse([(24, 36), (32, 44)], fill=CLEAR)
    d.polygon([(26, 41), (30, 41), (31, 52), (25, 52)], fill=CLEAR)


def draw_shackle(d, bbox, left_leg_bottom, right_leg_bottom):
    # Top semicircle of the shackle.
    d.arc(bbox, start=180, end=360, fill=WHITE, width=STROKE)
    (x0, y0, x1, y1) = bbox
    cy = (y0 + y1) // 2
    lx = x0 + STROKE // 2
    rx = x1 - STROKE // 2
    if left_leg_bottom is not None:
        d.line([(lx, cy), (lx, left_leg_bottom)], fill=WHITE, width=STROKE)
    d.line([(rx, cy), (rx, right_leg_bottom)], fill=WHITE, width=STROKE)


def make(name, open_lock):
    img = Image.new("RGBA", (W, H), CLEAR)
    d = ImageDraw.Draw(img)
    if open_lock:
        # Shackle swung open: pivot on the right leg, left side lifted away.
        draw_shackle(d, (12, 2, 40, 30), left_leg_bottom=18, right_leg_bottom=30)
    else:
        # Shackle closed: both legs seated into the body.
        draw_shackle(d, (15, 8, 41, 34), left_leg_bottom=32, right_leg_bottom=32)
    draw_body(d)
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    img.save(path)
    print("wrote", os.path.relpath(path, os.path.join(OUT, "..", "..")))


if __name__ == "__main__":
    make("lock_closed.png", open_lock=False)
    make("lock_open.png", open_lock=True)
