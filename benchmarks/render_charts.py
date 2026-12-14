#!/usr/bin/env python3
"""Generate monochrome Light/Dark SVG benchmark charts matching up's exact visual design."""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT.parent / "docs" / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)


def fmt_ms(v: float) -> str:
    if v >= 1000.0:
        return f"{v / 1000.0:.2f} s"
    return f"{v:.1f} ms"


def render_svg(title: str, subtitle: str, panels: list, dark: bool, out_path: Path):
    bg = "#0d1117" if dark else "#ffffff"
    fg = "#f3f4f6" if dark else "#111827"
    muted = "#9ca3af" if dark else "#6b7280"
    grid = "#1f2937" if dark else "#e5e7eb"
    axis = "#e5e7eb" if dark else "#111827"
    bar_hi = "#f3f4f6" if dark else "#111827"
    bar_bg1 = "#161b22" if dark else "#f3f4f6"
    bar_bg2 = "#1c2128" if dark else "#e5e7eb"
    bar_stroke = "#d1d5db" if dark else "#374151"

    cols = 2 if len(panels) > 1 else 1
    rows = math.ceil(len(panels) / cols)
    panel_w = 450
    max_items = max((len(it) for _, it in panels), default=5)
    panel_h = max(140, 44 + max_items * 23)
    width = 48 + cols * panel_w + (cols - 1) * 24
    height = 84 + rows * panel_h

    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        "  <style>",
        f"    .title {{ font: 700 18px 'Gilroy', 'Plus Jakarta Sans', -apple-system, sans-serif; fill: {fg}; }}",
        f"    .sub {{ font: 400 12px 'Gilroy', 'Plus Jakarta Sans', -apple-system, sans-serif; fill: {muted}; }}",
        f"    .panel {{ font: 700 13px 'Gilroy', 'Plus Jakarta Sans', -apple-system, sans-serif; fill: {fg}; }}",
        f"    .lbl {{ font: 500 11px 'Roboto Mono', monospace; fill: {muted}; }}",
        f"    .lbl-hi {{ font: 700 11px 'Roboto Mono', monospace; fill: {fg}; }}",
        f"    .val {{ font: 500 11px 'Roboto Mono', monospace; fill: {muted}; }}",
        f"    .val-hi {{ font: 700 11px 'Roboto Mono', monospace; fill: {fg}; }}",
        "  </style>",
        f'  <rect width="{width}" height="{height}" rx="12" fill="{bg}"/>',
        f'  <text x="24" y="34" class="title">{title}</text>',
        f'  <text x="24" y="54" class="sub">{subtitle}</text>',
    ]

    for idx, (ptitle, items) in enumerate(panels):
        c = idx % cols
        r = idx // cols
        tx = 24 + c * (panel_w + 24)
        ty = 76 + r * panel_h
        max_v = max(v for _, v in items) if items else 1.0
        axis_x = 138
        bar_max = panel_w - axis_x - 86
        y_end = 26 + len(items) * 23

        lines.append(f'  <g transform="translate({tx},{ty})">')
        lines.append(f'    <text x="0" y="14" class="panel">{ptitle}</text>')
        for g_frac in (0.25, 0.5, 0.75, 1.0):
            gx = axis_x + g_frac * bar_max
            lines.append(f'    <line x1="{gx:.1f}" y1="24" x2="{gx:.1f}" y2="{y_end}" stroke="{grid}" stroke-width="1"/>')
        lines.append(f'    <line x1="{axis_x}" y1="24" x2="{axis_x}" y2="{y_end}" stroke="{axis}" stroke-width="2" stroke-linecap="round"/>')

        for bi, (name, val) in enumerate(items):
            y = 30 + bi * 23
            w = max(4.0, (val / max_v) * bar_max)
            is_upx = name.lower().startswith("upx") or name.lower().startswith("up ")
            lcls = "lbl-hi" if is_upx else "lbl"
            vcls = "val-hi" if is_upx else "val"
            fill = bar_hi if is_upx else (bar_bg1 if bi % 2 == 0 else bar_bg2)
            stroke = bar_hi if is_upx else bar_stroke
            lines.append(f'    <text x="{axis_x - 10}" y="{y + 10.5:.1f}" text-anchor="end" class="{lcls}">{name}</text>')
            lines.append(f'    <rect x="{axis_x}" y="{y}" width="{w:.1f}" height="13.5" rx="4.5" ry="4.5" fill="{fill}" stroke="{stroke}" stroke-width="1.5"/>')
            lines.append(f'    <text x="{axis_x + w + 8:.1f}" y="{y + 10.5:.1f}" class="{vcls}">{fmt_ms(val)}</text>')
        lines.append("  </g>")

    lines.append("</svg>")
    out_path.write_text("\n".join(lines) + "\n")


def main():
    data = json.loads((ROOT / "results.json").read_text())
    rt = data["runtime"]
    rt_panels = [
        ("fib(22) + 50k loop (lower is faster)", list(rt["fib_loop"].items())),
        ("data pipeline (lower is faster)", list(rt["data_pipeline"].items())),
        ("cold startup latency (lower is faster)", list(rt["startup"].items())),
    ]
    render_svg(
        "up & upx Isomorphic Runtime Benchmarks",
        "Identical .up source across up (LLVM -O3), upx (web/V8), upx (Bytecode VM) vs Bun, Node V8, Node-TS, Deno, Lua, LuaJIT, Python",
        rt_panels,
        dark=True,
        out_path=ASSETS / "bench_runtime_dark.svg",
    )
    render_svg(
        "up & upx Isomorphic Runtime Benchmarks",
        "Identical .up source across up (LLVM -O3), upx (web/V8), upx (Bytecode VM) vs Bun, Node V8, Node-TS, Deno, Lua, LuaJIT, Python",
        rt_panels,
        dark=False,
        out_path=ASSETS / "bench_runtime_light.svg",
    )

    bd = data["bundler"]
    bd_panels = [
        ("50-module bundle + CSS + SVG + Source Map v3", [(k, v["time_ms"]) for k, v in bd.items()]),
    ]
    render_svg(
        "upx Web Bundler vs Webpack & Vite",
        "Cold bundle time on 50 interconnected modules with CSS, SVG asset processing, and Source Map v3",
        bd_panels,
        dark=True,
        out_path=ASSETS / "bench_bundler_dark.svg",
    )
    render_svg(
        "upx Web Bundler vs Webpack & Vite",
        "Cold bundle time on 50 interconnected modules with CSS, SVG asset processing, and Source Map v3",
        bd_panels,
        dark=False,
        out_path=ASSETS / "bench_bundler_light.svg",
    )
    print("Rendered monochrome Light/Dark SVG benchmark charts to", ASSETS)


if __name__ == "__main__":
    main()
