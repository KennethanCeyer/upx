#!/bin/sh
# Install upx into a versioned toolchain store ($UPX_HOME/versions/<ver>/bin/upx) and onto PATH.
set -eu

REPO="${UPX_REPO:-KennethanCeyer/upx}"
INSTALL_DIR="${UPX_INSTALL_DIR:-$HOME/.local/bin}"
UPX_HOME="${UPX_HOME:-${UPX_SHARE_DIR:-$HOME/.local/share/upx}}"
VERSION="${UPX_VERSION:-latest}"
USE_SHIM="${UPX_SHIM:-0}"
DO_PIN="${UPX_PIN:-0}"
FROM_SOURCE=0

for arg in "$@"; do
    case "$arg" in
        --from-source) FROM_SOURCE=1 ;;
        --shim) USE_SHIM=1 ;;
        --pin) DO_PIN=1 ;;
        --version=*) VERSION="${arg#--version=}" ;;
    esac
done

fetch_file() {
    if command -v curl >/dev/null 2>&1; then curl -fsSL "$1" -o "$2"
    elif command -v wget >/dev/null 2>&1; then wget -qO "$2" "$1"
    else return 1; fi
}

fetch_text() {
    if command -v curl >/dev/null 2>&1; then curl -fsSL -H 'Accept: application/vnd.github+json' -H 'User-Agent: upx-install' "$1"
    elif command -v wget >/dev/null 2>&1; then wget -qO- --header='Accept: application/vnd.github+json' --header='User-Agent: upx-install' "$1"
    else return 1; fi
}

resolve_latest_tag() {
    fetch_text "https://api.github.com/repos/$REPO/releases?per_page=30" 2>/dev/null \
        | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)".*/\1/p' \
        | head -n 1 || true
}

OS=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)
case "$OS" in linux) OS="linux" ;; darwin) OS="darwin" ;; *) OS="" ;; esac
case "$ARCH" in
    x86_64|amd64) ARCH="x86_64" ;;
    aarch64|arm64) if [ "$OS" = "darwin" ]; then ARCH="arm64"; else ARCH="aarch64"; fi ;;
    *) ARCH="" ;;
esac

if [ "$VERSION" = "latest" ]; then
    TAG=$(resolve_latest_tag)
    [ -n "${TAG:-}" ] || TAG="v0.2.16"
else
    case "$VERSION" in v*) TAG="$VERSION" ;; *) TAG="v$VERSION" ;; esac
fi
VER="${TAG#v}"

TMP_BASE="${TMPDIR:-/tmp}"
TMP_BASE="${TMP_BASE%/}"
TMP_DIR=$(mktemp -d "${TMP_BASE:-/tmp}/upx-install.XXXXXX")
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

mkdir -p "$INSTALL_DIR" "$UPX_HOME/versions/$VER/bin"
STORE_BIN="$UPX_HOME/versions/$VER/bin/upx"
INSTALLED=0

if [ "$FROM_SOURCE" -eq 0 ] && [ -n "$OS" ] && [ -n "$ARCH" ]; then
    BASE_URL="https://github.com/$REPO/releases/download/$TAG"
    TAR_NAME="upx-${TAG}-${OS}-${ARCH}.tar.gz"
    RAW_NAME="upx-${OS}-${ARCH}"
    if fetch_file "$BASE_URL/$TAR_NAME" "$TMP_DIR/$TAR_NAME" 2>/dev/null; then
        ASSET_NAME="$TAR_NAME"
        ASSET_FILE="$TMP_DIR/$TAR_NAME"
        IS_TAR=1
    elif fetch_file "$BASE_URL/$RAW_NAME" "$TMP_DIR/$RAW_NAME" 2>/dev/null; then
        ASSET_NAME="$RAW_NAME"
        ASSET_FILE="$TMP_DIR/$RAW_NAME"
        IS_TAR=0
    else
        ASSET_NAME=""
    fi

    if [ -n "$ASSET_NAME" ]; then
        if fetch_file "$BASE_URL/SHA256SUMS.txt" "$TMP_DIR/SHA256SUMS.txt" 2>/dev/null; then
            EXPECTED=$(awk -v f="$ASSET_NAME" '$2 == f || $2 == ("*" f) { print $1; exit }' "$TMP_DIR/SHA256SUMS.txt")
            if [ -n "$EXPECTED" ]; then
                if command -v sha256sum >/dev/null 2>&1; then ACTUAL=$(sha256sum "$ASSET_FILE" | awk '{print $1}')
                elif command -v shasum >/dev/null 2>&1; then ACTUAL=$(shasum -a 256 "$ASSET_FILE" | awk '{print $1}')
                else ACTUAL=""; fi
                if [ -n "$ACTUAL" ] && [ "$ACTUAL" != "$EXPECTED" ]; then
                    printf 'err  checksum mismatch for %s\n' "$ASSET_NAME" >&2
                    exit 1
                fi
            fi
        fi
        if [ "$IS_TAR" -eq 1 ]; then
            mkdir -p "$TMP_DIR/extract"
            tar -xzf "$ASSET_FILE" -C "$TMP_DIR/extract"
            if [ -f "$TMP_DIR/extract/bin/upx" ]; then cp -f "$TMP_DIR/extract/bin/upx" "$STORE_BIN"
            elif [ -f "$TMP_DIR/extract/upx" ]; then cp -f "$TMP_DIR/extract/upx" "$STORE_BIN"
            fi
        else
            cp -f "$ASSET_FILE" "$STORE_BIN"
        fi
        if [ -f "$STORE_BIN" ]; then
            chmod +x "$STORE_BIN"
            INSTALLED=1
        fi
    fi
fi

if [ "$INSTALLED" -eq 0 ]; then
    if ! command -v up >/dev/null 2>&1; then
        printf 'err  no prebuilt upx release for %s-%s and `up` compiler not found on PATH\n' "${OS:-unknown}" "${ARCH:-unknown}" >&2
        exit 1
    fi
    if [ -f "src/main.up" ] && [ -f "upkg.toml" ] && grep -q 'name = "upx"' upkg.toml 2>/dev/null; then
        if [ -d "../up/src" ]; then
            UP_SRC="../up/src"
        elif [ -f "../src/diag.up" ]; then
            UP_SRC="../src"
        else
            git clone -q --depth 1 --branch v0.5.16 "https://github.com/KennethanCeyer/up.git" "$TMP_DIR/up"
            UP_SRC="$TMP_DIR/up/src"
        fi
        UP_PATH="src:$UP_SRC" up build -O3 -o "$STORE_BIN" src/main.up
    else
        git clone -q --depth 1 "https://github.com/$REPO.git" "$TMP_DIR/upx"
        git clone -q --depth 1 --branch v0.5.16 "https://github.com/KennethanCeyer/up.git" "$TMP_DIR/up"
        (cd "$TMP_DIR/upx" && UP_PATH="src:../up/src" up build -O3 -o "$STORE_BIN" src/main.up)
    fi
    chmod +x "$STORE_BIN"
fi

printf '%s\n' "$VER" > "$UPX_HOME/default"
if [ "$USE_SHIM" = "1" ]; then
    "$STORE_BIN" env --install-shim >/dev/null
else
    cp -f "$STORE_BIN" "$INSTALL_DIR/upx.new.$$"
    chmod +x "$INSTALL_DIR/upx.new.$$"
    mv -f "$INSTALL_DIR/upx.new.$$" "$INSTALL_DIR/upx"
fi

if [ "$DO_PIN" = "1" ]; then
    printf '%s\n' "$VER" > .upx-version
fi

printf 'ok   installed upx %s -> %s (store: %s)\n' "$VER" "$INSTALL_DIR/upx" "$STORE_BIN"
