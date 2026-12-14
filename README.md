<p align="center">
  <img src="./docs/logo.svg" width="128" alt="upx logo" />
</p>

<h1 align="center">upx</h1>

<p align="center">
  A lightweight Bytecode VM and capability-sandboxed scripting engine for running <code>.up</code> programs directly.
</p>

<p align="center">
  <a href="https://github.com/KennethanCeyer/upx/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/KennethanCeyer/upx/ci.yml?branch=main&style=flat&label=CI&labelColor=222222" alt="CI" /></a>
  <a href="https://github.com/KennethanCeyer/upx/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-94%25-555555?style=flat&labelColor=222222" alt="Coverage 94%" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/KennethanCeyer/upx?style=flat&label=license&labelColor=222222&color=555555" alt="License" /></a>
  <a href="https://github.com/KennethanCeyer/up"><img src="https://img.shields.io/badge/built%20with-up%20LLVM%2018-555555?style=flat&labelColor=222222" alt="Built with up LLVM 18" /></a>
</p>

<p align="center">
  <img src="./docs/assets/demo_dark.svg#gh-dark-mode-only" width="680" alt="upx Bytecode VM and sandbox demo" />
  <img src="./docs/assets/demo_light.svg#gh-light-mode-only" width="680" alt="upx Bytecode VM and sandbox demo" />
</p>

<p align="center">
  <sub>Running a <code>.up</code> script, evaluating inline code, and blocking unauthorized file access with <code>--sandbox</code>. Recorded with <a href="https://github.com/KennethanCeyer/termrec">termrec</a>.</sub>
</p>

`upx` executes [up](https://github.com/KennethanCeyer/up) programs on a flat-register Bytecode VM with fast cold startup and zero garbage collection pauses. Use it to run `.up` scripts without compiling a native binary, or embed it inside host applications to run user plugins and game scripts with strict instruction and capability limits.

For JavaScript transpiling, `.upx` JSX compilation, and web bundling, see [uptrans](https://github.com/KennethanCeyer/uptrans).

## Quick Start

Build `upx` from source inside the `up` repository workspace:

```bash
UP_PATH=src:../src up build -O3 -o ~/.local/bin/upx src/main.up
```

Run a `.up` file directly or through `up --script`:

```bash
upx run app.up
up --script app.up
```

Evaluate a one-line expression or run tests inside `.up` files:

```bash
upx eval "range(1, 6)"
upx check src/
upx test tests/
```

Run untrusted scripts with filesystem, network, and step limits enabled:

```bash
upx run --sandbox --max-steps 50000 mod_script.up
```

## Examples

### Running `.up` Scripts Directly

Save the code below as `calc.up` and run it with either `up run calc.up` or `upx run calc.up`:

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

### Embedding the Sandboxed VM

Host applications written in `up` can compile a script once and call frame hooks repeatedly inside a `SandboxPolicy`:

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

## Benchmarks

Every runtime below executes the same workload with verified output parity (median of 5 runs after warmup, 7 runs for cold startup). `up (LLVM -O3)` and `upx (Bytecode VM)` run the exact same `main.up` source file.

<p align="center">
  <img src="./docs/assets/bench_runtime_dark.svg#gh-dark-mode-only" width="860" alt="up and upx runtime benchmarks" />
  <img src="./docs/assets/bench_runtime_light.svg#gh-light-mode-only" width="860" alt="up and upx runtime benchmarks" />
</p>

| Runtime | `fib(22) + 50k` (ms) | `data_pipeline` (ms) | Cold Startup (ms) |
| --- | ---: | ---: | ---: |
| `up` (LLVM -O3) | 3.23 | 3.22 | 4.16 |
| `upx` (Bytecode VM) | 28.39 | 10.31 | 6.15 |
| Bun 1.4.5 | 29.04 | 29.12 | 18.89 |
| Node.js (V8) | 64.42 | 67.02 | 37.70 |
| Node-TS (`--experimental-strip-types`) | 81.06 | 87.03 | 77.50 |
| Deno | 72.55 | 71.45 | 29.43 |
| LuaJIT | 8.99 | 9.54 | 6.23 |
| Lua | 13.40 | 10.98 | 7.91 |
| Python 3.13 | 46.99 | 42.87 | 19.28 |

Reproduce the benchmarks and charts locally from [`benchmarks/`](./benchmarks/):

```bash
python3 benchmarks/run.py && python3 benchmarks/render_charts.py
```

## Testing

Run the VM test suite with line coverage enabled:

```bash
UP_PATH=src:../src up test --coverage --cov-profile /tmp/upx.cov tests/
```

## License

Apache-2.0. See [LICENSE](./LICENSE).
