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

ABW, ABH = 20, 20
AB_STROKE = 2


def ab_padlock(name, open_lock):
    # Use a smaller (16px) canvas so the whole bitmap lands inside the action
    # bar's icon area (which clips the outer few px of a wider bitmap), then draw
    # the padlock large within it.
    # 18px is the practical ceiling: the action bar's up/down icon slots are
    # ~18px tall, so a 20px lock had its bottom clipped ("squished").
    P = 18
    img = Image.new("RGBA", (P, P), CLEAR)
    d = ImageDraw.Draw(img)
    if open_lock:
        # Open: short shackle lifted above the body (clear gap), single short leg.
        d.arc((7, 1, 15, 7), start=180, end=360, fill=WHITE, width=AB_STROKE)
        d.line([(14, 4), (14, 7)], fill=WHITE, width=AB_STROKE)     # short right leg, doesn't reach body
    else:
        # Closed: full shackle seated into the body, no gap.
        d.arc((5, 3, 13, 11), start=180, end=360, fill=WHITE, width=AB_STROKE)
        d.line([(5, 7), (5, 11)], fill=WHITE, width=AB_STROKE)
        d.line([(13, 7), (13, 11)], fill=WHITE, width=AB_STROKE)
    d.rounded_rectangle([(3, 9), (15, 16)], radius=2, fill=WHITE)
    d.ellipse([(8, 11), (10, 14)], fill=CLEAR)                      # keyhole
    save(img, name)


def ab_refresh(name):
    img = Image.new("RGBA", (ABW, ABH), CLEAR)
    d = ImageDraw.Draw(img)
    # Circular arrow: arc with a gap, plus an arrowhead, all inside the canvas.
    d.arc((3, 3, 17, 17), start=300, end=200, fill=WHITE, width=AB_STROKE)
    d.polygon([(12, 1), (18, 5), (11, 6)], fill=WHITE)  # arrowhead near the gap
    save(img, name)


def save(img, name):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    img.save(path)
    print("wrote", os.path.relpath(path, os.path.join(OUT, "..", "..")))


# --- App icons ------------------------------------------------------------

# A vertical key: round bow (ring) at top, shaft down, two teeth near the
# bottom. `color` is the key colour; `hole` fills the ring's centre (the page
# background, so it reads as a ring).
def draw_key(d, s, color, hole):
    cx = s * 0.5
    r_out = s * 0.20
    ring_cy = s * 0.24
    d.ellipse([cx - r_out, ring_cy - r_out, cx + r_out, ring_cy + r_out], fill=color)
    r_in = s * 0.10
    d.ellipse([cx - r_in, ring_cy - r_in, cx + r_in, ring_cy + r_in], fill=hole)
    sw = max(2, s * 0.11)
    d.rectangle([cx - sw / 2, ring_cy, cx + sw / 2, s * 0.90], fill=color)
    th = max(2, s * 0.08)
    d.rectangle([cx + sw / 2, s * 0.72, cx + sw / 2 + s * 0.15, s * 0.72 + th], fill=color)
    d.rectangle([cx + sw / 2, s * 0.84, cx + sw / 2 + s * 0.10, s * 0.84 + th], fill=color)


def menu_icon(name):
    # Launcher icon: BLACK key on transparent, ~25px. The launcher shows it as-is
    # on the white (unselected) rows and inverts it to white on the dark selected
    # row, so a black source stays visible in both states (a white one vanishes
    # on the unselected white rows). Max allowed launcher icon size is 25x25.
    P = 25
    img = Image.new("RGBA", (P, P), CLEAR)
    draw_key(ImageDraw.Draw(img), P, (0, 0, 0, 255), CLEAR)
    save(img, name)


def store_icon(name, size=144):
    # Colored square icon for the app store listing: white key on green.
    GREEN = (38, 137, 78, 255)
    img = Image.new("RGBA", (size, size), CLEAR)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([(0, 0), (size - 1, size - 1)], radius=size // 6, fill=GREEN)
    draw_key(d, size, WHITE, GREEN)
    save(img, name)


if __name__ == "__main__":
    make("lock_closed.png", open_lock=False)
    make("lock_open.png", open_lock=True)
    ab_padlock("ab_lock.png", open_lock=False)
    ab_padlock("ab_unlock.png", open_lock=True)
    ab_refresh("ab_refresh.png")
    menu_icon("menu_icon.png")
    store_icon("store_icon.png", 144)
