<p align="center">
  <img src="./docs/logo_dark.svg#gh-dark-mode-only" width="144" alt="upx logo" />
  <img src="./docs/logo_light.svg#gh-light-mode-only" width="144" alt="upx logo" />
</p>

<h1 align="center">upx</h1>

<p align="center">
  A native x86-64 JIT, portable register Bytecode VM, and capability-sandboxed scripting engine for <code>up</code>.
</p>

<p align="center">
  <a href="https://github.com/KennethanCeyer/upx/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/KennethanCeyer/upx/ci.yml?branch=main&style=flat&label=CI&labelColor=222222" alt="CI" /></a>
  <a href="https://github.com/KennethanCeyer/upx/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-93%25-555555?style=flat&labelColor=222222" alt="Coverage 93%" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/KennethanCeyer/upx?style=flat&label=license&labelColor=222222&color=555555" alt="License" /></a>
  <a href="https://github.com/KennethanCeyer/up"><img src="https://img.shields.io/badge/built%20with-up%20LLVM%2018-555555?style=flat&labelColor=222222" alt="Built with up LLVM 18" /></a>
</p>

<p align="center">
  <img src="./docs/assets/demo_dark.svg#gh-dark-mode-only" width="680" alt="upx execution and sandbox demo" />
  <img src="./docs/assets/demo_light.svg#gh-light-mode-only" width="680" alt="upx execution and sandbox demo" />
</p>

<p align="center">
  <sub>Running a <code>.up</code> script, evaluating inline code, and blocking unauthorized file access with <code>--sandbox</code>. Recorded with <a href="https://github.com/KennethanCeyer/termrec">termrec</a>.</sub>
</p>

`upx` runs [up](https://github.com/KennethanCeyer/up) programs directly without ahead-of-time native compilation. On Linux x86-64, hot loops and functions compile to native machine code through a pure `.up` method JIT (with W^X `mmap`/`mprotect` pages, SSE2 or AVX scalar float codegen, signed 64-bit magic-multiplier strength reduction, and hardware register allocation). On non-x86-64 CPUs (ARM64, Apple Silicon, RISC-V), non-Linux hosts, or when `--no-jit` / `UPX_NO_JIT=1` is passed, `upx` falls back automatically to its portable register Bytecode VM with identical output and sandbox checks.

For ES2022 JavaScript transpiling, `.upx` JSX compilation, and web bundling, see [uptrans](https://github.com/KennethanCeyer/uptrans).

## Quick Start

Build `upx` from source inside the `up` repository workspace:

```bash
UP_PATH=src:../src up build -O3 -o ~/.local/bin/upx src/main.up
```

Run a script, evaluate an expression, type-check a directory, or enforce sandbox limits:

```bash
upx run app.up
upx run --no-jit app.up
upx eval "range(1, 6)"
upx check src/
upx run --sandbox --max-steps 50000 mod_script.up
```

## Capabilities and Examples

<details>
<summary>CPU portability, tiering, and sandbox guarantees</summary>

- **Automatic architecture fallback:** `jitIsX86_64Linux()` checks `uname` before emitting x86-64 code, and float workloads check `cpuid`/`xgetbv` before emitting 3-operand AVX instructions. Unsupported hosts run on the portable register Bytecode VM (`bcRun`) with zero configuration.
- **Tiered entry gate:** Tiny straight-line scripts without loops or helper calls execute directly on the Bytecode VM, avoiding `mmap`/`mprotect` overhead on cold startup.
- **Enforced limits in JIT and VM:** Both the JIT and Bytecode VM enforce `SandboxPolicy` step budgets, maximum call depth, and division/modulo-by-zero traps, alongside filesystem, network, and process capability blocks.
- **Zero shared mutable globals:** Each `jitRun` / `UpEngine` invocation owns its own host context and executable page, allowing multiple isolated VMs to run concurrently across `up` lightweight threads.

</details>

<details>
<summary>Running isomorphic <code>.up</code> scripts directly</summary>

Save the code below as `calc.up` and run it with `upx run calc.up` or compile it natively with `up run calc.up`:

```up
func int.cube() -> int => this * this * this

func sumFloor(n: int) -> int {
    acc = 0
    for i in range(n) {
        acc += (i * 7) // 3
    }
    return acc
}

func main() {
    print((4).cube() + sumFloor(10))  # 166
}
```

</details>

<details>
<summary>Embedding sandboxed VMs and running isolated VMs in parallel</summary>

Host applications written in `up` can compile a script once and invoke frame hooks inside a `SandboxPolicy`:

```up
import UpEngine from interp
import sandboxStrict from sandbox

func runGameLoop() {
    pol = sandboxStrict()
    pol.maxSteps = 50000
    eng = UpEngine("""
func onTick(dt: int) -> int {
    return dt * 2
}
""", "ai.up", pol)
    for frame in range(60) {
        _ = eng.callInt("onTick", frame)
    }
}
```

Because each VM instance carries no global state, multiple isolated JIT VMs can run concurrently on `up`'s M:N `upflow` pool:

```up
import usParseSource from upx_parser
import bcCompileProgram from bytecode
import jitRun from jit
import sandboxTrusted from sandbox

func runIsolated(seed: int) -> int {
    src = "func main() { s = 0; for i in range(1000000) { s += ((i + " + str(seed) + ") * 3) % 97 }; print(s) }"
    bc = bcCompileProgram(usParseSource(src, "w.up"), "w.up")
    outs = list<str>()
    _ = jitRun(bc, sandboxTrusted(), outs)
    return outs[0].toInt()
}

func runBatch() -> int {
    flows = list<upflow<int>>()
    for k in range(16) { flows.push(up runIsolated(k)) }
    total = 0
    for k in range(len(flows)) { total += down flows[k] }
    return total
}
```

</details>

## Benchmarks

Every runtime below executes identical workloads with verified stdout parity on AMD Ryzen 9 3900X (Linux 5.15 WSL2, median of 7 runs after 2 warmups; Peak RSS measured with `/usr/bin/time -f %M`). `up (LLVM -O3)` and `upx (JIT)` run the same `.up` source file.

<p align="center">
  <img src="./docs/assets/bench_runtime_dark.svg#gh-dark-mode-only" width="860" alt="upx native x86-64 JIT compute benchmarks" />
  <img src="./docs/assets/bench_runtime_light.svg#gh-light-mode-only" width="860" alt="upx native x86-64 JIT compute benchmarks" />
</p>

<p align="center">
  <img src="./docs/assets/bench_memory_dark.svg#gh-dark-mode-only" width="860" alt="up and upx peak memory RSS benchmarks" />
  <img src="./docs/assets/bench_memory_light.svg#gh-light-mode-only" width="860" alt="up and upx peak memory RSS benchmarks" />
</p>

| Runtime | `fib(34)` (ms) | `10M int mod` (ms) | `2M pipeline` (ms) | `5M float` (ms) | Peak RSS (MB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `up` (LLVM -O3) | 19.73 | 7.76 | 5.08 | 26.54 | 1.4 - 1.6 |
| `upx` (JIT) | 28.78 | 18.54 | 9.75 | 31.09 | 3.2 - 3.4 |
| LuaJIT 2.1 | 53.02 | 21.85 | 20.49 | 30.37 | 2.3 - 2.5 |
| Bun | 59.57 | 36.78 | 29.08 | 50.87 | 22.9 - 32.5 |
| Node.js (V8) | 90.50 | 48.68 | 36.02 | 59.14 | 46.4 - 53.0 |
| Deno | 97.10 | 51.29 | 39.27 | 60.75 | 32.0 - 36.2 |

<details>
<summary>Cold startup, short-script latency, and parallel multi-VM scaling tables</summary>

### Short Scripts and Cold Startup

| Runtime | `fib(22) + 50k` (ms) | `data_pipeline` (ms) | Cold Startup (ms) | Startup RSS (MB) |
| --- | ---: | ---: | ---: | ---: |
| `up` (LLVM -O3) | 3.79 | 4.06 | 4.69 | 1.48 |
| `upx` (JIT) | 7.77 | 9.31 | 7.38 | 3.18 |
| LuaJIT 2.1 | 7.22 | 7.68 | 7.28 | 2.38 |
| Lua | 13.72 | 9.89 | 9.21 | 2.61 |
| Bun | 26.42 | 20.27 | 20.16 | 22.90 |
| Python 3.13 | 29.92 | 27.42 | 20.24 | 9.07 |
| Node.js (V8) | 37.20 | 33.20 | 31.65 | 46.36 |
| Deno | 41.21 | 36.61 | 40.10 | 31.97 |
| Node-TS (`--experimental-strip-types`) | 68.07 | 64.33 | 68.93 | 60.30 |

### Parallel Isolated JIT VMs (1M-iter loop per VM on M:N `upflow` threads)

| Concurrent Isolated VMs | Total Loop Iterations | In-Process Compute (ms) | Process Wall Time (ms) | Total Peak RSS (MB) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1,000,000 | 1.73 | 6.44 | 3.18 |
| 4 | 4,000,000 | 2.39 | 8.70 | 4.12 |
| 8 | 8,000,000 | 3.71 | 9.88 | 8.41 |
| 16 | 16,000,000 | 5.65 | 12.73 | 4.60 |

Reproduce all benchmarks and regenerate the charts locally from [`benchmarks/`](./benchmarks/):

```bash
python3 benchmarks/run.py && python3 benchmarks/render_charts.py
```

</details>

## Testing

Run the VM, JIT, sandbox, and CLI test suite with line coverage enabled:

```bash
UP_PATH=src:../src up test --coverage --cov-profile /tmp/upx.cov tests/
```

## License

Apache-2.0. See [LICENSE](./LICENSE).
