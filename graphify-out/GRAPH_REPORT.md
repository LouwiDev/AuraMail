# Graph Report - MyMail  (2026-10-15)

## Corpus Check
- Corpus is ~38,323 words - fits in a single context window. You may not need a graph.

## Summary
- 301 nodes · 471 edges · 19 communities (13 shown, 6 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 3 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- React UI & Zen Components
- Project Manifest & Scripts
- Rust IMAP & Network Protocol
- Tauri IPC & Account Commands
- Tauri Desktop Configuration
- TypeScript Client Configuration
- AI BYOK Triage Pipeline
- SQLite Database & Learning Store
- Frontend Runtime Dependencies
- Lettre SMTP Transport Engine
- Styling & Build Tooling
- AuraMail Architecture & Philosophy
- Node TypeScript Build Config
- OS Keyring Security Store
- Package Metadata

## God Nodes (most connected - your core abstractions)
1. `compilerOptions` - 18 edges
2. `react` - 13 edges
3. `AppState` - 12 edges
4. `lucide-react` - 11 edges
5. `App()` - 11 edges
6. `EmailContent` - 10 edges
7. `Email` - 8 edges
8. `Workspace` - 8 edges
9. `AuraMail Architecture` - 7 edges
10. `TriageResult` - 6 edges

## Surprising Connections (you probably didn't know these)
- `Desktop Release Pipeline (Tauri Multiplatform)` --implements--> `AuraMail Architecture`  [INFERRED]
  .github/workflows/release.yml → ARCHITECTURE.md
- `AuraMail Overview` --conceptually_related_to--> `AuraMail Architecture`  [INFERRED]
  README.md → ARCHITECTURE.md
- `triage_email_direct()` --references--> `AppState`  [EXTRACTED]
  src-tauri/src/commands.rs → src-tauri/src/lib.rs
- `test_imap_connection()` --references--> `ImapConfig`  [EXTRACTED]
  src-tauri/src/commands.rs → src-tauri/src/mail/imap.rs
- `ZenSidebarProps` --references--> `Workspace`  [EXTRACTED]
  src/components/layout/ZenSidebar.tsx → src/types/index.ts

## Import Cycles
- None detected.

## Communities (19 total, 6 thin omitted)

### Community 0 - "React UI & Zen Components"
Cohesion: 0.11
Nodes (38): lucide-react, react, @tauri-apps/api, App(), DEFAULT_WORKSPACES, SettingsModal(), SettingsModalProps, TriageBadge() (+30 more)

### Community 1 - "Project Manifest & Scripts"
Cohesion: 0.06
Nodes (32): name, private, scripts, build, dev, preview, tauri, type (+24 more)

### Community 2 - "Rust IMAP & Network Protocol"
Cohesion: 0.08
Nodes (12): AuthUrlResponse, OAuthAccountResult, OAuthManager, sync_imap_folder(), test_imap_connection(), AutoconfigClient, DiscoveredMailConfig, FetchedEmail (+4 more)

### Community 3 - "Tauri IPC & Account Commands"
Cohesion: 0.11
Nodes (12): add_account(), delete_account(), discover_mail_config(), get_accounts(), get_emails(), get_learned_rules(), get_workspaces(), record_triage_correction() (+4 more)

### Community 4 - "Tauri Desktop Configuration"
Cohesion: 0.09
Nodes (22): app, security, windows, bundleMediaFramework, build, beforeBuildCommand, beforeDevCommand, devUrl (+14 more)

### Community 5 - "TypeScript Client Configuration"
Cohesion: 0.10
Nodes (20): compilerOptions, allowImportingTsExtensions, baseUrl, isolatedModules, jsx, lib, module, moduleResolution (+12 more)

### Community 6 - "AI BYOK Triage Pipeline"
Cohesion: 0.20
Nodes (9): AuraLLM, build_few_shot_instructions(), EmailContent, OllamaProvider, OpenAICompatibleProvider, TriageResult, AiProviderConfig, generate_reply_direct() (+1 more)

### Community 7 - "SQLite Database & Learning Store"
Cohesion: 0.17
Nodes (7): clear_learning_data(), CorrectionEntry, get_all_learned_rules(), get_relevant_corrections(), LearnedRule, save_correction(), init_db()

### Community 8 - "Frontend Runtime Dependencies"
Cohesion: 0.13
Nodes (15): dependencies, clsx, cmdk, lucide-react, @radix-ui/react-dialog, @radix-ui/react-dropdown-menu, @radix-ui/react-slot, @radix-ui/react-tooltip (+7 more)

### Community 9 - "Lettre SMTP Transport Engine"
Cohesion: 0.21
Nodes (4): send_smtp_email(), OutgoingEmail, SmtpConfig, SmtpEngine

### Community 10 - "Styling & Build Tooling"
Cohesion: 0.18
Nodes (11): devDependencies, autoprefixer, postcss, tailwindcss, @tauri-apps/cli, @types/node, @types/react, @types/react-dom (+3 more)

### Community 11 - "AuraMail Architecture & Philosophy"
Cohesion: 0.22
Nodes (8): AuraMail Architecture, BYOK AI Triage Engine, OS Keyring Store (Secret Service / KWallet), SQLite FTS5 Local Persistence, Zen Aesthetics & Ergonomics, Desktop Release Pipeline (Tauri Multiplatform), Vite Web Entrypoint, AuraMail Overview

### Community 12 - "Node TypeScript Build Config"
Cohesion: 0.25
Nodes (7): compilerOptions, allowSyntheticDefaultImports, composite, module, moduleResolution, skipLibCheck, include

## Knowledge Gaps
- **25 isolated node(s):** `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-slot`, `@radix-ui/react-tooltip`, `@tanstack/react-virtual` (+20 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 157 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **6 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `react` connect `React UI & Zen Components` to `Project Manifest & Scripts`?**
  _High betweenness centrality (0.036) - this node is a cross-community bridge._
- **What connects `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-slot` to the rest of the system?**
  _25 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `React UI & Zen Components` be split into smaller, more focused modules?**
  _Cohesion score 0.11450980392156863 - nodes in this community are weakly interconnected._
- **Why does `dependencies` connect `Frontend Runtime Dependencies` to `Project Manifest & Scripts`?**
  _High betweenness centrality (0.033) - this node is a cross-community bridge._
- **Should `Project Manifest & Scripts` be split into smaller, more focused modules?**
  _Cohesion score 0.05555555555555555 - nodes in this community are weakly interconnected._
- **Why does `lucide-react` connect `React UI & Zen Components` to `Project Manifest & Scripts`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **Should `Rust IMAP & Network Protocol` be split into smaller, more focused modules?**
  _Cohesion score 0.0846774193548387 - nodes in this community are weakly interconnected._