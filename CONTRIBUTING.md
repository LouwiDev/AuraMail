# Contributing to AuraMail (Public Beta)

Thank you for your interest in **AuraMail**! AuraMail is currently in **public beta**, and we actively welcome **Pull Requests (PRs)**, **Merge Requests (MRs)**, bug reports, and **multi-platform beta testers** (Linux, macOS, Windows).

---

## How You Can Help

### 1. Multi-Platform Beta Testing
We need real-world testing across different operating systems and desktop environments:
- **Linux**: Debian/Ubuntu (`.deb`), Fedora/RHEL (`.rpm`), Arch/CachyOS (AUR), AppImage
- **macOS**: Apple Silicon (`aarch64`) & Intel (`x86_64`)
- **Windows**: Windows 10/11 (`x64` NSIS & MSI)

When opening an [issue](https://github.com/LouwiDev/AuraMail/issues), please include:
- Your OS, architecture, and AuraMail version (e.g. `v0.2.0`)
- Your email provider type (Gmail OAuth, Outlook, custom IMAP/SMTP) — **never share real passwords or tokens**
- Steps to reproduce and expected vs actual behavior

### 2. Pull Requests & Merge Requests
PRs and MRs are open for:
- Bug fixes & stability improvements
- UI/UX & accessibility polish (including RTL layout testing for Arabic & Urdu)
- Translation improvements across the 10 supported languages (`src/i18n/locales/`)
- Packaging & platform-specific fixes

---

## Local Development Setup

```bash
# 1. Install dependencies
npm ci

# 2. Verify TypeScript & frontend build
npm run build

# 3. Verify Rust backend & tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml

# 4. Run in development mode
npx tauri dev
```

Please make sure `npm run build` and `cargo test --manifest-path src-tauri/Cargo.toml` pass before submitting your PR/MR.
