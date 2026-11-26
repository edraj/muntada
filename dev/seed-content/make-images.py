#!/usr/bin/env python3
"""Draws the dev seed's food illustrations into dev/seed-content/img/ (local dev only).

    python3 dev/seed-content/make-images.py

Flat illustrations drawn with Pillow at 3x and scaled down (smooth edges), saved as JPEG
(q80). Deterministic: every picture has its own fixed random seed, so a re-run gives the same
files. Arabic labels need an Arabic font and Pillow's raqm layout; without them those labels
fall back to English. The output is committed: re-running is only needed after an edit here.
"""

from __future__ import annotations

import math
import random
from contextlib import contextmanager
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, features

OUT = Path(__file__).resolve().parent / 'img'
SS = 3  # supersampling factor

FONTS = {
    'sans': [
        '/usr/share/fonts/rsms-inter-fonts/Inter-Regular.ttf',
        '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
        '/usr/share/fonts/liberation-sans-fonts/LiberationSans-Regular.ttf',
        '/Library/Fonts/Arial.ttf',
    ],
    'bold': [
        '/usr/share/fonts/rsms-inter-fonts/Inter-Bold.ttf',
        '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/usr/share/fonts/liberation-sans-fonts/LiberationSans-Bold.ttf',
        '/Library/Fonts/Arial Bold.ttf',
    ],
    'ar': [
        '/usr/share/fonts/google-noto-vf/NotoSansArabic[wght].ttf',
        '/usr/share/fonts/google-noto-vf/NotoNaskhArabic[wght].ttf',
        '/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf',
        '/usr/share/fonts/kacst/KacstNaskh.ttf',
    ],
}
RAQM = features.check('raqm')
_font_cache: dict[tuple[str, int], ImageFont.FreeTypeFont | ImageFont.ImageFont] = {}


def font(kind: str, size: int):
    key = (kind, size)
    if key in _font_cache:
        return _font_cache[key]
    f = None
    for path in FONTS[kind]:
        if Path(path).exists():
            engine = ImageFont.Layout.RAQM if RAQM else ImageFont.Layout.BASIC
            f = ImageFont.truetype(path, size * SS, layout_engine=engine)
            if kind in ('bold', 'ar'):
                try:
                    f.set_variation_by_name('Bold')
                except (OSError, ValueError):
                    pass
            break
    if f is None:
        if kind == 'ar':
            return None
        f = ImageFont.load_default(size * SS)
    _font_cache[key] = f
    return f


def has_arabic() -> bool:
    return RAQM and font('ar', 20) is not None


# ------------------------------------------------------------------ geometry


def rot(x: float, y: float, a: float) -> tuple[float, float]:
    c, s = math.cos(a), math.sin(a)
    return x * c - y * s, x * s + y * c


def blob(cx, cy, rx, ry, angle=0.0, p=2.0, n=56, jitter=0.0, rng=None):
    """Superellipse (p=2 ellipse, p>2 rounded box), rotated by `angle` radians, optionally lumpy."""
    pts = []
    phase = rng.random() * 6.28 if rng else 0
    for i in range(n):
        t = 2 * math.pi * i / n
        c, s = math.cos(t), math.sin(t)
        x = rx * math.copysign(abs(c) ** (2 / p), c)
        y = ry * math.copysign(abs(s) ** (2 / p), s)
        if jitter:
            k = 1 + jitter * (0.6 * math.sin(3 * t + phase) + 0.4 * math.sin(5 * t + 2 * phase))
            if rng:
                k += jitter * 0.35 * (rng.random() - 0.5)
            x, y = x * k, y * k
        x, y = rot(x, y, angle)
        pts.append((cx + x, cy + y))
    return pts


def leaf(cx, cy, length, width, angle):
    pts = []
    for i in range(40):
        t = 2 * math.pi * i / 40
        x = length / 2 * math.cos(t)
        y = width / 2 * math.sin(t) * abs(math.sin(t)) ** 0.6
        x, y = rot(x, y, angle)
        pts.append((cx + x, cy + y))
    return pts


def local(cx, cy, angle):
    """A transform from local (u, v) coordinates to the canvas."""

    def T(u, v):
        x, y = rot(u, v, angle)
        return cx + x, cy + y

    return T


def mix(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def hexc(h: str, alpha: int | None = None):
    h = h.lstrip('#')
    rgb = tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))
    return rgb + ((alpha,) if alpha is not None else ())


def shade(c, k):
    """k < 0 darkens, k > 0 lightens."""
    c = hexc(c) if isinstance(c, str) else c
    tgt = (0, 0, 0) if k < 0 else (255, 255, 255)
    return mix(c[:3], tgt, abs(k))


# ------------------------------------------------------------------ painter


class Painter:
    """Draws in output pixel units on a supersampled image."""

    def __init__(self, img: Image.Image, dx=0.0, dy=0.0):
        self.img = img
        self.d = ImageDraw.Draw(img, 'RGBA' if img.mode == 'RGB' else None)
        self.dx, self.dy = dx, dy

    def _p(self, pts):
        return [((x + self.dx) * SS, (y + self.dy) * SS) for x, y in pts]

    def _c(self, c):
        return hexc(c) if isinstance(c, str) else c

    def poly(self, pts, fill=None, outline=None, width=0):
        self.d.polygon(
            self._p(pts),
            fill=self._c(fill) if fill is not None else None,
            outline=self._c(outline) if outline is not None else None,
            width=max(1, int(width * SS)) if outline is not None else 0,
        )

    def ellipse(self, cx, cy, rx, ry, fill=None, outline=None, width=0):
        box = [
            (cx - rx + self.dx) * SS,
            (cy - ry + self.dy) * SS,
            (cx + rx + self.dx) * SS,
            (cy + ry + self.dy) * SS,
        ]
        self.d.ellipse(
            box,
            fill=self._c(fill) if fill is not None else None,
            outline=self._c(outline) if outline is not None else None,
            width=max(1, int(width * SS)) if outline is not None else 0,
        )

    def circle(self, cx, cy, r, **kw):
        self.ellipse(cx, cy, r, r, **kw)

    def rect(self, x0, y0, x1, y1, fill):
        self.d.rectangle(self._p([(x0, y0), (x1, y1)]), fill=self._c(fill))

    def rrect(self, x0, y0, x1, y1, r, fill=None, outline=None, width=0):
        self.d.rounded_rectangle(
            self._p([(x0, y0), (x1, y1)]),
            radius=r * SS,
            fill=self._c(fill) if fill is not None else None,
            outline=self._c(outline) if outline is not None else None,
            width=max(1, int(width * SS)) if outline is not None else 0,
        )

    def line(self, pts, fill, width):
        self.d.line(self._p(pts), fill=self._c(fill), width=max(1, int(width * SS)), joint='curve')
        r = width / 2
        for x, y in (pts[0], pts[-1]):
            self.circle(x, y, r, fill=fill)

    def arc(self, cx, cy, r, start, end, fill, width):
        box = [
            (cx - r + self.dx) * SS,
            (cy - r + self.dy) * SS,
            (cx + r + self.dx) * SS,
            (cy + r + self.dy) * SS,
        ]
        self.d.arc(box, start, end, fill=self._c(fill), width=max(1, int(width * SS)))

    def text(self, x, y, s, kind='sans', size=24, fill='#000000', anchor='la', rtl=False):
        f = font(kind, size)
        kw = {'direction': 'rtl', 'language': 'ar'} if rtl and RAQM else {}
        self.d.text(((x + self.dx) * SS, (y + self.dy) * SS), s, font=f, fill=self._c(fill), anchor=anchor, **kw)

    def text_width(self, s, kind='sans', size=24) -> float:
        return self.d.textlength(s, font=font(kind, size)) / SS


class Canvas(Painter):
    def __init__(self, w: int, h: int, bg: str):
        super().__init__(Image.new('RGB', (w * SS, h * SS), hexc(bg)))
        self.w, self.h = w, h

    @contextmanager
    def soft(self, color='#000000', blur=10.0, alpha=0.35, dx=0.0, dy=0.0):
        """Shapes drawn in the block (fill=255) become a blurred, translucent `color` layer."""
        mask = Image.new('L', self.img.size, 0)
        yield Painter(mask, dx, dy)
        if blur:
            mask = mask.filter(ImageFilter.GaussianBlur(blur * SS))
        if alpha < 1:
            mask = mask.point(lambda v: int(v * alpha))
        self.img.paste(hexc(color) if isinstance(color, str) else color, (0, 0, *self.img.size), mask)

    @contextmanager
    def clipped(self, pts):
        """Drawing in the block lands only inside polygon `pts`."""
        tmp = self.img.copy()
        yield Painter(tmp)
        mask = Image.new('L', self.img.size, 0)
        ImageDraw.Draw(mask).polygon(self._p(pts), fill=255)
        self.img.paste(tmp, (0, 0), mask)

    def radial(self, cx, cy, r, outer, inner, hx=-0.3, hy=-0.35, steps=36, ry=None):
        """A disc shaded from `outer` at the rim to `inner` at a highlight offset by (hx, hy)."""
        ry = r if ry is None else ry
        o, i = self._c(outer), self._c(inner)
        for k in range(steps):
            t = k / (steps - 1)
            f = 1 - t * 0.85
            self.ellipse(cx + hx * r * t * 0.6, cy + hy * ry * t * 0.6, r * f, ry * f, fill=mix(o, i, t**0.8))

    def vgrad(self, x0, y0, x1, y1, c0, c1):
        c0, c1 = self._c(c0), self._c(c1)
        top, bot = int(y0 * SS), int(y1 * SS)
        for yy in range(top, bot):
            t = (yy - top) / max(1, bot - top - 1)
            self.d.line([(x0 * SS, yy), (x1 * SS, yy)], fill=mix(c0, c1, t))

    def vignette(self, strength=0.45):
        g = Image.radial_gradient('L').resize(self.img.size)
        g = g.point(lambda v: int(max(0, v - 110) / 145 * 255 * strength))
        self.img.paste((20, 12, 6), (0, 0, *self.img.size), g)

    def speckle(self, rng, region, n, colors, rmin=0.6, rmax=1.6):
        x0, y0, x1, y1 = region
        for _ in range(n):
            self.circle(rng.uniform(x0, x1), rng.uniform(y0, y1), rng.uniform(rmin, rmax), fill=rng.choice(colors))

    def speckle_in(self, rng, cx, cy, r, n, colors, rmin=0.6, rmax=1.6):
        for _ in range(n):
            a = rng.uniform(0, 6.283)
            d = r * math.sqrt(rng.random())
            self.circle(cx + d * math.cos(a), cy + d * math.sin(a), rng.uniform(rmin, rmax), fill=rng.choice(colors))

    def save(self, name: str, quality=80):
        OUT.mkdir(parents=True, exist_ok=True)
        out = self.img.resize((self.w, self.h), Image.LANCZOS)
        path = OUT / f'{name}.jpg'
        out.save(path, 'JPEG', quality=quality, optimize=True, progressive=True)
        print(f'  {path.name:28} {self.w}x{self.h}  {path.stat().st_size // 1024} KB')


# ------------------------------------------------------------------ shared pieces


def wood(c: Canvas, rng, y0=0, y1=None, base='#a8713f', plank=110, vertical=False):
    y1 = c.h if y1 is None else y1
    if vertical:
        x = 0
        while x < c.w:
            wdt = plank * rng.uniform(0.85, 1.15)
            col = shade(base, rng.uniform(-0.12, 0.1))
            c.rect(x, y0, x + wdt, y1, col)
            for _ in range(9):
                gx = x + rng.uniform(4, wdt - 4)
                pts = [(gx + 3 * math.sin(yy / 47 + gx), yy) for yy in range(int(y0), int(y1) + 20, 20)]
                c.line(pts, shade(col, -0.18) + (70,), rng.uniform(0.8, 1.8))
            c.rect(x, y0, x + 2, y1, shade(base, -0.4))
            x += wdt
        return
    y = y0
    while y < y1:
        hgt = plank * rng.uniform(0.85, 1.15)
        col = shade(base, rng.uniform(-0.12, 0.1))
        c.rect(0, y, c.w, min(y + hgt, y1), col)
        for _ in range(8):
            gy = y + rng.uniform(4, hgt - 4)
            amp = rng.uniform(1.5, 4)
            pts = [(xx, gy + amp * math.sin(xx / rng.uniform(60, 120) + gy)) for xx in range(-20, c.w + 40, 24)]
            c.line(pts, shade(col, -0.18) + (70,), rng.uniform(0.8, 1.8))
        if rng.random() < 0.6:
            kx, ky = rng.uniform(80, c.w - 80), y + hgt / 2
            for k in range(4):
                c.ellipse(kx, ky, 26 - 5 * k, 9 - 2 * k, outline=shade(col, -0.25) + (90,), width=1.2)
        c.rect(0, min(y + hgt, y1) - 2, c.w, min(y + hgt, y1), shade(base, -0.45))
        y += hgt


def herbs(c: Canvas, rng, cx, cy, r, n, size=(9, 16)):
    greens = ['#3d8b3d', '#4f9d42', '#2f7034', '#64ad4f']
    for _ in range(n):
        a = rng.uniform(0, 6.283)
        d = r * math.sqrt(rng.random())
        L = rng.uniform(*size)
        c.poly(
            leaf(cx + d * math.cos(a), cy + d * math.sin(a), L, L * 0.55, rng.uniform(0, 6.283)),
            fill=rng.choice(greens),
        )


def egg(c: Canvas, rng, cx, cy, r):
    with c.soft(blur=3, alpha=0.25, dy=2) as s:
        s.poly(blob(cx, cy, r, r * 0.92, rng.uniform(0, 3), jitter=0.12, rng=rng), fill=255)
    c.poly(blob(cx, cy, r, r * 0.92, rng.uniform(0, 3), jitter=0.12, rng=rng), fill='#fbf6ea')
    c.poly(blob(cx - r * 0.1, cy - r * 0.1, r * 0.7, r * 0.62, rng.uniform(0, 3), jitter=0.08, rng=rng), fill='#fffdf8')
    yx, yy = cx + rng.uniform(-0.12, 0.12) * r, cy + rng.uniform(-0.12, 0.12) * r
    c.circle(yx, yy + 1.5, r * 0.42, fill='#d9860f')
    c.circle(yx, yy, r * 0.41, fill='#f4a516')
    c.circle(yx - r * 0.05, yy - r * 0.05, r * 0.3, fill='#f8bb33')
    c.ellipse(yx - r * 0.15, yy - r * 0.16, r * 0.11, r * 0.07, fill=(255, 255, 255, 190))


def cast_iron_pan(c: Canvas, cx, cy, r, handle_angle):
    T = local(cx, cy, handle_angle)
    handle = [
        T(r * 0.85, -r * 0.11),
        T(r * 1.75, -r * 0.09),
        T(r * 1.82, 0),
        T(r * 1.75, r * 0.09),
        T(r * 0.85, r * 0.11),
    ]
    with c.soft(blur=16, alpha=0.5, dx=10, dy=16) as s:
        s.circle(cx, cy, r * 1.02, fill=255)
        s.poly(handle, fill=255)
    c.poly(handle, fill='#2a2a2e')
    hx, hy = T(r * 1.6, 0)
    c.ellipse(hx, hy, r * 0.07, r * 0.045, fill='#141416')
    c.circle(cx, cy, r, fill='#2b2b30')
    c.circle(cx, cy, r * 0.965, outline='#4b4b54', width=r * 0.02)
    c.arc(cx, cy, r * 0.985, 200, 290, (255, 255, 255, 60), r * 0.018)
    c.circle(cx, cy, r * 0.9, fill='#1c1c1f')


def tomato_sauce(c: Canvas, rng, cx, cy, r):
    c.circle(cx, cy, r, fill='#b8321b')
    c.circle(cx, cy, r * 0.97, fill='#c63c20')
    for _ in range(int(r * 1.4)):
        a, d = rng.uniform(0, 6.283), r * 0.92 * math.sqrt(rng.random())
        x, y = cx + d * math.cos(a), cy + d * math.sin(a)
        col = rng.choice(['#d4502b', '#a92c17', '#dd5d33', '#b93a1e'])
        c.poly(blob(x, y, rng.uniform(4, 13), rng.uniform(3, 9), rng.uniform(0, 3), jitter=0.2, rng=rng), fill=col)
    for _ in range(int(r * 0.18)):
        a, d = rng.uniform(0, 6.283), r * 0.85 * math.sqrt(rng.random())
        x, y = cx + d * math.cos(a), cy + d * math.sin(a)
        col = rng.choice(['#e8613a', '#5f9a3a', '#e8613a', '#f2d9a8'])
        c.poly(blob(x, y, rng.uniform(5, 11), rng.uniform(3, 5), rng.uniform(0, 3), p=3), fill=col)
    c.circle(cx, cy, r * 0.985, outline=(110, 25, 10, 120), width=r * 0.03)


def bowl_top(c: Canvas, cx, cy, r, rim='#f3efe6', inner=None, shadow=0.45):
    with c.soft(blur=r * 0.12, alpha=shadow, dx=r * 0.05, dy=r * 0.08) as s:
        s.circle(cx, cy, r, fill=255)
    c.circle(cx, cy, r, fill=rim)
    c.circle(cx, cy, r, outline=shade(rim, -0.18), width=max(1.5, r * 0.012))
    c.arc(cx, cy, r * 0.96, 190, 290, (255, 255, 255, 110), r * 0.025)
    c.circle(cx, cy, r * 0.86, fill=inner or shade(rim, -0.08))


def pita_chip(c: Canvas, rng, x, y, s):
    a = rng.uniform(0, 6.283)
    T = local(x, y, a)
    pts = [T(-s, -s * 0.5), T(s, -s * 0.6), T(s * 0.1, s * 0.8)]
    c.poly(pts, fill='#d9a24a')
    c.poly([T(-s * 0.7, -s * 0.35), T(s * 0.7, -s * 0.42), T(s * 0.08, s * 0.5)], fill='#e8b961')
    for _ in range(3):
        c.circle(*T(rng.uniform(-s * 0.4, s * 0.4), rng.uniform(-s * 0.3, s * 0.2)), s * 0.07, fill='#b97f2c')


def falafel(c: Canvas, rng, x, y, r, halved=False):
    with c.soft(blur=r * 0.25, alpha=0.4, dx=r * 0.1, dy=r * 0.18) as s:
        s.circle(x, y, r, fill=255)
    c.circle(x, y, r, fill='#6e3f17')
    c.circle(x - r * 0.08, y - r * 0.08, r * 0.86, fill='#88501f')
    if halved:
        c.circle(x, y, r * 0.8, fill='#5f8f35')
        c.speckle_in(rng, x, y, r * 0.75, int(r * 3), ['#7aa846', '#4d7a2a', '#9cc06a'], 0.6, r * 0.08)
    else:
        c.speckle_in(rng, x, y, r * 0.9, int(r * 4), ['#5b3010', '#a8682b', '#c07b33', '#4a260c'], 0.5, r * 0.1)
        c.ellipse(x - r * 0.35, y - r * 0.4, r * 0.25, r * 0.15, fill=(255, 220, 160, 60))


# ------------------------------------------------------------------ pictures


def shakshuka_hero():
    rng = random.Random(11)
    c = Canvas(1600, 700, '#8a5a32')
    wood(c, rng, base='#9c6a3c', plank=120)
    # linen napkin under the pan's handle
    T = local(250, 560, -0.25)
    c.poly([T(-260, -120), T(260, -120), T(260, 120), T(-260, 120)], fill='#efe7d8')
    for v in range(-110, 120, 36):
        c.poly([T(-260, v), T(260, v), T(260, v + 8), T(-260, v + 8)], fill='#c9553f')
    # cutting board with bread
    with c.soft(blur=14, alpha=0.45, dx=10, dy=14) as s:
        s.rrect(1070, 170, 1530, 600, 40, fill=255)
    c.rrect(1070, 170, 1530, 600, 40, fill='#c99558')
    for k in range(10):
        yy = 190 + k * 41
        c.line([(1085, yy), (1300, yy + 4), (1515, yy - 2)], '#b8834a', 1.4)
    c.circle(1490, 210, 12, fill='#8e5f2e')
    for i, (bx, by, a) in enumerate([(1200, 330, -0.3), (1330, 400, 0.25), (1230, 500, -0.1)]):
        with c.soft(blur=6, alpha=0.4, dx=4, dy=6) as s:
            s.poly(blob(bx, by, 95, 62, a, p=2.6), fill=255)
        c.poly(blob(bx, by, 95, 62, a, p=2.6), fill='#9a5a22')
        c.poly(blob(bx, by, 84, 52, a, p=2.6), fill='#f0d8a4')
        r2 = random.Random(40 + i)
        for _ in range(26):
            u, v = r2.uniform(-70, 70), r2.uniform(-38, 38)
            x, y = rot(u, v, a)
            c.ellipse(bx + x, by + y, r2.uniform(2, 6), r2.uniform(1.5, 4), fill='#ddbd82')
    # feta bowl + chili flakes
    bowl_top(c, 1130, 90, 62, rim='#2f5d7c')
    c.speckle_in(rng, 1130, 90, 50, 0, ['#fff'])
    for _ in range(26):
        a, d = rng.uniform(0, 6.283), 46 * math.sqrt(rng.random())
        c.poly(
            blob(1130 + d * math.cos(a), 90 + d * math.sin(a), 8, 6, rng.uniform(0, 3), p=3.5, jitter=0.15, rng=rng),
            fill=rng.choice(['#f7f4ec', '#ece6d8']),
        )
    bowl_top(c, 1390, 640, 48, rim='#e9e1d3')
    c.speckle_in(rng, 1390, 640, 40, 420, ['#b3261e', '#d33a24', '#7a1a12', '#e8a33c'], 0.8, 2.4)
    # the pan
    cast_iron_pan(c, 640, 350, 300, math.pi + 0.35)
    tomato_sauce(c, rng, 640, 350, 266)
    for ex, ey, er in [(560, 250, 58), (740, 260, 56), (500, 410, 60), (690, 420, 62), (800, 360, 50)]:
        egg(c, rng, ex, ey, er)
    for _ in range(40):
        a, d = rng.uniform(0, 6.283), 240 * math.sqrt(rng.random())
        c.poly(
            blob(640 + d * math.cos(a), 350 + d * math.sin(a), 7, 5, rng.uniform(0, 3), p=3.5, jitter=0.2, rng=rng),
            fill='#f5f1e6',
        )
    herbs(c, rng, 640, 350, 250, 70)
    c.speckle_in(rng, 640, 350, 250, 160, ['#7a1a12', '#e0a232'], 0.6, 1.6)
    herbs(c, rng, 980, 600, 60, 8)
    herbs(c, rng, 1020, 110, 40, 5)
    c.vignette(0.55)
    c.save('shakshuka_hero')


def shakshuka_step(name, step, seed, eggs):
    rng = random.Random(seed)
    c = Canvas(800, 600, '#6b4a2e')
    wood(c, rng, base='#7a5233', plank=100)
    cast_iron_pan(c, 380, 310, 250, 0.15)
    if not eggs:
        c.radial(380, 310, 225, '#6a4318', '#a8732e', steps=24)
        for _ in range(170):
            a, d = rng.uniform(0, 6.283), 205 * math.sqrt(rng.random())
            x, y = 380 + d * math.cos(a), 310 + d * math.sin(a)
            T = local(x, y, rng.uniform(0, 6.283))
            pts = [T(18 * math.cos(t), 18 * math.sin(t)) for t in [i * 0.12 for i in range(14)]]
            c.line(pts, rng.choice(['#e9c27a', '#d9a556', '#f0d394', '#c98c3c']), rng.uniform(3.5, 5.5))
        for _ in range(26):
            a, d = rng.uniform(0, 6.283), 200 * math.sqrt(rng.random())
            col = rng.choice(['#d8402a', '#e2582f', '#4f8f35', '#f0b43a'])
            c.poly(
                blob(380 + d * math.cos(a), 310 + d * math.sin(a), rng.uniform(14, 24), 5, rng.uniform(0, 3), p=4),
                fill=col,
            )
        for _ in range(14):
            a, d = rng.uniform(0, 6.283), 190 * math.sqrt(rng.random())
            x, y = 380 + d * math.cos(a), 310 + d * math.sin(a)
            c.circle(x, y, 7, fill='#f4ead2')
            c.circle(x, y, 3.5, fill='#e8d6ad')
        # wooden spoon
        T = local(560, 170, -0.75)
        with c.soft(blur=6, alpha=0.4, dx=5, dy=8) as s:
            s.poly(blob(*T(0, 0), 42, 28, -0.75), fill=255)
            s.poly([T(30, -8), T(260, -7), T(260, 7), T(30, 8)], fill=255)
        c.poly([T(30, -8), T(260, -7), T(262, 0), T(260, 7), T(30, 8)], fill='#c89356')
        c.poly(blob(*T(0, 0), 42, 28, -0.75), fill='#c89356')
        c.poly(blob(*T(-2, 0), 32, 20, -0.75), fill='#b07a40')
    else:
        tomato_sauce(c, rng, 380, 310, 222)
        egg(c, rng, 300, 250, 52)
        egg(c, rng, 450, 380, 54)
        for wx, wy in [(300, 380), (460, 230)]:
            c.circle(wx, wy, 40, fill='#8f2612')
            c.circle(wx, wy - 3, 34, fill='#a42f17')
        # egg being cracked above the pan
        with c.soft(blur=10, alpha=0.35, dx=8, dy=14) as s:
            s.circle(640, 120, 60, fill=255)
        T = local(640, 120, 0.35)
        top = [T(60 * math.cos(t), -60 * math.sin(t) * 1.15) for t in [i * math.pi / 20 for i in range(21)]]
        zig = [T(-60 + 12 * k, (8 if k % 2 else -4)) for k in range(11)]
        c.poly(top + zig[::-1], fill='#f3e1c4')
        c.poly([T(-50 + 10 * k, (6 if k % 2 else -3)) for k in range(11)] + [T(0, -45)], fill='#fbf1e0')
        c.poly(blob(*T(0, 50), 18, 30, 0.35), fill=(255, 250, 235, 200))
        c.circle(*T(0, 75), 15, fill='#f4a516')
    c.circle(60, 60, 34, fill='#1f2933')
    c.text(60, 61, str(step), 'bold', 38, '#ffffff', 'mm')
    c.vignette(0.4)
    c.save(name)


def maqluba_flip():
    rng = random.Random(23)
    c = Canvas(1200, 800, '#e8d5bb')
    c.vgrad(0, 0, 1200, 520, '#f1e2cc', '#dcc3a2')
    for row in range(0, 6):
        for col in range(0, 14):
            x, y = col * 92 + (46 if row % 2 else 0), row * 92 + 20
            c.poly([(x, y - 22), (x + 22, y), (x, y + 22), (x - 22, y)], fill=(180, 120, 70, 35))
    wood(c, rng, 520, 800, base='#7e4f2b', plank=70)
    c.rect(0, 516, 1200, 524, '#5a361c')
    # brass platter
    with c.soft(blur=16, alpha=0.5, dy=18) as s:
        s.ellipse(600, 655, 420, 96, fill=255)
    c.ellipse(600, 645, 420, 96, fill='#a8772f')
    c.ellipse(600, 638, 400, 86, fill='#d6a95a')
    for k in range(52):
        t = 2 * math.pi * k / 52
        c.circle(600 + 372 * math.cos(t), 638 + 76 * math.sin(t), 4, fill='#a87532')
    c.ellipse(600, 634, 345, 70, fill='#e4bd73')
    # the cake: a cylinder of rice, the pot's bottom layer now on top
    cx, top, bot, rx, ry = 600, 330, 600, 270, 64
    side = (
        [(cx - rx, top)]
        + [(cx - rx * math.cos(i * math.pi / 40), bot + ry * math.sin(i * math.pi / 40)) for i in range(41)]
        + [(cx + rx, top)]
    )
    with c.soft(blur=12, alpha=0.45, dx=14, dy=10) as s:
        s.poly(side, fill=255)
        s.ellipse(cx, top, rx, ry, fill=255)
    c.poly(side, fill='#e7c066')
    with c.clipped(side) as k:
        for _ in range(1500):
            x, y = rng.uniform(cx - rx, cx + rx), rng.uniform(top, bot + ry)
            k.poly(blob(x, y, 5, 1.8, rng.uniform(0, 3)), fill=rng.choice(['#f6e2a8', '#f0d48a', '#d9a948', '#fbefc8']))
        # the eggplant band just under the top edge, and side shading
        for i in range(16):
            x = cx - rx + 10 + i * 35
            k.poly(blob(x, top + 40, 22, 34, 0, p=2.4), fill='#3b1f3a')
            k.poly(blob(x, top + 43, 16, 27, 0, p=2.4), fill='#b98a4f')
        for i in range(60):
            t = i / 59
            a = int(70 * abs(t - 0.38) ** 1.2)
            k.rect(cx - rx + t * 2 * rx, top, cx - rx + (t + 1 / 59) * 2 * rx, bot + ry, (60, 30, 10, a))
    # top surface: fried eggplant fanned out, cauliflower, chicken, nuts
    c.ellipse(cx, top, rx, ry, fill='#d9a95a')
    c.ellipse(cx, top, rx - 6, ry - 3, fill='#c98f45')
    k = ry / rx  # the top surface seen from above at an angle: squash its depth

    def flat(pts):
        return [(x, top + y * k) for x, y in pts]

    for ring, (rr, n) in enumerate([(0.8, 16), (0.5, 10)]):
        for i in range(n):
            t = 2 * math.pi * (i + ring * 0.5) / n
            x, y = cx + rx * rr * math.cos(t), rx * rr * math.sin(t)
            c.poly(flat(blob(x, y, 44, 26, t, p=2.3)), fill='#3b1f3a')
            c.poly(flat(blob(x, y, 37, 20, t, p=2.3)), fill='#c49557')
            c.poly(flat(blob(x - 4, y - 4, 22, 10, t, p=2.3)), fill='#d8ad6c')
    for x, y in [(cx - 40, -30), (cx + 45, 20), (cx, 60), (cx + 5, -80)]:
        c.poly(flat(blob(x, y, 40, 34, rng.uniform(-0.3, 0.3), jitter=0.15, rng=rng)), fill='#8a4d22')
        c.poly(flat(blob(x - 4, y - 6, 28, 20, rng.uniform(-0.3, 0.3), jitter=0.15, rng=rng)), fill='#b06d35')
    for _ in range(46):
        a, d = rng.uniform(0, 6.283), math.sqrt(rng.random())
        x, y = cx + rx * 0.7 * d * math.cos(a), top + ry * 0.7 * d * math.sin(a)
        if rng.random() < 0.55:
            c.poly(blob(x, y, 9, 4.5, rng.uniform(0, 3), p=2.2), fill='#b57a3c')
            c.poly(blob(x - 1, y - 1, 6, 2.6, rng.uniform(0, 3), p=2.2), fill='#e6b87c')
        else:
            c.ellipse(x, y, 4, 2.5, fill='#f4e2b4')
    for _ in range(26):
        a, d = rng.uniform(0, 6.283), math.sqrt(rng.random())
        L = rng.uniform(8, 13)
        c.poly(
            leaf(cx + rx * 0.7 * d * math.cos(a), top + ry * 0.7 * d * math.sin(a), L, L * 0.55, rng.uniform(0, 6.283)),
            fill=rng.choice(['#3d8b3d', '#4f9d42', '#2f7034']),
        )
    # the pot, just lifted: an upside-down cylinder
    T = local(600, 130, -0.05)
    prx, pry, ptop, pbot = 285, 46, -110, 70
    body = (
        [T(-prx, ptop)]
        + [T(-prx * math.cos(i * math.pi / 40), pbot + pry * math.sin(i * math.pi / 40)) for i in range(41)]
        + [T(prx, ptop)]
    )
    with c.soft(blur=26, alpha=0.22, dy=60) as s:
        s.ellipse(600, 300, 300, 50, fill=255)
    c.poly(body, fill='#8f99a2')
    with c.clipped(body) as k:
        for i in range(70):
            t = i / 69
            shade_a = int(110 * abs(t - 0.35) ** 1.1)
            u = -prx + t * 2 * prx
            k.poly(
                [
                    T(u, ptop - 10),
                    T(u + 2 * prx / 69 + 1, ptop - 10),
                    T(u + 2 * prx / 69 + 1, pbot + pry),
                    T(u, pbot + pry),
                ],
                fill=(30, 36, 42, shade_a),
            )
        k.poly(
            [T(-prx, ptop), T(-prx * 0.6, ptop), T(-prx * 0.6, pbot + pry), T(-prx, pbot + pry)],
            fill=(255, 255, 255, 25),
        )
    pts = [T(prx * math.cos(t), ptop + pry * math.sin(t)) for t in [i * 2 * math.pi / 60 for i in range(60)]]
    c.poly(pts, fill='#b9c2c9')
    pts = [
        T(prx * 0.9 * math.cos(t), ptop + pry * 0.9 * math.sin(t)) for t in [i * 2 * math.pi / 60 for i in range(60)]
    ]
    c.poly(pts, fill='#c9d1d7')
    rim = [T(-prx * math.cos(i * math.pi / 40), pbot + pry * math.sin(i * math.pi / 40)) for i in range(41)]
    c.line(rim, '#6b747c', 8)
    for sx in (-1, 1):
        c.poly([T(sx * prx, -40), T(sx * (prx + 46), -48), T(sx * (prx + 46), -18), T(sx * prx, -10)], fill='#3a3f45')
    with c.soft('#ffffff', blur=6, alpha=0.6) as s:
        for k in range(6):
            x0 = 390 + k * 85
            s.line([(x0 + 16 * math.sin(yy / 20 + k), yy) for yy in range(230, 300, 5)], 255, 6)
    c.vignette(0.35)
    c.save('maqluba_flip')


def maqluba_layers():
    rng = random.Random(29)
    c = Canvas(900, 900, '#f7efe2')
    ar = has_arabic()
    title = 'طبقات المقلوبة: من الأسفل إلى الأعلى' if ar else 'Maqluba layers, bottom to top'
    c.text(450, 52, title, 'ar' if ar else 'bold', 38, '#5b3a1e', 'mm', rtl=ar)
    # pot cross-section on the right
    x0, x1, top, bot = 380, 820, 190, 800
    with c.soft(blur=14, alpha=0.35, dx=10, dy=12) as s:
        s.rrect(x0 - 16, top, x1 + 16, bot + 16, 40, fill=255)
    c.rrect(x0 - 16, top, x1 + 16, bot + 16, 40, fill='#59626b')
    c.rect(x0 - 30, top - 14, x1 + 30, top + 6, '#3e454c')
    c.rect(x0, top + 6, x1, bot, '#fff8ea')
    layers = [
        ('tomato', 'شرائح الطماطم', 'Tomato slices', 70),
        ('eggplant', 'باذنجان مقلي', 'Fried eggplant', 95),
        ('cauli', 'قرنبيط مقلي', 'Fried cauliflower', 95),
        ('chicken', 'دجاج مسلوق', 'Poached chicken', 90),
        ('rice', 'أرز مع البهارات', 'Spiced rice', 150),
    ]
    y = bot
    centers = []
    for key, ar_label, en_label, hgt in layers:
        yt = y - hgt
        if key == 'tomato':
            c.rect(x0, yt, x1, y, '#e7c4a8')
            for k in range(7):
                cx = x0 + 32 + k * 63
                c.ellipse(cx, y - hgt / 2, 30, 26, fill='#c63a1f')
                c.ellipse(cx, y - hgt / 2, 21, 18, fill='#e05a34')
        elif key == 'eggplant':
            c.rect(x0, yt, x1, y, '#d9c09a')
            for k in range(6):
                cx = x0 + 40 + k * 74
                c.poly(blob(cx, y - hgt / 2, 38, 36, 0, p=2.3), fill='#3b1f3a')
                c.poly(blob(cx, y - hgt / 2, 31, 29, 0, p=2.3), fill='#c49557')
        elif key == 'cauli':
            c.rect(x0, yt, x1, y, '#f3e7cb')
            for k in range(24):
                c.circle(
                    rng.uniform(x0 + 15, x1 - 15),
                    rng.uniform(yt + 15, y - 15),
                    rng.uniform(13, 22),
                    fill=rng.choice(['#efe0b9', '#e2cc96', '#f8efd8']),
                )
        elif key == 'chicken':
            c.rect(x0, yt, x1, y, '#c99a63')
            for k in range(7):
                c.poly(
                    blob(x0 + 34 + k * 62, y - hgt / 2, 30, 26, rng.uniform(-0.5, 0.5), jitter=0.15, rng=rng),
                    fill='#a5662f',
                )
        else:
            c.rect(x0, yt, x1, y, '#efd38c')
            for _ in range(900):
                c.poly(
                    blob(rng.uniform(x0 + 4, x1 - 4), rng.uniform(yt + 4, y - 4), 6, 2, rng.uniform(0, 3)),
                    fill=rng.choice(['#f7e6b4', '#e9c56c', '#fbf1d2']),
                )
        centers.append((y - hgt / 2, ar_label, en_label))
        y = yt
    # broth level
    c.rect(x0, y - 50, x1, y, (120, 170, 210, 70))
    c.rect(x0, y, x1, y + 14, (120, 170, 210, 40))
    c.line([(x0, y - 50), (x1, y - 50)], (60, 120, 180, 180), 3)
    centers.append(
        (y - 50, 'المرق: إصبع فوق الأرز' if ar else 'Broth: a finger above the rice', 'Broth: a finger above the rice')
    )
    for yy, ar_label, en_label in centers:
        c.line([(320, yy), (x0 - 24, yy)], '#8a6a4a', 2)
        c.circle(x0 - 24, yy, 5, fill='#8a6a4a')
        if ar:
            c.text(310, yy, ar_label, 'ar', 26, '#3d2a18', 'rm', rtl=True)
        else:
            c.text(310, yy, en_label, 'sans', 22, '#3d2a18', 'rm')
    # flip arrow
    c.arc(600, 170, 60, 200, 340, '#c0532f', 6)
    c.poly([(662, 166), (665, 146), (647, 153)], fill='#c0532f')
    if ar:
        c.text(520, 150, 'ثم اقلبها!', 'ar', 26, '#c0532f', 'rm', rtl=True)
    else:
        c.text(520, 150, 'then flip it!', 'bold', 22, '#c0532f', 'rm')
    c.save('maqluba_layers')


def sourdough_loaf():
    rng = random.Random(31)
    c = Canvas(1200, 900, '#cfc6b8')
    c.vgrad(0, 0, 1200, 900, '#d9d1c4', '#bdb2a1')
    for _ in range(3000):
        c.circle(rng.uniform(0, 1200), rng.uniform(0, 900), rng.uniform(0.5, 1.4), fill=(255, 255, 255, 40))
    with c.soft(blur=18, alpha=0.45, dx=12, dy=18) as s:
        s.rrect(90, 140, 1110, 800, 60, fill=255)
    c.rrect(90, 140, 1110, 800, 60, fill='#b98249')
    for k in range(16):
        yy = 160 + k * 40
        c.line([(110, yy), (600, yy + 5), (1090, yy - 3)], '#a77238', 1.5)
    # whole boule, shaded crust
    cx, cy, r = 430, 450, 250
    with c.soft(blur=14, alpha=0.5, dx=8, dy=16) as s:
        s.circle(cx, cy, r, fill=255)
    c.radial(cx, cy, r, '#5e300f', '#c98845', hx=-0.35, hy=-0.4, steps=48)
    for _ in range(900):
        a, d = rng.uniform(0, 6.283), r * 0.92 * math.sqrt(rng.random())
        c.circle(
            cx + d * math.cos(a),
            cy + d * math.sin(a),
            rng.uniform(0.8, 2.6),
            fill=(250, 244, 230, rng.randint(60, 200)),
        )
    # the ear: an opened score with a raised, darker lip
    T = local(cx, cy, -0.5)
    n = 36
    lip = [T(-200 + 400 * i / n, -40 + 80 * math.sin(math.pi * i / n)) for i in range(n + 1)]
    floor = [T(-180 + 360 * i / n, 10 + 60 * math.sin(math.pi * i / n)) for i in range(n + 1)]
    c.poly(lip + floor[::-1], fill='#e9cf9c')
    with c.clipped(lip + floor[::-1]) as k:
        for i in range(n + 1):
            x, y = T(-190 + 380 * i / n, 20 + 66 * math.sin(math.pi * i / n))
            k.circle(x, y, 22, fill=(200, 150, 80, 60))
    c.line(lip, '#4a2408', 7)
    c.line([T(-196 + 392 * i / n, -46 + 80 * math.sin(math.pi * i / n)) for i in range(n + 1)], '#7a4216', 4)
    # cut half showing an open crumb
    hx, hy = 860, 480
    with c.soft(blur=12, alpha=0.5, dx=8, dy=14) as s:
        s.poly(blob(hx, hy, 210, 175, 0.1, p=2.2), fill=255)
    c.poly(blob(hx, hy, 210, 175, 0.1, p=2.2), fill='#6a3511')
    c.poly(blob(hx, hy, 199, 164, 0.1, p=2.2), fill='#9a5a22')
    c.poly(blob(hx, hy, 192, 157, 0.1, p=2.2), fill='#f4e5c4')
    for _ in range(110):
        a, d = rng.uniform(0, 6.283), math.sqrt(rng.random())
        x, y = hx + 160 * d * math.cos(a), hy + 126 * d * math.sin(a)
        rr = rng.choice([3, 3, 4, 5, 6, 7, 9, 12, 15])
        ang = rng.uniform(-0.6, 0.6)
        c.poly(blob(x, y + 1, rr * 1.5, rr, ang, jitter=0.25, rng=rng), fill='#fbf2dc')
        c.poly(
            blob(x, y, rr * 1.4, rr * 0.9, ang, jitter=0.25, rng=rng),
            fill=rng.choice(['#c9a46a', '#d4b37c', '#bf9858']),
        )
    for _ in range(500):
        a, d = rng.uniform(0, 6.283), math.sqrt(rng.random())
        c.circle(hx + 170 * d * math.cos(a), hy + 135 * d * math.sin(a), 0.9, fill=(190, 160, 110, 120))
    # bread knife
    T = local(780, 760, -0.08)
    with c.soft(blur=6, alpha=0.4, dx=5, dy=8) as s:
        s.poly([T(-260, -18), T(120, -22), T(120, 18), T(-260, 14)], fill=255)
    c.poly([T(-260, -14), T(80, -18), T(80, 14), T(-270, 8)], fill='#d7dde2')
    for k in range(26):
        c.circle(*T(-250 + k * 12.5, 12), 4, fill='#b9c1c7')
    c.rrect(*T(80, -22), *T(260, 22), 12, fill='#2b2b2b')
    c.vignette(0.35)
    c.save('sourdough_loaf')


def icon(c: Canvas, kind, x, y, col='#ffffff'):
    if kind == 'jar':
        c.rrect(x - 14, y - 12, x + 14, y + 18, 5, outline=col, width=3.5)
        c.rect(x - 11, y - 18, x + 11, y - 12, col)
        c.line([(x - 9, y + 4), (x + 9, y + 4)], col, 2.5)
    elif kind == 'bowl':
        c.poly(
            [(x - 20, y - 4)]
            + [(x + 20 * math.cos(t), y - 4 + 18 * math.sin(t)) for t in [i * math.pi / 16 for i in range(17)]],
            fill=col,
        )
        c.line([(x - 8, y - 12), (x - 4, y - 18)], col, 3)
    elif kind == 'mix':
        c.arc(x, y, 15, 30, 320, col, 4)
        c.poly([(x + 12, y - 14), (x + 20, y - 2), (x + 6, y - 2)], fill=col)
    elif kind == 'fold':
        c.arc(x - 2, y + 2, 13, 180, 360, col, 4)
        c.arc(x + 2, y - 2, 13, 0, 180, col, 4)
        c.poly([(x + 10, y + 2), (x + 20, y + 2), (x + 15, y - 6)], fill=col)
    elif kind == 'rise':
        c.line([(x, y + 16), (x, y - 12)], col, 4)
        c.poly([(x - 10, y - 8), (x + 10, y - 8), (x, y - 20)], fill=col)
        c.line([(x - 16, y + 18), (x + 16, y + 18)], col, 3)
    elif kind == 'shape':
        c.ellipse(x, y + 4, 18, 12, outline=col, width=3.5)
        c.arc(x, y + 4, 10, 200, 340, col, 3)
    elif kind == 'cold':
        for k in range(3):
            a = k * math.pi / 3
            c.line(
                [(x - 17 * math.cos(a), y - 17 * math.sin(a)), (x + 17 * math.cos(a), y + 17 * math.sin(a))], col, 3.5
            )
    elif kind == 'fire':
        c.poly([(x, y - 20), (x + 13, y), (x + 9, y + 14), (x - 9, y + 14), (x - 13, y)], fill=col)
        c.poly([(x, y - 2), (x + 6, y + 8), (x - 6, y + 8)], fill='#d9822b')
    elif kind == 'knife':
        c.poly([(x - 18, y + 8), (x + 8, y - 16), (x + 14, y - 10), (x - 10, y + 14)], fill=col)
        c.line([(x + 11, y - 13), (x + 20, y - 22)], col, 5)


def sourdough_timeline():
    c = Canvas(900, 1400, '#f6efe3')
    c.rrect(30, 30, 870, 230, 26, fill='#6f4322')
    c.text(70, 92, '3-Day Sourdough', 'bold', 56, '#fff6e6', 'lm')
    c.text(70, 158, 'a relaxed schedule for a 24 °C kitchen', 'sans', 26, '#f0d9b5', 'lm')
    # small loaf in the header
    c.ellipse(770, 130, 64, 46, fill='#c27b3c')
    c.ellipse(764, 122, 52, 34, fill='#d99355')
    c.arc(770, 160, 56, 220, 320, '#f3dcb2', 5)
    lx = 190
    c.line([(lx, 300), (lx, 1214)], '#d6b88f', 6)
    rows = [
        ('day', 'DAY 1 · FRIDAY'),
        ('step', '20:00', 'Feed the starter', '1 : 5 : 5 starter, flour, water', 'jar', '#b7793b'),
        ('day', 'DAY 2 · SATURDAY'),
        ('step', '08:00', 'Autolyse', 'flour + 90% of the water, rest 1 h', 'bowl', '#c98a3f'),
        ('step', '09:00', 'Mix', 'levain 20% + salt 2% + the rest of the water', 'mix', '#c98a3f'),
        ('step', '09:30', 'Stretch & folds', '4 sets, 30 min apart', 'fold', '#c98a3f'),
        ('step', '11:30', 'Bulk ferment', 'until +50% volume, domed and jiggly', 'rise', '#c98a3f'),
        ('step', '15:00', 'Shape', 'pre-shape, 20 min bench rest, banneton', 'shape', '#c98a3f'),
        ('step', '15:30', 'Cold retard', 'fridge at 4 °C for 14 to 18 h', 'cold', '#4f86a8'),
        ('day', 'DAY 3 · SUNDAY'),
        ('step', '08:00', 'Bake', 'Dutch oven, 250 °C: 20 min lid on, 25 off', 'fire', '#c0532f'),
        ('step', '09:00', 'Cool, then slice', 'wait at least an hour (really)', 'knife', '#7a5a3a'),
    ]
    y = 300
    for row in rows:
        if row[0] == 'day':
            w = c.text_width(row[1], 'bold', 24) + 44
            c.rrect(lx - 30, y - 24, lx - 30 + w, y + 24, 24, fill='#2f2a26')
            c.text(lx - 8, y + 1, row[1], 'bold', 24, '#ffffff', 'lm')
            y += 70
            continue
        _, t, title, detail, kind, col = row
        c.circle(lx, y, 36, fill='#f6efe3')
        c.circle(lx, y, 31, fill=col)
        icon(c, kind, lx, y)
        c.text(lx - 52, y, t, 'bold', 26, '#6f4322', 'rm')
        c.text(lx + 56, y - 15, title, 'bold', 30, '#2f2a26', 'lm')
        c.text(lx + 56, y + 22, detail, 'sans', 22, '#7a6a58', 'lm')
        y += 88
    chips = ['Hydration 75%', 'Levain 20%', 'Salt 2%']
    x = 40
    for chip in chips:
        w = c.text_width(chip, 'bold', 22) + 36
        c.rrect(x, 1318, x + w, 1366, 24, fill='#e9d9bf')
        c.text(x + 18, 1343, chip, 'bold', 22, '#6f4322', 'lm')
        x += w + 16
    c.save('sourdough_timeline')


def caramel_stages():
    rng = random.Random(41)
    c = Canvas(1400, 500, '#f7f1e8')
    c.text(60, 60, 'Caramel colour by temperature', 'bold', 40, '#3b2412', 'lm')
    stages = [
        ('150 °C', 'hard crack', '#f3ead3'),
        ('160 °C', 'light', '#efcf86'),
        ('165 °C', 'golden', '#e3a23d'),
        ('170 °C', 'amber', '#c26f1d'),
        ('180 °C', 'dark', '#8a3f10'),
        ('190 °C', 'burnt', '#3a1806'),
    ]
    for i, (temp, name, col) in enumerate(stages):
        x = 150 + i * 220
        with c.soft(blur=8, alpha=0.35, dx=4, dy=8) as s:
            s.poly(blob(x, 230, 88, 76, 0, jitter=0.07, rng=random.Random(i)), fill=255)
        c.poly(blob(x, 230, 88, 76, 0, jitter=0.07, rng=random.Random(i)), fill=shade(col, -0.12))
        c.poly(blob(x - 4, 224, 80, 68, 0, jitter=0.07, rng=random.Random(i)), fill=col)
        c.ellipse(x - 30, 196, 26, 12, fill=(255, 255, 255, 150))
        c.ellipse(x + 34, 262, 8, 5, fill=(255, 255, 255, 90))
        c.text(x, 352, temp, 'bold', 30, '#3b2412', 'mm')
        c.text(x, 392, name, 'sans', 24, '#7a6250', 'mm')
    c.vgrad(60, 440, 1340, 452, '#e9e2d0', '#e9e2d0')
    for k in range(1280):
        t = k / 1279
        cols = [hexc(s[2]) for s in stages]
        seg = min(4, int(t * 5))
        c.rect(60 + k, 440, 61 + k, 456, mix(cols[seg], cols[seg + 1], t * 5 - seg))
    _ = rng
    c.save('caramel_stages')


def caramel_crystallized():
    rng = random.Random(43)
    c = Canvas(480, 360, '#efe8dc')
    for side, x in (('grainy', 125), ('smooth', 355)):
        with c.soft(blur=6, alpha=0.35, dx=3, dy=6) as s:
            s.circle(x, 165, 98, fill=255)
        c.circle(x, 165, 98, fill='#5d646b')
        c.circle(x, 165, 88, fill='#3c4248')
        if side == 'grainy':
            c.circle(x, 165, 80, fill='#d9c8a6')
            for _ in range(700):
                a, d = rng.uniform(0, 6.283), 78 * math.sqrt(rng.random())
                xx, yy = x + d * math.cos(a), 165 + d * math.sin(a)
                c.poly(
                    blob(xx, yy, rng.uniform(1.5, 3.5), rng.uniform(1.5, 3), rng.uniform(0, 3), p=6),
                    fill=rng.choice(['#f6efe2', '#e8dcc2', '#c8b38a', '#fffaf0']),
                )
        else:
            c.circle(x, 165, 80, fill='#c4721f')
            c.circle(x - 6, 159, 66, fill='#d1822a')
            c.ellipse(x - 28, 130, 24, 10, fill=(255, 255, 255, 150))
        c.text(x, 312, side, 'bold', 28, '#3b2412', 'mm')
    c.line([(240, 60), (240, 280)], '#c9bca6', 2)
    c.save('caramel_crystallized')


def spice_flatlay():
    rng = random.Random(53)
    c = Canvas(1000, 1000, '#2f3437')
    c.speckle(rng, (0, 0, 1000, 1000), 5000, [(255, 255, 255, 14), (0, 0, 0, 30)], 0.6, 2.2)
    bowls = [
        (250, 240, 125, '#ece6dc', '#c9472b', ['#b23a20', '#dd5a35', '#a6301a']),  # paprika
        (585, 190, 105, '#b8613d', '#e3a41c', ['#d18f12', '#f0b93a', '#c98410']),  # turmeric
        (840, 360, 115, '#ece6dc', '#8a5a2b', None),  # cumin seeds
        (330, 565, 118, '#3e5a6b', '#7d2a35', ['#6a1f2a', '#94384a', '#5a1820']),  # sumac
        (670, 560, 135, '#ece6dc', '#7c7a3a', ['#6a6830', '#8f8c48', '#f2e6c8']),  # za'atar
        (230, 860, 105, '#9a6b3f', '#2a2522', ['#4a4440', '#1a1614', '#5c544e']),  # pepper
        (560, 860, 112, '#ece6dc', '#f3f1ec', None),  # salt flakes
        (860, 760, 98, '#b8613d', '#b3261e', ['#7a1a12', '#e8a33c', '#d33a24']),  # chili
    ]
    for x, y, r, rim, fill, specks in bowls:
        bowl_top(c, x, y, r, rim=rim, inner=fill, shadow=0.6)
        if specks:
            c.speckle_in(rng, x, y, r * 0.84, int(r * 9), specks, 0.6, 2.2)
        elif fill == '#8a5a2b':
            for _ in range(int(r * 4)):
                a, d = rng.uniform(0, 6.283), r * 0.82 * math.sqrt(rng.random())
                c.poly(
                    leaf(x + d * math.cos(a), y + d * math.sin(a), 9, 3.2, rng.uniform(0, 3)),
                    fill=rng.choice(['#7a4e24', '#a06d38', '#5f3c1a']),
                )
        else:
            for _ in range(int(r * 3)):
                a, d = rng.uniform(0, 6.283), r * 0.82 * math.sqrt(rng.random())
                c.poly(
                    blob(
                        x + d * math.cos(a),
                        y + d * math.sin(a),
                        rng.uniform(3, 7),
                        rng.uniform(2, 5),
                        rng.uniform(0, 3),
                        p=7,
                    ),
                    fill=rng.choice(['#ffffff', '#e9e6df', '#f7f5f0']),
                )
        c.arc(x, y, r * 0.84, 200, 280, (255, 255, 255, 45), 3)
    # star anise
    for sx, sy in [(450, 380), (900, 120)]:
        for k in range(8):
            a = k * math.pi / 4
            c.poly(leaf(sx + 22 * math.cos(a), sy + 22 * math.sin(a), 42, 16, a), fill='#6b3a1f')
            c.ellipse(sx + 24 * math.cos(a), sy + 24 * math.sin(a), 4, 3, fill='#c48a4a')
        c.circle(sx, sy, 7, fill='#4a2510')
    # cinnamon sticks
    for k, (x, y, a) in enumerate([(80, 470, 1.2), (110, 500, 1.3), (420, 980, 0.1)]):
        T = local(x, y, a)
        with c.soft(blur=5, alpha=0.5, dx=4, dy=6) as s:
            s.poly([T(-110, -13), T(110, -13), T(110, 13), T(-110, 13)], fill=255)
        c.poly([T(-110, -13), T(110, -13), T(110, 13), T(-110, 13)], fill='#9c5a2e')
        c.poly([T(-110, -6), T(110, -6), T(110, 3), T(-110, 3)], fill='#b46d3a')
        c.ellipse(*T(110, 0), 6, 13, fill='#7a4220')
    # bay leaves, cardamom, chilies, peppercorns
    for x, y, a in [(470, 760, 0.6), (720, 380, -0.4), (110, 700, 2.0)]:
        c.poly(leaf(x, y, 90, 34, a), fill='#6f8a4a')
        T = local(x, y, a)
        c.line([T(-42, 0), T(42, 0)], '#9db07a', 2)
    for _ in range(14):
        x, y = rng.choice(
            [
                (rng.uniform(380, 480), rng.uniform(80, 160)),
                (rng.uniform(720, 800), rng.uniform(440, 480)),
                (rng.uniform(950, 990), rng.uniform(480, 640)),
            ]
        )
        c.poly(blob(x, y, 11, 7, rng.uniform(0, 3)), fill='#8aa04e')
        c.poly(blob(x - 2, y - 2, 7, 4, rng.uniform(0, 3)), fill='#a5bb66')
    for x, y, a in [(700, 980, -0.2), (980, 900, 1.9)]:
        T = local(x, y, a)
        pts = [T(-70 + 140 * i / 20, 14 * math.sin(math.pi * i / 20) * (1 - i / 22)) for i in range(21)]
        c.line(pts, '#b3261e', 18)
        c.line([T(-70, 0), T(-92, -8)], '#4f7a2a', 6)
    c.speckle(rng, (40, 960, 360, 1000), 60, ['#1f1a17', '#3a332e'], 2.5, 4)
    c.speckle_in(rng, 395, 330, 40, 220, ['#c9472b', '#b23a20', '#dd5a35'], 0.8, 2.2)
    c.save('spice_flatlay')


def frying_setup():
    rng = random.Random(61)
    c = Canvas(1000, 700, '#e9eef0')
    for row in range(10):
        for col in range(9):
            x = col * 120 + (60 if row % 2 else 0) - 60
            y = row * 52
            c.rrect(x + 3, y + 3, x + 117, y + 49, 6, fill='#eef3f5')
            c.rrect(x + 3, y + 3, x + 117, y + 20, 6, fill=(255, 255, 255, 120))
    c.rect(0, 470, 1000, 700, '#3a3f44')
    c.rect(0, 470, 1000, 482, '#2a2e32')
    c.rrect(250, 610, 650, 628, 6, fill='#1d2024')
    # heavy pot (side view) with oil
    px0, px1, ptop, pbot = 230, 670, 330, 590
    pcx, prx, pry = 450, 220, 42
    for sx in (-1, 1):
        c.rrect(pcx + sx * (prx + 34) - 26, 372, pcx + sx * (prx + 34) + 26, 396, 10, fill='#2b3036')
    with c.soft(blur=14, alpha=0.4, dx=10, dy=10) as s:
        s.rrect(px0, ptop, px1, pbot, 36, fill=255)
    c.rrect(px0, ptop, px1, pbot, 36, fill='#454c54')
    body = [(px0, ptop), (px1, ptop), (px1, pbot), (px0, pbot)]
    with c.clipped(body) as k:
        for i in range(80):
            t = i / 79
            a = int(120 * abs(t - 0.3) ** 1.2)
            k.rect(px0 + t * (px1 - px0), ptop, px0 + (t + 1 / 79) * (px1 - px0) + 1, pbot, (15, 18, 22, a))
        k.rect(px0 + 60, ptop, px0 + 90, pbot, (255, 255, 255, 30))
    c.rrect(px0, pbot - 40, px1, pbot, 30, fill=(20, 24, 28, 60))
    # burner flames below
    for k in range(10):
        x = 290 + k * 36
        c.poly([(x, 590), (x + 11, 612), (x - 11, 612)], fill='#3d7fd6')
        c.poly([(x, 598), (x + 5, 612), (x - 5, 612)], fill='#a8d0ff')
    c.ellipse(pcx, ptop, prx + 10, pry + 6, fill='#2b3036')
    c.ellipse(pcx, ptop + 4, prx - 6, pry - 4, fill='#c98a24')
    c.radial(pcx, ptop + 6, prx - 14, '#d99a2c', '#f2c45a', hx=-0.2, hy=-0.2, steps=20, ry=pry - 10)
    for x in (375, 455, 530):
        c.ellipse(x, ptop + 2, 30, 13, fill='#6e3f17')
        c.ellipse(x - 4, ptop - 2, 20, 7, fill='#9a5c26')
        for k in range(8):
            a = 2 * math.pi * k / 8
            c.circle(x + 36 * math.cos(a), ptop + 6 + 14 * math.sin(a), 2.6, outline=(255, 248, 210, 220), width=1.2)
    for _ in range(36):
        a, d = rng.uniform(0, 6.283), math.sqrt(rng.random())
        c.circle(
            pcx + (prx - 30) * d * math.cos(a),
            ptop + 6 + (pry - 14) * d * math.sin(a),
            rng.uniform(1.5, 3.2),
            outline=(255, 245, 200, 200),
            width=1.1,
        )
    with c.soft('#ffffff', blur=8, alpha=0.4) as s:
        for k in range(4):
            x0 = 360 + k * 60
            s.line([(x0 + 10 * math.sin(yy / 18 + k), yy) for yy in range(170, 280, 6)], 255, 5)
    # clip-on thermometer
    c.line([(612, 150), (588, 360)], '#c9d1d8', 7)
    c.rrect(596, 310, 628, 344, 5, fill='#7d868f')
    c.circle(616, 120, 46, fill='#dfe5ea')
    c.circle(616, 120, 40, fill='#ffffff')
    for k in range(9):
        a = math.radians(140 + k * 32.5)
        c.line(
            [(616 + 33 * math.cos(a), 120 + 33 * math.sin(a)), (616 + 38 * math.cos(a), 120 + 38 * math.sin(a))],
            '#5a6066',
            2,
        )
    a = math.radians(140 + 5.4 * 32.5)
    c.line([(616, 120), (616 + 30 * math.cos(a), 120 + 30 * math.sin(a))], '#d33a24', 3.5)
    c.circle(616, 120, 4, fill='#2a2e32')
    c.rrect(668, 104, 762, 138, 8, fill='#2a2e32')
    c.text(715, 122, '175 °C', 'bold', 22, '#ffffff', 'mm')
    # spider strainer lifting a falafel out
    c.line([(40, 110), (238, 228)], '#8a6a4a', 12)
    c.line([(238, 228), (268, 246)], '#9aa3ab', 5)
    c.ellipse(320, 250, 62, 22, fill=(70, 74, 80, 90))
    falafel(c, rng, 318, 236, 26)
    for k in range(-3, 4):
        c.line([(320 + k * 16, 230), (320 + k * 16, 270)], (60, 64, 70, 140), 1.4)
    c.ellipse(320, 250, 62, 22, outline='#5a6066', width=4)
    # rack with fried falafel
    with c.soft(blur=10, alpha=0.5, dx=6, dy=8) as s:
        s.rrect(700, 480, 975, 568, 14, fill=255)
    c.rrect(700, 480, 975, 568, 14, fill='#9aa3ab')
    c.rrect(710, 488, 965, 560, 10, fill='#f5f0e6')
    for k in range(12):
        c.line([(718 + k * 21, 490), (718 + k * 21, 558)], '#7d868f', 1.5)
    for x, y in [
        (745, 510),
        (795, 505),
        (845, 515),
        (895, 508),
        (940, 518),
        (770, 540),
        (820, 545),
        (870, 542),
        (920, 548),
    ]:
        falafel(c, rng, x, y, 21, halved=(x == 870))
    c.vignette(0.3)
    c.save('frying_setup')


def lentil_soup():
    rng = random.Random(71)
    c = Canvas(800, 600, '#d8cfc0')
    T = local(400, 300, 0.2)
    c.poly([T(-520, -260), T(520, -260), T(520, 260), T(-520, 260)], fill='#e8e0d2')
    for v in range(-250, 260, 44):
        c.poly([T(-520, v), T(520, v), T(520, v + 5), T(-520, v + 5)], fill='#c3b49c')
    bowl_top(c, 380, 300, 240, rim='#f4f1ea')
    for k in range(36):
        a = 2 * math.pi * k / 36
        c.circle(380 + 226 * math.cos(a), 300 + 226 * math.sin(a), 4, fill='#2f5d7c')
    c.circle(380, 300, 205, fill='#d97d2a')
    c.circle(376, 296, 190, fill='#e48c33')
    c.speckle_in(rng, 380, 300, 185, 900, ['#cf7224', '#ef9f48', '#c96b1f'], 0.8, 3)
    pts = [
        (380 + (8 + 7 * t) * math.cos(t * 1.0), 300 + (8 + 7 * t) * math.sin(t * 1.0))
        for t in [i * 0.2 for i in range(90)]
    ]
    c.line(pts, (214, 178, 58, 170), 5)
    c.speckle_in(rng, 330, 260, 60, 140, ['#7a3f12', '#5a2c0b'], 0.8, 1.8)
    for _ in range(9):
        pita_chip(c, rng, 380 + rng.uniform(-120, 120), 300 + rng.uniform(-110, 110), 18)
    herbs(c, rng, 430, 330, 60, 14)
    # lemon wedge
    c.poly(
        [(640, 520)]
        + [
            (640 + 90 * math.cos(t), 520 + 90 * math.sin(t))
            for t in [math.pi + i * math.pi / 2 / 20 for i in range(21)]
        ],
        fill='#f2c83a',
    )
    c.poly(
        [(640, 520)]
        + [
            (640 + 80 * math.cos(t), 520 + 80 * math.sin(t))
            for t in [math.pi + i * math.pi / 2 / 20 for i in range(21)]
        ],
        fill='#fbe48a',
    )
    for k in range(1, 4):
        t = math.pi + k * math.pi / 8
        c.line([(640, 520), (640 + 78 * math.cos(t), 520 + 78 * math.sin(t))], '#f2c83a', 2.5)
    c.vignette(0.3)
    c.save('lentil_soup')


def fattoush():
    rng = random.Random(73)
    c = Canvas(800, 600, '#3d5a4c')
    c.speckle(rng, (0, 0, 800, 600), 1500, [(255, 255, 255, 18)], 0.6, 2)
    bowl_top(c, 400, 300, 260, rim='#a8743f', inner='#3f7a32', shadow=0.55)
    for _ in range(46):
        a, d = rng.uniform(0, 6.283), 190 * math.sqrt(rng.random())
        c.poly(
            leaf(
                400 + d * math.cos(a),
                300 + d * math.sin(a),
                rng.uniform(80, 120),
                rng.uniform(40, 60),
                rng.uniform(0, 6.283),
            ),
            fill=rng.choice(['#6aa84f', '#88c060', '#4f8f3a', '#a6d27a']),
        )
    for _ in range(9):
        a, d = rng.uniform(0, 6.283), 170 * math.sqrt(rng.random())
        x, y = 400 + d * math.cos(a), 300 + d * math.sin(a)
        b = rng.uniform(0, 6.283)
        c.poly(
            [(x, y)]
            + [(x + 46 * math.cos(t), y + 46 * math.sin(t)) for t in [b + i * math.pi / 2 / 10 for i in range(11)]],
            fill='#d9362a',
        )
        c.poly(
            [(x, y)]
            + [(x + 34 * math.cos(t), y + 34 * math.sin(t)) for t in [b + 0.2 + i * 1.17 / 10 for i in range(11)]],
            fill='#f06a4a',
        )
    for _ in range(9):
        a, d = rng.uniform(0, 6.283), 180 * math.sqrt(rng.random())
        x, y = 400 + d * math.cos(a), 300 + d * math.sin(a)
        c.circle(x, y, 22, fill='#3f7a2c')
        c.circle(x, y, 19, fill='#c9e3a2')
        for k in range(3):
            t = k * 2.094
            c.ellipse(x + 8 * math.cos(t), y + 8 * math.sin(t), 3, 2, fill='#f1f6e4')
    for _ in range(6):
        a, d = rng.uniform(0, 6.283), 170 * math.sqrt(rng.random())
        x, y = 400 + d * math.cos(a), 300 + d * math.sin(a)
        c.circle(x, y, 16, fill='#d0306a')
        c.circle(x, y, 13, fill='#fbeef2')
    for _ in range(12):
        pita_chip(c, rng, 400 + rng.uniform(-170, 170), 300 + rng.uniform(-150, 150), 24)
    for _ in range(40):
        a, d = rng.uniform(0, 6.283), 190 * math.sqrt(rng.random())
        x, y = 400 + d * math.cos(a), 300 + d * math.sin(a)
        c.circle(x, y, 5, fill='#9e1028')
        c.circle(x - 1.5, y - 1.5, 1.6, fill=(255, 255, 255, 170))
    c.speckle_in(rng, 400, 300, 200, 600, ['#7d2a35', '#94384a'], 0.6, 1.6)
    c.vignette(0.35)
    c.save('fattoush')


def falafel_plate():
    rng = random.Random(79)
    c = Canvas(800, 600, '#2f6f73')
    for k in range(0, 800, 40):
        c.rect(k, 0, k + 18, 600, (255, 255, 255, 14))
    with c.soft(blur=14, alpha=0.5, dx=8, dy=14) as s:
        s.circle(400, 300, 255, fill=255)
    c.circle(400, 300, 255, fill='#f6f3ec')
    c.circle(400, 300, 205, fill='#efe9dd')
    # pita triangles
    for a in (3.6, 4.1):
        T = local(400, 300, a)
        c.poly([T(80, -40), T(230, -10), T(200, 70)], fill='#e3bd7a')
        c.poly([T(95, -30), T(215, -6), T(192, 56)], fill='#f0d39a')
    # pickled turnips, tomato, parsley
    for _ in range(8):
        x, y = rng.uniform(520, 600), rng.uniform(340, 440)
        c.poly(blob(x, y, 30, 8, rng.uniform(-0.6, 0.6), p=5), fill='#d9497a')
    for x, y in [(250, 400), (290, 440)]:
        c.circle(x, y, 32, fill='#c9361f')
        c.circle(x, y, 25, fill='#e25a38')
    herbs(c, rng, 300, 210, 50, 18, (12, 20))
    for x, y in [(380, 220), (460, 210), (330, 290), (420, 290), (505, 270), (370, 360), (455, 360)]:
        falafel(c, rng, x, y, 40, halved=(x, y) == (505, 270))
    zig = [(320 + k * 18, 250 + (18 if k % 2 else -14) + k * 6) for k in range(14)]
    c.line(zig, '#efe2c4', 7)
    c.vignette(0.3)
    c.save('falafel_plate')


def fried_egg():
    rng = random.Random(83)
    c = Canvas(240, 240, '#cfe3e8')
    c.circle(120, 124, 100, fill=(0, 0, 0, 30))
    c.circle(120, 120, 100, fill='#ffffff')
    c.circle(120, 120, 84, fill='#f4f1ea')
    egg(c, rng, 120, 118, 70)
    c.speckle_in(rng, 120, 118, 60, 30, ['#2a2522'], 0.6, 1.2)
    herbs(c, rng, 120, 118, 50, 6, (6, 9))
    c.save('fried_egg')


def guide_banner():
    rng = random.Random(89)
    c = Canvas(1600, 500, '#1f4e5a')
    line = (130, 190, 200, 90)
    for row in range(5):
        for col in range(14):
            x = col * 120 + (60 if row % 2 else 0) + rng.uniform(-10, 10)
            y = row * 110 + 40 + rng.uniform(-10, 10)
            T = local(x, y, rng.uniform(-0.8, 0.8))
            kind = (row * 3 + col) % 6
            if kind == 0:  # spoon
                c.poly(blob(*T(0, -22), 11, 15, 0), outline=line, width=3)
                c.line([T(0, -6), T(0, 34)], line, 3)
            elif kind == 1:  # fork
                c.line([T(0, -6), T(0, 34)], line, 3)
                for k in (-8, -3, 3, 8):
                    c.line([T(k, -30), T(k, -8)], line, 2.5)
                c.line([T(-8, -8), T(8, -8)], line, 3)
            elif kind == 2:  # whisk
                for k in (6, 11, 16):
                    c.poly(blob(*T(0, -12), k, 22, 0, n=30), outline=line, width=2.5)
                c.line([T(0, 10), T(0, 36)], line, 4)
            elif kind == 3:  # egg
                c.poly(
                    [
                        T(16 * math.cos(t), -4 + 20 * math.sin(t) * (1.15 if math.sin(t) < 0 else 0.9))
                        for t in [i * 0.2 for i in range(32)]
                    ],
                    outline=line,
                    width=3,
                )
            elif kind == 4:  # lemon slice
                c.circle(*T(0, 0), 20, outline=line, width=3)
                for k in range(6):
                    a = k * math.pi / 3
                    c.line([T(0, 0), T(15 * math.cos(a), 15 * math.sin(a))], line, 2)
            else:  # rolling pin
                c.poly([T(-28, -8), T(28, -8), T(28, 8), T(-28, 8)], outline=line, width=3)
                c.line([T(-42, 0), T(-28, 0)], line, 4)
                c.line([T(28, 0), T(42, 0)], line, 4)
    with c.soft(blur=20, alpha=0.5, dy=10) as s:
        s.rrect(330, 105, 1270, 395, 36, fill=255)
    c.rrect(330, 105, 1270, 395, 36, fill='#fbf6ec')
    c.text(800, 190, 'How to post a recipe', 'bold', 66, '#1f2933', 'mm')
    if has_arabic():
        c.text(800, 282, 'كيف تنشر وصفة', 'ar', 54, '#c0532f', 'mm', rtl=True)
    c.text(800, 352, 'a markdown cheat-sheet for the Kitchen', 'sans', 26, '#5e6470', 'mm')
    c.save('guide_banner')


def avatar(name, bg, draw):
    c = Canvas(256, 256, bg)
    rng = random.Random(name)
    for _ in range(18):
        c.circle(rng.uniform(0, 256), rng.uniform(0, 256), rng.uniform(10, 40), fill=(255, 255, 255, 18))
    draw(c)
    c.save(name, quality=85)


def pot_icon(c: Canvas):
    c.ellipse(128, 196, 80, 12, fill=(0, 0, 0, 50))
    c.rrect(58, 110, 198, 190, 30, fill='#fbf1e0')
    c.rect(58, 110, 198, 140, '#fbf1e0')
    c.rrect(48, 100, 208, 120, 10, fill='#f2dcb8')
    c.rrect(36, 124, 62, 140, 6, fill='#f2dcb8')
    c.rrect(194, 124, 220, 140, 6, fill='#f2dcb8')
    c.circle(128, 92, 9, fill='#f2dcb8')
    for k, x in enumerate((96, 128, 160)):
        c.line([(x + 6 * math.sin(y / 9 + k), y) for y in range(36, 80, 4)], (255, 255, 255, 200), 5)


def loaf_icon(c: Canvas):
    c.ellipse(128, 190, 86, 14, fill=(0, 0, 0, 50))
    c.poly(blob(128, 140, 88, 58, 0, p=2.4), fill='#c27b3c')
    c.poly(blob(124, 132, 76, 46, 0, p=2.4), fill='#d99355')
    for k in range(3):
        x = 92 + k * 36
        c.line([(x - 14, 118), (x + 14, 150)], '#f3dcb2', 6)


def main():
    print(f'writing to {OUT} (raqm: {RAQM}, arabic labels: {has_arabic()})')
    shakshuka_hero()
    shakshuka_step('shakshuka_onions', 1, 13, eggs=False)
    shakshuka_step('shakshuka_eggs', 2, 17, eggs=True)
    maqluba_flip()
    maqluba_layers()
    sourdough_loaf()
    sourdough_timeline()
    caramel_stages()
    caramel_crystallized()
    spice_flatlay()
    frying_setup()
    lentil_soup()
    fattoush()
    falafel_plate()
    fried_egg()
    guide_banner()
    avatar('avatar_salma', '#c8553d', pot_icon)
    avatar('avatar_theo', '#3d5a80', loaf_icon)
    total = sum(p.stat().st_size for p in OUT.glob('*.jpg'))
    print(f'total {total // 1024} KB')


if __name__ == '__main__':
    main()
