#!/usr/bin/env python3
"""阶段 5 · 生成 PulsePlayer 应用图标 build/icon.ico（多尺寸 256/128/64/48/32/16）。

视觉：深空底 + 青蓝（#6c8cff）渐变脉冲波纹 + 中心亮点，与应用阶段 4 粒子视觉同调。
256px 基准绘制，Lanczos 重采样降档，抗锯齿由超采样（4x）保证。
"""
import math
import os
from PIL import Image, ImageDraw

SIZE = 256
SS = 4  # 超采样倍数
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "build")
OUT_ICO = os.path.join(OUT_DIR, "icon.ico")

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))

def draw_base() -> Image.Image:
    """超采样画布上绘制 4x 基准图"""
    s = SIZE * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # 深空底：圆角方形（右下略亮的径向感）
    radius = int(s * 0.22)
    for y in range(s):
        t = y / s
        color = lerp((13, 18, 28), (9, 12, 19), t)
        d.line([(0, y), (s, y)], fill=color + (255,))
    # 圆角掩膜
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1], radius=radius, fill=255)
    img.putalpha(mask)

    # 内辉光（中心向上偏）
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = s * 0.5, s * 0.42
    for r in range(int(s * 0.55), 0, -SS):
        alpha = int(38 * (1 - r / (s * 0.55)))
        gd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(108, 140, 255, alpha))
    img = Image.alpha_composite(img, glow)
    d = ImageDraw.Draw(img)

    # 脉冲波纹：三条同心圆弧（青蓝→白渐变），右上一缺口营造声波发射感
    cx, cy = s * 0.5, s * 0.5
    palette = [(242, 251, 255), (169, 189, 255), (108, 140, 255), (74, 95, 216)]
    for i, frac in enumerate((0.78, 0.56, 0.36)):
        r = s * 0.40 * frac / 0.78
        color = palette[i + 1] if i + 1 < len(palette) else palette[-1]
        w = int(s * 0.022)
        start = 100  # 弧段：约 200°（右上留缺口）
        end = 340
        d.arc([cx - r, cy - r, cx + r, cy + r], start, end, fill=color + (255,), width=w)

    # 中心脉冲点：白色亮核 + 光晕
    core = s * 0.055
    halo = s * 0.10
    d.ellipse([cx - halo, cy - halo, cx + halo, cy + halo], fill=(108, 140, 255, 110))
    d.ellipse([cx - core, cy - core, cx + core, cy + core], fill=(244, 248, 255, 255))
    return img

def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    base = draw_base()
    base = base.resize((SIZE, SIZE), Image.LANCZOS)  # 降回 1x 基准
    layers = [base.resize((x, x), Image.LANCZOS) for x in (128, 64, 48, 32, 16)]
    base.save(OUT_ICO, format="ICO", sizes=[(x, x) for x in (16, 32, 48, 64, 128, 256)], append_images=layers)
    print("written:", OUT_ICO)

    # 回读校验：多尺寸 ICO 头
    with open(OUT_ICO, "rb") as f:
        head = f.read(6)
        count = int.from_bytes(head[4:6], "little")
        sizes = []
        for i in range(count):
            f.seek(6 + i * 16)
            entry = f.read(16)
            w = entry[0]
            sizes.append(256 if w == 0 else w)
        print("ico entries:", count, "sizes:", sorted(sizes))
        assert count == 6, "应含 6 档尺寸"
        assert sorted(sizes) == [16, 32, 48, 64, 128, 256], "尺寸档不完整"
    print("icon check OK")

if __name__ == "__main__":
    main()
