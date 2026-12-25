"""生成 Drawthings Studio 网页与 macOS 品牌图标。

在 macOS 上运行：python tools/make_icon.py（需要 Pillow 和系统 iconutil）。

图标设计：iOS app 图标式渐变 squircle（青→蓝→紫）+ 顶部玻璃高光，
白色笔触 + 圆点 + 四角火花（创作意象）。SVG / PNG / ICNS 同源于此。
"""

import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#38bdf8"/>
      <stop offset=".55" stop-color="#3b82f6"/>
      <stop offset="1" stop-color="#8b5cf6"/>
    </linearGradient>
    <linearGradient id="hl" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity=".30"/>
      <stop offset=".55" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <!-- iOS app 图标底：渐变 squircle + 玻璃高光 -->
  <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#bg)"/>
  <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#hl)"/>
  <!-- 笔触 -->
  <path d="M21 43 L36 28" fill="none" stroke="#ffffff" stroke-width="6.5" stroke-linecap="round"/>
  <circle cx="17.5" cy="46.5" r="3.2" fill="#ffffff"/>
  <!-- 创作火花 -->
  <path d="M43.5 14.5 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5 z" fill="#ffffff"/>
</svg>
"""

# 渐变三段色：青 → 蓝 → 紫（对角线性渐变）
_STOPS = ((56, 189, 248), (59, 130, 246), (139, 92, 246))


def _lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def _gradient(size):
    """对角三段线性渐变，低分辨率绘制后放大（渐变本身平滑，无需逐像素高分辨率）。"""
    n = 256
    im = Image.new("RGB", (n, n))
    px = im.load()
    for y in range(n):
        for x in range(n):
            t = (x + y) / (2 * (n - 1))
            if t < 0.5:
                c = _lerp(_STOPS[0], _STOPS[1], t * 2)
            else:
                c = _lerp(_STOPS[1], _STOPS[2], (t - 0.5) * 2)
            px[x, y] = c
    return im.resize((size, size), Image.Resampling.BICUBIC)


def _highlight(size):
    """顶部玻璃高光：白色、透明度自上而下衰减（55% 处归零）。"""
    n = 256
    im = Image.new("L", (n, n))
    px = im.load()
    for y in range(n):
        v = max(0, round(76 * (1 - y / (n * 0.55))))
        for x in range(n):
            px[x, y] = v
    return im.resize((size, size), Image.Resampling.BICUBIC)


def render(size: int) -> Image.Image:
    # 以 4 倍分辨率绘制，再缩小以保留小尺寸图标的抗锯齿。
    scale = size * 4 / 64
    s = size * 4
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)

    def point(x, y):
        return (round(x * scale), round(y * scale))

    def line(points, width):
        points = [point(*p) for p in points]
        w = round(width * scale)
        draw.line(points, fill="#ffffff", width=w, joint="curve")
        r = w / 2
        for x, y in points:
            draw.ellipse((round(x - r), round(y - r), round(x + r), round(y + r)), fill="#ffffff")

    # 底：渐变 squircle（2..62，圆角 15），再叠顶部高光，整体裁圆角。
    bg = _gradient(s).convert("RGBA")
    white = Image.new("RGBA", (s, s), (255, 255, 255, 255))
    bg.paste(white, (0, 0), _highlight(s))
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle((*point(2, 2), *point(62, 62)), radius=round(15 * scale), fill=255)
    im.paste(bg, (0, 0), mask)

    # 笔触 + 圆点 + 火花
    line([(21, 43), (36, 28)], 6.5)
    draw.ellipse((*point(14.3, 43.3), *point(20.7, 49.7)), fill="#ffffff")
    draw.polygon(
        [
            point(*p)
            for p in (
                (43.5, 14.5),
                (46, 20.5),
                (52, 23),
                (46, 25.5),
                (43.5, 31.5),
                (41, 25.5),
                (35, 23),
                (41, 20.5),
            )
        ],
        fill="#ffffff",
    )
    return im.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    (ROOT / "assets").mkdir(parents=True, exist_ok=True)
    (ROOT / "static/spa/brand-icon.svg").write_text(SVG, encoding="utf-8")
    render(1024).save(ROOT / "assets/icon_1024.png")
    with tempfile.TemporaryDirectory() as tmp:
        iconset = Path(tmp) / "Drawthings.iconset"
        iconset.mkdir()
        for size in (16, 32, 128, 256, 512):
            for suffix, pixels in (("", size), ("@2x", size * 2)):
                render(pixels).save(iconset / f"icon_{size}x{size}{suffix}.png")
        subprocess.run(
            ["iconutil", "-c", "icns", str(iconset), "-o", str(ROOT / "assets/Drawthings.icns")], check=True
        )
    print("已生成网页 SVG、1024px PNG 和 macOS ICNS")


if __name__ == "__main__":
    main()
