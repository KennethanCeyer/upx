#!/usr/bin/env python3
"""Transparent, reproducible benchmark runner for upx (native interpreter + web V8 + bundler).
Compares upx against Node (V8), Node-TS, Deno, Bun (if installed), Lua, LuaJIT, Python 3,
and Webpack 5 / Vite for web bundling with strict stdout parity verification.
"""
import json
import os
import shutil
import statistics
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
UPX_BIN = shutil.which("upx") or str(Path.home() / ".local/bin/upx")
UP_BIN = shutil.which("up") or str(Path.home() / ".local/bin/up")
WEBPACK_BIN = shutil.which("webpack") or "/tmp/upx_bench_tools/node_modules/.bin/webpack"
VITE_BIN = shutil.which("vite") or "/tmp/upx_bench_tools/node_modules/.bin/vite"


def measure(cmd, runs=5, warmup=1, cwd=None):
    env = os.environ.copy()
    env["NO_COLOR"] = "1"
    out0 = None
    for _ in range(warmup):
        r = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            raise RuntimeError(f"failed: {cmd}\n{r.stdout}\n{r.stderr}")
        out0 = r.stdout.strip()
    times = []
    for _ in range(runs):
        t0 = time.perf_counter()
        r = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=60)
        dt = (time.perf_counter() - t0) * 1000.0
        if r.returncode != 0:
            raise RuntimeError(f"failed: {cmd}\n{r.stdout}\n{r.stderr}")
        times.append(dt)
    return round(statistics.median(times), 2), out0


def run_runtime_suites():
    results = {}
    with tempfile.TemporaryDirectory(prefix="upx_bench_") as td:
        td_p = Path(td)
        # 1. Compute suites: fib_loop and data_pipeline (100% isomorphic .up shared across up, upx interp, upx web/V8)
        for suite in ["fib_loop", "data_pipeline"]:
            sdir = ROOT / suite
            up_src = sdir / "main.up"
            # Compile native binary via up (LLVM -O3) from the EXACT same main.up
            up_bin = td_p / f"{suite}_up_native"
            subprocess.run([UP_BIN, "build", "-O3", "-o", str(up_bin), str(up_src)], check=True, capture_output=True)
            # Emit JS via upx for upx (V8 web target) from the EXACT same main.up
            upx_js = td_p / f"{suite}_upx.mjs"
            subprocess.run([UPX_BIN, "emit-js", str(up_src), "-o", str(upx_js), "--no-sourcemap"], check=True, capture_output=True)

            candidates = [
                ("up (LLVM -O3)", [str(up_bin)]),
                ("upx (web/V8)", ["node", str(upx_js)]),
                ("upx (Bytecode VM)", [UPX_BIN, "run", str(up_src)]),
                ("Node.js (V8)", ["node", str(sdir / "main.mjs")]),
                ("Node-TS", ["node", "--experimental-strip-types", str(sdir / "main.ts")]),
            ]
            if shutil.which("deno"):
                candidates.append(("Deno", ["deno", "run", "--quiet", str(sdir / "main.ts")]))
            if shutil.which("bun"):
                candidates.append(("Bun", ["bun", "run", str(sdir / "main.ts")]))
            if shutil.which("luajit"):
                candidates.append(("LuaJIT", ["luajit", str(sdir / "main.lua")]))
            if shutil.which("lua"):
                candidates.append(("Lua", ["lua", str(sdir / "main.lua")]))
            if shutil.which("python3"):
                candidates.append(("Python 3.13", ["python3", str(sdir / "main.py")]))

            expected = None
            suite_res = {}
            for name, cmd in candidates:
                ms, out = measure(cmd, runs=5, warmup=1)
                if expected is None:
                    expected = out
                elif out != expected:
                    raise RuntimeError(f"Parity mismatch in {suite} for {name}: got {out!r}, expected {expected!r}")
                suite_res[name] = ms
                print(f"[{suite}] {name:20s}: {ms:8.2f} ms (out={out})")
            results[suite] = suite_res

        # 2. Cold startup latency suite (small isomorphic .up script)
        st_up = td_p / "start.up"
        st_js = td_p / "start.mjs"
        st_ts = td_p / "start.ts"
        st_lua = td_p / "start.lua"
        st_py = td_p / "start.py"
        st_up.write_text("func main() {\n    print(1 + 2 * 3)\n}\n")
        st_js.write_text("console.log(1 + 2 * 3);\n")
        st_ts.write_text("const v: number = 1 + 2 * 3; console.log(v);\n")
        st_lua.write_text("print(1 + 2 * 3)\n")
        st_py.write_text("print(1 + 2 * 3)\n")
        st_up_bin = td_p / "start_up_native"
        subprocess.run([UP_BIN, "build", "-O3", "-o", str(st_up_bin), str(st_up)], check=True, capture_output=True)

        startup_cands = [
            ("up (LLVM -O3)", [str(st_up_bin)]),
            ("upx (Bytecode VM)", [UPX_BIN, "run", str(st_up)]),
            ("Node.js (V8)", ["node", str(st_js)]),
            ("Node-TS", ["node", "--experimental-strip-types", str(st_ts)]),
        ]
        if shutil.which("deno"):
            startup_cands.append(("Deno", ["deno", "run", "--quiet", str(st_ts)]))
        if shutil.which("bun"):
            startup_cands.append(("Bun", ["bun", "run", str(st_ts)]))
        if shutil.which("luajit"):
            startup_cands.append(("LuaJIT", ["luajit", str(st_lua)]))
        if shutil.which("lua"):
            startup_cands.append(("Lua", ["lua", str(st_lua)]))
        if shutil.which("python3"):
            startup_cands.append(("Python 3.13", ["python3", str(st_py)]))

        st_res = {}
        for name, cmd in startup_cands:
            ms, out = measure(cmd, runs=7, warmup=1)
            assert out == "7", f"startup mismatch {name}: {out}"
            st_res[name] = ms
            print(f"[startup] {name:20s}: {ms:8.2f} ms")
        results["startup"] = st_res
    return results


def run_bundler_suite():
    """Benchmark bundling 50 interconnected modules + CSS + SVG asset + Source Map v3:
    upx web bundle (native) vs Webpack 5 (production + source-map).
    """
    results = {}
    with tempfile.TemporaryDirectory(prefix="upx_wb_bench_") as td:
        td_p = Path(td)
        us_src = td_p / "us_proj" / "src"
        js_src = td_p / "js_proj" / "src"
        us_src.mkdir(parents=True)
        js_src.mkdir(parents=True)

        svg = "<!-- icon --><svg xmlns='http://www.w3.org/2000/svg' width='24' height='24'><circle cx='12' cy='12' r='10'/></svg>"
        css = "/* bench */\n.badge { background: url('./icon.svg'); color: #111; padding: 8px; }\n"
        (us_src / "icon.svg").write_text(svg)
        (us_src / "style.css").write_text(css)
        (js_src / "icon.svg").write_text(svg)
        (js_src / "style.css").write_text(css)

        num_mods = 50
        for i in range(num_mods):
            if i == 0:
                (us_src / f"m{i}.up").write_text(f"export func calc{i}(x: int) -> int {{ return x + {i + 1} }}\n")
                (js_src / f"m{i}.js").write_text(f"export function calc{i}(x) {{ return x + {i + 1}; }}\n")
            else:
                (us_src / f"m{i}.up").write_text(
                    f"import {{ calc{i-1} }} from './m{i-1}'\nexport func calc{i}(x: int) -> int {{ return calc{i-1}(x) + {i + 1} }}\n"
                )
                (js_src / f"m{i}.js").write_text(
                    f"import {{ calc{i-1} }} from './m{i-1}.js';\nexport function calc{i}(x) {{ return calc{i-1}(x) + {i + 1}; }}\n"
                )

        (us_src / "entry.up").write_text(
            f"import './style.css'\nimport {{ calc{num_mods-1} }} from './m{num_mods-1}'\nconsole.log(calc{num_mods-1}(10))\n"
        )
        (js_src / "entry.js").write_text(
            f"import {{ calc{num_mods-1} }} from './m{num_mods-1}.js';\nconsole.log(calc{num_mods-1}(10));\n"
        )

        # 1. upx web bundle (native, with CSS + SVG inline + Source Map v3)
        us_out = td_p / "us_dist" / "bundle.js"
        ms_upx, _ = measure([UPX_BIN, "web", "bundle", str(us_src / "entry.up"), "-o", str(us_out), "--sourcemap", "--minify"], runs=5, warmup=1)
        out_upx = subprocess.run(["node", str(us_out)], capture_output=True, text=True, check=True).stdout.strip()
        upx_size = us_out.stat().st_size
        results["upx web bundle"] = {"time_ms": ms_upx, "bundle_bytes": upx_size, "output": out_upx}
        print(f"[bundler 50 mods] upx web bundle      : {ms_upx:8.2f} ms  ({upx_size} B, out={out_upx})")

        # 2. Webpack 5 (production + source-map)
        if Path(WEBPACK_BIN).exists():
            wp_cfg = td_p / "js_proj" / "webpack.config.cjs"
            wp_out_dir = td_p / "wp_dist"
            wp_cfg.write_text(f"""
module.exports = {{
  mode: 'production',
  devtool: 'source-map',
  entry: './src/entry.js',
  output: {{ path: {json.dumps(str(wp_out_dir))}, filename: 'bundle.js' }},
}};
""")
            ms_wp, _ = measure([WEBPACK_BIN, "--config", str(wp_cfg)], runs=5, warmup=1, cwd=str(td_p / "js_proj"))
            out_wp = subprocess.run(["node", str(wp_out_dir / "bundle.js")], capture_output=True, text=True, check=True).stdout.strip()
            assert out_wp == out_upx, f"bundler parity mismatch: {out_wp} vs {out_upx}"
            wp_size = (wp_out_dir / "bundle.js").stat().st_size
            results["Webpack 5"] = {"time_ms": ms_wp, "bundle_bytes": wp_size, "output": out_wp}
            print(f"[bundler 50 mods] Webpack 5           : {ms_wp:8.2f} ms  ({wp_size} B, out={out_wp})")

        # 3. Vite / Rollup (if installed)
        if Path(VITE_BIN).exists():
            vt_cfg = td_p / "js_proj" / "vite.config.mjs"
            vt_out = td_p / "vt_dist"
            vt_cfg.write_text(f"""
export default {{
  build: {{
    outDir: {json.dumps(str(vt_out))},
    sourcemap: true,
    lib: {{ entry: 'src/entry.js', formats: ['es'], fileName: () => 'bundle.js' }}
  }}
}};
""")
            ms_vt, _ = measure([VITE_BIN, "build", "--config", str(vt_cfg)], runs=5, warmup=1, cwd=str(td_p / "js_proj"))
            out_vt = subprocess.run(["node", str(vt_out / "bundle.js")], capture_output=True, text=True, check=True).stdout.strip()
            assert out_vt == out_upx
            vt_size = (vt_out / "bundle.js").stat().st_size
            results["Vite 6"] = {"time_ms": ms_vt, "bundle_bytes": vt_size, "output": out_vt}
            print(f"[bundler 50 mods] Vite 6              : {ms_vt:8.2f} ms  ({vt_size} B, out={out_vt})")

    return results


def main():
    data = {
        "runtime": run_runtime_suites(),
        "bundler": run_bundler_suite(),
    }
    out_json = ROOT / "results.json"
    out_json.write_text(json.dumps(data, indent=2))
    print(f"\nSaved benchmark results to {out_json}")


if __name__ == "__main__":
    main()
