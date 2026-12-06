"""生成 Drawthings Studio 网页与 macOS 品牌图标。

在 macOS 上运行：python tools/make_icon.py（需要 Pillow 和系统 iconutil）。
"""

import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect x="4" y="4" width="56" height="56" rx="13" fill="#f45b40"/>
  <rect x="20" y="20" width="24" height="24" rx="3" fill="#fffaf4"/>
  <path d="M24 24h16v16H24z" fill="#f45b40"/>
  <path d="M34 17h13v14H34z" fill="#f45b40"/>
  <path d="M27 37l14-14" fill="none" stroke="#fffaf4" stroke-width="5" stroke-linecap="round"/>
  <circle cx="25.5" cy="38.5" r="2.5" fill="#fffaf4"/>
</svg>
"""


def render(size: int) -> Image.Image:
    # 以 4 倍分辨率绘制，再缩小以保留小尺寸图标的抗锯齿。
    scale = size * 4 / 64
    im = Image.new("RGBA", (size * 4, size * 4), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)

    def point(x, y):
        return (round(x * scale), round(y * scale))

    def line(points, width):
        points = [point(*p) for p in points]
        w = round(width * scale)
        draw.line(points, fill="#fffaf4", width=w, joint="curve")
        r = w / 2
        for x, y in points:
            draw.ellipse((round(x - r), round(y - r), round(x + r), round(y + r)), fill="#fffaf4")

    draw.rounded_rectangle((*point(4, 4), *point(60, 60)), radius=round(13 * scale), fill="#f45b40")
    # 圆角画框：保留右上开口，留出笔触空间。
    draw.rounded_rectangle(
        (*point(20, 20), *point(44, 44)), radius=round(3 * scale), outline="#fffaf4", width=round(4 * scale)
    )
    draw.rectangle((*point(34, 17), *point(47, 31)), fill="#f45b40")
    line([(27, 37), (41, 23)], 5)
    draw.ellipse((*point(23, 36), *point(28, 41)), fill="#fffaf4")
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
