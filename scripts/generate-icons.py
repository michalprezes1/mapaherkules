#!/usr/bin/env python3
"""
Generates crisp supersampled PNG icons and matching SVG for
Mapy Batymetryczne PZW Katowice (PWA + Android Adaptive Launcher Icons + Splash).
"""
import math
import os
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "icons"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"

BG_COLOR = (20, 23, 28, 255)  # #14171c


def contour_polygon(cx, cy, rx, ry, phase, wobble1, wobble2, steps=180):
    """Smooth organic lake bathymetry contour polygon."""
    pts = []
    for i in range(steps):
        a = (2 * math.pi * i) / steps
        r_mod = (
            1.0
            + wobble1 * math.sin(2 * a + phase)
            + wobble2 * math.cos(3 * a - phase * 0.7)
            + 0.03 * math.sin(5 * a + phase * 1.3)
        )
        x = cx + rx * r_mod * math.cos(a)
        y = cy + ry * r_mod * math.sin(a)
        pts.append((x, y))
    return pts


def draw_emblem(canvas_size, scale=1.0, include_bg=True, rounded_corners=False):
    """Render high-res 4x supersampled icon artwork."""
    S = canvas_size * 4
    img = Image.new("RGBA", (S, S), BG_COLOR if include_bg else (0, 0, 0, 0))
    draw = ImageDraw.Draw(img, "RGBA")

    cx = S * 0.5
    cy = S * 0.5
    u = S * scale  # artwork unit scale

    # Subtle radial background depth glow when background is included
    if include_bg:
        glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        gdraw = ImageDraw.Draw(glow, "RGBA")
        for r_frac, alpha in [(0.52, 26), (0.38, 30), (0.24, 24)]:
            r = S * r_frac
            gdraw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(29, 111, 165, alpha))
        glow = glow.filter(ImageFilter.GaussianBlur(radius=S * 0.06))
        img = Image.alpha_composite(img, glow)
        draw = ImageDraw.Draw(img, "RGBA")

    # Bathymetric depth contour layers (outer shallow -> inner deep, matching app palette)
    layers = [
        # (rx, ry, dx, dy, phase, w1, w2, fill_rgba, stroke_rgba)
        (0.39, 0.34, 0.00, 0.01, 0.35, 0.09, 0.04, (255, 209, 92, 245), (255, 247, 168, 220)),   # shallow amber/gold
        (0.325, 0.28, -0.005, 0.012, 0.45, 0.095, 0.045, (120, 198, 121, 250), (255, 255, 255, 70)),  # green-shallow
        (0.265, 0.225, -0.01, 0.014, 0.55, 0.10, 0.04, (43, 182, 168, 255), (255, 255, 255, 85)),    # teal
        (0.205, 0.172, -0.012, 0.015, 0.65, 0.09, 0.035, (29, 145, 192, 255), (255, 255, 255, 95)),   # bright ocean blue
        (0.148, 0.122, -0.012, 0.016, 0.72, 0.08, 0.03, (34, 94, 168, 255), (147, 197, 253, 110)),    # medium deep
        (0.095, 0.078, -0.010, 0.016, 0.80, 0.07, 0.025, (24, 42, 116, 255), (147, 197, 253, 120)),   # deepest basin
    ]

    # Soft drop shadow under outermost bathymetry lake shape
    outer_pts = contour_polygon(
        cx, cy + u * 0.025, u * 0.395, u * 0.345, 0.35, 0.09, 0.04
    )
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow, "RGBA")
    sdraw.polygon(outer_pts, fill=(0, 0, 0, 140))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=S * 0.025))
    img = Image.alpha_composite(img, shadow)
    draw = ImageDraw.Draw(img, "RGBA")

    line_w = max(2, int(u * 0.006))
    for rx, ry, dx, dy, phase, w1, w2, fill, stroke in layers:
        pts = contour_polygon(
            cx + u * dx, cy + u * dy, u * rx, u * ry, phase, w1, w2
        )
        draw.polygon(pts, fill=fill)
        draw.line(pts + [pts[0]], fill=stroke, width=line_w, joint="curve")

    # Subtle sonar reticle crosshair centered over the deepest hole
    pin_cx = cx - u * 0.010
    pin_tip_y = cy + u * 0.016
    ring_r = u * 0.055
    draw.ellipse(
        (pin_cx - ring_r, pin_tip_y - ring_r * 0.65, pin_cx + ring_r, pin_tip_y + ring_r * 0.65),
        outline=(56, 189, 248, 210),
        width=max(2, int(u * 0.009)),
    )

    # Crisp map pin pointing to the deep basin
    pin_r = u * 0.088
    pin_head_y = pin_tip_y - u * 0.145
    pin_shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    psdraw = ImageDraw.Draw(pin_shadow, "RGBA")

    # Build smooth teardrop pin polygon
    pin_pts = []
    # Arc from 20 deg to 160 deg around top, tapering smoothly down to tip
    start_deg = -25
    end_deg = 205
    for deg in range(start_deg, end_deg + 1, 3):
        rad = math.radians(deg)
        px = pin_cx + pin_r * math.cos(rad)
        py = pin_head_y - pin_r * math.sin(rad)
        pin_pts.append((px, py))
    pin_pts.append((pin_cx, pin_tip_y))

    psdraw.polygon([(x, y + u * 0.012) for (x, y) in pin_pts], fill=(0, 0, 0, 150))
    pin_shadow = pin_shadow.filter(ImageFilter.GaussianBlur(radius=u * 0.018))
    img = Image.alpha_composite(img, pin_shadow)
    draw = ImageDraw.Draw(img, "RGBA")

    draw.polygon(pin_pts, fill=(248, 250, 252, 255))
    draw.line(pin_pts + [pin_pts[0]], fill=(20, 23, 28, 120), width=max(2, int(u * 0.007)), joint="curve")

    # Inner glowing sky-blue GPS dot inside pin
    inner_r = u * 0.042
    draw.ellipse(
        (pin_cx - inner_r, pin_head_y - inner_r, pin_cx + inner_r, pin_head_y + inner_r),
        fill=(29, 111, 165, 255),
    )
    dot_r = u * 0.022
    draw.ellipse(
        (pin_cx - dot_r, pin_head_y - dot_r, pin_cx + dot_r, pin_head_y + dot_r),
        fill=(56, 189, 248, 255),
    )

    # Optional rounded corner mask (for non-maskable standalone preview icons if desired)
    if rounded_corners and include_bg:
        mask = Image.new("L", (S, S), 0)
        mdraw = ImageDraw.Draw(mask)
        mdraw.rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * 0.22), fill=255)
        img.putalpha(mask)

    return img.resize((canvas_size, canvas_size), Image.Resampling.LANCZOS)


def write_svg(path: Path):
    """Write matching clean vector SVG favicon/icon."""
    cx, cy, u = 256.0, 256.0, 512.0
    layers = [
        (0.39, 0.34, 0.00, 0.01, 0.35, 0.09, 0.04, "#ffd15c", "rgba(255,247,168,0.85)"),
        (0.325, 0.28, -0.005, 0.012, 0.45, 0.095, 0.045, "#78c679", "rgba(255,255,255,0.28)"),
        (0.265, 0.225, -0.01, 0.014, 0.55, 0.10, 0.04, "#2bb6a8", "rgba(255,255,255,0.34)"),
        (0.205, 0.172, -0.012, 0.015, 0.65, 0.09, 0.035, "#1d91c0", "rgba(255,255,255,0.38)"),
        (0.148, 0.122, -0.012, 0.016, 0.72, 0.08, 0.03, "#225ea8", "rgba(147,197,253,0.45)"),
        (0.095, 0.078, -0.010, 0.016, 0.80, 0.07, 0.025, "#182a74", "rgba(147,197,253,0.50)"),
    ]
    polys = []
    for rx, ry, dx, dy, phase, w1, w2, fill, stroke in layers:
        pts = contour_polygon(cx + u * dx, cy + u * dy, u * rx, u * ry, phase, w1, w2, steps=96)
        pts_str = " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)
        polys.append(f'  <polygon points="{pts_str}" fill="{fill}" stroke="{stroke}" stroke-width="3" />')

    pin_cx = cx - u * 0.010
    pin_tip_y = cy + u * 0.016
    pin_r = u * 0.088
    pin_head_y = pin_tip_y - u * 0.145
    pin_pts = []
    for deg in range(-25, 206, 5):
        rad = math.radians(deg)
        pin_pts.append((pin_cx + pin_r * math.cos(rad), pin_head_y - pin_r * math.sin(rad)))
    pin_pts.append((pin_cx, pin_tip_y))
    pin_str = " ".join(f"{x:.1f},{y:.1f}" for x, y in pin_pts)

    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bgGlow" cx="50%" cy="50%" r="55%">
      <stop offset="0%" stop-color="#1d6fa5" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#14171c" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="#14171c"/>
  <rect width="512" height="512" rx="112" fill="url(#bgGlow)"/>
{chr(10).join(polys)}
  <ellipse cx="{pin_cx:.1f}" cy="{pin_tip_y:.1f}" rx="28" ry="18" fill="none" stroke="#38bdf8" stroke-width="4.5" opacity="0.85"/>
  <polygon points="{pin_str}" fill="#f8fafc" stroke="rgba(20,23,28,0.45)" stroke-width="3.5" stroke-linejoin="round"/>
  <circle cx="{pin_cx:.1f}" cy="{pin_head_y:.1f}" r="21.5" fill="#1d6fa5"/>
  <circle cx="{pin_cx:.1f}" cy="{pin_head_y:.1f}" r="11" fill="#38bdf8"/>
</svg>
"""
    path.write_text(svg, encoding="utf-8")


def generate_pwa_icons():
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    write_svg(ICONS_DIR / "icon.svg")

    # Standard PWA icons (full bleed dark slate background; OS applies rounding cleanly)
    draw_emblem(512, scale=0.98, include_bg=True).save(ICONS_DIR / "icon-512.png")
    draw_emblem(192, scale=0.98, include_bg=True).save(ICONS_DIR / "icon-192.png")
    # Maskable icon (extra safe-zone padding so circular/squircle masks never clip contours)
    draw_emblem(512, scale=0.78, include_bg=True).save(ICONS_DIR / "icon-maskable-512.png")
    # Apple Touch Icon (180x180 opaque)
    draw_emblem(180, scale=0.94, include_bg=True).save(ICONS_DIR / "apple-touch-icon.png")
    # Favicon 32x32 (rounded)
    draw_emblem(32, scale=1.02, include_bg=True, rounded_corners=True).save(ICONS_DIR / "favicon-32.png")
    print(f"Generated PWA icons in {ICONS_DIR.relative_to(ROOT)}/")


def generate_android_icons():
    if not ANDROID_RES.exists():
        print("Android res/ directory not found; skipping Android icon generation.")
        return

    densities = {
        "mdpi": (48, 108),
        "hdpi": (72, 162),
        "xhdpi": (96, 216),
        "xxhdpi": (144, 324),
        "xxxhdpi": (192, 432),
    }

    for density, (legacy_px, fg_px) in densities.items():
        mdir = ANDROID_RES / f"mipmap-{density}"
        mdir.mkdir(parents=True, exist_ok=True)

        # Adaptive icon foreground (transparent bg, scaled inside 66% Android safe zone)
        fg = draw_emblem(fg_px, scale=0.64, include_bg=False)
        fg.save(mdir / "ic_launcher_foreground.png")

        # Legacy square-rounded icon
        legacy = draw_emblem(legacy_px, scale=0.95, include_bg=True, rounded_corners=True)
        legacy.save(mdir / "ic_launcher.png")

        # Legacy circular icon
        rnd = draw_emblem(legacy_px, scale=0.90, include_bg=True)
        cmask = Image.new("L", (legacy_px, legacy_px), 0)
        ImageDraw.Draw(cmask).ellipse((0, 0, legacy_px - 1, legacy_px - 1), fill=255)
        rnd.putalpha(cmask)
        rnd.save(mdir / "ic_launcher_round.png")

    # Adaptive background color XML
    values_dir = ANDROID_RES / "values"
    values_dir.mkdir(parents=True, exist_ok=True)
    bg_xml = values_dir / "ic_launcher_background.xml"
    bg_xml.write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<resources>\n'
        '    <color name="ic_launcher_background">#14171C</color>\n'
        '</resources>\n',
        encoding="utf-8",
    )

    # Branded splash screen PNGs (centered emblem on #14171c dark canvas)
    splash_sizes = {
        "drawable": (480, 800),
        "drawable-port-mdpi": (320, 480),
        "drawable-port-hdpi": (480, 800),
        "drawable-port-xhdpi": (720, 1280),
        "drawable-port-xxhdpi": (960, 1600),
        "drawable-port-xxxhdpi": (1280, 1920),
        "drawable-land-mdpi": (480, 320),
        "drawable-land-hdpi": (800, 480),
        "drawable-land-xhdpi": (1280, 720),
        "drawable-land-xxhdpi": (1600, 960),
        "drawable-land-xxxhdpi": (1920, 1280),
    }

    for folder, (w, h) in splash_sizes.items():
        ddir = ANDROID_RES / folder
        ddir.mkdir(parents=True, exist_ok=True)
        canvas = Image.new("RGBA", (w, h), BG_COLOR)
        emblem_sz = int(min(w, h) * 0.42)
        emblem = draw_emblem(emblem_sz, scale=0.95, include_bg=False)
        canvas.alpha_composite(emblem, ((w - emblem_sz) // 2, (h - emblem_sz) // 2))
        canvas.convert("RGB").save(ddir / "splash.png")

    print(f"Generated Android launcher icons & splash screens in {ANDROID_RES.relative_to(ROOT)}/")


if __name__ == "__main__":
    generate_pwa_icons()
    if "--android" in sys.argv:
        generate_android_icons()
