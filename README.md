<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/auramail-logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/auramail-logo.svg" />
  <img alt="AuraMail Logo" src="docs/assets/auramail-logo.svg" width="96" height="96" />
</picture>

# AuraMail

**An intelligent, private, local-first desktop email client built with Tauri v2, Rust, and React.**

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-635BFF?style=for-the-badge&logo=opensourceinitiative&logoColor=white" alt="License: MIT" /></a>
  <a href="https://github.com/LouwiDev/AuraMail/releases"><img src="https://img.shields.io/badge/Version-v0.2.0--beta-10B981?style=for-the-badge" alt="Version v0.2.0-beta" /></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs%20%26%20MRs-Welcome-38BDF8?style=for-the-badge&logo=git&logoColor=white" alt="PRs & MRs Welcome" /></a>
  <img src="https://img.shields.io/badge/Public%20Launch-Dec%201%2C%202026-7C3AED?style=for-the-badge" alt="Public Launch: Dec 1, 2026" />
</p>

<p>
  <img src="https://img.shields.io/badge/Linux-.deb%20%7C%20.rpm%20%7C%20AppImage%20%7C%20AUR-FCC624?style=flat-square&logo=linux&logoColor=black" alt="Linux" />
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon%20%26%20Intel-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS" />
  <img src="https://img.shields.io/badge/Windows-x64%20NSIS%20%26%20MSI-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows" />
</p>

<p>
  <img src="https://img.shields.io/badge/Tauri-v2-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/Rust-2021-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/SQLite-WAL%20%2B%20FTS5-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite FTS5" />
  <img src="https://img.shields.io/badge/Tailwind%20CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Local%20AI-Ollama%20%2F%20AuraMate-111827?style=flat-square&logo=ollama&logoColor=white" alt="Ollama Local AI" />
  <img src="https://img.shields.io/badge/i18n-10%20Languages%20%2B%20RTL-635BFF?style=flat-square" alt="10 Languages + RTL" />
</p>

</div>

> **Public Beta** — AuraMail is currently in active **beta**!
> - **Linux-first**: AuraMail is designed and developed primarily on **Linux**, which is currently the **most complete and tested** version.
> - **Experimental macOS & Windows**: The **macOS** (Apple Silicon & Intel) and **Windows** releases are **experimental** and actively open to fixes, feedback, and testing.
> - **Open to any changes**: Pull Requests (PRs) and Merge Requests (MRs) are warmly welcomed — this project is open to all improvements! See [CONTRIBUTING.md](CONTRIBUTING.md).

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

> **Platform status:** AuraMail is built and daily-driven on **Linux** (most complete release). **macOS** and **Windows** builds are **experimental** and open to bug reports, fixes, and PRs/MRs.

- **Linux (Debian / Ubuntu)** *(Primary — most complete)*: download the `.deb` package and install with `sudo apt install ./AuraMail_*.deb`
- **Linux (Fedora / RHEL / openSUSE)** *(Primary — most complete)*: download the `.rpm` package and install with `sudo dnf install ./AuraMail-*.rpm`
- **Linux (Universal)** *(Primary — most complete)*: download the `.AppImage`, mark it executable (`chmod +x AuraMail_*.AppImage`), and run it
- **Arch Linux / CachyOS (AUR)** *(Primary — most complete)*:
  - Build locally from the repository using `./scripts/build-aur.sh --local`, or use the `PKGBUILD` in [`packaging/aur/`](packaging/aur/)
- **macOS (Apple Silicon & Intel)** *(Experimental — fixes & feedback welcome)*: download the `.dmg` (`aarch64` for Apple Silicon, `x86_64` for Intel) and drag **AuraMail.app** to Applications
- **Windows (x64)** *(Experimental — fixes & feedback welcome)*: download and run the NSIS `.exe` installer or `.msi` package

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

---

## License

AuraMail is open-source software licensed under the **MIT License** — `Copyright © 2026 AuraMail Contributors`.
See the full license text in [`LICENSE`](LICENSE).

| Permissions | Conditions | Limitations |
| :--- | :--- | :--- |
| ✔ Commercial use | ℹ License & copyright notice | ✕ Liability |
| ✔ Modification | | ✕ Warranty |
| ✔ Distribution | | |
| ✔ Private use | | |

---

## Third-Party Licenses & Attributions

AuraMail is built on top of open-source software. Each dependency remains the property of its respective authors and is governed by its own license:

| Component | Ecosystem | Role | License |
| :--- | :--- | :--- | :--- |
| **Tauri v2** & `@tauri-apps/api` | Rust / JS | Desktop runtime & IPC bridge | `Apache-2.0` / `MIT` |
| **React** & **React DOM** | Frontend | UI library | `MIT` |
| **TypeScript** | Frontend | Static type system | `Apache-2.0` |
| **Vite** | Frontend | Build tool & dev server | `MIT` |
| **Tailwind CSS** | Frontend | Utility-first CSS framework | `MIT` |
| **DOMPurify** | Frontend | HTML sanitization for sandboxed email rendering | `Apache-2.0` / `MPL-2.0` |
| **Marked** | Frontend | Markdown rendering | `MIT` |
| **Tokio** | Rust | Asynchronous runtime | `MIT` |
| **Rusqlite** & **SQLite** | Rust / C | Embedded local database & FTS5 search | `MIT` / Public Domain |
| **async-imap** | Rust | Direct IMAP protocol client | `MIT` / `Apache-2.0` |
| **lettre** | Rust | Direct SMTP mail transport | `MIT` |
| **mail-parser** | Rust | MIME & email message parser | `Apache-2.0` / `MIT` |
| **keyring** | Rust | Native OS credential storage | `MIT` / `Apache-2.0` |
| **reqwest** | Rust | HTTP client (OAuth 2.0 & optional AI calls) | `MIT` / `Apache-2.0` |
| **serde** & **serde_json** | Rust | Serialization & JSON handling | `MIT` / `Apache-2.0` |

---

## AI Models & External Providers

AuraMail uses a **Dual-AI architecture** that keeps intelligence local by default:

- **Decision AI (`auradecision-v3`)**: Structured deterministic JSON classification, priority scoring, and deadline extraction via an optional local GGUF model (`Owsil/auradecision-v3-gguf` on Hugging Face, ~986 MB, `Q4_K_M`) in **Ollama** (`MIT`).
- **Assistant AI (`auramate-v1`)**: Morning briefings, thread summaries, and Copilot chat powered by an optional local GGUF model (`Owsil/auramate-v1-gguf` on Hugging Face, ~1.1 GB, `Q4_K_M`).
- **Model & Provider Terms**:
  - Local GGUF models are **optional** downloads governed by their respective model cards and upstream open-weight licenses.
  - External AI providers (if manually configured by the user in Settings) are **disabled by default** and are subject to the terms of service and privacy policies of the chosen provider.

---

## Privacy, Security & Google API Compliance

- **Local-First & Zero Cloud Relay**: AuraMail connects **directly** from your device to your mail servers over IMAP/SMTP (and OAuth 2.0 for Gmail). There is **no** AuraMail cloud intermediary, **no** telemetry, and **no** advertising.
- **Native Security**: Credentials are stored in your OS Keyring (`libsecret` on Linux, Keychain on macOS, Credential Manager on Windows) with a `0600` POSIX fallback; incoming HTML emails are sanitized with `DOMPurify` inside a strict CSP sandboxed iframe; PGP support is built in.
- **Google API Services User Data Policy**: AuraMail's use and transfer of information received from Google APIs (for Gmail OAuth 2.0 integration) adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the **Limited Use** requirements. See [`docs/google-oauth.md`](docs/google-oauth.md), our [Privacy Policy](docs/privacy.html), and our [Terms of Service](docs/terms.html).
- **Security & Vulnerability Disclosure**: Never post real passwords, OAuth tokens, or private emails in public issues. Please report security vulnerabilities privately via [GitHub Security Advisories](https://github.com/LouwiDev/AuraMail/security/advisories).

---

## Trademarks & Disclaimer

- **Trademarks**: *Linux*, *macOS*, *Apple Silicon*, *Windows*, *Gmail*, *Google*, *Outlook*, *Arch Linux*, *Ollama*, *Hugging Face*, and all other third-party product names, logos, and brands are the property of their respective owners. Their mention in this repository is for identification and compatibility purposes only and does not imply endorsement or affiliation.
- **Disclaimer**: AuraMail is provided **"AS IS"**, without warranty of any kind, express or implied, in accordance with the [MIT License](LICENSE). As the software is currently in **Public Beta**, please back up critical data and report any issues you encounter.
