#!/usr/bin/env python3
"""Transparent, reproducible runtime, peak memory (RSS), and parallel multi-VM benchmark runner for upx.
Compares up (LLVM -O3) and upx (Native JIT) against LuaJIT, Lua, Bun, Node.js (V8), Node-TS,
Deno, and Python 3 with strict stdout parity verification.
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
TIME_BIN = shutil.which("time") or "/usr/bin/time"


def measure(cmd, runs=7, warmup=2, cwd=None):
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
    rss_kb = 0
    if Path(TIME_BIN).exists():
        tr = subprocess.run([TIME_BIN, "-f", "%M"] + cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=60)
        for line in tr.stderr.strip().splitlines()[::-1]:
            if line.strip().isdigit():
                rss_kb = int(line.strip())
                break
    return round(statistics.median(times), 2), round(rss_kb / 1024.0, 2), out0


def build_candidates(td_p: Path, name: str, up_src: Path, js_src: Path, ts_src: Path, lua_src: Path, py_src: Path):
    up_bin = td_p / f"{name}_up_native"
    subprocess.run([UP_BIN, "build", "-O3", "-o", str(up_bin), str(up_src)], check=True, capture_output=True)
    cands = [
        ("up (LLVM -O3)", [str(up_bin)]),
        ("upx (JIT)", [UPX_BIN, "run", str(up_src)]),
    ]
    if shutil.which("luajit"):
        cands.append(("LuaJIT", ["luajit", str(lua_src)]))
    if shutil.which("lua"):
        cands.append(("Lua", ["lua", str(lua_src)]))
    if shutil.which("bun"):
        cands.append(("Bun", ["bun", "run", str(ts_src)]))
    cands.append(("Node.js (V8)", ["node", str(js_src)]))
    cands.append(("Node-TS", ["node", "--experimental-strip-types", str(ts_src)]))
    if shutil.which("deno"):
        cands.append(("Deno", ["deno", "run", "--quiet", str(ts_src)]))
    if shutil.which("python3"):
        cands.append(("Python 3.13", ["python3", str(py_src)]))
    return cands


def run_parallel_vm_benchmark(td_p: Path):
    """Benchmark running N isolated upx JIT VMs concurrently on up's M:N lightweight thread pool."""
    bench_src = td_p / "parallel_vm_bench.up"
    bench_bin = td_p / "parallel_vm_bench"
    bench_src.write_text('''import time
import os
import usParseSource from upx_parser
import bcCompileProgram, bcRun from bytecode
import jitRun from jit
import sandboxTrusted from sandbox

func runWorker(seed: int) -> int {
    src = "func work(base: int) -> int {\\n" +
        "    s = 0\\n" +
        "    for i in range(1000000) {\\n" +
        "        s += ((i + base) * 3) % 97\\n" +
        "    }\\n" +
        "    return s\\n" +
        "}\\n" +
        "func main() {\\n" +
        "    print(work(" + str(seed) + "))\\n" +
        "}\\n"
    p = usParseSource(src, "w.up")
    bc = bcCompileProgram(p, "w.up")
    outs = list<str>()
    jr = jitRun(bc, sandboxTrusted(), outs)
    if !jr.supported { _ = bcRun(bc, sandboxTrusted(), outs) }
    return outs[0].toInt()
}

func main() {
    args = os.args()
    n = 1
    if len(args) >= 2 { n = args[1].toInt() }
    t0 = time.nowNs()
    flows = list<upflow<int>>()
    for k in range(n) {
        flows.push(up runWorker(k))
    }
    total = 0
    for k in range(len(flows)) {
        total += down flows[k]
    }
    ms = float(time.nowNs() - t0) / 1000000.0
    print(str(n) + " " + str(total) + " " + str(ms))
}
''')
    env = os.environ.copy()
    env["UP_PATH"] = f"{ROOT.parent / 'src'}:{ROOT.parent.parent / 'src'}"
    r = subprocess.run([UP_BIN, "build", "-O3", "-o", str(bench_bin), str(bench_src)], env=env, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"parallel_vm_bench build failed:\n{r.stdout}\n{r.stderr}")

    par_res = {}
    for n in [1, 4, 8, 16]:
        ms, rss, out = measure([str(bench_bin), str(n)], runs=5, warmup=1)
        parts = out.split()
        inner_ms = round(float(parts[2]), 2) if len(parts) >= 3 else ms
        par_res[str(n)] = {"wall_ms": ms, "compute_ms": inner_ms, "peak_rss_mb": rss}
        print(f"[parallel_vm] {n:2d} isolated JIT VMs: wall={ms:6.2f} ms, compute={inner_ms:6.2f} ms, total_rss={rss:5.2f} MB")
    return par_res


def run_all_suites():
    runtime = {}
    memory = {}
    compute = {}
    with tempfile.TemporaryDirectory(prefix="upx_bench_") as td:
        td_p = Path(td)

        # Standard repository suites (copied into td_p for uniform local FS latency)
        for suite in ["fib_loop", "data_pipeline"]:
            sdir = ROOT / suite
            up_src = td_p / f"{suite}.up"; shutil.copy2(sdir / "main.up", up_src)
            js_src = td_p / f"{suite}.mjs"; shutil.copy2(sdir / "main.mjs", js_src)
            ts_src = td_p / f"{suite}.ts"; shutil.copy2(sdir / "main.ts", ts_src)
            lua_src = td_p / f"{suite}.lua"; shutil.copy2(sdir / "main.lua", lua_src)
            py_src = td_p / f"{suite}.py"; shutil.copy2(sdir / "main.py", py_src)

            cands = build_candidates(td_p, suite, up_src, js_src, ts_src, lua_src, py_src)
            expected = None
            suite_rt = {}
            suite_mem = {}
            for name, cmd in cands:
                ms, rss, out = measure(cmd, runs=7, warmup=2)
                if expected is None:
                    expected = out
                elif out != expected:
                    raise RuntimeError(f"Parity mismatch in {suite} for {name}: got {out!r}, expected {expected!r}")
                suite_rt[name] = ms
                suite_mem[name] = rss
                print(f"[{suite:13s}] {name:16s}: {ms:7.2f} ms | {rss:5.2f} MB (out={out})")
            runtime[suite] = suite_rt
            memory[suite] = suite_mem

        # Cold startup
        st_up = td_p / "start.up"; st_up.write_text("func main() {\n    print(1 + 2 * 3)\n}\n")
        st_js = td_p / "start.mjs"; st_js.write_text("console.log(1 + 2 * 3);\n")
        st_ts = td_p / "start.ts"; st_ts.write_text("const v: number = 1 + 2 * 3; console.log(v);\n")
        st_lua = td_p / "start.lua"; st_lua.write_text("print(1 + 2 * 3)\n")
        st_py = td_p / "start.py"; st_py.write_text("print(1 + 2 * 3)\n")
        st_cands = build_candidates(td_p, "startup", st_up, st_js, st_ts, st_lua, st_py)
        st_rt = {}
        st_mem = {}
        for name, cmd in st_cands:
            ms, rss, out = measure(cmd, runs=9, warmup=2)
            assert out == "7", f"startup mismatch {name}: {out}"
            st_rt[name] = ms
            st_mem[name] = rss
            print(f"[{'startup':13s}] {name:16s}: {ms:7.2f} ms | {rss:5.2f} MB")
        runtime["startup"] = st_rt
        memory["startup"] = st_mem

        # Steady-state compute suites (up LLVM, upx JIT, LuaJIT, Bun, Node.js, Python 3)
        heavy_specs = {
            "fib34": (
                "func fib(n: int) -> int {\n    if n <= 1 { return n }\n    return fib(n - 1) + fib(n - 2)\n}\nfunc main() {\n    print(fib(34))\n}\n",
                "function fib(n) { return n <= 1 ? n : fib(n - 1) + fib(n - 2); }\nconsole.log(fib(34));\n",
                "function fib(n: number): number { return n <= 1 ? n : fib(n - 1) + fib(n - 2); }\nconsole.log(fib(34));\n",
                "local function fib(n)\n  if n <= 1 then return n end\n  return fib(n - 1) + fib(n - 2)\nend\nprint(fib(34))\n",
                "def fib(n):\n    return n if n <= 1 else fib(n - 1) + fib(n - 2)\nprint(fib(34))\n",
            ),
            "loop10m": (
                "func main() {\n    s = 0\n    for i in range(10000000) {\n        s = s + (i * 3) % 97\n    }\n    print(s)\n}\n",
                "let s = 0;\nfor (let i = 0; i < 10000000; i++) { s += (i * 3) % 97; }\nconsole.log(s);\n",
                "let s: number = 0;\nfor (let i = 0; i < 10000000; i++) { s += (i * 3) % 97; }\nconsole.log(s);\n",
                "local s = 0\nfor i = 0, 9999999 do\n  s = s + (i * 3) % 97\nend\nprint(s)\n",
                "s = 0\nfor i in range(10000000):\n    s += (i * 3) % 97\nprint(s)\n",
            ),
            "pipe2m": (
                "func main() {\n    acc = 0\n    kept = 0\n    for i in range(2000000) {\n        if i % 3 == 0 {\n            acc = acc + (i * 7 + 13) % 1009\n            kept = kept + 1\n        }\n    }\n    print(acc + kept)\n}\n",
                "let acc = 0, kept = 0;\nfor (let i = 0; i < 2000000; i++) { if (i % 3 === 0) { acc += (i * 7 + 13) % 1009; kept++; } }\nconsole.log(acc + kept);\n",
                "let acc: number = 0, kept: number = 0;\nfor (let i = 0; i < 2000000; i++) { if (i % 3 === 0) { acc += (i * 7 + 13) % 1009; kept++; } }\nconsole.log(acc + kept);\n",
                "local acc, kept = 0, 0\nfor i = 0, 1999999 do\n  if i % 3 == 0 then\n    acc = acc + (i * 7 + 13) % 1009\n    kept = kept + 1\n  end\nend\nprint(acc + kept)\n",
                "acc = 0\nkept = 0\nfor i in range(2000000):\n    if i % 3 == 0:\n        acc += (i * 7 + 13) % 1009\n        kept += 1\nprint(acc + kept)\n",
            ),
            "fp5m": (
                "func main() {\n    x = 1.0\n    s = 0.0\n    for i in range(5000000) {\n        x = (x * 1.0000001 + 0.0000003) / (x + 1.0)\n        s = s + x\n    }\n    print(int(s))\n}\n",
                "let x = 1.0, s = 0.0;\nfor (let i = 0; i < 5000000; i++) { x = (x * 1.0000001 + 0.0000003) / (x + 1.0); s += x; }\nconsole.log(Math.trunc(s));\n",
                "let x: number = 1.0, s: number = 0.0;\nfor (let i = 0; i < 5000000; i++) { x = (x * 1.0000001 + 0.0000003) / (x + 1.0); s += x; }\nconsole.log(Math.trunc(s));\n",
                "local x, s = 1.0, 0.0\nfor i = 0, 4999999 do\n  x = (x * 1.0000001 + 0.0000003) / (x + 1.0)\n  s = s + x\nend\nprint(math.floor(s))\n",
                "x, s = 1.0, 0.0\nfor i in range(5000000):\n    x = (x * 1.0000001 + 0.0000003) / (x + 1.0)\n    s += x\nprint(int(s))\n",
            ),
            "sieve1m": (
                "func sieve(n: int) -> int {\n    flags = listFill(n, 1)\n    flags[0] = 0\n    flags[1] = 0\n    p = 2\n    while p * p < n {\n        if flags[p] == 1 {\n            j = p * p\n            while j < n {\n                flags[j] = 0\n                j += p\n            }\n        }\n        p += 1\n    }\n    cnt = 0\n    for i in range(n) { cnt += flags[i] }\n    return cnt\n}\nfunc main() {\n    print(sieve(1000000))\n}\n",
                "function sieve(n) {\n  const flags = new Int32Array(n).fill(1);\n  flags[0] = 0; flags[1] = 0;\n  for (let p = 2; p * p < n; p++) {\n    if (flags[p] === 1) { for (let j = p * p; j < n; j += p) flags[j] = 0; }\n  }\n  let cnt = 0;\n  for (let i = 0; i < n; i++) cnt += flags[i];\n  return cnt;\n}\nconsole.log(sieve(1000000));\n",
                "function sieve(n: number): number {\n  const flags = new Int32Array(n).fill(1);\n  flags[0] = 0; flags[1] = 0;\n  for (let p = 2; p * p < n; p++) {\n    if (flags[p] === 1) { for (let j = p * p; j < n; j += p) flags[j] = 0; }\n  }\n  let cnt = 0;\n  for (let i = 0; i < n; i++) cnt += flags[i];\n  return cnt;\n}\nconsole.log(sieve(1000000));\n",
                "local function sieve(n)\n  local flags = {}\n  for i = 0, n - 1 do flags[i] = 1 end\n  flags[0] = 0; flags[1] = 0\n  local p = 2\n  while p * p < n do\n    if flags[p] == 1 then\n      for j = p * p, n - 1, p do flags[j] = 0 end\n    end\n    p = p + 1\n  end\n  local cnt = 0\n  for i = 0, n - 1 do cnt = cnt + flags[i] end\n  return cnt\nend\nprint(sieve(1000000))\n",
                "def sieve(n):\n    flags = [1] * n\n    flags[0] = 0; flags[1] = 0\n    p = 2\n    while p * p < n:\n        if flags[p] == 1:\n            for j in range(p * p, n, p): flags[j] = 0\n        p += 1\n    return sum(flags)\nprint(sieve(1000000))\n",
            ),
        }
        for name, (cu, cjs, cts, clua, cpy) in heavy_specs.items():
            uf = td_p / f"{name}.up"; uf.write_text(cu)
            jf = td_p / f"{name}.mjs"; jf.write_text(cjs)
            tf = td_p / f"{name}.ts"; tf.write_text(cts)
            lf = td_p / f"{name}.lua"; lf.write_text(clua)
            pf = td_p / f"{name}.py"; pf.write_text(cpy)
            ub = td_p / f"{name}_native"
            subprocess.run([UP_BIN, "build", "-O3", "-o", str(ub), str(uf)], check=True, capture_output=True)

            hcands = [
                ("up (LLVM -O3)", [str(ub)]),
                ("upx (JIT)", [UPX_BIN, "run", str(uf)]),
            ]
            if shutil.which("luajit"):
                hcands.append(("LuaJIT", ["luajit", str(lf)]))
            if shutil.which("bun"):
                hcands.append(("Bun", ["bun", "run", str(tf)]))
            hcands.append(("Node.js (V8)", ["node", str(jf)]))
            if shutil.which("deno"):
                hcands.append(("Deno", ["deno", "run", "--quiet", str(tf)]))

            expected = None
            c_rt = {}
            for cname, cmd in hcands:
                ms, rss, out = measure(cmd, runs=7, warmup=2)
                if expected is None:
                    expected = out
                elif out != expected:
                    raise RuntimeError(f"Parity mismatch in {name} for {cname}: got {out!r}, expected {expected!r}")
                c_rt[cname] = ms
                print(f"[{name:13s}] {cname:16s}: {ms:7.2f} ms | {rss:5.2f} MB (out={out})")
            compute[name] = c_rt

        parallel_vm = run_parallel_vm_benchmark(td_p)

        # UpEngine persistent JIT tick throughput (1,000,000 sandboxed ticks)
        tick_src = td_p / "upengine_ticks.up"
        tick_bin = td_p / "upengine_ticks"
        tick_src.write_text('''import time
import UpEngine from interp
import sandboxStrict from sandbox

func main() {
    pol = sandboxStrict()
    pol.maxSteps = 50000
    eng = UpEngine("func onTick(dt: int) -> int { return (dt * 3 + 7) % 97 }", "ai.up", pol)
    t0 = time.nowNs()
    acc = 0
    for i in range(1000000) {
        acc += eng.callInt("onTick", i)
    }
    ns = time.nowNs() - t0
    eng.close()
    ms = float(ns) / 1000000.0
    ns_per = float(ns) / 1000000.0
    print(str(acc) + " " + str(ms) + " " + str(ns_per))
}
''')
        env = os.environ.copy()
        env["UP_PATH"] = f"{ROOT.parent / 'src'}:{ROOT.parent.parent / 'src'}"
        r = subprocess.run([UP_BIN, "build", "-O3", "-o", str(tick_bin), str(tick_src)], env=env, capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError(f"upengine_ticks build failed:\n{r.stdout}\n{r.stderr}")
        t_wall, t_rss, t_out = measure([str(tick_bin)], runs=5, warmup=1)
        t_parts = t_out.split()
        tick_ms = round(float(t_parts[1]), 2) if len(t_parts) >= 2 else t_wall
        ns_per_tick = round((tick_ms * 1000000.0) / 1000000.0, 1)
        upengine_ticks = {"ticks": 1000000, "compute_ms": tick_ms, "ns_per_tick": ns_per_tick, "peak_rss_mb": t_rss}
        print(f"[upengine_tick] 1M sandboxed persistent JIT ticks: {tick_ms:.2f} ms ({ns_per_tick:.1f} ns/tick, rss={t_rss:.2f} MB)")

    return {"runtime": runtime, "compute": compute, "memory": memory, "parallel_vm": parallel_vm, "upengine_ticks": upengine_ticks}


def main():
    data = run_all_suites()
    out_json = ROOT / "results.json"
    out_json.write_text(json.dumps(data, indent=2) + "\n")
    print(f"\nSaved benchmark results to {out_json}")


if __name__ == "__main__":
    main()
