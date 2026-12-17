"""Generate Drift Car's original brand artwork with Python + Pillow.

Nothing here is sampled or AI-generated: the logo, adaptive icon layers and
splash screens are drawn procedurally from polygons, gradients and soft
brushes. Re-run after tweaking the design:

    python tools/generate_brand_assets.py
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

# Palette
NAVY_TOP = (7, 21, 41)
NAVY_MID = (10, 48, 68)
TEAL_BOTTOM = (16, 112, 118)
ORANGE = (255, 107, 44)
ORANGE_LIGHT = (255, 150, 84)
ORANGE_DARK = (207, 73, 24)
CHARCOAL = (25, 34, 46)
DARK = (11, 17, 26)
CREAM = (246, 240, 228)
SUN_TOP = (255, 214, 120)
SUN_BOTTOM = (255, 111, 58)


def sc(v: float) -> float:
    return v * S


def sc_pts(points):
    return [(x * S, y * S) for x, y in points]


def make_background(size: int = LOGICAL) -> Image.Image:
    """Gradient + low-poly facets + sun + subtle emblem ring (opaque)."""
    res = size * S
    yy, xx = np.mgrid[0:res, 0:res].astype(np.float32) / res
    t = np.clip(xx * 0.32 + yy * 0.68, 0.0, 1.0)
    stops = [(0.0, NAVY_TOP), (0.5, NAVY_MID), (1.0, TEAL_BOTTOM)]
    rgb = np.zeros((res, res, 3), dtype=np.float32)
    for i in range(len(stops) - 1):
        t0, c0 = stops[i]
        t1, c1 = stops[i + 1]
        mask = (t >= t0) & (t <= t1)
        f = ((t - t0) / (t1 - t0))[mask]
        for ch in range(3):
            rgb[..., ch][mask] = c0[ch] + (c1[ch] - c0[ch]) * f
    # Soft vignette towards the corners so the emblem pops in the centre.
    vignette = 1.0 - 0.22 * np.clip(((xx - 0.5) ** 2 + (yy - 0.5) ** 2) * 2.2, 0.0, 1.0)
    rgb *= vignette[..., None]
    # Warm glow around the sun's position.
    sx, sy = 0.72, 0.30
    glow = np.exp(-(((xx - sx) ** 2 + (yy - sy) ** 2) / 0.050)) * 0.30
    rgb[..., 0] += glow * 130.0
    rgb[..., 1] += glow * 78.0
    rgb[..., 2] += glow * 26.0
    bg = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB").convert("RGBA")

    # Low-poly facets, kept very subtle so they don't fight the car.
    facet = Image.new("RGBA", (res, res), (0, 0, 0, 0))
    fd = ImageDraw.Draw(facet)
    rng = random.Random(11)
    palette = [(80, 210, 205, 20), (10, 25, 48, 42), (255, 255, 255, 10), (255, 130, 60, 16), (4, 34, 52, 46)]
    for _ in range(26):
        cx, cy = rng.uniform(0, 1024), rng.uniform(0, 1024)
        r = rng.uniform(90, 300)
        a0 = rng.uniform(0, math.tau)
        tri = [
            (cx + math.cos(a0) * r, cy + math.sin(a0) * r),
            (cx + math.cos(a0 + 2.0) * r, cy + math.sin(a0 + 2.0) * r),
            (cx + math.cos(a0 + 4.2) * r * 0.7, cy + math.sin(a0 + 4.2) * r * 0.7),
        ]
        fd.polygon(sc_pts(tri), fill=rng.choice(palette))
    bg = Image.alpha_composite(bg, facet.filter(ImageFilter.GaussianBlur(sc(0.6))))

    # Subtle concentric emblem ring.
    ring = Image.new("RGBA", (res, res), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ring)
    rd.ellipse([sc(72), sc(72), sc(952), sc(952)], outline=(255, 255, 255, 26), width=int(sc(3)))
    rd.ellipse([sc(92), sc(92), sc(932), sc(932)], outline=(255, 255, 255, 14), width=int(sc(1.5)))
    bg = Image.alpha_composite(bg, ring)

    # Sun disc with vertical gradient.
    cx, cy, r = 735, 300, 152
    sun = np.zeros((res, res, 4), dtype=np.uint8)
    x0, x1 = max(0, int((cx - r - 2) * S)), min(res, int((cx + r + 2) * S))
    y0, y1 = max(0, int((cy - r - 2) * S)), min(res, int((cy + r + 2) * S))
    gy, gx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dist = np.sqrt(((gx + 0.5) / S - cx) ** 2 + ((gy + 0.5) / S - cy) ** 2)
    alpha = np.clip((r - dist) * S + 0.5, 0.0, 1.0)
    fy = np.clip((((gy + 0.5) / S) - (cy - r)) / (2 * r), 0.0, 1.0)
    for ch in range(3):
        sun[y0:y1, x0:x1, ch] = (SUN_TOP[ch] + (SUN_BOTTOM[ch] - SUN_TOP[ch]) * fy).astype(np.uint8)
    sun[y0:y1, x0:x1, 3] = (alpha * 255).astype(np.uint8)
    # A couple of horizontal stripe cuts (retro-sun feel) low on the disc.
    for cut_y, thick in ((352, 5), (372, 8), (396, 11)):
        yy0, yy1 = int(sc(cut_y)), int(sc(cut_y + thick))
        sun[yy0:yy1, x0:x1, 3] = (sun[yy0:yy1, x0:x1, 3] * 0.0).astype(np.uint8)
    sun_img = Image.fromarray(sun, "RGBA")
    bg = Image.alpha_composite(bg, sun_img)

    # Sun outer halo ring.
    halo = Image.new("RGBA", (res, res), (0, 0, 0, 0))
    hd = ImageDraw.Draw(halo)
    hd.ellipse([sc(cx - r - 22), sc(cy - r - 22), sc(cx + r + 22), sc(cy + r + 22)], outline=(255, 190, 110, 60), width=int(sc(3)))
    bg = Image.alpha_composite(bg, halo)
    return bg.resize((size, size), Image.LANCZOS)


def draw_road(emblem: Image.Image) -> None:
    """Slanted asphalt plane with kerbs and dashed lane lines."""
    d = ImageDraw.Draw(emblem)
    # Asphalt polygon with vertical-ish gradient.
    top_left = (0.0, 700.0)
    top_right = (1024.0, 575.0)
    road_top_y = lambda x: 700.0 + (575.0 - 700.0) * (x / 1024.0)  # noqa: E731

    mask = Image.new("L", emblem.size, 0)
    md = ImageDraw.Draw(mask)
    md.polygon(sc_pts([top_left, top_right, (1024, 1024), (0, 1024)]), fill=255)
    road = np.zeros((emblem.size[1], emblem.size[0], 4), dtype=np.uint8)
    yy = np.arange(emblem.size[1], dtype=np.float32) / S
    # Gradient across the asphalt: lighter near the kerb, darker at the bottom.
    rel = np.clip((yy - 575.0) / (1024.0 - 575.0), 0.0, 1.0)
    c_top = (43, 57, 76)
    c_bot = (12, 19, 30)
    for ch in range(3):
        col = (c_top[ch] + (c_bot[ch] - c_top[ch]) * rel).astype(np.uint8)
        road[..., ch] = col[:, None]
    road[..., 3] = np.array(mask)
    emblem.alpha_composite(Image.fromarray(road, "RGBA"))

    # Kerb: cream band with alternating orange blocks.
    band_h = 17.0
    def band_poly(a: float, b: float, y_off: float = 0.0, h: float = band_h):
        x0, x1 = a * 1024.0, b * 1024.0
        return [(x0, road_top_y(x0) + y_off), (x1, road_top_y(x1) + y_off),
                (x1, road_top_y(x1) + y_off + h), (x0, road_top_y(x0) + y_off + h)]

    d.polygon(sc_pts(band_poly(0.0, 1.0)), fill=(244, 236, 220, 255))
    n_blocks = 11
    for i in range(n_blocks):
        if i % 2 == 0:
            a, b = i / n_blocks + 0.008, (i + 1) / n_blocks - 0.008
            d.polygon(sc_pts(band_poly(a, b)), fill=(255, 107, 44, 255))
    # Dark shadow line under kerb.
    d.polygon(sc_pts([(0, 700 + band_h), (1024, 575 + band_h), (1024, 575 + band_h + 7), (0, 700 + band_h + 7)]), fill=(5, 10, 18, 150))

    # Soft white edge line inside the road.
    edge_off = 42.0
    d.line(sc_pts([(0, 700 + edge_off), (1024, 575 + edge_off)]), fill=(255, 255, 255, 125), width=int(sc(5)))

    # Perspective dashed lane lines converging toward a vanishing point.
    vp = (1180.0, 545.0)
    for bx, w in ((-120.0, 15.0), (330.0, 12.0), (790.0, 9.0)):
        t = 0.18
        while t < 1.02:
            t_end = min(1.0, t + 0.075)
            p0 = (vp[0] + (bx - vp[0]) * t, vp[1] + (1024.0 - vp[1]) * t)
            p1 = (vp[0] + (bx - vp[0]) * t_end, vp[1] + (1024.0 - vp[1]) * t_end)
            if p0[1] > road_top_y(p0[0]) + 80 and p1[1] > road_top_y(p1[0]) + 80:
                wt = w * (0.45 + 0.75 * t)
                d.line(sc_pts([p0, p1]), fill=(255, 255, 255, 105), width=int(sc(wt)))
            t += 0.15


def draw_smoke(emblem: Image.Image) -> None:
    """Billowing tyre smoke behind the rear wheel (world coordinates)."""
    layer = Image.new("RGBA", emblem.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # (x, y, radius, alpha, tint)
    blobs = [
        (365, 676, 62, 120, (232, 240, 246)),
        (300, 696, 84, 130, (225, 235, 244)),
        (228, 712, 102, 135, (218, 230, 242)),
        (160, 722, 110, 110, (205, 220, 236)),
        (112, 746, 108, 70, (196, 214, 232)),
        (430, 686, 40, 120, (245, 249, 252)),
        (392, 664, 32, 130, (250, 252, 255)),
        (338, 700, 46, 140, (236, 243, 248)),
        (280, 724, 54, 120, (228, 238, 246)),
    ]
    for x, y, r, a, tint in blobs:
        d.ellipse([sc(x - r), sc(y - r * 0.86), sc(x + r), sc(y + r * 0.86)], fill=(tint[0], tint[1], tint[2], a))
    layer = layer.filter(ImageFilter.GaussianBlur(sc(11)))
    emblem.alpha_composite(layer)

    # A few brighter, tighter puffs close to the contact patch.
    layer2 = Image.new("RGBA", emblem.size, (0, 0, 0, 0))
    d2 = ImageDraw.Draw(layer2)
    for x, y, r, a in ((410, 675, 20, 165), (386, 686, 26, 145), (350, 690, 32, 120), (310, 706, 34, 95)):
        d2.ellipse([sc(x - r), sc(y - r), sc(x + r), sc(y + r)], fill=(255, 255, 255, a))
    layer2 = layer2.filter(ImageFilter.GaussianBlur(sc(5)))
    emblem.alpha_composite(layer2)


def car_transform(points):
    """Car-local (0..690, 0..260, y down) -> icon logical coordinates."""
    theta = math.radians(7.0)
    cs, sn = math.cos(theta), math.sin(theta)
    scale = 0.82
    out = []
    for x, y in points:
        dx = (x - 330.0) * scale
        dy = (y - 150.0) * scale
        rx = dx * cs + dy * sn
        ry = -dx * sn + dy * cs
        out.append((566.0 + rx, 592.0 + ry))
    return out


def draw_car(emblem: Image.Image) -> None:
    d = ImageDraw.Draw(emblem)
    P = lambda pts: sc_pts(car_transform(pts))  # noqa: E731

    # Ground shadow beneath the car (drawn first, soft).
    shadow = Image.new("RGBA", emblem.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.ellipse([sc(310), sc(646), sc(838), sc(726)], fill=(2, 6, 14, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(sc(16)))
    emblem.alpha_composite(shadow)

    # --- Wheels (wheel wells + tyres + rims) -------------------------------
    for wx, wy in ((500.0, 208.0), (158.0, 210.0)):
        # Wheel well (dark cut-out).
        well = [(wx + 64 * math.cos(a), wy + 64 * math.sin(a)) for a in np.linspace(0, math.tau, 40)]
        d.polygon(P(well), fill=(9, 13, 20, 255))
        # Tyre.
        tyre = [(wx + 52 * math.cos(a), wy + 52 * math.sin(a)) for a in np.linspace(0, math.tau, 40)]
        d.polygon(P(tyre), fill=(13, 17, 24, 255))
        # Sidewall highlight.
        side = [(wx + 45 * math.cos(a), wy + 45 * math.sin(a)) for a in np.linspace(0, math.tau, 40)]
        d.polygon(P(side), fill=(28, 35, 45, 255))
        rim = [(wx + 31 * math.cos(a), wy + 31 * math.sin(a)) for a in np.linspace(0, math.tau, 36)]
        d.polygon(P(rim), fill=(214, 222, 230, 255))
        # Dark rim dish.
        dish = [(wx + 25 * math.cos(a), wy + 25 * math.sin(a)) for a in np.linspace(0, math.tau, 32)]
        d.polygon(P(dish), fill=(52, 63, 78, 255))
        # Five bright spokes.
        for k in range(5):
            a = k * math.tau / 5 + 0.35
            a_l, a_r = a - 0.24, a + 0.24
            spoke = [
                (wx + 5 * math.cos(a), wy + 5 * math.sin(a)),
                (wx + 29 * math.cos(a_l), wy + 29 * math.sin(a_l)),
                (wx + 29 * math.cos(a_r), wy + 29 * math.sin(a_r)),
            ]
            d.polygon(P(spoke), fill=(222, 229, 236, 255))
        hub = [(wx + 7 * math.cos(a), wy + 7 * math.sin(a)) for a in np.linspace(0, math.tau, 20)]
        d.polygon(P(hub), fill=(24, 32, 43, 255))

    # --- Body --------------------------------------------------------------
    body = [
        (34, 196), (18, 172), (22, 140), (36, 128),
        (160, 118), (232, 70), (366, 55), (452, 61),
        (548, 126), (612, 138), (650, 162), (662, 188),
        (648, 208), (582, 214), (40, 212),
    ]
    d.polygon(P(body), fill=ORANGE + (255,))
    # Rear/mid shadow side (two-tone low-poly shading).
    shade = [
        (34, 196), (18, 172), (22, 140), (44, 142),
        (82, 168), (150, 186), (380, 190), (612, 184),
        (662, 188), (648, 208), (582, 214), (40, 212),
    ]
    d.polygon(P(shade), fill=ORANGE_DARK + (255,))
    # Bright upper highlight along roof and hood.
    highlight = [
        (234, 72), (366, 57), (450, 63), (546, 126),
        (612, 138), (648, 160), (642, 166), (598, 150),
        (530, 138), (438, 80), (356, 70), (250, 82),
    ]
    d.polygon(P(highlight), fill=ORANGE_LIGHT + (255,))
    # Lower skirt.
    skirt = [(54, 198), (40, 212), (582, 214), (648, 208), (654, 197), (560, 196), (150, 195)]
    d.polygon(P(skirt), fill=CHARCOAL + (255,))

    # Cabin glass.
    glass = [(286, 92), (360, 70), (446, 76), (514, 127), (430, 133), (338, 124)]
    d.polygon(P(glass), fill=(15, 35, 51, 255))
    # Windscreen / rear window dark frames.
    d.line(P([(446, 76), (518, 128)]), fill=(17, 25, 37, 255), width=int(sc(6)))
    d.line(P([(286, 92), (252, 84)]), fill=(17, 25, 37, 255), width=int(sc(5)))
    # Glossy reflection strips on the glass.
    d.polygon(P([(352, 76), (388, 73), (436, 118), (414, 122)]), fill=(54, 102, 126, 170))
    d.polygon(P([(405, 74), (422, 75), (470, 120), (456, 122)]), fill=(54, 102, 126, 110))
    # Bright top edge on roof (pillar highlight).
    d.line(P([(250, 74), (366, 58), (448, 64)]), fill=(255, 190, 140, 230), width=int(sc(4)))

    # Door seam and handle.
    d.line(P([(392, 132), (408, 196)]), fill=(120, 38, 12, 130), width=int(sc(2.5)))
    d.polygon(P([(424, 158), (456, 160), (455, 169), (423, 167)]), fill=(24, 32, 44, 255))
    # Side intake before the rear wheel.
    d.polygon(P([(226, 150), (286, 142), (276, 176), (214, 180)]), fill=(31, 41, 56, 255))
    d.polygon(P([(236, 154), (278, 148), (272, 164), (228, 169)]), fill=(12, 17, 25, 255))

    # Side mirror.
    d.polygon(P([(516, 124), (546, 118), (556, 130), (528, 138)]), fill=ORANGE_DARK + (255,))
    d.polygon(P([(522, 125), (544, 121), (550, 128), (528, 132)]), fill=(30, 42, 57, 255))

    # Headlight and taillight.
    d.polygon(P([(592, 148), (638, 162), (648, 178), (604, 170)]), fill=(255, 244, 208, 255))
    d.polygon(P([(606, 152), (634, 162), (638, 168), (612, 160)]), fill=(255, 255, 255, 255))
    d.polygon(P([(20, 148), (58, 146), (66, 158), (22, 162)]), fill=(255, 52, 52, 255))
    d.polygon(P([(24, 150), (52, 149), (56, 154), (25, 156)]), fill=(255, 150, 120, 255))

    # Front splitter and rear diffuser.
    d.polygon(P([(594, 204), (652, 196), (664, 204), (658, 214), (590, 214)]), fill=(9, 14, 22, 255))
    d.polygon(P([(28, 202), (70, 200), (76, 214), (36, 213)]), fill=(9, 14, 22, 255))

    # Rear wing.
    d.polygon(P([(26, 102), (128, 92), (136, 102), (32, 116)]), fill=(22, 31, 44, 255))
    d.line(P([(30, 104), (128, 94)]), fill=(255, 140, 76, 255), width=int(sc(4)))
    d.polygon(P([(48, 110), (60, 108), (64, 132), (50, 134)]), fill=(22, 31, 44, 255))
    d.polygon(P([(112, 98), (124, 97), (128, 122), (114, 124)]), fill=(22, 31, 44, 255))

    # Twin racing stripes over hood + roof (subtle, clipped to body shapes).
    for offset in (-11.0, 11.0):
        stripe_hood = [(486 + offset, 140), (494 + offset, 140), (622 + offset * 0.6, 166), (614 + offset * 0.6, 166)]
        d.polygon(P(stripe_hood), fill=(255, 244, 226, 205))
        stripe_roof = [(318 + offset * 0.7, 69), (326 + offset * 0.7, 68), (430 + offset * 0.7, 72), (436 + offset * 0.7, 78)]
        d.polygon(P(stripe_roof), fill=(255, 244, 226, 190))


def make_emblem() -> Image.Image:
    """Transparent 1024 emblem layer (road, smoke, car)."""
    emblem = Image.new("RGBA", (LOGICAL * S, LOGICAL * S), (0, 0, 0, 0))
    draw_road(emblem)
    draw_smoke(emblem)
    draw_car(emblem)
    return emblem.resize((LOGICAL, LOGICAL), Image.LANCZOS)


def make_background_layer(emblem: Image.Image, scale: float = 1.0) -> Image.Image:
    """Emblem-only foreground layer for Android adaptive icons."""
    fg = Image.new("RGBA", (LOGICAL, LOGICAL), (0, 0, 0, 0))
    if scale != 1.0:
        w = int(LOGICAL * scale)
        small = emblem.resize((w, w), Image.LANCZOS)
        ox, oy = (LOGICAL - w) // 2, (LOGICAL - w) // 2
        fg.alpha_composite(small, (ox, oy))
    else:
        fg = emblem.copy()
    return fg


def make_splash(background: Image.Image, emblem: Image.Image, size: int = 2732) -> Image.Image:
    """Large splash screen: background gradient stretched, emblem centred."""
    arr = background.convert("RGB").resize((size, size), Image.LANCZOS)
    # The resize already crops/stretches the 1024 square to 2732; fine for a
    # splash backdrop since the composition is centred and gradient based.
    splash = arr.convert("RGBA")
    emblem_size = int(size * 0.74)
    emb = emblem.resize((emblem_size, emblem_size), Image.LANCZOS)
    off = (size - emblem_size) // 2
    splash.alpha_composite(emb, (off, off))
    return splash.convert("RGB")


def generate_all() -> list[Path]:
    ASSETS.mkdir(parents=True, exist_ok=True)
    PUBLIC_BRAND.mkdir(parents=True, exist_ok=True)

    background = make_background(LOGICAL)
    emblem = make_emblem()
    full = Image.alpha_composite(background, emblem).convert("RGBA")
    # Master icon has a subtle rounded-square feel only in previews; Android
    # applies its own mask, so the icon layers themselves stay edge-to-edge.
    foreground = make_background_layer(emblem, scale=0.84)
    splash = make_splash(background, emblem, 2732)

    outputs = {
        ASSETS / "drift-car-logo.png": full.convert("RGB"),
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
        ASSETS / "drift-car-logo.png",
        ASSETS / "icon-only.png",
        ASSETS / "icon-foreground.png",
        ASSETS / "icon-background.png",
        PUBLIC_BRAND / "logo.png",
    ]
    return [
        f"missing {p.relative_to(ROOT)} (run: python tools/drift.py assets)"
        for p in required
        if not p.exists() or p.stat().st_size < 1000
    ]


def main() -> int:
    for path in generate_all():
        print(f"  {path.relative_to(ROOT)}  {path.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
