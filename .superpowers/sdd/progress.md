# SDD ledger — plan: docs/superpowers/plans/auramail-overhaul-plan.md

## Preflight Scan & Plan Verification
- Tâche 1 : Persistance IMAP <-> SQLite. Aucune contradiction avec les contraintes globales.
- Tâche 2 : Indexation SQLite FTS5. Complète la tâche 1 et alimente la recherche instantanée.
- Tâche 3 : Sécurisation HTML XSS. Essentiel pour la posture sécurité client mail.
- Tâche 4 : Factorisation code frontend (presets). Réduit la dette technique.
- Tâche 5 : Tests unitaires Rust. Garantit la non-régression.

Ruling: Plan approuvé, exécution séquentielle avec délégation chirurgicale à nvidia-coder et validation stricte.
Task 1: complete (IMAP sync persisted into SQLite with save_emails_batch)
Task 2: complete (FTS5 virtual table, triggers, and search_emails command added)
Task 3: complete (HTML sanitized & CSP injected in iframe)
Task 4: complete (mailPresets.ts shared between AccountModal and OnboardingWizard)
Task 5: complete (4/4 unit tests passing in Rust backend: db, fts5, learning, autoconfig)
Final review: complete (Audit findings resolved: IMAP attachment precedence bug, timeouts, AI triage persistence LEFT JOIN, FTS5 triggers, CSP sandboxing, CI workflow)

## Code Review Resolutions (10/10 fixes verified):
1. `src-tauri/src/mail/imap.rs`: Implemented `EitherStream` to support plaintext IMAP (port 143) and SSL/TLS seamlessly in `sync_folder`.
2. `src-tauri/src/mail/imap.rs`: Unified `list_mailboxes` with `connect_session` to authenticate on plaintext connections instead of silently returning default folders.
3. `src-tauri/src/mail/smtp.rs`: Handled non-email username identifiers for LDAP/cPanel server authentication.
4. `src-tauri/src/mail/mod.rs`: Added `body_plain` and `body_html` fields to `EmailItem`.
5. `src-tauri/src/commands.rs` & `src/App.tsx`: Wired `sync_imap_folder` to automatically persist fetched IMAP emails into SQLite database.
6. `src-tauri/src/db/mod.rs`: Added `sanitize_fts5_query` escaping `@`, `:`, quotes and wildcards in FTS5 searches.
7. `src-tauri/src/commands.rs`: Added `COLLATE NOCASE` to `get_emails` folder comparisons.
8. `src-tauri/src/commands.rs`: Added `SecretStore::delete_secret` on `delete_account` to prevent credential orphaning in OS keyring.
9. `src/App.tsx`: Separated `inboxUnreadCount` to prevent non-inbox folders from bleeding into the inbox counter.
10. `src/components/onboarding/OnboardingWizard.tsx`: Dynamically assigned `use_ssl: (port === 993)` in manual IMAP setup.
