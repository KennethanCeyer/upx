# Upgrading, Version Pinning & Environment Configuration (`upx`)

Because `upx` is a language VM and script execution engine used in scripts, benchmarks, and CI pipelines, **`upx` never prints unsolicited auto-update banners** or contacts the network during normal runs. Instead, it gives you deterministic commands to upgrade, keep multiple versions side-by-side, pin versions per project, and export shell environments cleanly.

<p align="center">
  <img src="./assets/upgrade-env-demo.svg" width="820" alt="upx version upgrade, pinning, and env configuration demo" />
</p>

## 1. Installing & Upgrading Versions (`upx upgrade`)

Installed versions live side-by-side in `$UPX_HOME/versions/<version>/bin/upx` (default `$UPX_HOME`: `~/.local/share/upx`):

```bash
# Check latest release without changing files
upx upgrade --check

# Upgrade to latest release (verifies SHA256SUMS.txt + atomic install)
upx upgrade

# Install a specific version side-by-side without changing global default
upx upgrade 0.1.0 --no-default

# Switch instantly between locally installed versions
upx upgrade 0.2.0

# Upgrade and immediately pin .upx-version in the current project
upx upgrade 0.2.0 --pin

# List all locally installed versions
upx upgrade --list
```

## 2. Per-Project & Per-Environment Pinning (`upx pin`)

`upx` resolves the active version in strict, predictable precedence order:

1. **`UPX_VERSION`** environment variable (highest precedence, suited for CI, containers, and one-off runs)
2. **`.upx-version`** file (walked upward from the current working directory)
3. **`upkg.toml`** `[toolchain]` section (`upx = "0.2.16"`; `upx`'s own repository pins `up = "0.5.16"` for building from source)
4. **Global default** (`$UPX_HOME/default`)
5. **Running binary fallback**

```bash
# Inspect current resolved version and where it came from
upx pin

# Pin this directory via .upx-version
upx pin 0.1.0

# Pin via upkg.toml ([toolchain] upx = "0.1.0")
upx pin --toml 0.1.0

# Set the global default version
upx pin --global 0.2.0

# Remove a local or global pin
upx pin --unset
upx pin --global --unset
```

## 3. Configuring Shell Environments (`upx env`)

Use `upx env` to inspect or export environment variables for any shell or CI workflow:

```bash
# Human-readable environment summary
upx env

# Activate resolved (or explicit) version in current shell
eval "$(upx env --export)"                     # auto-detects bash/zsh/sh/fish/pwsh
eval "$(upx env --version 0.1.0 --shell bash)" # explicit bash export
upx env --shell fish | source                  # Fish shell
upx env --shell pwsh | Invoke-Expression       # PowerShell
upx env --shell dotenv > .env                  # .env file for Docker / direnv

# Install an auto-switching POSIX shim so entering any pinned directory switches automatically
upx env --install-shim

# Machine-readable JSON for IDEs and automation
upx env --json
```

## 4. Environment Variables

| Variable | Description |
| --- | --- |
| `UPX_VERSION` | Force a specific version for the current command or shell. |
| `UPX_HOME` | Override versioned toolchain store directory (default: `~/.local/share/upx`). |
| `UPX_INSTALL_DIR` | Override active binary/shim directory (default: `~/.local/bin`). |
| `UPX_NO_AUTO_DISPATCH=1` | Disable automatic delegation to a different locally installed pinned version. |
