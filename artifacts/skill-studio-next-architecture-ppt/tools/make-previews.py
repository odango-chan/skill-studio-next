"""Build PPT-size previews and the v0.6 -> PPT comparison board.

The architecture pixels come from Archify-exported assets (SVG/Viewer PNG);
this script only resizes, pads, and adds comparison captions.
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "artifacts" / "skill-studio-next-architecture-ppt"
PREVIEWS = OUT / "previews"
PREVIEWS.mkdir(parents=True, exist_ok=True)

MAIN = OUT / "01-overall-product-architecture-ppt.png"
VIEWER_FIGURE = (
    OUT
    / "evidence"
    / "sources"
    / "01-overall-product-architecture-ppt-archify-viewer-figure.png"
)
BASELINE_PNG = (
    ROOT
    / "artifacts"
    / "skill-studio-next-architecture-v0.6"
    / "01-overall-product-architecture.png"
)

FONT_REGULAR = r"C:\Windows\Fonts\msyh.ttc"
FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_BOLD if bold else FONT_REGULAR, size=size)


def save_resized(source: Path, width: int, height: int, target: Path) -> None:
    image = Image.open(source).convert("RGB")
    image.resize((width, height), Image.Resampling.LANCZOS).save(target, optimize=True)


def make_title_slide(source: Path, width: int, height: int, target: Path) -> None:
    image = Image.open(source).convert("RGB")
    background = image.getpixel((4, 4))
    slide = Image.new("RGB", (width, height), background)
    scale = height / image.height
    resized = image.resize(
        (round(image.width * scale), height), Image.Resampling.LANCZOS
    )
    slide.paste(resized, ((width - resized.width) // 2, 0))
    slide.save(target, optimize=True)


def make_comparison() -> None:
    baseline = Image.open(BASELINE_PNG).convert("RGB")
    new = Image.open(MAIN).convert("RGB")
    board_w, board_h = 2600, 1200
    board = Image.new("RGB", (board_w, board_h), "#f4f5f7")
    draw = ImageDraw.Draw(board)

    draw.text(
        (40, 28),
        "SKILL Studio Next 总体架构 · 原图与 PPT 专用版对比",
        fill="#111827",
        font=font(38, bold=True),
    )
    draw.text(
        (40, 86),
        "同一官方 v0.6 内容基线；不同画布比例、排版层级与字号投影。",
        fill="#5b6474",
        font=font(22),
    )

    target_h = 850
    base = baseline.copy()
    base.thumbnail((1200, target_h), Image.Resampling.LANCZOS)
    latest = new.copy()
    latest.thumbnail((1600, target_h), Image.Resampling.LANCZOS)
    base_x = 40
    new_x = base_x + base.width + 30
    top = 190

    draw.text(
        (base_x, 145),
        f"原图 v0.6  ·  {baseline.width}×{baseline.height}  ·  {baseline.width / baseline.height:.2f}:1",
        fill="#334155",
        font=font(24, bold=True),
    )
    draw.text(
        (new_x, 145),
        f"PPT 专用版  ·  {new.width}×{new.height}  ·  {new.width / new.height:.2f}:1",
        fill="#334155",
        font=font(24, bold=True),
    )
    board.paste(base, (base_x, top))
    board.paste(latest, (new_x, top))
    board.save(PREVIEWS / "00-before-after-comparison.png", optimize=True)


def main() -> None:
    make_title_slide(VIEWER_FIGURE, 1920, 1080, OUT / "01-overall-product-architecture-slide-with-title.png")
    make_title_slide(VIEWER_FIGURE, 3840, 2160, OUT / "01-overall-product-architecture-slide-with-title-4k.png")

    save_resized(MAIN, 1280, 720, PREVIEWS / "01-overall-product-architecture-ppt-1280x720.png")
    save_resized(MAIN, 960, 540, PREVIEWS / "01-overall-product-architecture-ppt-960x540.png")
    save_resized(
        OUT / "01-overall-product-architecture-slide-with-title.png",
        1280,
        720,
        PREVIEWS / "01-overall-product-architecture-slide-with-title-1280x720.png",
    )
    save_resized(
        OUT / "01-overall-product-architecture-slide-with-title.png",
        960,
        540,
        PREVIEWS / "01-overall-product-architecture-slide-with-title-960x540.png",
    )
    make_comparison()


if __name__ == "__main__":
    main()
