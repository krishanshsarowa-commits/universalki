<p align="center">
  <img src="./assets/prod/universalki.png" width="84" height="84" alt="UniversalKi logo" />
</p>

<h1 align="center">UniversalKi</h1>

<p align="center">
  <strong>Open-source desktop workspace for AI Chat, Coding Agents (Build), and Autonomous Bots.</strong>
</p>

<p align="center">
  <a href="https://github.com/krishanshsarowa-commits/universalki/releases"><strong>Downloads (Linux &amp; Windows)</strong></a> ·
  <a href="#features">Features</a> ·
  <a href="#install">Install</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#fork-attribution--trademark-notice">T3 Code Fork Notice</a>
</p>

> **Unofficial Fork Notice:** UniversalKi is an **unofficial, independent open-source fork** based on the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source code (currently tracking stable `v0.1.15`). UniversalKi is **not affiliated with, endorsed by, or maintained by T3 Tools, Inc.** All T3 Code names, logos, and branding have been replaced with UniversalKi branding. See [NOTICE.md](./NOTICE.md) and [TRADEMARK.md](./TRADEMARK.md).

---

## Features

UniversalKi brings three local-first AI workspaces into one desktop app, with zero required cloud accounts and zero telemetry:

- **UniversalKi Chat** — Chat across your own AI providers (API keys like OpenRouter, OpenAI, Anthropic, Gemini, local Ollama, OpenCode, or installed coding CLIs) with streaming replies, web search/page reading, Drive artifacts, and persistent Memory.
- **UniversalKi Build** — Full agentic coding workspace inherited from T3 Code: multi-provider coding threads, Git worktrees, inline diff review, integrated terminal, and remote/mobile pairing.
- **UniversalKi Bots** — Create your own team of specialized AI bots, each with:
  - Isolated workspace folders, `AGENTS.md` / `MEMORY.md` (with automatic 4 KB archive rotation), and 40-run activity logs (`RUN-LOG.md`).
  - Scheduled automations, multi-bot Channels, `@mention` bot-to-bot handoffs, backup model failover, and finish checks.
  - Per-bot isolated browser profiles and the **Show Me** browser workflow recorder.
  - Built-in **Architect** Bot Designer with approval-gated bot creation and weekly fleet checkups.
- **Connected Apps & Direct MCP** — Connect any Streamable-HTTP MCP server directly (custom auth headers such as `Authorization` or `x-consumer-api-key` supported), or bring your own Composio Platform project key (`ak_...`). Newly enabled apps default to **Read-only** per bot with explicit approval cards before external sends/writes.
- **Isolated & Private by Default** — Runs cleanly alongside T3 Code without touching `~/.t3` or T3 Code's data (`UniversalKi` keeps its own app ID `com.universalki.UCode` and state folder `~/.local/share/universalki-ucode`).
- **In-App Auto-Updates (Windows & Linux) + Offline Local AppImage Updates** — Automatic SHA-512-verified updates directly from GitHub Releases on Windows (NSIS), Linux AppImage, and Linux `.deb` (with a one-click toggle under Settings → General to turn off background checks), plus Linux offline **Local AppImage Updates** for air-gapped folder swaps with SQLite backup and automatic rollback.
- **UniversalKi Anywhere (Phone Access Without Tailscale)** — Pair the Android companion app over home Wi-Fi, optional Tailscale, or the built-in one-click **Cloudflare Tunnel** (Quick Tunnel, Named Tunnel token, or custom HTTPS URL) with end-to-end TLS password and API key delivery.

---

## Install

Download prebuilt packages from the [GitHub Releases](https://github.com/krishanshsarowa-commits/universalki/releases) page and verify checksums against `SHA256SUMS.txt`.

### Linux (x86_64)

- **AppImage (recommended — portable, no `sudo`, supports automatic in-app updates & Local AppImage Updates):**
  ```bash
  chmod +x UniversalKi-x86_64.AppImage
  ./UniversalKi-x86_64.AppImage
  ```
  *(If your Linux distribution does not have FUSE enabled, launch with `APPIMAGE_EXTRACT_AND_RUN=1 ./UniversalKi-x86_64.AppImage`.)*

- **Debian / Ubuntu / Linux Mint (`.deb`):**
  ```bash
  sudo apt install ./UniversalKi-<version>-amd64.deb
  ```

### Windows (x64)

1. Download `UniversalKi-<version>-x64.exe` from [GitHub Releases](https://github.com/krishanshsarowa-commits/universalki/releases).
2. Run the installer — it installs per-user into `%LOCALAPPDATA%\Programs\UniversalKi\` with **no Administrator rights required**.
3. **Unsigned community build note:** Because open-source builds are currently unsigned, Windows SmartScreen may show *"Windows protected your PC"*. Click **More info → Run anyway** after verifying the file's SHA-256 against `SHA256SUMS.txt`:
   ```powershell
   Get-FileHash .\UniversalKi-<version>-x64.exe -Algorithm SHA256
   ```

> **Windows feature notes:** Chat, Build, Bots, Channels, Direct MCP / Connected Apps, Per-bot Browser, Show Me, System Tray, Close-to-tray, and Start-at-login all run on Windows. The bubblewrap Linux Code Sandbox (`run_code`) and Linux AppImage updater are currently Linux-only and report cleanly on Windows.

### Android (`arm64-v8a` companion app)

UniversalKi for Android connects directly to **your own** UniversalKi PC over home Wi-Fi, built-in **Cloudflare Tunnel (no Tailscale needed)**, or Tailscale (no third-party account, no Google push, no Clerk):

1. Download `UniversalKi-0.10.0-arm64.apk` and `SHA256SUMS` from the [Android 0.10.0 release](https://github.com/krishanshsarowa-commits/universalki/releases/tag/android-v0.10.0).
2. Verify the APK SHA-256 checksum and signing certificate fingerprint (`CN=UniversalKi, OU=Android, O=UniversalKi`, SHA-256 `96:A8:5E:F8:81:4F:2B:E7:15:0F:DC:D8:0C:25:EA:69:BC:93:9A:DC:45:59:6C:5E:1D:79:65:C5:3D:37:0C:31`).
3. Install on your Android 7.0+ (`arm64-v8a`) phone and pair via **Settings → Phones** on your desktop UniversalKi app (upgrading over `0.9.1` preserves all settings and paired PCs). Future Android updates can also be checked directly under **Settings → About → Check for updates**.

---

## Build from source

### Prerequisites

- **Node.js** `26.14.0` (see `engines.node` in [package.json](./package.json))
- **pnpm** `12.26.0`
- **Rust** (`cargo` + target `x86_64-unknown-linux-gnu` on Linux, or `x86_64-pc-windows-msvc` on Windows)
- **Linux desktop packaging deps:** `libsecret-1-dev`, `pkg-config`, `imagemagick`, `rpm`
- **Windows desktop packaging deps:** Python 3, Visual Studio Build Tools (**Desktop development with C++**, **Windows 10/11 SDK**, and **MSVC Spectre-mitigated libraries (x64)**)

### Install & test

```bash
pnpm install --frozen-lockfile
node scripts/universalki-compat.ts
```

### Build desktop installers

**Linux (`.AppImage` + `.deb`):**
```bash
node scripts/build-desktop-artifact.ts \
  --platform linux \
  --target AppImage \
  --arch x64 \
  --build-version 0.30.0 \
  --output-dir ./dist-releases
```

**Windows (unsigned NSIS `.exe`):**
```powershell
node scripts/build-desktop-artifact.ts `
  --platform win `
  --target nsis `
  --arch x64 `
  --build-version 0.30.0 `
  --output-dir .\dist-releases
```

---

## Contributing

Bug reports, Windows/Linux testing feedback, and focused pull requests are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md).

---

## License

UniversalKi source code is released under the [MIT License](./LICENSE).

## Fork Attribution & Trademark Notice

- UniversalKi is an **unofficial, independent open-source fork** derived from the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) repository (`Copyright (c) 2026 T3 Tools Inc.`).
- UniversalKi is **not affiliated with, endorsed by, sponsored by, or maintained by T3 Tools, Inc.**
- Selected bot-workspace, browser, handoff, drain-controller, and compatibility-gate designs were also adapted from MIT-licensed work in `rohit3a/t3code` (`feat/bots-v1`), credited in [NOTICE.md](./NOTICE.md) and source file headers.
- The MIT license covers source code only and does not grant rights to T3 Tools, Inc.'s trademarks. See [TRADEMARK.md](./TRADEMARK.md) for T3 Tools, Inc.'s trademark policy.
