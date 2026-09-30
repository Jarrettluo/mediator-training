"""生成 PWA 图标 - 纯 stdlib,不依赖 PIL。

输出 frontend/assets/icons/icon-{192,512}.png,与 manifest.json 引用一致。
设计:蓝色背景 + 白色"调解天平"图标(横梁 + 中央支点 + 两端秤盘)。
"""
import os
import struct
import zlib

OUT_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "frontend", "assets", "icons",
)
os.makedirs(OUT_DIR, exist_ok=True)


def _chunk(tag: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + tag
        + data
        + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def make_png(path: str, size: int) -> None:
    """写入 size×size 蓝色背景 + 白色天平的 PNG。"""
    bg = (29, 78, 216)   # #1d4ed8,与 theme.css --color-primary 一致
    fg = (255, 255, 255)
    cx = cy = size // 2
    beam_y = cy
    beam_x1 = cx - size // 3
    beam_x2 = cx + size // 3
    rod_y2 = cy + size // 4
    pan_r = size // 8

    # 调色板:0=背景,1=前景
    palette = bytes(bg) + bytes(fg)

    # 构造像素
    pixels = bytearray()
    for y in range(size):
        # 每行前置一个 filter byte(0=None)
        pixels.append(0)
        for x in range(size):
            # 1. 横梁 - 中央矩形
            on_beam = (beam_x1 <= x <= beam_x2) and abs(y - beam_y) <= max(2, size // 80)
            # 2. 中央支点
            on_pivot = ((x - cx) ** 2 + (y - beam_y) ** 2) <= (max(3, size // 50)) ** 2
            # 3. 左右立柱
            on_rod = (
                (abs(x - beam_x1) <= max(2, size // 80) and beam_y <= y <= rod_y2)
                or (abs(x - beam_x2) <= max(2, size // 80) and beam_y <= y <= rod_y2)
            )
            # 4. 左右秤盘 - 半圆
            on_pan = False
            for pan_cx in (beam_x1, beam_x2):
                dx, dy = x - pan_cx, y - rod_y2
                if pan_r - 2 <= dx <= pan_r + 2 and abs(dy) <= pan_r:
                    # 半圆判定
                    if dx * dx + dy * dy <= pan_r * pan_r:
                        on_pan = True
                        break

            pixels.append(1 if (on_beam or on_pivot or on_rod or on_pan) else 0)

    raw = bytes(pixels)
    compressed = zlib.compress(raw, 9)

    png = (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 3, 0, 0, 0))  # 8bit indexed
        + _chunk(b"PLTE", palette)
        + _chunk(b"IDAT", compressed)
        + _chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png)
    print(f"wrote {path} ({os.path.getsize(path)} bytes, {size}x{size})")


for s in (180, 192, 512):  # 180 = iOS apple-touch-icon 标准;192/512 = Android
    make_png(os.path.join(OUT_DIR, f"icon-{s}.png"), s)