#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
应用图标生成器 —— 按「小Y助手」品牌规范绘制并提交全套平台图标。

品牌规范（来自品牌视觉手册）：
  · 科技蓝 #2E6BFF（主色）/ 深空灰 #1F2937 / 高级灰 #94A3B8 / 云白 #F7F9FC
  · 字标：几何化渐变蓝「Y」——斜切平行四边形三臂，右上臂深蓝实心，其余由深到浅渐变
  · 视觉：柔和蓝色渐变、简洁智能专业

构图：云白 squircle 底（带极淡蓝色渐变） + 居中几何渐变蓝 Y 字标。
产出：
  · client/build/resources/icon.png      （1024，通用 / Linux / 预览）
  · client/build/resources/icon.icns     （macOS，经 iconutil）
  · client/build/resources/icon.ico      （Windows）
  · docs/开发/icon-preview.png           （预览）

依赖：Python 3 + Pillow + numpy + macOS iconutil（仅生成 icns 时需要）。
用法：python3 scripts/generate-icon.py
"""

from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# ------------------------------------------------------------------ 路径
ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "client" / "build" / "resources"

# ------------------------------------------------------------------ 品牌色
DEEP = (0x2E, 0x6B, 0xFF)      # 科技蓝（Y 渐变深端）
DEEPER = (0x21, 0x57, 0xE8)    # 深蓝（右上臂实心，增加层次）
LIGHT = (0x8F, 0xB7, 0xFF)     # 渐变浅蓝端
LIGHTER = (0xB9, 0xD2, 0xFF)   # 下臂浅端
BG_TOP = (0xFF, 0xFF, 0xFF)    # 背景顶部：纯白
BG_BOTTOM = (0xE8, 0xF0, 0xFD)  # 背景底部：云白偏蓝

SS = 4                         # 超采样倍数（抗锯齿）
S = 1024                       # 逻辑尺寸

# ------------------------------------------------------------------ 工具
def squircle_mask(size: int, power: float = 4.2, inset: float = 0.02) -> Image.Image:
    """超椭圆（squircle）遮罩：比圆角矩形更接近 macOS 应用图标轮廓。"""
    a = np.linspace(-1, 1, size, dtype=np.float64)
    xx, yy = np.meshgrid(a, a)
    r = np.abs(xx) ** power + np.abs(yy) ** power
    edge = (1.0 - inset) ** power
    mask = np.clip((edge - r) / (edge * 0.03) + 0.5, 0, 1)
    return Image.fromarray((mask * 255).astype(np.uint8), "L")


def bar(p1, p2, w, shear):
    """等宽带子的四角；shear>0 令端点斜切，形成品牌感的平行四边形。"""
    p1 = np.array(p1, dtype=float)
    p2 = np.array(p2, dtype=float)
    d = p2 - p1
    d /= np.linalg.norm(d)
    n = np.array([-d[1], d[0]])
    sh = shear * w
    return [tuple(p1 + n * w / 2 + d * sh), tuple(p1 - n * w / 2 - d * sh),
            tuple(p2 - n * w / 2 - d * sh), tuple(p2 + n * w / 2 + d * sh)]


def gradient_bg(size: int) -> Image.Image:
    top = np.array(BG_TOP, dtype=np.float64)
    bot = np.array(BG_BOTTOM, dtype=np.float64)
    t = np.linspace(0, 1, size, dtype=np.float64)[:, None, None]
    arr = top[None, None, :] * (1 - t) + bot[None, None, :] * t
    arr = np.repeat(arr, size, axis=1)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def arm_poly(size: int, p1, p2, w, shear):
    """单条臂的多边形顶点（已按 size 缩放）。"""
    sc = size / S
    return [tuple(np.array(q) * sc) for q in bar(p1, p2, w, shear)]


def arm_gradient(size: int, p1, p2, c1, c2) -> Image.Image:
    """沿臂走向的线性渐变（p1 端 c1 → p2 端 c2）。"""
    sc = size / S
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float64)
    a, b = np.array(p1) * sc, np.array(p2) * sc
    axis = b - a
    denom = float(axis @ axis)
    t = ((xx - a[0]) * axis[0] + (yy - a[1]) * axis[1]) / denom
    t = np.clip(t, 0, 1)[..., None]
    col = np.array(c1, float) * (1 - t) + np.array(c2, float) * t
    return Image.fromarray(np.clip(col, 0, 255).astype(np.uint8), "RGB")


def arm_layer(size: int, p1, p2, w, shear, c1, c2) -> Image.Image:
    """单条臂：斜切平行四边形 + 沿走向的线性渐变（p1 端 c1 → p2 端 c2）。"""
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).polygon(arm_poly(size, p1, p2, w, shear), fill=255)
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    layer.paste(arm_gradient(size, p1, p2, c1, c2), (0, 0), m)
    return layer


def y_layers(size: int) -> Image.Image:
    """Y 字标：三臂共用一张整体遮罩 + 全场渐变，交汇处零接缝。"""
    # 端点（逻辑坐标）：右上臂深、下臂左倾收短
    A = (300, 306)     # 左上臂端
    B = (726, 268)     # 右上臂端
    C = (512, 556)     # 汇合中心
    D = (452, 774)     # 下端（左倾）
    w = 112
    shear = 0.24
    polys = [
        arm_poly(size, A, C, w, shear),   # 左上臂
        arm_poly(size, B, C, w, shear),   # 右上臂
        arm_poly(size, C, D, w, shear),   # 下臂
    ]
    mask = Image.new("L", (size, size), 0)
    dr = ImageDraw.Draw(mask)
    sc = size / S
    for poly in polys:
        dr.polygon(poly, fill=255)
    # 交汇处补一个与臂同宽的小菱形，填平三臂间的三角空隙
    cx, cy = C[0] * sc, C[1] * sc
    r = 56 * sc
    dr.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], fill=255)

    # 全场渐变：左下浅 → 右上深，再叠加右上臂加深区
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float64)
    p0 = np.array([260, 830]) * sc
    p1 = np.array([780, 200]) * sc
    axis = p1 - p0
    t = ((xx - p0[0]) * axis[0] + (yy - p0[1]) * axis[1]) / float(axis @ axis)
    t = np.clip(t, 0, 1)[..., None]
    col = np.array(LIGHT, float) * (1 - t) + np.array(DEEP, float) * t
    cx2, cy2, rx, ry = 726 * sc, 300 * sc, 220 * sc, 260 * sc
    g = np.clip(1 - (((xx - cx2) / rx) ** 2 + ((yy - cy2) / ry) ** 2), 0, 1)[..., None]
    col = col * (1 - g * 0.6) + np.array(DEEPER, float) * (g * 0.6)

    rgb = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8), "RGB")
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    layer.paste(rgb, (0, 0), mask)
    return layer


def compose(size: int = S) -> Image.Image:
    hs = size * SS
    # 背景 + squircle 圆角
    bg = gradient_bg(hs)
    bg.putalpha(squircle_mask(hs))
    # Y 字标（整体遮罩，零接缝）
    y = y_layers(hs)
    # 柔和投影
    base = np.array(bg).astype(np.float64)
    sa = np.array(y.getchannel("A")).astype(np.float64) * 0.16
    sa = np.array(Image.fromarray(sa.astype(np.uint8)).filter(ImageFilter.GaussianBlur(16 * SS))).astype(np.float64)
    base[..., :3] *= (1 - sa[..., None] / 255.0)
    bg = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), "RGBA")
    bg = Image.alpha_composite(bg, y)
    return bg.resize((size, size), Image.LANCZOS)


def main():
    RES.mkdir(parents=True, exist_ok=True)

    icon1024 = compose(1024)
    icon1024.save(RES / "icon.png", "PNG")
    preview = ROOT / "docs" / "开发" / "icon-preview.png"
    preview.parent.mkdir(parents=True, exist_ok=True)
    icon1024.save(preview, "PNG")
    print(f"[icon] 主图 -> {RES / 'icon.png'}")
    print(f"[icon] 预览 -> {preview}")

    # macOS iconset -> icns
    if subprocess.run(["which", "iconutil"], capture_output=True).returncode == 0:
        with tempfile.TemporaryDirectory() as td:
            iconset = Path(td) / "icon.iconset"
            iconset.mkdir()
            master = compose(1024)
            for sz in (16, 32, 64, 128, 256, 512):
                master.resize((sz, sz), Image.LANCZOS).save(iconset / f"icon_{sz}x{sz}.png")
                master.resize((sz * 2, sz * 2), Image.LANCZOS).save(iconset / f"icon_{sz}x{sz}@2x.png")
            out_icns = RES / "icon.icns"
            subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(out_icns)], check=True)
            print(f"[icon] macOS -> {out_icns}")

    # Windows ico（多尺寸）
    compose(256).save(RES / "icon.ico", "ICO",
                      sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print(f"[icon] Windows -> {RES / 'icon.ico'}")


if __name__ == "__main__":
    main()
