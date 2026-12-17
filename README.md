<p align="center">
  <img src="./docs/logo_dark.svg#gh-dark-mode-only" width="144" alt="upx logo" />
  <img src="./docs/logo_light.svg#gh-light-mode-only" width="144" alt="upx logo" />
</p>

<h1 align="center">upx</h1>

<p align="center">
  A native x86-64 JIT, portable register Bytecode VM, and capability-sandboxed scripting engine for <a href="https://uplang.dev">up</a>.
</p>

<p align="center">
  <a href="https://github.com/KennethanCeyer/upx/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/KennethanCeyer/upx/ci.yml?branch=main&style=flat&label=CI&labelColor=222222" alt="CI" /></a>
  <a href="https://github.com/KennethanCeyer/upx/releases"><img src="https://img.shields.io/github/v/release/KennethanCeyer/upx?style=flat&label=release&labelColor=222222&color=555555" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/KennethanCeyer/upx?style=flat&label=license&labelColor=222222&color=555555" alt="License" /></a>
  <a href="https://upx.uplang.dev"><img src="https://img.shields.io/badge/docs-upx.uplang.dev-555555?style=flat&labelColor=222222" alt="Docs" /></a>
</p>

<p align="center">
  <img src="./docs/assets/demo_dark.svg#gh-dark-mode-only" width="680" alt="upx execution and sandbox demo" />
  <img src="./docs/assets/demo_light.svg#gh-light-mode-only" width="680" alt="upx execution and sandbox demo" />
</p>

`upx` runs `.up` scripts directly without ahead-of-time compilation. Hot loops compile to native machine code on Linux x86-64 and fall back automatically to a portable register Bytecode VM on ARM64, macOS, Windows, or when `--no-jit` is passed. For Web, Android, and iOS transpiling, see [`uptrans`](https://uptrans.uplang.dev).

## Install

Download a native installer (`.dmg` for macOS, `.msi` & `.zip` for Windows, `.deb` & `.tar.gz` for Linux) from [GitHub Releases](https://github.com/KennethanCeyer/upx/releases), or install the latest prebuilt release (SHA-256 verified, with automatic source fallback on platforms without a prebuilt binary):

```bash
curl -fsSL https://raw.githubusercontent.com/KennethanCeyer/upx/main/install.sh | sh
```

<details>
<summary>Other install options (wget, version pinning, upgrades, build from source)</summary>

Install with `wget` or pin a release version:

```bash
wget -qO- https://raw.githubusercontent.com/KennethanCeyer/upx/main/install.sh | sh
curl -fsSL https://raw.githubusercontent.com/KennethanCeyer/upx/main/install.sh | UPX_VERSION=v0.1.0 sh
```

Upgrade, pin versions per project, or configure your shell (see [`docs/UPGRADING.md`](./docs/UPGRADING.md)):

```bash
upx upgrade --check
upx upgrade
upx pin 0.1.0
eval "$(upx env --export)"
```

Build manually from source with standalone [`up` v0.3.0](https://uplang.dev) (no Zig or external LLVM toolchain required):

```bash
curl -fsSL https://raw.githubusercontent.com/KennethanCeyer/up/v0.3.0/install.sh | UP_VERSION=v0.3.0 sh
git clone --depth 1 --branch v0.3.0 https://github.com/KennethanCeyer/up.git
git clone https://github.com/KennethanCeyer/upx.git
cd upx
UP_PATH=src:../up/src up build -O3 -o ~/.local/bin/upx src/main.up
```

</details>

## Quick Start

Start the interactive REPL, run a `.up` script, evaluate an expression, or enforce a strict sandbox budget:

```bash
upx                                # interactive REPL
upx run app.up                     # execute with JIT (or portable VM fallback)
upx run --no-jit app.up            # force portable Bytecode VM
upx eval "range(1, 6)"             # evaluate inline expression
upx check src/                     # static type-check without running
upx debug app.up                   # interactive VM debugger (udb --vm)
upx run --sandbox --max-steps 50000 mod_script.up
```

<details>
<summary>Example: running a script and embedding a sandboxed VM</summary>

Any standard `.up` file runs directly in `upx` and can later compile to native code with `up build`:

```up
func int.cube() -> int => it * it * it

func main() {
    print((4).cube())  # 64
}
```

Embed a compiled script inside a host `up` application with `UpEngine` and `SandboxPolicy`:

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

</details>

## Benchmarks

Measured on an isolated GCP `n2-standard-8` VM (Intel Ice Lake Xeon @ 2.60 GHz, 8 vCPU, 31.3 GiB RAM, Ubuntu 24.04 LTS) with OS page caches dropped and verified stdout parity. Full sources and raw JSON live in [`benchmarks/`](./benchmarks/).

<p align="center">
  <img src="./docs/assets/bench_runtime_dark.svg#gh-dark-mode-only" width="820" alt="upx native x86-64 JIT compute benchmarks" />
  <img src="./docs/assets/bench_runtime_light.svg#gh-light-mode-only" width="820" alt="upx native x86-64 JIT compute benchmarks" />
</p>

<p align="center">
  <img src="./docs/assets/bench_memory_dark.svg#gh-dark-mode-only" width="820" alt="up and upx peak memory RSS benchmarks" />
  <img src="./docs/assets/bench_memory_light.svg#gh-light-mode-only" width="820" alt="up and upx peak memory RSS benchmarks" />
</p>

| Runtime | `fib(34)` (ms) | `10M int mod` (ms) | `2M pipeline` (ms) | `5M float` (ms) | `1M sieve` (ms) | Peak RSS (MB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `up` (LLVM -O3) | 17.27 | 5.96 | 2.92 | 34.17 | 7.64 | 1.4 - 9.1 |
| `upx` (JIT) | 28.06 | 14.29 | 4.63 | 35.40 | 10.10 | 3.4 - 11.1 |
| LuaJIT 2.1 | 51.20 | 15.97 | 6.83 | 35.03 | 10.74 | 2.5 - 10.5 |
| Bun 1.4.5 | 46.39 | 21.89 | 9.20 | 39.39 | 12.56 | 27.2 - 33.4 |
| Deno 2.9.9 | 73.10 | 34.12 | 18.65 | 48.61 | 23.32 | 30.3 - 37.3 |
| Node.js v24 (V8) | 89.82 | 46.26 | 30.39 | 62.73 | 35.96 | 49.3 - 54.0 |

## Documentation

- Live docs and browser playground: [upx.uplang.dev](https://upx.uplang.dev)
- Upgrading, version pinning, and shell env: [`docs/UPGRADING.md`](./docs/UPGRADING.md)
- VS Code extension (`kennethceyer.up-lang`): [VS Code Extension Guide](https://github.com/KennethanCeyer/up/blob/main/docs/editors/vscode.md)

## License

Apache-2.0. See [LICENSE](./LICENSE).
