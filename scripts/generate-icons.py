"""Generate the application mark and native toolbar bitmaps at multiple resolutions."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
SCALE = 4


def app_icon(size):
    image = Image.new("RGBA", (size * SCALE, size * SCALE))
    draw = ImageDraw.Draw(image)
    unit = size * SCALE / 64
    def points(values):
        return [(x * unit, y * unit) for x, y in values]
    draw.rounded_rectangle((2 * unit, 2 * unit, 62 * unit, 62 * unit),
                           radius=15 * unit, fill="#fb7299")
    # A single angular k, with its stem ending in a musical-note head.
    draw.polygon(points([(21, 14), (29, 14), (29, 29), (41, 18), (51, 18),
                         (36, 32), (51, 49), (40, 49), (29, 36),
                         (29, 44), (21, 44)]), fill="white")
    draw.ellipse((14 * unit, 38 * unit, 29 * unit, 51 * unit), fill="white")
    return image.resize((size, size), Image.Resampling.LANCZOS)


ASSETS.mkdir(exist_ok=True)
app_icon(512).save(ASSETS / "kilikili.png")
app_icon(256).save(ASSETS / "kilikili.ico",
                   sizes=[(s, s) for s in [16, 20, 24, 32, 40, 48, 64, 128, 256]])

# Transparent Fluent-like transport glyphs let Windows draw themed toolbar buttons.
toolbar = ASSETS / "taskbar"
for theme, foreground, accent in [
    ("light", "#34343a", "#d64e78"),
    ("dark", "#f4f4f6", "#ff91b1"),
]:
  theme_dir = toolbar / theme
  theme_dir.mkdir(parents=True, exist_ok=True)
  for name in ["previous", "play", "pause", "next"]:
    image = Image.new("RGBA", (128, 128))
    draw = ImageDraw.Draw(image)
    def point(x, y):
        return (x * 4 + 16, y * 4 + 16)
    if name == "play":
        draw.polygon([point(6, 3), point(19, 12), point(6, 21)], fill=accent)
    elif name == "pause":
        draw.rounded_rectangle((*point(6, 4), *point(10, 20)), radius=5, fill=accent)
        draw.rounded_rectangle((*point(15, 4), *point(19, 20)), radius=5, fill=accent)
    elif name == "previous":
        draw.polygon([point(19, 4), point(10, 12), point(19, 20)], fill=foreground)
        draw.rounded_rectangle((*point(5, 4), *point(8, 20)), radius=4, fill=accent)
    else:
        draw.polygon([point(5, 4), point(14, 12), point(5, 20)], fill=foreground)
        draw.rounded_rectangle((*point(16, 4), *point(19, 20)), radius=4, fill=accent)
    image.resize((24, 24), Image.Resampling.LANCZOS).save(theme_dir / f"{name}.png")
