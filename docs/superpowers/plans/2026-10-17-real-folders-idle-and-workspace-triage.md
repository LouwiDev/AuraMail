# Real IMAP Folders, Real-Time IDLE Sync & Workspace AI Triage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Equip AuraMail with real server IMAP folder listing, background real-time sync (IMAP IDLE), workspace-themed AI triage badges, and drag-and-drop workspace reassignment with instant Few-Shot learning.

**Architecture:** 
- Backend (Tauri v2 / Rust): Native IMAP folder discovery (`list_mailboxes`), background Tokio IDLE/sync loop emitting Tauri window events (`auramail://new-mail`), and workspace-aware prompt builder in `src-tauri/src/ai/mod.rs`.
- Frontend (React 19 / TypeScript): Dynamic folder tree in `ZenSidebar.tsx`, background listener in `App.tsx`, workspace badges on mail cards, and HTML5 Drag-and-Drop to workspaces with immediate SQLite rule persistence.

**Tech Stack:** Tauri v2, Rust (`async-imap`, `tokio`, `sqlx`), React 19, TypeScript, Tailwind CSS, Lucide icons.

**Spec:** Decisions recorded in SDD ledger (`.superpowers/sdd/progress.md`) and `/grill-me` session.

## Global Constraints
- Zero mock data: real accounts, real IMAP folders, real local persistence.
- Offline-first: folders and emails cached in SQLite so switching views is instant even without internet.
- Non-blocking: background sync and IDLE loops must run on detached Tokio threads without freezing Tauri IPC handlers.
- Safe drag-and-drop: drag payloads transfer email IDs cleanly without DOM corruption.
- All Rust tests (`cargo test`) and TypeScript builds (`npm run build`) must pass 100% at each task boundary.

## Review Focus
1. Non-standard IMAP folder paths (e.g. Gmail `[Gmail]/Messages envoyés`, UTF-7 modified names) displaying friendly localized labels in the UI.
2. Connection drop or socket timeout during IMAP IDLE recovering gracefully with exponential backoff rather than panicking.
3. Drag-and-drop from multiple rapid user gestures remaining idempotent in SQLite.
4. AI assigning unknown or ambiguous workspaces defaulting safely to the active workspace.
5. Workspace deletion cascading cleanly without orphaning assigned email tags.

---

### Task 1: Real IMAP Folders Discovery & Sidebar Rendering

**Files:**
- Modify: `src-tauri/src/mail/imap.rs:82-127`
- Modify: `src-tauri/src/commands.rs:180-210`
- Modify: `src-tauri/src/mail/mod.rs:20-29`
- Modify: `src/components/layout/ZenSidebar.tsx:30-140`
- Modify: `src/App.tsx:50-130`
- Test: `src-tauri/src/mail/imap.rs`

**Interfaces:**
- Produces: `commands::get_account_folders(account_id: String) -> Result<Vec<FolderItem>, String>`
- Consumes: `ImapEngine::list_mailboxes(&config)`

- [ ] **Step 1: Write unit test for folder classification and normalization**

In `src-tauri/src/mail/imap.rs` (under `#[cfg(test)]`):
```rust
#[test]
fn test_folder_label_normalization() {
    assert_eq!(ImapEngine::normalize_folder_name("[Gmail]/Sent Mail"), ("Sent", "sent"));
    assert_eq!(ImapEngine::normalize_folder_name("INBOX"), ("Boîte de réception", "inbox"));
    assert_eq!(ImapEngine::normalize_folder_name("Trash"), ("Corbeille", "trash"));
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test --manifest-path src-tauri/Cargo.toml test_folder_label_normalization`
Expected: FAIL (method not defined).

- [ ] **Step 3: Implement folder normalization and `get_account_folders` command**

In `src-tauri/src/mail/imap.rs`:
Add `pub fn normalize_folder_name(raw: &str) -> (&'static str, &'static str)` mapping standard and Gmail/Outlook folder strings to human labels and canonical role slugs.

In `src-tauri/src/commands.rs`:
Expose `#[tauri::command] pub async fn get_account_folders(state: State<'_, Arc<AppState>>, account_id: String) -> Result<Vec<mail::FolderItem>, String>`. Resolve account config, fetch mailboxes, and return structured `FolderItem` with unread counts queried from SQLite `emails` table.

Register in `src-tauri/src/lib.rs` inside `generate_handler![]`.

- [ ] **Step 4: Update `ZenSidebar.tsx` and `App.tsx` to display real folders dynamically**

In `ZenSidebar.tsx`:
Add `accountFolders?: FolderItem[]` prop. If populated, render real folders grouped by system (Inbox, Sent, Drafts, Trash, Spam) and custom tags/labels, falling back to standard defaults if loading.

In `App.tsx`:
When `activeAccountId` changes, call `invoke<FolderItem[]>("get_account_folders", { accountId: activeAccountId })` and pass to `ZenSidebar`.

- [ ] **Step 5: Verify tests and build pass**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && npm run build`
Expected: All tests pass, build completes in <3s.

---

### Task 2: Real-Time Background Sync & IMAP IDLE Listener

**Files:**
- Create: `src-tauri/src/mail/idle.rs`
- Modify: `src-tauri/src/mail/mod.rs`
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src/App.tsx:120-160`

**Interfaces:**
- Produces: Tauri window event `auramail://new-mail` with `{ account_id: String, folder: String, new_count: usize }`
- Consumes: `AppHandle::emit`

- [ ] **Step 1: Write integration test for background sync polling loop**

In `src-tauri/src/mail/idle.rs` (under `#[cfg(test)]`):
Verify sync check logic detects new message count difference between local DB and remote IMAP total.

- [ ] **Step 2: Implement background worker in `src-tauri/src/mail/idle.rs`**

Create `start_account_idle_worker(app_handle: AppHandle, account: AccountItem, poll_interval_secs: u64)`:
Runs in a background `tokio::spawn`. Every N seconds (or on IMAP IDLE pulse), connects securely, queries message count in `INBOX`, synchronizes new emails into SQLite via `save_emails_batch`, and emits `auramail://new-mail` to the webview window.

- [ ] **Step 3: Wire auto-start of worker on app boot and account addition**

In `src-tauri/src/lib.rs`:
On app setup, load accounts from SQLite and start background workers for all active accounts.

In `src-tauri/src/commands.rs`:
In `add_account`, spawn the worker for the newly added account immediately.

- [ ] **Step 4: Listen to `auramail://new-mail` in React `App.tsx`**

In `src/App.tsx`:
Add an effect using `@tauri-apps/api/event::listen("auramail://new-mail", ...)`:
When event matches `activeAccountId` and `activeFolder`, call `loadFolderEmails(activeAccountId, activeFolder)` automatically. The UI updates seamlessly in real time without clicking "Relever".

- [ ] **Step 5: Verify build & tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && npm run build`
Expected: 100% pass.

---

### Task 3: Workspace Thematic AI Triage & Dynamic Badges

**Files:**
- Modify: `src-tauri/src/ai/mod.rs:180-260`
- Modify: `src-tauri/src/commands.rs:40-70`
- Modify: `src-tauri/src/db/mod.rs:95-130`
- Modify: `src/components/mail/MailList.tsx:160-220`
- Modify: `src/types/index.ts:1-25`

**Interfaces:**
- Produces: `TriageResult.assigned_workspace_id: Option<String>`
- Consumes: `workspaces` table (`id`, `name`, `color`)

- [ ] **Step 1: Add unit test for workspace-aware triage prompt builder**

In `src-tauri/src/ai/mod.rs` (under `#[cfg(test)]`):
```rust
#[test]
fn test_workspace_prompt_inclusion() {
    let workspaces = vec![WorkspaceItem { id: "pro".into(), name: "Professionnel".into(), color: "#3b82f6".into(), unread_count: 0 }];
    let prompt = build_workspace_triage_prompt(&workspaces);
    assert!(prompt.contains("Professionnel"));
    assert!(prompt.contains("assigned_workspace_id"));
}
```

- [ ] **Step 2: Update database schema and `TriageResult`**

In `src-tauri/src/db/mod.rs`:
Ensure `emails` table has column `workspace_id TEXT REFERENCES workspaces(id)`.
Add trigger / update logic to persist `assigned_workspace_id`.

In `src-tauri/src/ai/mod.rs`:
Add `pub assigned_workspace_id: Option<String>` to `TriageResult`.
Instruct the LLM in the system prompt to choose the best workspace based on email content and workspace names.

- [ ] **Step 3: Display Workspace badge in `MailList.tsx`**

In `src/components/mail/MailList.tsx`:
For each email, if `mail.workspaceId` is present, display a subtle rounded tag with the workspace's color and name (e.g. `[• Personnel]`, `[• Pro]`).

- [ ] **Step 4: Verify tests and compilation**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && npm run build`
Expected: PASS.

---

### Task 4: Drag & Drop Workspace Reassignment & Instant Few-Shot Learning

**Files:**
- Modify: `src/components/mail/MailList.tsx:170-220`
- Modify: `src/components/workspace/WorkspaceSwitcher.tsx:40-80`
- Modify: `src-tauri/src/commands.rs:70-110`
- Modify: `src/App.tsx:210-260`
- Test: `src-tauri/src/db/learning.rs`

**Interfaces:**
- Produces: `commands::reassign_email_workspace(email_id: String, workspace_id: String, sender: String, subject: String)`
- Consumes: `db::learning::save_correction`

- [ ] **Step 1: Add unit test for instant few-shot rule generation on drag reassignment**

In `src-tauri/src/db/learning.rs`:
Test that calling reassignment generates a high-confidence rule (confidence: 0.95) immediately for that sender.

- [ ] **Step 2: Implement `reassign_email_workspace` Tauri command**

In `src-tauri/src/commands.rs`:
Add `reassign_email_workspace(email_id, workspace_id, sender, subject, state)`:
1. `UPDATE emails SET workspace_id = ? WHERE id = ?`.
2. Insert rule into `ai_learned_rules` with 0.95 confidence: `"Classer les emails de '<sender>' dans le workspace '<workspace_name>'"`.
3. Return updated rule.

- [ ] **Step 3: Implement HTML5 Drag and Drop in UI**

In `MailList.tsx`:
Add `draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", mail.id)}` to each email card with active visual drag styling (`opacity-60 cursor-grab`).

In `WorkspaceSwitcher.tsx`:
Add `onDragOver={(e) => e.preventDefault()}` and `onDrop={(e) => handleDrop(e, ws.id)}` with hover highlight ring (`ring-2 ring-zen-accent`).

In `App.tsx`:
Handle drop callback by calling `invoke("reassign_email_workspace", ...)`, updating local state, and showing a brief notification: `"Email assigné à [Workspace] — Règle IA apprise !"`.

- [ ] **Step 4: End-to-end verification**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && npm run build`
Expected: All tests pass, zero errors.
