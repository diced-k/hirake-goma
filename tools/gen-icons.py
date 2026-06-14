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


# --- Small action-bar icons (white on transparent, ~24px) -----------------

ABW, ABH = 24, 28
AB_STROKE = 3


def ab_padlock(name, open_lock):
    img = Image.new("RGBA", (ABW, ABH), CLEAR)
    d = ImageDraw.Draw(img)
    if open_lock:
        d.arc((4, 2, 16, 14), start=180, end=360, fill=WHITE, width=AB_STROKE)
        d.line([(15, 8), (15, 13)], fill=WHITE, width=AB_STROKE)   # right leg in
    else:
        d.arc((6, 4, 18, 16), start=180, end=360, fill=WHITE, width=AB_STROKE)
        d.line([(7, 10), (7, 15)], fill=WHITE, width=AB_STROKE)
        d.line([(17, 10), (17, 15)], fill=WHITE, width=AB_STROKE)
    d.rounded_rectangle([(4, 13), (20, 26)], radius=3, fill=WHITE)
    d.ellipse([(10, 17), (14, 21)], fill=CLEAR)
    d.rectangle([(11, 20), (13, 24)], fill=CLEAR)
    save(img, name)


def ab_refresh(name):
    img = Image.new("RGBA", (ABW, ABH), CLEAR)
    d = ImageDraw.Draw(img)
    cy = ABH // 2
    # near-full circle with a gap, plus an arrowhead at the gap.
    d.arc((4, cy - 9, 20, cy + 7), start=300, end=210, fill=WHITE, width=AB_STROKE)
    # arrowhead at the top-right opening, pointing clockwise.
    d.polygon([(18, cy - 9), (24, cy - 8), (19, cy - 3)], fill=WHITE)
    save(img, name)


def save(img, name):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    img.save(path)
    print("wrote", os.path.relpath(path, os.path.join(OUT, "..", "..")))


if __name__ == "__main__":
    make("lock_closed.png", open_lock=False)
    make("lock_open.png", open_lock=True)
    ab_padlock("ab_lock.png", open_lock=False)
    ab_padlock("ab_unlock.png", open_lock=True)
    ab_refresh("ab_refresh.png")
