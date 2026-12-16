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
  <a href="https://github.com/KennethanCeyer/upx/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-95%25-555555?style=flat&labelColor=222222" alt="Coverage 95%" /></a>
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

`upx` runs [up](https://github.com/KennethanCeyer/up) programs directly without ahead-of-time native compilation. On Linux x86-64, hot loops and functions compile to native machine code through a pure `.up` method JIT (with W^X `mmap`/`mprotect` pages, SSE2 or AVX scalar float codegen, signed 64 bit magic-multiplier strength reduction, and hardware register allocation). On non-x86-64 CPUs (ARM64, Apple Silicon, RISC-V), non-Linux hosts, or when `--no-jit` / `UPX_NO_JIT=1` is passed, `upx` falls back automatically to its portable register Bytecode VM with identical output and sandbox checks.

For ES2022 JavaScript transpiling, `.upx` JSX compilation, and web bundling, see [uptrans](https://github.com/KennethanCeyer/uptrans). For VS Code syntax highlighting and LSP support (`kennethceyer.up-lang`), see the [VS Code Extension Guide](https://github.com/KennethanCeyer/up/blob/main/docs/editors/vscode.md).

## Quick Start

Build `upx` from source inside the `up` repository workspace:

```bash
UP_PATH=src:../src up build -O3 -o ~/.local/bin/upx src/main.up
```

Run the interactive REPL, execute a script, evaluate an expression, type-check a directory, or enforce sandbox limits:

```bash
upx                                # interactive REPL (type exit() to quit)
upx run app.up
upx run --no-jit app.up
upx debug app.up                   # interactive VM debugger (udb --vm)
upx debug --trace -b compute --batch "c; bt; lv; trace tree; jcmd vm; mem; q" app.up
upx eval "range(1, 6)"
upx check src/
upx run --sandbox --max-steps 50000 mod_script.up
```

## Capabilities and Examples

<details>
<summary>CPU portability, tiering, and sandbox guarantees</summary>

- **Automatic architecture fallback:** `jitIsX86_64Linux()` checks `uname` before emitting x86-64 code, and float workloads check `cpuid`/`xgetbv` before emitting 3 operand AVX instructions. Unsupported hosts run on the portable register Bytecode VM (`bcRun`) with zero configuration.
- **Tiered entry gate:** Tiny straight-line scripts without loops or helper calls execute directly on the Bytecode VM, avoiding `mmap`/`mprotect` overhead on cold startup.
- **Enforced limits in JIT and VM:** Both the JIT and Bytecode VM enforce `SandboxPolicy` step budgets, maximum call depth, and division/modulo-by-zero traps, alongside filesystem, network, and process capability blocks.
- **Zero shared mutable globals:** Each `jitRun` / `UpEngine` invocation owns its own host context and executable page, allowing multiple isolated VMs to run concurrently across `up` lightweight threads.

</details>

<details>
<summary>Running isomorphic <code>.up</code> scripts directly</summary>

Save the code below as `calc.up` and run it with `upx run calc.up` or compile it natively with `up run calc.up`:

```up
func int.cube() -> int => it * it * it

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
    outs = List<str>()
    _ = jitRun(bc, sandboxTrusted(), outs)
    return outs[0].toInt()
}

func runBatch() -> int {
    flows = List<UpFlow<int>>()
    for k in range(16) { flows.push(up runIsolated(k)) }
    total = 0
    for k in range(len(flows)) { total += down flows[k] }
    return total
}
```

</details>

## Benchmarks

Every runtime below executes identical workloads with verified stdout parity on an isolated, fixed-spec **GCP `n2-standard-8` (Intel Ice Lake Xeon @ 2.60 GHz, 8 vCPU, 31.3 GiB RAM, Ubuntu 24.04 LTS, Linux 7.0)** with OS page caches dropped (`sync && /proc/sys/vm/drop_caches`) before the suite (median of 7 runs after 2 warmups; Peak RSS measured via `/usr/bin/time -f %M`). Toolchains: `up 0.1.0` (LLVM 18 `-O3`), `upx` (x86-64 JIT), LuaJIT 2.1, Lua 5.4.6, Bun 1.4.5, Node.js v24.24.0, Deno 2.9.9, and Python 3.12.3. `up (LLVM -O3)` and `upx (JIT)` execute the exact same `.up` source file.

<p align="center">
  <img src="./docs/assets/bench_runtime_dark.svg#gh-dark-mode-only" width="860" alt="upx native x86-64 JIT compute benchmarks" />
  <img src="./docs/assets/bench_runtime_light.svg#gh-light-mode-only" width="860" alt="upx native x86-64 JIT compute benchmarks" />
</p>

<p align="center">
  <img src="./docs/assets/bench_memory_dark.svg#gh-dark-mode-only" width="860" alt="up and upx peak memory RSS benchmarks" />
  <img src="./docs/assets/bench_memory_light.svg#gh-light-mode-only" width="860" alt="up and upx peak memory RSS benchmarks" />
</p>

| Runtime | `fib(34)` (ms) | `10M int mod` (ms) | `2M pipeline` (ms) | `5M float` (ms) | `1M sieve` (ms) | Peak RSS (MB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `up` (LLVM -O3) | 17.27 | 5.96 | 2.92 | 34.17 | 7.64 | 1.4 - 9.1 |
| `upx` (JIT) | 28.06 | 14.29 | 4.63 | 35.40 | 10.10 | 3.4 - 11.1 |
| LuaJIT 2.1 | 51.20 | 15.97 | 6.83 | 35.03 | 10.74 | 2.5 - 10.5 |
| Bun 1.4.5 | 46.39 | 21.89 | 9.20 | 39.39 | 12.56 | 27.2 - 33.4 |
| Node.js v24 (V8) | 89.82 | 46.26 | 30.39 | 62.73 | 35.96 | 49.3 - 54.0 |
| Deno 2.9.9 | 73.10 | 34.12 | 18.65 | 48.61 | 23.32 | 30.3 - 37.3 |

<details>
<summary>Cold startup, short-script latency, persistent UpEngine ticks, and parallel multi-VM scaling tables</summary>

### Short Scripts and Cold Startup

| Runtime | `fib(22) + 50k` (ms) | `data_pipeline` (ms) | Cold Startup (ms) | Startup RSS (MB) |
| --- | ---: | ---: | ---: | ---: |
| `up` (LLVM -O3) | 1.08 | 1.00 | 0.99 | 1.43 |
| `upx` (JIT) | 2.22 | 1.92 | 1.39 | 3.29 |
| LuaJIT 2.1 | 1.69 | 1.29 | 1.18 | 2.39 |
| Lua 5.4.6 | 2.94 | 1.39 | 1.28 | 2.55 |
| Bun 1.4.5 | 5.92 | 4.58 | 3.97 | 19.64 |
| Python 3.12.3 | 22.60 | 15.84 | 15.08 | 10.01 |
| Node.js v24 (V8) | 25.65 | 25.35 | 24.26 | 43.80 |
| Deno 2.9.9 | 16.30 | 14.46 | 13.84 | 26.45 |
| Node-TS (`--experimental-strip-types`) | 61.24 | 62.68 | 58.51 | 58.34 |

### Persistent `UpEngine` Host Callbacks (Compile Once, Call Per Tick)

| Workload | Total Calls | Compute Time (ms) | Latency / Call | Peak RSS (MB) |
| --- | ---: | ---: | ---: | ---: |
| Sandboxed `eng.callInt("onTick", i)` | 1,000,000 | 109.54 | 109.5 ns (9.1M ticks/sec) | 3.66 |

### Parallel Isolated JIT VMs (1M iteration loop per VM on M:N `upflow` threads)

| Concurrent Isolated VMs | Total Loop Iterations | In-Process Compute (ms) | Process Wall Time (ms) | Total Peak RSS (MB) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1,000,000 | 2.18 | 3.22 | 3.11 |
| 4 | 4,000,000 | 4.24 | 4.12 | 3.98 |
| 8 | 8,000,000 | 5.80 | 5.91 | 4.23 |
| 16 | 16,000,000 | 8.28 | 9.75 | 4.48 |

Hardware metadata, toolchain versions, and raw results are checked into [`benchmarks/results.json`](./benchmarks/results.json). Reproduce all benchmarks and regenerate the charts locally from [`benchmarks/`](./benchmarks/):

```bash
up run benchmarks/run.up && up run benchmarks/render_charts.up
```

</details>

## Upgrading, Version Pinning & Environment Setup

`upx` never prints unsolicited auto-update banners during normal script runs. Instead, it provides deterministic commands for multi-version installs, per-project pinning (`.upx-version`, `upkg.toml`, `UPX_VERSION`), and per-environment shell configuration (`upx env`):

<p align="center">
  <img src="./docs/assets/upgrade-env-demo.svg" width="800" alt="upx version upgrade, pinning, and env configuration demo" />
</p>

```bash
upx upgrade --check                    # check latest release
upx upgrade                            # install latest into $UPX_HOME/versions/<ver>
upx upgrade 0.1.0 --no-default         # install an older version side-by-side
upx pin 0.1.0                          # pin project via .upx-version (or --toml)
eval "$(upx env --export)"             # configure UPX_HOME, UPX_VERSION, and PATH
upx env --install-shim                 # optional auto-switching shim
```

See the full guide in [`docs/UPGRADING.md`](./docs/UPGRADING.md).

## Testing

Run the VM, JIT, sandbox, debugger, and CLI test suite with line coverage enabled:

```bash
UP_PATH=src:../src up test --coverage --cov-profile /tmp/upx.cov tests/
```

<details>
<summary>Interactive VM debugger, exact tracing, and jcmd diagnostics (<code>upx debug</code> / <code>udb --vm</code>)</summary>

`upx debug` (also reachable via `up debug --vm` and `udb --vm`) provides instant interactive debugging without ahead-of-time compilation. Because execution runs inside `UsInterp`, `p <expr>` parses and evaluates arbitrary `up` expressions in the live lexical scope (`obj.field`, `xs[i]`, method calls) while keeping full VM arena visibility:

```bash
# Start interactively at line 1 with live function tracing enabled
upx debug --trace app.up

# Run non-interactively with preset breakpoints and diagnostics
upx debug --trace --no-stop-entry -b compute \
  --batch "bt; lv; p acc + i; fin; trace tree; jcmd vm; mem scopes; c" app.up
```

Key interactive commands at the `udb(vm)>` prompt:
- **Breakpoints & watchpoints:** `b <line|file:line|func> [if <cond>]`, `bl`, `bd <id>`, `clear`, `w <var>`, `wl`, `wd <id>`.
- **Stepping:** `r` / `c` (continue), `n` (step over), `s` (step into), `fin` (step out), `u <line>` (until).
- **Inspection & live eval:** `l [line]` (source window), `bt` (VM call stack), `lv` (active scope bindings), `p <expr>` (full live `up` expression evaluation).
- **VM memory & tracing:** `mem` (lists, objects, envs, VM steps, RSS, per-step delta), `mem scopes`, `mem leaks`, `mem mark`, `trace on|off|reset|tree|events [N]|export <file.json>`, and `jcmd [vm|mem|stack]`.

</details>

## License

Apache-2.0. See [LICENSE](./LICENSE).
