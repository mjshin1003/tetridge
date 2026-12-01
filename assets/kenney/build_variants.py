"""Tint Kenney's CC0 signs, boxes and character poses for the game palette."""
from pathlib import Path
import re

HERE = Path(__file__).parent

SIGN_SHADES = {
    "#353541": 0, "#AA5E39": .56, "#C66A3E": .7,
    "#DE7E4F": .9, "#FA9F72": 1.16,
}


def tint(source: str, target: str, shades: dict[str, float]) -> str:
    rgb = tuple(int(target[i : i + 2], 16) for i in (1, 3, 5))

    def recolor(match: re.Match[str]) -> str:
        old = match.group(1)
        shade = shades.get(old)
        if shade is None:
            return match.group(0)
        if shade == 0:
            return 'fill="#18394d"'
        if shade <= 1:
            values = (int(channel * shade + 24 * (1 - shade)) for channel in rgb)
        else:
            values = (int(channel * (2 - shade) + 255 * (shade - 1)) for channel in rgb)
        return 'fill="#' + ''.join(f'{max(0, min(255, value)):02x}' for value in values) + '"'

    return re.sub(r'fill="(#[0-9A-Fa-f]{6})"', recolor, source)


sign_source = (HERE / "sign.svg").read_text(encoding="utf-8")
for name, color in (("start", "#43c2bd"), ("goal", "#f2ba63")):
    (HERE / f"sign-{name}.svg").write_text(tint(sign_source, color, SIGN_SHADES), encoding="utf-8")

BOX_COLORS = {
    "I": "#35b7d5", "O": "#e9b948", "T": "#a37be8", "L": "#ef914d",
    "J": "#5f8fea", "S": "#45bc83", "Z": "#e66c84",
}


def mix(a: str, b: str, amount: float) -> str:
    first = [int(a[index:index + 2], 16) for index in (1, 3, 5)]
    second = [int(b[index:index + 2], 16) for index in (1, 3, 5)]
    return "#" + "".join(f"{round(x * (1 - amount) + y * amount):02X}" for x, y in zip(first, second))


box_source = (HERE / "block_empty.svg").read_text(encoding="utf-8")
for name, main in BOX_COLORS.items():
    shades = {
        "#FA9F72": mix(main, "#FFFFFF", .34),
        "#DE7E4F": main,
        "#9F5438": mix(main, "#26384D", .43),
        "#BD6341": mix(main, "#26384D", .25),
    }
    variant = box_source
    for old, new in shades.items():
        variant = variant.replace(f'fill="{old}"', f'fill="{new}"')
    (HERE / f"block_{name}.svg").write_text(variant, encoding="utf-8")

# Among Us-inspired colors on our existing Kenney character. Original green,
# pink and purple sprites stay unchanged for previously saved profiles.
CHARACTER_COLORS = {
    "red": "#C51111", "blue": "#132ED1", "orange": "#EF7D0E",
    "yellow": "#F5F557", "black": "#3F474E", "white": "#D6E0F0",
    "brown": "#71491E", "cyan": "#38FEDC", "lime": "#50EF39",
    "maroon": "#6B2F3C",
    "rose": "#ECC0D3", "banana": "#FFFEBE", "gray": "#708496",
    "tan": "#928776", "coral": "#EC7578",
}

for pose in ("front", "walk_a", "walk_b", "jump"):
    character_source = (HERE / f"character_green_{pose}.svg").read_text(encoding="utf-8")
    for name, main in CHARACTER_COLORS.items():
        shades = {
            "#24483F": mix(main, "#18212B", .65),
            "#3DB88D": mix(main, "#18212B", .28),
            "#4CC299": mix(main, "#18212B", .14),
            "#5DD4AA": main,
            "#7DDCBB": mix(main, "#FFFFFF", .25),
        }
        # Replace only body colors, including gradient stops, preserving eyes,
        # outlines, geometry and the original four animation poses.
        variant = re.sub(r"#[0-9A-Fa-f]{6}", lambda match: shades.get(match[0], match[0]), character_source)
        (HERE / f"character_{name}_{pose}.svg").write_text(variant, encoding="utf-8")
