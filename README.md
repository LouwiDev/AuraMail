# AuraMail

> **Public Beta** — AuraMail is currently in active **beta**!
> - **We need beta testers** across **Linux**, **macOS** (Apple Silicon & Intel), and **Windows** to test real-world setups and help us improve stability, UI/UX, and compatibility.
> - **Open to contributions**: Pull Requests (PRs) and Merge Requests (MRs) are warmly welcomed! See [CONTRIBUTING.md](CONTRIBUTING.md).

**AuraMail** is an intelligent, private, and calm desktop email client built with **Tauri v2**, **Rust**, and **React**.

---

## Key Features

- **Multi-account support**: Gmail (OAuth 2.0 + IMAP/SMTP) and standard IMAP/SMTP mailboxes.
- **Local-first & fast search**: Offline SQLite storage with full-text search (FTS5) and diacritic folding.
- **Local AI triage & assistant**: Categorization, deadline extraction, and smart replies powered by local models (Ollama / AuraMate) or optional external providers.
- **Calendar & deadlines**: Automatic deadline detection surfaced in a dedicated deadlines view and calendar.
- **10 languages with RTL support**: Automatic system language detection, instant switching in **Settings → Appearance**, and `dir="rtl"` layout support for Arabic and Urdu.

---

## Supported Languages

| Code | Language | Native Name | Direction |
| :--- | :--- | :--- | :--- |
| `en` | English | English | LTR |
| `zh-CN` | Mandarin (Simplified) | 简体中文 | LTR |
| `hi` | Hindi | हिन्दी | LTR |
| `es` | Spanish | Español | LTR |
| `fr` | French | Français | LTR |
| `ar` | Arabic | العربية | RTL |
| `bn` | Bengali | বাংলা | LTR |
| `pt` | Portuguese | Português | LTR |
| `ru` | Russian | Русский | LTR |
| `ur` | Urdu | اردو | RTL |

---

## Installation

Pre-built binaries for all supported platforms are published on the [GitHub Releases](https://github.com/LouwiDev/AuraMail/releases) page:

- **Linux (Debian / Ubuntu)**: download the `.deb` package and install with `sudo apt install ./AuraMail_*.deb`
- **Linux (Fedora / RHEL / openSUSE)**: download the `.rpm` package and install with `sudo dnf install ./AuraMail-*.rpm`
- **Linux (Universal)**: download the `.AppImage`, mark it executable (`chmod +x AuraMail_*.AppImage`), and run it
- **Arch Linux / CachyOS (AUR)**:
  - Build locally from the repository using `./scripts/build-aur.sh --local`, or use the `PKGBUILD` in [`packaging/aur/`](packaging/aur/)
- **macOS (Apple Silicon & Intel)**: download the `.dmg` (`aarch64` for Apple Silicon, `x86_64` for Intel) and drag **AuraMail.app** to Applications
- **Windows (x64)**: download and run the NSIS `.exe` installer or `.msi` package

---

## Development & Local Builds

### Prerequisites

- **Node.js 22+** and `npm`
- **Rust** (stable toolchain) & **Cargo**
- **Linux system libraries** (for Tauri / WebKitGTK): `webkit2gtk-4.1`, `gtk3`, `libayatana-appindicator`, `openssl`, `libsecret`

### Commands

```bash
# Install frontend dependencies
npm ci

# Type-check and build frontend
npm run build

# Run Rust checks and tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml

# Build Tauri desktop bundles for the current OS
npm run tauri:build
# Or target specific bundle types:
npm run tauri:build:linux    # deb, rpm, appimage
npm run tauri:build:macos    # dmg, app
npm run tauri:build:windows  # nsis, msi

# Generate AUR .SRCINFO (or build a local .pkg.tar.zst on Arch/CachyOS)
./scripts/build-aur.sh
./scripts/build-aur.sh --local
```

---

## Beta Testing & Contributing

AuraMail is in **public beta** and relies on community feedback and testing across multiple operating systems to grow:

- **Test on your platform**: Download the latest `v0.2.0` beta binary for **Linux** (`.deb`, `.rpm`, `.AppImage`, AUR), **macOS** (Apple Silicon & Intel `.dmg`), or **Windows** (`.exe` / `.msi`) from [GitHub Releases](https://github.com/LouwiDev/AuraMail/releases).
- **Report bugs & share feedback**: Open an [Issue](https://github.com/LouwiDev/AuraMail/issues) with your OS/version, steps to reproduce, and any helpful logs or screenshots.
- **Submit PRs / MRs**: Bug fixes, performance improvements, i18n refinements (across our 10 languages), and packaging improvements are all welcome! Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

---

## Project Structure

```text
├── src/                  # React + TypeScript frontend (views, components, i18n)
│   └── i18n/             # 10 typed locales, RTL sync, and I18nProvider
├── src-tauri/            # Rust backend, Tauri v2 config, SQLite/FTS5, IMAP/SMTP, AI
├── packaging/aur/        # Arch/CachyOS PKGBUILD, .SRCINFO, and .desktop entry
├── scripts/              # AUR helper and project scripts
└── .github/workflows/    # Multi-platform release workflow (Linux, macOS, Windows, AUR)
```
