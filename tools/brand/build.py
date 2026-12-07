"""Beckhome logo (Entwurf 1 "Haus-Monogramm"): writes the SVG files of the logo and the app icons.

Schrift wird in Pfade umgewandelt, die Dateien brauchen also keine Webfonts.
  pip install fonttools uharfbuzz
  python3 tools/brand/build.py          # SVGs in public/icons + guest-site, inline Zeichen in tools/brand/mark.svg
  node tools/brand/raster.js            # PNG-Icons aus den SVGs (Playwright)
Fonts (Google Fonts, OFL) are downloaded to tools/brand/.fonts on first run.
"""
import os, urllib.request
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
FD = os.path.join(HERE, '.fonts')
FONTS = {
    'serif.ttf': 'https://fonts.gstatic.com/s/instrumentserif/v5/jizBRFtNs2ka5fXjeivQ4LroWlx-2zI.ttf',
    'sans.ttf': 'https://fonts.gstatic.com/s/hankengrotesk/v12/ieVq2YZDLWuGJpnzaiwFXS9tYvBRzyFLlZg_f_NcgWZa4Q.ttf',
}
os.makedirs(FD, exist_ok=True)
for fn, url in FONTS.items():
    if not os.path.exists(os.path.join(FD, fn)):
        urllib.request.urlretrieve(url, os.path.join(FD, fn))

PAPER, INK, RUST, RUST_LIGHT = '#f5f0e8', '#1f1c18', '#8a4b2a', '#d4925f'


class Font:
    def __init__(self, fn):
        p = os.path.join(FD, fn)
        self.tt = TTFont(p)
        self.gs = self.tt.getGlyphSet()
        self.upm = self.tt['head'].unitsPerEm
        self.hb = hb.Font(hb.Face(hb.Blob.from_file_path(p)))
        self.order = self.tt.getGlyphOrder()

    def path(self, text, x, y, size, anchor='start', track=0.0):
        """SVG path data of the text, baseline at y. Returns (d, width)."""
        buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties()
        hb.shape(self.hb, buf, {'kern': True, 'liga': True})
        s = size / self.upm
        glyphs, adv = [], 0
        for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
            glyphs.append((self.order[info.codepoint], adv + pos.x_offset * s, pos.y_offset * s))
            adv += pos.x_advance * s + track
        w = adv - track
        if anchor == 'middle': x -= w / 2
        d = []
        for name, gx, gy in glyphs:
            pen = SVGPathPen(self.gs, ntos=lambda v: ('%.2f' % v).rstrip('0').rstrip('.'))
            self.gs[name].draw(TransformPen(pen, (s, 0, 0, -s, x + gx, y - gy)))
            d.append(pen.getCommands())
        return ''.join(d), w


serif, sans = Font('serif.ttf'), Font('sans.ttf')


def f(v):
    return ('%.2f' % v).rstrip('0').rstrip('.')


def mark(cx, cy, size, house, b, weight=0.045, cls=False):
    """House outline with chimney and a serif B. size = width of the house."""
    w = size; h = size * 1.05
    x0, x1 = cx - w / 2, cx + w / 2
    top = cy - h / 2; eave = top + w * 0.42; bot = cy + h / 2
    sw = size * weight
    ry = lambda x: top + (x - cx) / (w / 2) * (eave - top)
    chx = cx + w * 0.20; cw = w * 0.075; ctop = top + w * 0.05
    a_house = f' class="logo-house"' if cls else ''
    a_chim = f' class="logo-chimney"' if cls else ''
    a_b = f' class="logo-b"' if cls else ''
    out = (f'<path{a_house} d="M{f(x0)} {f(bot)}V{f(eave)}L{f(cx)} {f(top)}L{f(x1)} {f(eave)}V{f(bot)}" fill="none" '
           f'stroke="{house}" stroke-width="{f(sw)}" stroke-linecap="square"/>'
           f'<path{a_chim} d="M{f(chx)} {f(ry(chx) + sw * .3)}V{f(ctop)}H{f(chx + cw)}V{f(ry(chx + cw) + sw * .3)}Z" fill="{house}" stroke="none"/>')
    bsize = size * (0.78 if weight < .06 else 0.74)
    d, _ = serif.path('B', cx, bot - size * 0.08, bsize, 'middle')
    out += f'<path{a_b} d="{d}" fill="{b}"/>'
    box = (x0 - sw / 2, top - sw * 1.2, w + sw, h + sw * 1.7)
    return out, box


def svg(box, body, title=None):
    x, y, w, h = box
    t = f'<title>{title}</title>' if title else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{f(x)} {f(y)} {f(w)} {f(h)}" '
            f'width="{f(w)}" height="{f(h)}">{t}{body}</svg>\n')


def write(rel, text):
    p = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w').write(text)
    print('wrote', rel, len(text), 'bytes')


def logo(fg, acc):
    """Horizontal logo, tight box."""
    m, mb = mark(150, 150, 170, acc, fg)
    t, tw = serif.path('Beckhome', 285, 168, 120)
    s, sw = sans.path('FERIENWOHNUNG', 290, 222, 26, track=9.5)
    body = m + f'<path d="{t}" fill="{fg}"/><path d="{s}" fill="{acc}"/>'
    right = max(285 + tw, 290 + sw) + 6
    return svg((mb[0] - 4, mb[1] - 4, right - mb[0] + 8, mb[3] + 8), body, 'Ferienwohnung Beckhome')


def icon(S, bg, fg, acc, scale=0.58, radius=0, weight=0.06):
    rect = f'<rect width="{S}" height="{S}" rx="{f(radius)}" fill="{bg}"/>' if bg else ''
    m, _ = mark(S / 2, S / 2 + S * 0.01, S * scale, acc, fg, weight)
    return svg((0, 0, S, S), rect + m, 'Beckhome')


write('public/icons/logo.svg', logo(INK, RUST))
write('public/icons/logo-hell.svg', logo(PAPER, RUST_LIGHT))
# Favicon: bold strokes so it stays readable at 16-32 px
fav = icon(64, RUST, PAPER, PAPER, scale=0.70, radius=12, weight=0.085)
write('public/icons/favicon.svg', fav)
write('guest-site/favicon.svg', fav)
# Sources for the PNG icons (raster.js): full-bleed (maskable safe zone, iOS rounds itself)
write('tools/brand/out/icon.svg', icon(512, RUST, PAPER, PAPER, scale=0.56, weight=0.06))
write('tools/brand/out/badge.svg', icon(96, None, '#ffffff', '#ffffff', scale=0.80, weight=0.09))
# Inline mark for HTML (colours via CSS classes .logo-house / .logo-b)
m, box = mark(50, 52.5, 100, 'currentColor', 'currentColor', 0.055, cls=True)
write('tools/brand/mark.svg', svg(box, m))
# Inline word "Beckhome" for HTML (fill currentColor), sits next to the mark in the admin sidebar
d, w = serif.path('Beckhome', 0, 92, 120)
write('tools/brand/wordmark.svg', svg((-2, 2, w + 4, 93), f'<path d="{d}" fill="currentColor"/>'))
