"""Generate Apex GP's original brand artwork with Python + Pillow.

Nothing here is sampled or AI-generated: the logo, adaptive-icon layers and
splash screens are drawn procedurally from polygons, gradients and soft
brushes. The emblem is a top-down Grand Prix car on a glowing studio disc.

Re-run after tweaking the design:

    python tools/generate_brand_assets.py
    python tools/drift.py assets
"""

from __future__ import annotations

import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
PUBLIC_BRAND = ROOT / "public" / "branding"

S = 2  # supersampling factor (draw at 2048, downsample to 1024)
LOGICAL = 1024

# Palette — carbon navy, racing red, electric teal, crisp white.
INK = (4, 6, 11)
NAVY = (10, 16, 28)
NAVY_LIGHT = (22, 36, 60)
RED = (255, 45, 63)
RED_LIGHT = (255, 104, 112)
RED_DARK = (176, 20, 40)
TEAL = (44, 224, 223)
TEAL_DARK = (18, 120, 132)
WHITE = (244, 247, 252)
SILVER = (176, 188, 204)
CARBON = (20, 25, 36)
CARBON_LIGHT = (46, 56, 74)
TYRE = (12, 14, 19)
TYRE_LIGHT = (36, 40, 50)

CX, CY, SCALE = 508.0, 506.0, 1.04
ANGLE = math.radians(36.0)
_C, _SN = math.cos(ANGLE), math.sin(ANGLE)


def sc(v: float) -> float:
    return v * S


def sc_pts(points):
    return [(x * S, y * S) for x, y in points]


def _blend(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


# ----------------------------------------------------------- background ------
def make_background(size: int = LOGICAL) -> Image.Image:
    """Deep studio gradient with carbon weave, glow, speed rings and checker trim."""
    res = size * S
    yy, xx = np.mgrid[0:res, 0:res].astype(np.float32) / res
    # Radial studio glow behind the car.
    d = np.sqrt(((xx - 0.5) ** 2 + (yy - 0.5) ** 2) * 2.0)
    t = np.clip(d, 0.0, 1.0)
    rgb = np.zeros((res, res, 3), dtype=np.float32)
    inner = np.array(NAVY_LIGHT, dtype=np.float32)
    outer = np.array(INK, dtype=np.float32)
    for ch in range(3):
        rgb[..., ch] = inner[ch] + (outer[ch] - inner[ch]) * (t**0.85)
    # Teal glow upper-left, red glow lower-right (like garage rim lights).
    g1 = np.exp(-(((xx - 0.24) ** 2 + (yy - 0.26) ** 2) / 0.085))
    g2 = np.exp(-(((xx - 0.80) ** 2 + (yy - 0.78) ** 2) / 0.075))
    g3 = np.exp(-(((xx - 0.5) ** 2 + (yy - 0.5) ** 2) / 0.055))
    rgb[..., 0] += g1 * 14 + g2 * 74 + g3 * 18
    rgb[..., 1] += g1 * 62 + g2 * 12 + g3 * 24
    rgb[..., 2] += g1 * 68 + g2 * 22 + g3 * 34
    bg = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB").convert("RGBA")

    # Subtle carbon-weave micro pattern (diagonal twill look).
    weave = np.zeros((res, res, 4), dtype=np.uint8)
    cell = max(2, res // 128)
    block = ((np.arange(res)[:, None] // cell + np.arange(res)[None, :] // cell) % 2).astype(np.uint8)
    weave[..., 3] = (block * 9).astype(np.uint8)
    weave[..., :3] = 255
    bg = Image.alpha_composite(bg, Image.fromarray(weave, "RGBA"))

    layer = Image.new("RGBA", (res, res), (0, 0, 0, 0))
    d_ = ImageDraw.Draw(layer)
    cx, cy = 512.0, 512.0
    # Studio rings + tick marks around the emblem.
    for r, col, w in ((392, (255, 255, 255, 20), 3.0), (356, (44, 224, 223, 40), 2.0), (330, (255, 45, 63, 34), 14.0)):
        d_.ellipse([sc(cx - r), sc(cy - r), sc(cx + r), sc(cy + r)], outline=col, width=int(sc(w)))
    for k in range(72):
        ang = k * math.tau / 72
        r0 = 402.0
        r1 = 424.0 if k % 6 == 0 else 414.0
        alpha = 78 if k % 6 == 0 else 34
        d_.line(
            sc_pts([(cx + math.cos(ang) * r0, cy + math.sin(ang) * r0), (cx + math.cos(ang) * r1, cy + math.sin(ang) * r1)]),
            fill=(220, 232, 248, alpha),
            width=int(sc(2.4 if k % 6 == 0 else 1.4)),
        )
    # Faint diagonal speed livery bands in the corners.
    d_.polygon(sc_pts([(-40, 820), (240, 1060), (140, 1060), (-40, 890)]), fill=(255, 45, 63, 26))
    d_.polygon(sc_pts([(-40, 900), (120, 1060), (60, 1060), (-40, 960)]), fill=(44, 224, 223, 22))
    d_.polygon(sc_pts([(1060, 190), (780, -50), (880, -50), (1060, 130)]), fill=(44, 224, 223, 20))
    bg = Image.alpha_composite(bg, layer.filter(ImageFilter.GaussianBlur(sc(1.4))))

    # Checkered trim strip, bottom-right, fading diagonally.
    chk = Image.new("RGBA", (res, res), (0, 0, 0, 0))
    cd = ImageDraw.Draw(chk)
    sq = 26.0
    ox, oy = 760.0, 880.0
    rng = random.Random(4)
    for iy in range(5):
        for ix in range(14):
            if (ix + iy) % 2 == 0:
                x0 = ox + ix * sq
                y0 = oy + iy * sq - ix * sq * 0.42
                if 0 <= x0 <= 1040 and 0 <= y0 <= 1040:
                    fade = max(0.0, 1.0 - (ix / 14.0) ** 1.4) * (0.34 if iy < 1 else 0.2)
                    cd.polygon(sc_pts([(x0, y0), (x0 + sq, y0 - sq * 0.42), (x0 + sq + sq * 0.7, y0 + sq * 0.28), (x0 + sq * 0.7, y0 + sq * 0.7)]), fill=(230, 238, 250, int(255 * fade * (0.65 + rng.random() * 0.35))))
    bg = Image.alpha_composite(bg, chk)

    # Soft vignette.
    arr = np.asarray(bg.convert("RGB"), dtype=np.float32)
    vig = 1.0 - 0.28 * np.clip(((xx - 0.5) ** 2 + (yy - 0.5) ** 2) * 2.4, 0.0, 1.0)
    arr *= vig[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB").resize((size, size), Image.LANCZOS)


# ----------------------------------------------------------- car helpers -----
def T(x: float, y: float) -> tuple[float, float]:
    """Car-local (x right, y forward) -> logical icon coordinates."""
    rx = x * _C + y * _SN
    ry = -x * _SN + y * _C
    return (CX + rx * SCALE, CY - ry * SCALE)


def TP(points):
    return sc_pts([T(x, y) for x, y in points])


def rrect(x0: float, y0: float, x1: float, y1: float, r: float, seg: int = 6):
    r = min(r, abs(x1 - x0) * 0.5, abs(y1 - y0) * 0.5)
    pts = []
    corners = ((x1 - r, y1 - r, 0.0), (x0 + r, y1 - r, math.pi * 0.5), (x0 + r, y0 + r, math.pi), (x1 - r, y0 + r, math.pi * 1.5))
    for cx, cy, a0 in corners:
        for k in range(seg + 1):
            a = a0 + (math.pi * 0.5) * k / seg
            pts.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    return pts


def ellipse(cx: float, cy: float, rx: float, ry: float, n: int = 36):
    return [(cx + math.cos(k * math.tau / n) * rx, cy + math.sin(k * math.tau / n) * ry) for k in range(n)]


def layer() -> Image.Image:
    return Image.new("RGBA", (LOGICAL * S, LOGICAL * S), (0, 0, 0, 0))


def blur_comp(base: Image.Image, overlay: Image.Image, radius: float) -> None:
    base.alpha_composite(overlay.filter(ImageFilter.GaussianBlur(sc(radius))))


# ----------------------------------------------------------- emblem layers ---
def draw_speed_trails(emblem: Image.Image) -> None:
    """Glowing motion streaks trailing behind the rear wing (lower-left)."""
    lyr = layer()
    d = ImageDraw.Draw(lyr)
    # Trail direction follows the car's rear axis in screen space.
    def trail(offset_x: float, length: float, width: float, colour, alpha: int):
        # Start just behind rear wing, extend along negative forward direction.
        x0, y0 = T(offset_x, -318)
        dx = -_SN * length
        dy = _C * length
        nx, ny = _C * width, _SN * width
        pts = [(x0 - nx, y0 - ny), (x0 + nx, y0 + ny), (x0 + dx + nx * 0.12, y0 + dy + ny * 0.12), (x0 + dx - nx * 0.12, y0 + dy - ny * 0.12)]
        d.polygon(sc_pts(pts), fill=colour + (alpha,))

    trail(-124, 230, 15, RED, 120)
    trail(-96, 170, 9, RED_LIGHT, 95)
    trail(122, 250, 13, TEAL, 110)
    trail(148, 160, 6, TEAL, 80)
    trail(84, 140, 7, WHITE, 55)
    trail(-40, 120, 5, WHITE, 40)
    blur_comp(emblem, lyr, 5.0)
    sharp = lyr.filter(ImageFilter.GaussianBlur(sc(1.4)))
    emblem.alpha_composite(sharp)


def draw_podium_glow(emblem: Image.Image) -> None:
    glow = layer()
    gd = ImageDraw.Draw(glow)
    cx, cy = T(0, -10)
    for r, col, a in ((290, TEAL, 34), (250, (255, 255, 255), 20), (225, RED, 46)):
        gd.ellipse([sc(cx - r), sc(cy - r), sc(cx + r), sc(cy + r)], fill=col + (a,))
    glow = glow.filter(ImageFilter.GaussianBlur(sc(46.0)))
    # Cut out centre so it reads as a ring of light.
    emblem.alpha_composite(glow)
    ring = layer()
    rd = ImageDraw.Draw(ring)
    for r, col, w in ((248, (220, 240, 255), 2.0), (264, (44, 224, 223), 1.6), (232, (255, 45, 63), 3.2)):
        rd.ellipse([sc(cx - r), sc(cy - r), sc(cx + r), sc(cy + r)], outline=col + (120,), width=int(sc(w)))
    emblem.alpha_composite(ring.filter(ImageFilter.GaussianBlur(sc(0.8))))


def draw_shadow(emblem: Image.Image) -> None:
    sh = layer()
    sd = ImageDraw.Draw(sh)
    # Soft elongated shadow under the car.
    sd.polygon(TP([(-150, 50), (-150, -320), (-70, -360), (0, -345), (70, -360), (150, -320), (150, 60), (60, 250), (0, 280), (-60, 250)]), fill=(0, 0, 0, 150))
    blur_comp(emblem, sh, 18.0)
    sh2 = layer()
    sd2 = ImageDraw.Draw(sh2)
    sd2.polygon(TP([(-130, 20), (-130, -290), (130, -290), (130, 20), (60, 200), (0, 230), (-60, 200)]), fill=(0, 0, 0, 120))
    blur_comp(emblem, sh2, 6.0)


def draw_tyre(d: ImageDraw.ImageDraw, cx: float, cy: float, w: float, h: float) -> None:
    x0, x1 = cx - w * 0.5, cx + w * 0.5
    y0, y1 = cy - h * 0.5, cy + h * 0.5
    # Tyre carcass + crisp rim outline so the wheels read on dark screens.
    outline = rrect(x0, y0, x1, y1, 11.0, 4)
    d.polygon(TP(outline), fill=(16, 19, 25, 255))
    d.line(TP(outline + [outline[0]]), fill=(78, 88, 106, 235), width=int(sc(2.2)))
    # Shoulder highlight on the lit side (left/top in local space).
    d.polygon(TP(rrect(x0 + 3.5, y0 + 6, x0 + w * 0.24, y1 - 6, 5.0, 3)), fill=(64, 72, 88, 255))
    d.polygon(TP(rrect(x0 + 2.5, y0 + 4, x1 - 2.5, y0 + 9, 3.0, 2)), fill=(92, 102, 120, 220))
    # Coloured sidewall band (Pirelli-style soft/medium rings, original colours).
    band = RED if h > 88 else TEAL
    bw = 2.4
    d.polygon(TP(rrect(x0 + 5.2, y0 + h * 0.2, x0 + 5.2 + bw, y1 - h * 0.2, 1.0, 1)), fill=band + (235,))
    d.polygon(TP(rrect(x1 - 5.2 - bw, y0 + h * 0.2, x1 - 5.2, y1 - h * 0.2, 1.0, 1)), fill=band + (190,))
    # Tread grooves.
    for k in range(3):
        gx = x0 + w * (0.32 + 0.18 * k)
        d.line(TP([(gx, y0 + 10), (gx, y1 - 10)]), fill=(4, 6, 10, 160), width=int(sc(1.2)))


def draw_suspension(d: ImageDraw.ImageDraw) -> None:
    col = (11, 14, 20, 255)
    hi = (56, 64, 80, 220)
    for side in (-1, 1):
        # Front wishbones.
        for yb, yw in ((158, 172), (196, 204)):
            d.line(TP([(side * 28, yb), (side * 88, yw)]), fill=col, width=int(sc(7.0)))
            d.line(TP([(side * 30, yb - 2), (side * 84, yw - 2)]), fill=hi, width=int(sc(1.5)))
        # Rear wishbones.
        for yb, yw in ((-162, -174), (-196, -202)):
            d.line(TP([(side * 30, yb), (side * 92, yw)]), fill=col, width=int(sc(7.5)))
            d.line(TP([(side * 32, yb - 2), (side * 88, yw - 2)]), fill=hi, width=int(sc(1.5)))


def draw_rear_wing(d: ImageDraw.ImageDraw) -> None:
    # Endplates.
    for side in (-1, 1):
        d.polygon(TP(rrect(side * 148 - 10, -338, side * 148 + 10, -232, 5.0, 3)), fill=CARBON + (255,))
        d.polygon(TP([(side * 148 - 8, -322), (side * 148 + 8, -322), (side * 148 + 8, -244), (side * 148 - 8, -244)]), fill=CARBON_LIGHT + (255,))
        d.polygon(TP(rrect(side * 148 - 3.2, -306, side * 148 + 3.2, -252, 2.0, 2)), fill=RED + (255,))
    # Main plane (carbon) with red leading edge and teal DRS trailing edge.
    d.polygon(TP(rrect(-156, -316, 156, -274, 6.0, 4)), fill=CARBON + (255,))
    d.polygon(TP([(-154, -316), (154, -316), (150, -306), (-150, -306)]), fill=(72, 84, 104, 255))
    d.polygon(TP([(-152, -316), (152, -316), (151, -311), (-151, -311)]), fill=RED + (255,))
    d.polygon(TP(rrect(-150, -280, 150, -272, 2.1, 2)), fill=TEAL + (255,))
    # Upper flap.
    d.polygon(TP(rrect(-146, -296, 146, -286, 3.0, 2)), fill=(36, 44, 60, 255))
    # Rear crash-light / beam wing hint.
    d.polygon(TP(rrect(-42, -268, 42, -252, 4.0, 2)), fill=(30, 36, 48, 255))
    d.polygon(TP(rrect(-8, -262, 8, -255, 2.0, 2)), fill=RED_LIGHT + (255,))
    # Central pylon.
    d.polygon(TP([(-9, -330), (9, -330), (14, -250), (-14, -250)]), fill=CARBON_LIGHT + (255,))
    d.line(TP([(0, -326), (0, -254)]), fill=(82, 96, 116, 220), width=int(sc(2.2)))


def draw_floor_and_diffuser(d: ImageDraw.ImageDraw) -> None:
    # Diffuser.
    d.polygon(TP([(-64, -336), (64, -336), (58, -272), (-58, -272)]), fill=(9, 11, 17, 255))
    for k in range(-3, 4):
        x = k * 16.0
        d.line(TP([(x * 1.06, -334), (x * 0.96, -274)]), fill=(36, 44, 60, 255), width=int(sc(3.0)))
        d.line(TP([(x * 1.06 + 1.5, -334), (x * 0.96 + 1.5, -274)]), fill=(66, 78, 98, 150), width=int(sc(1.0)))
    d.polygon(TP(rrect(-66, -336, 66, -326, 3.0, 2)), fill=(52, 62, 80, 255))
    # Floor plane with red pinstripe edge.
    d.polygon(TP([(-78, -160), (-84, -250), (-58, -285), (58, -285), (84, -250), (78, -160), (60, -40), (48, 120), (-48, 120), (-60, -40)]), fill=(14, 18, 26, 255))
    d.polygon(TP([(-82, -250), (-76, -160), (-60, -42)]), fill=(72, 18, 28, 255))
    d.line(TP([(-82, -250), (-76, -160), (-60, -42)]), fill=RED + (200,), width=int(sc(2.2)))
    d.line(TP([(82, -250), (76, -160), (60, -42)]), fill=(28, 92, 102, 200), width=int(sc(2.0)))


def draw_body(d: ImageDraw.ImageDraw) -> None:
    # Engine cover + sidepod shoulders (the main coloured volume).
    body = [
        (0, 340), (9, 322), (16, 268), (23, 190), (32, 118), (46, 48), (52, -22),
        (45, -96), (36, -176), (24, -256), (12, -290), (0, -298), (-12, -290), (-24, -256),
        (-36, -176), (-45, -96), (-52, -22), (-46, 48), (-32, 118), (-23, 190), (-16, 268), (-9, 322),
    ]
    d.polygon(TP(body), fill=RED + (255,))
    # Sidepod pods (sportier waist, matte carbon undercut).
    for side in (-1, 1):
        pod = [
            (side * 40, 44), (side * 70, 30), (side * 80, -24), (side * 73, -96), (side * 54, -142),
            (side * 38, -132), (side * 42, -52), (side * 38, 14),
        ]
        d.polygon(TP(pod), fill=_blend(RED, RED_DARK, 0.25 if side > 0 else 0.0) + (255,))
        # Dark intake mouth at the front of the sidepod.
        d.polygon(TP([(side * 46, 42), (side * 69, 30), (side * 73, 10), (side * 49, 18)]), fill=(14, 18, 27, 255))
        d.polygon(TP([(side * 49, 39), (side * 66, 31), (side * 69, 21), (side * 52, 27)]), fill=(4, 6, 10, 255))
        # Underbody shadow skirt.
        d.polygon(TP([(side * 78, -24), (side * 73, -96), (side * 54, -142), (side * 50, -100), (side * 64, -40)]), fill=CARBON + (255,))
        # Flowing accent stripe (livery).
        accent = TEAL if side < 0 else WHITE
        d.polygon(TP([(side * 58, 14), (side * 66, -8), (side * 61, -100), (side * 49, -128), (side * 46, -112), (side * 56, -84), (side * 59, -12), (side * 54, 10)]), fill=accent + (235,))
        # Shading on the outer flank for volume.
        if side > 0:
            d.polygon(TP([(side * 72, 26), (side * 80, -24), (side * 73, -96), (side * 64, -70), (side * 70, -22), (side * 63, 20)]), fill=(120, 12, 28, 150))

    # Nose highlight & centre stripe from tip to cockpit.
    d.polygon(TP([(0, 338), (5, 322), (11, 270), (17, 196), (24, 124), (28, 92), (20, 92), (14, 126), (6, 198), (1, 270), (-2, 320)]), fill=RED_LIGHT + (220,))
    d.polygon(TP([(-2.6, 336), (2.6, 336), (5.2, 276), (7.4, 200), (5.4, 200), (2.4, 276)]), fill=WHITE + (240,))
    # Engine cover spine and shark fin.
    d.polygon(TP([(0, -110), (10, -150), (20, -238), (11, -286), (0, -294), (-11, -286), (-20, -238), (-10, -150)]), fill=_blend(RED, RED_DARK, 0.35) + (255,))
    d.polygon(TP([(0, -120), (3.2, -150), (4.4, -244), (0, -288), (-3.0, -244), (-2.2, -150)]), fill=TEAL + (235,))
    d.polygon(TP([(0, -236), (7, -228), (0, -220), (-7, -228)]), fill=WHITE + (240,))
    d.polygon(TP([(0, -212), (7, -204), (0, -196), (-7, -204)]), fill=WHITE + (220,))

    # Carbon centre spine on the nose tip + front wing mounts.
    d.polygon(TP([(-7, 326), (7, 326), (4.5, 286), (-4.5, 286)]), fill=CARBON + (255,))
    d.polygon(TP(rrect(-24, 262, -12, 318, 3.0, 2)), fill=CARBON_LIGHT + (255,))
    d.polygon(TP(rrect(12, 262, 24, 318, 3.0, 2)), fill=CARBON_LIGHT + (255,))

    # Dark carbon halo base / cockpit surround.
    d.polygon(TP(ellipse(0, 56, 36, 50)), fill=CARBON + (255,))
    d.polygon(TP(ellipse(0, 58, 31, 42)), fill=(7, 9, 14, 255))
    # Driver helmet with visor.
    d.polygon(TP(ellipse(0, 54, 17.5, 20.5)), fill=WHITE + (255,))
    d.polygon(TP(ellipse(-2, 50, 11.5, 11.0)), fill=TEAL + (255,))
    d.polygon(TP(rrect(-13, 58, 13, 65, 3.0, 2)), fill=(10, 14, 22, 255))
    d.polygon(TP(rrect(-10, 59.5, 9, 61.5, 1.0, 1)), fill=(120, 180, 220, 200))
    # Halo hoop (front pillar + ring highlight).
    # Halo ring drawn as two arcs transformed manually.
    ring_pts = [T(math.cos(a) * 33.0, 54 + math.sin(a) * 44.0) for a in np.linspace(math.pi * 0.04, math.pi * 0.96, 26)]
    d.line(sc_pts(ring_pts), fill=(64, 74, 92, 255), width=int(sc(5.0)))
    ring_hi = [T(math.cos(a) * 30.0, 53 + math.sin(a) * 41.0) for a in np.linspace(math.pi * 0.08, math.pi * 0.72, 18)]
    d.line(sc_pts(ring_hi), fill=(120, 134, 156, 220), width=int(sc(1.6)))
    # Halo centre pillar.
    d.line(TP([(0, 10), (0, 40)]), fill=(72, 84, 104, 255), width=int(sc(5.0)))
    # Rear-view mirrors.
    for side in (-1, 1):
        d.polygon(TP(ellipse(side * 40, 86, 8.5, 5.0)), fill=RED_DARK + (255,))
        d.polygon(TP(ellipse(side * 40, 84.5, 6.6, 3.0)), fill=(60, 70, 88, 255))


def draw_front_wing(d: ImageDraw.ImageDraw) -> None:
    # Endplates.
    for side in (-1, 1):
        d.polygon(TP(rrect(side * 188 - 9, 272, side * 188 + 9, 348, 6.0, 3)), fill=CARBON + (255,))
        d.polygon(TP(rrect(side * 188 - 5, 282, side * 188 + 5, 342, 4.0, 2)), fill=CARBON_LIGHT + (255,))
        d.polygon(TP(rrect(side * 188 - 2.2, 288, side * 188 + 2.2, 334, 2.0, 1)), fill=RED + (255,))
    # Main plane (swept) with layered flaps.
    main = [(-182, 318), (-174, 336), (-96, 340), (-40, 332), (0, 328), (40, 332), (96, 340), (174, 336), (182, 318), (140, 300), (60, 302), (0, 298), (-60, 302), (-140, 300)]
    d.polygon(TP(main), fill=CARBON + (255,))
    d.polygon(TP([(-180, 318), (-173, 335), (-96, 339), (-40, 331), (0, 327), (40, 331), (96, 339), (173, 335), (180, 318), (150, 326), (84, 329), (0, 320), (-84, 329), (-150, 326)]), fill=RED + (255,))
    d.polygon(TP([(-160, 308), (-96, 306), (-40, 310), (40, 310), (96, 306), (160, 308), (128, 296), (50, 296), (0, 292), (-50, 296), (-128, 296)]), fill=(36, 44, 60, 255))
    # White flap stripe.
    d.polygon(TP([(-150, 316), (-90, 318), (-30, 313), (30, 313), (90, 318), (150, 316), (140, 311), (84, 313), (0, 307), (-84, 313), (-140, 311)]), fill=WHITE + (235,))
    # Centre flap / nose attachment.
    d.polygon(TP([(-22, 300), (22, 300), (16, 322), (-16, 322)]), fill=CARBON_LIGHT + (255,))
    d.polygon(TP([(-4, 294), (4, 294), (9, 324), (-9, 324)]), fill=RED + (255,))


def draw_car_glow(emblem: Image.Image) -> None:
    """Subtle bloom around headlights and trailing accents."""
    lyr = layer()
    d = ImageDraw.Draw(lyr)
    for side in (-1, 1):
        x0 = side * 188 - 8
        d.polygon(TP(rrect(x0, 300, x0 + 16, 340, 5.0, 2)), fill=TEAL + (120,))
    # Front nose tip glow.
    d.polygon(TP(ellipse(0, 318, 26, 26)), fill=RED_LIGHT + (90,))
    blur_comp(emblem, lyr, 8.0)


def make_emblem() -> Image.Image:
    """Transparent 1024 emblem layer (light ring, trails, shadow, F1 car)."""
    emblem = layer()
    draw_podium_glow(emblem)
    draw_speed_trails(emblem)
    draw_shadow(emblem)
    d = ImageDraw.Draw(emblem)
    draw_floor_and_diffuser(d)
    draw_rear_wing(d)
    draw_suspension(d)
    for side in (-1, 1):
        draw_tyre(d, side * 107, 188, 44, 84)
        draw_tyre(d, side * 116, -186, 58, 94)
    draw_body(d)
    draw_front_wing(d)
    draw_car_glow(emblem)
    # Specular rim highlight along the lit left flank.
    hi = layer()
    hd = ImageDraw.Draw(hi)
    hd.line(TP([(-11, 288), (-18, 200), (-30, 122), (-45, 48), (-48, -20), (-40, -100)]), fill=(255, 220, 214, 150), width=int(sc(3.4)))
    hd.line(TP([(-176, 334), (-96, 338), (-40, 330)]), fill=(255, 235, 232, 190), width=int(sc(2.2)))
    blur_comp(emblem, hi, 1.2)
    return emblem.resize((LOGICAL, LOGICAL), Image.LANCZOS)


def make_foreground_layer(emblem: Image.Image, scale: float = 0.80) -> Image.Image:
    """Emblem-only foreground layer for Android adaptive icons (safe zone)."""
    fg = Image.new("RGBA", (LOGICAL, LOGICAL), (0, 0, 0, 0))
    w = int(LOGICAL * scale)
    small = emblem.resize((w, w), Image.LANCZOS)
    off = (LOGICAL - w) // 2
    fg.alpha_composite(small, (off, off))
    return fg


def make_splash(background: Image.Image, emblem: Image.Image, size: int = 2732) -> Image.Image:
    """Square splash master: gradient background with the glowing car centred."""
    arr = background.convert("RGB").resize((size, size), Image.LANCZOS).convert("RGBA")
    emblem_size = int(size * 0.66)
    emb = emblem.resize((emblem_size, emblem_size), Image.LANCZOS)
    off = (size - emblem_size) // 2
    arr.alpha_composite(emb, (off, off))
    return arr.convert("RGB")


def generate_all() -> list[Path]:
    ASSETS.mkdir(parents=True, exist_ok=True)
    PUBLIC_BRAND.mkdir(parents=True, exist_ok=True)
    old = ASSETS / "drift-car-logo.png"
    if old.exists():
        old.unlink()

    background = make_background(LOGICAL)
    emblem = make_emblem()
    full = Image.alpha_composite(background.convert("RGBA"), emblem).convert("RGBA")
    foreground = make_foreground_layer(emblem, scale=0.80)
    splash = make_splash(background, emblem, 2732)

    outputs = {
        ASSETS / "apex-gp-logo.png": full.convert("RGB"),
        ASSETS / "icon-only.png": full.convert("RGB"),
        ASSETS / "icon-foreground.png": foreground,
        ASSETS / "icon-background.png": background,
        ASSETS / "splash.png": splash,
        ASSETS / "splash-dark.png": splash,
        PUBLIC_BRAND / "logo.png": full.resize((512, 512), Image.LANCZOS),
    }
    paths = []
    for path, img in outputs.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        img.save(path, "PNG", optimize=True)
        paths.append(path)
    return paths


def ensure_exist() -> list[str]:
    required = [
        ASSETS / "apex-gp-logo.png",
        ASSETS / "icon-only.png",
        ASSETS / "icon-foreground.png",
        ASSETS / "icon-background.png",
        ASSETS / "splash.png",
        PUBLIC_BRAND / "logo.png",
    ]
    problems = []
    for p in required:
        if not p.exists() or p.stat().st_size < 1000:
            problems.append(f"missing {p.relative_to(ROOT)} (run: python tools/drift.py assets)")
    # The foreground layer must be transparent (adaptive icon requirement).
    fg = ASSETS / "icon-foreground.png"
    if fg.exists():
        try:
            im = Image.open(fg).convert("RGBA")
            if im.getpixel((4, 4))[3] > 8:
                problems.append("icon-foreground.png should have a transparent background")
        except Exception as exc:  # noqa: BLE001
            problems.append(f"icon-foreground.png unreadable: {exc}")
    return problems


def main() -> int:
    for path in generate_all():
        print(f"  {path.relative_to(ROOT)}  {path.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
