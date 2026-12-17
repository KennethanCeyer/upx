#!/usr/bin/env bash
# Strict 0-byte heap memory leak verification for upx compiled with `up`.
# Uses clang (when installed, e.g. Ubuntu/GitHub Actions) or zig cc as fallback
# to compile emitted LLVM IR and link with alloc_tracker.c via -Wl,--wrap=*.
set -euo pipefail

UP_BIN="${UP_BIN:-up}"
OPT="${OPT:-0}"
STRICT="${UP_LEAK_STRICT:-1}"

if [ $# -lt 1 ]; then
    echo "Usage: $0 <file.up> [file2.up ...]" >&2
    exit 2
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TRACKER_C="$SCRIPT_DIR/alloc_tracker.c"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/upx-leaks-$(id -u).XXXXXX")"
cleanup() {
    rm -rf "$WORK_DIR"
}
trap cleanup EXIT

TRACKER_O="$WORK_DIR/upx_alloc_tracker.o"

# Choose LLVM IR compiler (clang-18 / clang / zig cc)
if [ -n "${IR_CC:-}" ]; then
    IR_COMPILER="$IR_CC"
elif command -v clang-18 >/dev/null 2>&1; then
    IR_COMPILER="clang-18"
elif command -v clang >/dev/null 2>&1; then
    IR_COMPILER="clang"
elif command -v zig >/dev/null 2>&1; then
    IR_COMPILER="zig cc"
else
    echo "error: clang or zig is required to compile LLVM IR for leak tracking" >&2
    exit 1
fi

# Choose C linker supporting --wrap
if [ -n "${CC:-}" ]; then
    LINKER_CMD="$CC"
    WRAP_FLAGS="-Wl,--wrap=malloc -Wl,--wrap=calloc -Wl,--wrap=realloc -Wl,--wrap=free"
elif command -v gcc >/dev/null 2>&1; then
    LINKER_CMD="gcc"
    WRAP_FLAGS="-Wl,--wrap=malloc -Wl,--wrap=calloc -Wl,--wrap=realloc -Wl,--wrap=free"
elif command -v clang-18 >/dev/null 2>&1; then
    LINKER_CMD="clang-18"
    WRAP_FLAGS="-Wl,--wrap=malloc -Wl,--wrap=calloc -Wl,--wrap=realloc -Wl,--wrap=free"
elif command -v clang >/dev/null 2>&1; then
    LINKER_CMD="clang"
    WRAP_FLAGS="-Wl,--wrap=malloc -Wl,--wrap=calloc -Wl,--wrap=realloc -Wl,--wrap=free"
elif command -v zig >/dev/null 2>&1; then
    LINKER_CMD="zig cc"
    WRAP_FLAGS="-Wl,-wrap,malloc -Wl,-wrap,calloc -Wl,-wrap,realloc -Wl,-wrap,free"
else
    echo "error: neither gcc, clang, nor zig found on PATH" >&2
    exit 1
fi

$LINKER_CMD -O2 -c "$TRACKER_C" -o "$TRACKER_O"

FAILED=0
for src in "$@"; do
    base="$(basename "$src" .up)"
    ll="$WORK_DIR/upx_leak_${base}_O${OPT}.ll"
    obj="$WORK_DIR/upx_leak_${base}_O${OPT}.o"
    bin="$WORK_DIR/upx_leak_${base}_O${OPT}"

    "$UP_BIN" emit-llvm -o "$ll" "$src"
    if [ "$OPT" = "0" ]; then
        $IR_COMPILER -O0 -Wno-override-module -Wno-pass-failed -Wno-unused-command-line-argument -c "$ll" -o "$obj"
    else
        $IR_COMPILER -O"$OPT" -Xclang -O"$OPT" -Wno-override-module -Wno-pass-failed -Wno-unused-command-line-argument -c "$ll" -o "$obj"
    fi
    $LINKER_CMD "$obj" "$TRACKER_O" -lm -lpthread -ldl $WRAP_FLAGS -o "$bin"

    echo "=== Leak Check (-O${OPT}): $src ==="
    if UP_BIN="$UP_BIN" UP_LEAK_STRICT="$STRICT" "$bin"; then
        echo "OK: $src (-O${OPT})"
    else
        echo "LEAK OR FAIL: $src (-O${OPT})" >&2
        FAILED=1
    fi
done

exit "$FAILED"
