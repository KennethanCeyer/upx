<p align="center">
  <img src="./docs/assets/logo_dark.svg#gh-dark-mode-only" width="440" alt="upx logo" />
  <img src="./docs/assets/logo_light.svg#gh-light-mode-only" width="440" alt="upx logo" />
</p>

<p align="center">
  A lightweight, cross-platform Bytecode VM, sandboxed scripting engine, ES2022 compiler, and zero-dependency web bundler for isomorphic <code>.up</code> and <code>.upx</code>.
</p>

<p align="center">
  <a href="https://github.com/KennethanCeyer/upx/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/KennethanCeyer/upx/ci.yml?branch=main&style=flat&label=CI&labelColor=222222" alt="CI" /></a>
  <a href="https://github.com/KennethanCeyer/upx/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-95%25-555555?style=flat&labelColor=222222" alt="Coverage 95%" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/KennethanCeyer/upx?style=flat&label=license&labelColor=222222&color=555555" alt="License" /></a>
  <a href="https://github.com/KennethanCeyer/up"><img src="https://img.shields.io/badge/built%20with-up%20LLVM%2018-555555?style=flat&labelColor=222222" alt="Built with up LLVM 18" /></a>
</p>

`upx` is the scripting and web toolchain engine for the [up](https://github.com/KennethanCeyer/up) programming language. It shares compiler frontend and diagnostic layers directly with `up`, executes isomorphic `.up` programs on a fast flat-register Bytecode VM with zero garbage collection pauses, compiles `.up` and `.upx` projects to ES2022 JavaScript with VLQ Source Map v3, and bundles full browser applications including `node_modules`, CSS, fonts, and SVG assets without `esbuild`, Webpack, or Rollup.

## Quick Start

Build `upx` from source with `up` (produces a single ~2.2 MB native binary):

```bash
UP_PATH=src:plugins/dts:plugins/jsx:plugins/js_interop:plugins/web_assets:../src \
  up build -O3 -o ~/.local/bin/upx src/main.up
```

Run an isomorphic `.up` program natively via standalone `upx` or through `up --script`:

```bash
upx run app.up
up --script app.up
```

Run untrusted game or plugin scripts inside a capability-restricted sandbox:

```bash
upx run --sandbox --max-steps 50000 mod_script.up
```

Type-check a project strictly (dynamic `any` is rejected with `E_DYNAMIC_TYPE`) and bundle for the browser with Source Map v3:

```bash
upx check src/
upx emit-js src -o dist --sourcemap
upx web bundle src/main.upx -o dist --sourcemap --minify --html index.html --public-dir public
```

Start the Language Server for VS Code hover signatures, diagnostics, and `Ctrl+Click` reference doc navigation:

```bash
upx lsp
```

## Layer Separation

The toolchain separates language syntax, runtime execution, and web bundler interoperability into clear boundaries so native and browser targets stay clean and modular.

- **`upx` engine (`src/`):** Standalone lightweight cross-platform Bytecode VM, sandboxed host embedder (`UpEngine` and `SandboxPolicy`), ES2022 emitter, pure native `node_modules` web linker (`npm_linker.up`), Source Map v3 builder, and LSP server.
- **Isomorphic `.up` language:** Identical syntax and semantics across native `up` (LLVM `-O3`), `upx run` / `up --script` (Bytecode VM), and `upx web bundle` (browser and Node V8), allowing backend and frontend packages to share `.up` libraries directly.
- **`up -> js` web bundler and `.upx` JSX derivative (`plugins/jsx/`):** `upx web bundle` compiles `.up` modules and links npm CJS/ESM dependencies natively. Projects that want XML/JSX tags opt into `.upx`, while pure `.up` code can build declarative UI trees with Receiver methods (`src/ui_dsl.up`).
- **Decoupled bundler interoperability (`plugins/dts/`, `plugins/js_interop/`, `plugins/web_assets/`):** TypeScript `.d.ts` resolution, JS/TS module loading, and CSS/font/image asset pipelines live outside `upx` core so third-party ecosystem updates stay isolated from the language core.

## Examples

### 1. Isomorphic `.up` (Same File Across `up`, `upx`, and Browser)

Save the following code as `shared.up`. It runs with identical output via `up run shared.up`, `upx run shared.up`, and `upx web bundle shared.up -o bundle.js && node bundle.js`:

```up
# Identical .up code shared across LLVM native, Bytecode VM, and Web JS
func int.cube() -> int => this * this * this

func sumFloor(n: int) -> int {
    acc = 0
    for i in range(n) {
        acc += (i * 7) // 3
    }
    return acc
}

func main() {
    a = (4).cube()
    b = sumFloor(10)
    print(a + b)  # 166
}
```

### 2. Functional Programming and Closures

First-class function values, arrow lambdas, closures, currying, and higher-order pipelines work consistently across `up` and `upx`:

```up
func makeMultiplier(factor: int) -> (int) -> int {
    return x => x * factor
}

func compose(f: (int) -> int, g: (int) -> int) -> (int) -> int {
    return x => f(g(x))
}

func main() {
    triple = makeMultiplier(3)
    inc = (x: int) => x + 1
    pipeline = compose(triple, inc)
    print(pipeline(5))  # 18
}
```

### 3. Pure `.up` Receiver UI DSL (Zero JSX)

Build escaped HTML or virtual DOM trees in pure `.up` without any tag syntax extension:

```up
import uiRoot from ui_dsl

func renderCard(title: str) -> str {
    card = uiRoot("section", "card").attr("id", "hero")
    hdr = card.div("card-header")
    hdr.span("title", title)
    hdr.button("btn-primary", "Run").attr("type", "button")
    return card.renderHtml()
}
```

### 4. Sandboxed Host Embedding (Game and Plugin Scripting)

Embed `upx` inside a host `up` application with filesystem, network, process, and instruction-step limits enforced by `SandboxPolicy`, compiling the script once and calling hot frame hooks with zero re-parsing:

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

All benchmark workloads, runner scripts, and raw JSON measurements live under [`benchmarks/`](./benchmarks/). Every runtime executes identical workloads with strict stdout parity checks (median of 5 runs after warmup; 7 runs for cold startup). Note that `up (LLVM -O3)`, `upx (Bytecode VM)`, and `upx (web/V8)` all execute the exact same isomorphic `main.up` file.

<p align="center">
  <img src="./docs/assets/bench_runtime_dark.svg#gh-dark-mode-only" width="860" alt="up and upx runtime benchmarks" />
  <img src="./docs/assets/bench_runtime_light.svg#gh-light-mode-only" width="860" alt="up and upx runtime benchmarks" />
</p>

<p align="center">
  <img src="./docs/assets/bench_bundler_dark.svg#gh-dark-mode-only" width="860" alt="upx web bundler vs Webpack 5 and Vite 6" />
  <img src="./docs/assets/bench_bundler_light.svg#gh-light-mode-only" width="860" alt="upx web bundler vs Webpack 5 and Vite 6" />
</p>

### Measured Results

| Runtime | `fib(22) + 50k` (ms) | `data_pipeline` (ms) | Cold Startup (ms) |
| --- | ---: | ---: | ---: |
| `up` (LLVM -O3, same `.up`) | 3.23 | 3.22 | 4.16 |
| `upx` (Bytecode VM, same `.up`) | 28.39 | 10.31 | 6.15 |
| `upx` (web/V8, same `.up`) | 34.43 | 33.52 | - |
| Bun 1.4.5 | 29.04 | 29.12 | 18.89 |
| Node.js (V8) | 64.42 | 67.02 | 37.70 |
| Node-TS (`--experimental-strip-types`) | 81.06 | 87.03 | 77.50 |
| Deno | 72.55 | 71.45 | 29.43 |
| LuaJIT | 8.99 | 9.54 | 6.23 |
| Lua | 13.40 | 10.98 | 7.91 |
| Python 3.13 | 46.99 | 42.87 | 19.28 |

| Bundler (50 modules + CSS + SVG + Source Map v3) | Cold Time (ms) | Relative Speed |
| --- | ---: | ---: |
| `upx web bundle` (pure native, zero `esbuild`) | 17.10 | 1.0x |
| Webpack 5 | 864.50 | 50.6x slower |
| Vite 6 | 1145.54 | 67.0x slower |

Reproduce all benchmarks and charts locally:

```bash
python3 benchmarks/run.py && python3 benchmarks/render_charts.py
```

## Testing and Coverage

Run the full test suite with LLVM line coverage and 0-byte memory leak checks:

```bash
UP_PATH=src:plugins/dts:plugins/jsx:plugins/js_interop:plugins/web_assets:../src \
  up test --coverage --cov-profile /tmp/upx.cov tests/
```

## License

Apache-2.0. See [LICENSE](./LICENSE).
