#!/usr/bin/env python3
"""Transparent, reproducible runtime benchmark runner for upx (Bytecode VM).
Compares up (LLVM -O3) and upx (Bytecode VM) against Node.js (V8), Node-TS, Deno, Bun,
LuaJIT, Lua, and Python 3 with strict stdout parity verification.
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
        for suite in ["fib_loop", "data_pipeline"]:
            sdir = ROOT / suite
            up_src = sdir / "main.up"
            up_bin = td_p / f"{suite}_up_native"
            subprocess.run([UP_BIN, "build", "-O3", "-o", str(up_bin), str(up_src)], check=True, capture_output=True)

            candidates = [
                ("up (LLVM -O3)", [str(up_bin)]),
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


def main():
    data = {"runtime": run_runtime_suites()}
    out_json = ROOT / "results.json"
    out_json.write_text(json.dumps(data, indent=2) + "\n")
    print(f"\nSaved runtime benchmark results to {out_json}")


if __name__ == "__main__":
    main()
