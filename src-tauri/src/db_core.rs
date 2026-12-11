#![allow(dead_code, unused_imports, unused_variables)]
use crate::gmail::types::GmailDraft;
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AccountRecord {
    pub id: String,
    pub name: String,
    pub email: String,
    pub provider: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub auth_type: String,
    #[serde(default)]
    pub signature: String,
}

#[cfg(test)]
struct TestDataDir(PathBuf);

#[cfg(test)]
impl Drop for TestDataDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
thread_local! {
    static TEST_DATA_DIR: TestDataDir = {
        let dir = std::env::temp_dir().join(format!(
            "auramail_test_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let _ = std::fs::create_dir_all(&dir);
        TestDataDir(dir)
    };
}

fn resolve_os_data_base() -> PathBuf {
    if let Some(dir) = dirs::data_local_dir().or_else(dirs::data_dir) {
        return dir;
    }
    if let Ok(data_home) = std::env::var("XDG_DATA_HOME") {
        if !data_home.trim().is_empty() {
            return PathBuf::from(data_home);
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".local/share");
    }
    PathBuf::from(".")
}

pub fn get_data_dir() -> PathBuf {
    #[cfg(test)]
    {
        TEST_DATA_DIR.with(|d| d.0.clone())
    }
    #[cfg(not(test))]
    {
        if let Ok(custom_dir) = std::env::var("AURAMAIL_DATA_DIR") {
            if !custom_dir.trim().is_empty() {
                return PathBuf::from(custom_dir);
            }
        }
        // Keep using an existing relative data directory so upgrades never hide mail,
        // but never create a new one in the current working directory: a desktop launch
        // can start in a shared directory, which would expose the mail cache and secrets.
        let legacy_dir = PathBuf::from("./.auramail_data");
        if legacy_dir.exists() {
            return legacy_dir;
        }
        let base = resolve_os_data_base();
        let legacy_bundle_dir = base.join("com.auramail.desktop");
        if legacy_bundle_dir.exists() {
            return legacy_bundle_dir;
        }
        base.join("fr.auramail.desktop")
    }
}

pub fn get_models_dir() -> PathBuf {
    #[cfg(not(test))]
    {
        let legacy_models = resolve_os_data_base().join("auramail").join("models");
        if legacy_models.exists() {
            return legacy_models;
        }
    }
    get_data_dir().join("models")
}

pub fn get_bin_dir() -> PathBuf {
    get_data_dir().join("bin")
}

pub fn get_db_path() -> PathBuf {
    get_data_dir().join("auramail.db")
}

pub fn get_secrets_fallback_path() -> PathBuf {
    get_data_dir().join(".secrets_fallback.json")
}

/// Creates the application data directory with owner-only permissions.
/// Mail bodies, account metadata and the secrets fallback live here, so the
/// directory must never be readable by other local users.
pub fn ensure_private_data_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = std::fs::metadata(dir)?.permissions();
        permissions.set_mode(0o700);
        std::fs::set_permissions(dir, permissions)?;
    }
    Ok(())
}

/// Writes a secret-bearing file with `0600` permissions from the very first byte
/// instead of creating it world-readable and tightening it afterwards.
fn write_private_file(path: &Path, contents: &str) -> Result<(), String> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .map_err(|error| format!("Unable to write secrets file: {error}"))?;
    file.write_all(contents.as_bytes())
        .map_err(|error| format!("Unable to write secrets file: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = file
            .metadata()
            .map_err(|error| error.to_string())?
            .permissions();
        permissions.set_mode(0o600);
        std::fs::set_permissions(path, permissions).map_err(|error| error.to_string())?;
    }
    file.flush().map_err(|error| error.to_string())?;
    Ok(())
}

pub fn open_db() -> Result<Connection, String> {
    let db_path = get_db_path();
    if let Some(parent) = db_path.parent() {
        let _ = ensure_private_data_dir(parent);
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE
        | OpenFlags::SQLITE_OPEN_CREATE
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(&db_path, flags)
        .map_err(|e| format!("Unable to open SQLite {:?}: {}", db_path, e))?;
    let _ = conn.busy_timeout(std::time::Duration::from_millis(5000));
    let _ = conn.pragma_update(None, "synchronous", "NORMAL");
    let _ = conn.pragma_update(None, "temp_store", "MEMORY");
    let _ = conn.pragma_update(None, "cache_size", -16000);

    const CURRENT_SCHEMA_VERSION: i32 = 3;
    let schema_version: i32 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap_or(0);
    if schema_version >= CURRENT_SCHEMA_VERSION {
        return Ok(conn);
    }

    let _ = conn.pragma_update(None, "journal_mode", "WAL");

    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS accounts (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            provider TEXT NOT NULL,
            imap_host TEXT NOT NULL,
            imap_port INTEGER NOT NULL,
            smtp_host TEXT NOT NULL,
            smtp_port INTEGER NOT NULL,
            auth_type TEXT NOT NULL DEFAULT 'password',
            created_at TEXT NOT NULL,
            signature TEXT DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS emails (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            folder TEXT NOT NULL,
            message_id TEXT NOT NULL,
            thread_id TEXT,
            from_name TEXT,
            from_address TEXT NOT NULL,
            to_addresses TEXT NOT NULL,
            cc_addresses TEXT,
            subject TEXT,
            date TIMESTAMP NOT NULL,
            body_plain TEXT,
            body_html TEXT,
            snippet TEXT,
            is_read BOOLEAN DEFAULT 0,
            is_starred BOOLEAN DEFAULT 0,
            has_attachments BOOLEAN DEFAULT 0,
            workspace_id TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_emails_account_folder_date ON emails(account_id, folder, date DESC);
        CREATE TABLE IF NOT EXISTS email_attachments (
            id TEXT PRIMARY KEY,
            email_id TEXT NOT NULL,
            account_id TEXT NOT NULL,
            part_id TEXT NOT NULL,
            filename TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size INTEGER NOT NULL,
            content_id TEXT,
            transfer_encoding TEXT DEFAULT 'base64',
            is_inline INTEGER DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_email_attachments_email_id ON email_attachments(email_id);
        CREATE INDEX IF NOT EXISTS idx_email_attachments_account_id ON email_attachments(account_id);
        CREATE TRIGGER IF NOT EXISTS email_attachments_cascade_delete AFTER DELETE ON emails BEGIN
            DELETE FROM email_attachments WHERE email_id = old.id;
        END;
        CREATE TABLE IF NOT EXISTS imap_sync_state (
            account_id TEXT NOT NULL,
            folder TEXT NOT NULL,
            uid_validity INTEGER NOT NULL,
            next_uid INTEGER NOT NULL,
            synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (account_id, folder)
        );
        CREATE TABLE IF NOT EXISTS drafts (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            recipient TEXT NOT NULL,
            subject TEXT NOT NULL,
            body TEXT NOT NULL,
            reply_to_message_id TEXT,
            thread_id TEXT,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            body_html TEXT,
            cc TEXT,
            bcc TEXT,
            attachments JSON,
            remote_uid INTEGER,
            remote_folder TEXT,
            message_id TEXT
        );
        CREATE TABLE IF NOT EXISTS ai_settings (
            id TEXT PRIMARY KEY DEFAULT 'default',
            provider TEXT NOT NULL,
            endpoint_url TEXT NOT NULL,
            model_name TEXT NOT NULL,
            language TEXT NOT NULL,
            api_key TEXT NOT NULL,
            enabled BOOLEAN NOT NULL DEFAULT 1,
            background_daemon BOOLEAN NOT NULL DEFAULT 0,
            hardware_profile TEXT NOT NULL DEFAULT 'auto',
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS custom_categories (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            color TEXT NOT NULL,
            description TEXT NOT NULL,
            strict_senders TEXT NOT NULL,
            strict_keywords TEXT NOT NULL,
            priority INTEGER NOT NULL DEFAULT 3,
            suggested_action TEXT NOT NULL DEFAULT 'inbox',
            is_system BOOLEAN NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS ai_triage_feedback (
            id TEXT PRIMARY KEY,
            email_id TEXT NOT NULL,
            sender TEXT NOT NULL,
            subject TEXT NOT NULL,
            snippet TEXT NOT NULL,
            predicted_category TEXT NOT NULL,
            corrected_category TEXT NOT NULL,
            user_action TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS contacts (
            id TEXT PRIMARY KEY,
            account_id TEXT,
            name TEXT NOT NULL,
            email TEXT NOT NULL,
            phone TEXT,
            company TEXT,
            notes TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS triaged_email_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id TEXT NOT NULL,
            message_id TEXT NOT NULL,
            thread_id TEXT,
            sender TEXT NOT NULL,
            subject TEXT,
            category TEXT NOT NULL,
            action TEXT NOT NULL,
            confidence REAL DEFAULT 1.0,
            triaged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(account_id, message_id)
        );
        CREATE INDEX IF NOT EXISTS idx_triaged_emails ON triaged_email_records(account_id, message_id);
        INSERT OR IGNORE INTO ai_settings (id, provider, endpoint_url, model_name, language, api_key, enabled, background_daemon) VALUES ('default', 'embedded', 'http://localhost:11434', 'auramate-v1', 'en', '', 1, 0);
        INSERT OR IGNORE INTO custom_categories (id, name, color, description, strict_senders, strict_keywords, priority, suggested_action, is_system) VALUES
            ('cat-urgent', 'Urgent', '#ef4444', 'Emails requiring immediate attention or reply', '', 'urgent,asap,immédiat,action requise', 5, 'pin', 1),
            ('cat-factures', 'Factures', '#10b981', 'Invoices, receipts, statements and payment notices', '', 'facture,invoice,reçu,receipt,paiement,prestation,prélèvement', 4, 'archive', 1),
            ('cat-newsletters', 'Newsletters', '#8b5cf6', 'Newsletters, marketing communications and periodic digests', '', 'newsletter,désabonner,unsubscribe,digest,hebdomadaire', 1, 'archive', 1),
            ('cat-dev', 'Dev', '#06b6d4', 'Development notifications, code repositories, pull requests and CI/CD', 'github.com,gitlab.com', 'github,gitlab,pull request,build failed,pipeline,commit', 3, 'inbox', 1),
            ('cat-personnel', 'Personnel', '#3b82f6', 'Personal, family or direct correspondence', '', '', 2, 'inbox', 1);
        CREATE TABLE IF NOT EXISTS learned_triage_rules (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL DEFAULT '',
            rule_type TEXT NOT NULL CHECK(rule_type IN ('sender', 'domain', 'keyword')),
            pattern TEXT NOT NULL,
            target_category TEXT NOT NULL,
            source TEXT NOT NULL CHECK(source IN ('user', 'auto_learned', 'seed')),
            hit_count INTEGER NOT NULL DEFAULT 0,
            confirmations INTEGER NOT NULL DEFAULT 1,
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_learned_triage_rules_unique
            ON learned_triage_rules(account_id, rule_type, pattern);
        CREATE INDEX IF NOT EXISTS idx_learned_triage_rules_enabled
            ON learned_triage_rules(enabled, account_id);
        INSERT OR IGNORE INTO learned_triage_rules (id, account_id, rule_type, pattern, target_category, source, hit_count, confirmations, enabled) VALUES
            ('seed-kw-unsubscribe', '', 'keyword', 'unsubscribe', 'newsletter', 'seed', 0, 1, 1),
            ('seed-kw-se-desinscrire', '', 'keyword', 'se désinscrire', 'newsletter', 'seed', 0, 1, 1),
            ('seed-kw-desabonner', '', 'keyword', 'se désabonner', 'newsletter', 'seed', 0, 1, 1),
            ('seed-kw-desinscription', '', 'keyword', 'lien de désinscription', 'newsletter', 'seed', 0, 1, 1);
        "#,
    )
    .map_err(|error| format!("Initialisation de la base AuraMail impossible : {error}"))?;
    let _ = conn.execute(
        "ALTER TABLE accounts ADD COLUMN signature TEXT DEFAULT ''",
        [],
    );
    let _ = conn.execute("ALTER TABLE drafts ADD COLUMN body_html TEXT", []);
    let _ = conn.execute("ALTER TABLE drafts ADD COLUMN cc TEXT", []);
    let _ = conn.execute("ALTER TABLE drafts ADD COLUMN bcc TEXT", []);
    let _ = conn.execute("ALTER TABLE drafts ADD COLUMN attachments JSON", []);
    let _ = conn.execute("ALTER TABLE drafts ADD COLUMN remote_uid INTEGER", []);
    let _ = conn.execute("ALTER TABLE drafts ADD COLUMN remote_folder TEXT", []);
    let _ = conn.execute("ALTER TABLE drafts ADD COLUMN message_id TEXT", []);
    let _ = conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_drafts_account_remote ON drafts(account_id, remote_folder, remote_uid)",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE triaged_email_records ADD COLUMN deadline TEXT",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE triaged_email_records ADD COLUMN triage_reason TEXT",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE ai_settings ADD COLUMN triage_model TEXT DEFAULT 'auradecision-v3'",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE ai_settings ADD COLUMN hardware_profile TEXT NOT NULL DEFAULT 'auto'",
        [],
    );
    // Older builds seeded an AI endpoint that does not exist by default; move those
    // untouched rows to the local Ollama defaults used by the UI.
    let _ = conn.execute(
        "UPDATE ai_settings SET provider='ollama', endpoint_url='http://localhost:11434', model_name='auramate-v1' WHERE id='default' AND provider='auramate_container' AND api_key=''",
        [],
    );
    let _ = conn.execute(
        "UPDATE ai_settings SET model_name='auramate-v1' WHERE lower(model_name) LIKE 'qwen%' OR lower(model_name) LIKE 'llama%' OR lower(model_name) LIKE 'mistral%' OR lower(model_name) LIKE 'gemma%' OR lower(model_name) LIKE 'phi%' OR lower(model_name) LIKE 'deepseek%'",
        [],
    );
    let _ = conn.execute(
        "UPDATE ai_settings SET triage_model='auradecision-v3' WHERE triage_model IS NULL OR trim(triage_model) = '' OR lower(trim(triage_model)) LIKE 'auradecision-v2%' OR lower(trim(triage_model)) LIKE 'auradecision-v1%' OR lower(trim(triage_model)) NOT LIKE 'auradecision%'",
        [],
    );

    // Email Attachments Schema & Index Migration (Milestone M2 / R1)
    let attachments_table_exists: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'email_attachments'",
            [],
            |_| Ok(()),
        )
        .is_ok();
    if !attachments_table_exists {
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS email_attachments (
                id TEXT PRIMARY KEY,
                email_id TEXT NOT NULL,
                account_id TEXT NOT NULL,
                part_id TEXT NOT NULL,
                filename TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                size INTEGER NOT NULL,
                content_id TEXT,
                transfer_encoding TEXT DEFAULT 'base64',
                is_inline INTEGER DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_email_attachments_email_id ON email_attachments(email_id);
            CREATE INDEX IF NOT EXISTS idx_email_attachments_account_id ON email_attachments(account_id);
            CREATE TRIGGER IF NOT EXISTS email_attachments_cascade_delete AFTER DELETE ON emails BEGIN
                DELETE FROM email_attachments WHERE email_id = old.id;
            END;
            "#,
        )
        .map_err(|error| format!("Initialisation de la table email_attachments impossible : {error}"))?;
    } else {
        let _ = conn.execute(
            "ALTER TABLE email_attachments ADD COLUMN content_id TEXT",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE email_attachments ADD COLUMN transfer_encoding TEXT DEFAULT 'base64'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE email_attachments ADD COLUMN is_inline INTEGER DEFAULT 0",
            [],
        );
        let _ = conn.execute("CREATE INDEX IF NOT EXISTS idx_email_attachments_email_id ON email_attachments(email_id)", []);
        let _ = conn.execute("CREATE INDEX IF NOT EXISTS idx_email_attachments_account_id ON email_attachments(account_id)", []);
        let _ = conn.execute(
            r#"
            CREATE TRIGGER IF NOT EXISTS email_attachments_cascade_delete AFTER DELETE ON emails BEGIN
                DELETE FROM email_attachments WHERE email_id = old.id;
            END;
            "#,
            [],
        );
    }

    // FTS5 Full-Text Search Schema & Triggers (Milestone M1 / R3)
    let fts_exists: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'emails_fts'",
            [],
            |_| Ok(()),
        )
        .is_ok();
    if !fts_exists {
        conn.execute_batch(
            r#"
            CREATE VIRTUAL TABLE IF NOT EXISTS emails_fts USING fts5(
                sender,
                recipients,
                subject,
                body_text,
                tokenize = 'unicode61 remove_diacritics 2'
            );

            CREATE TRIGGER IF NOT EXISTS emails_ai AFTER INSERT ON emails BEGIN
                INSERT INTO emails_fts(rowid, sender, recipients, subject, body_text)
                VALUES (
                    new.rowid,
                    coalesce(new.from_name, '') || ' ' || coalesce(new.from_address, ''),
                    coalesce(new.to_addresses, '') || ' ' || coalesce(new.cc_addresses, ''),
                    coalesce(new.subject, ''),
                    coalesce(new.body_plain, new.snippet, '')
                );
            END;

            CREATE TRIGGER IF NOT EXISTS emails_ad AFTER DELETE ON emails BEGIN
                DELETE FROM emails_fts WHERE rowid = old.rowid;
            END;

            CREATE TRIGGER IF NOT EXISTS emails_au AFTER UPDATE ON emails BEGIN
                DELETE FROM emails_fts WHERE rowid = old.rowid;
                INSERT INTO emails_fts(rowid, sender, recipients, subject, body_text)
                VALUES (
                    new.rowid,
                    coalesce(new.from_name, '') || ' ' || coalesce(new.from_address, ''),
                    coalesce(new.to_addresses, '') || ' ' || coalesce(new.cc_addresses, ''),
                    coalesce(new.subject, ''),
                    coalesce(new.body_plain, new.snippet, '')
                );
            END;
            "#,
        )
        .map_err(|error| {
            format!("Initialisation de la table FTS5 emails_fts impossible : {error}")
        })?;
    }

    // Initial migration: populate emails_fts from existing emails if emails_fts is empty
    let fts_is_empty = conn
        .query_row("SELECT 1 FROM emails_fts LIMIT 1", [], |_| Ok(()))
        .is_err();
    if fts_is_empty {
        let _ = conn.execute(
            r#"
            INSERT INTO emails_fts(rowid, sender, recipients, subject, body_text)
            SELECT rowid,
                   coalesce(from_name, '') || ' ' || coalesce(from_address, ''),
                   coalesce(to_addresses, '') || ' ' || coalesce(cc_addresses, ''),
                   coalesce(subject, ''),
                   coalesce(body_plain, snippet, '')
            FROM emails
            "#,
            [],
        );
    }

    let _ = conn.execute_batch(
        r#"
        CREATE INDEX IF NOT EXISTS idx_emails_account_lower_folder_date ON emails(account_id, lower(folder), date DESC);
        CREATE INDEX IF NOT EXISTS idx_emails_account_date ON emails(account_id, date DESC);
        CREATE INDEX IF NOT EXISTS idx_emails_account_unread ON emails(account_id, is_read, lower(folder), date DESC);
        CREATE INDEX IF NOT EXISTS idx_emails_account_starred ON emails(account_id, is_starred, date DESC);
        CREATE INDEX IF NOT EXISTS idx_emails_account_message_id ON emails(account_id, message_id);
        CREATE INDEX IF NOT EXISTS idx_emails_account_thread_id ON emails(account_id, thread_id);
        CREATE INDEX IF NOT EXISTS idx_triaged_account_category ON triaged_email_records(account_id, category);
        CREATE INDEX IF NOT EXISTS idx_triaged_message_id ON triaged_email_records(message_id);
        "#,
    );
    let _ = conn.pragma_update(None, "user_version", CURRENT_SCHEMA_VERSION);

    Ok(conn)
}

pub fn init_db() -> Result<Connection, String> {
    open_db()
}

pub fn normalize_password(pwd: &str) -> String {
    pwd.chars().filter(|c| !c.is_whitespace()).collect()
}

fn read_secrets_fallback_map() -> HashMap<String, String> {
    let fallback_path = get_secrets_fallback_path();
    if let Ok(content) = std::fs::read_to_string(&fallback_path) {
        if let Ok(map) = serde_json::from_str::<HashMap<String, String>>(&content) {
            return map;
        }
    }
    HashMap::new()
}

fn write_secrets_fallback_map(map: &HashMap<String, String>) -> Result<(), String> {
    let fallback_path = get_secrets_fallback_path();
    let json = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    write_private_file(&fallback_path, &json)
}

pub fn save_account_password(account_id: &str, email: &str, password: &str) -> Result<(), String> {
    let normalized = normalize_password(password);

    // Sauvegarde locale immédiate (0600) pour ne jamais bloquer Tokio sur D-Bus secret-service.
    let mut map = read_secrets_fallback_map();
    if !account_id.is_empty() {
        map.insert(format!("account_pass_{}", account_id), normalized.clone());
    }
    if !email.trim().is_empty() {
        map.insert(email.trim().to_string(), normalized.clone());
    }
    write_secrets_fallback_map(&map)?;

    // Synchronisation asynchrone vers le trousseau système (best-effort, non bloquante).
    let acc_owned = account_id.to_string();
    let email_owned = email.to_string();
    std::thread::spawn(move || {
        for service in &["fr.auramail.desktop.custom", "com.auramail.desktop"] {
            if let Ok(entry) = keyring::Entry::new(service, &acc_owned) {
                let _ = entry.set_password(&normalized);
            }
            if let Ok(entry) = keyring::Entry::new(service, &email_owned) {
                let _ = entry.set_password(&normalized);
            }
        }
    });

    Ok(())
}

pub fn save_oauth_refresh_token(
    account_id: &str,
    email: &str,
    refresh_token: &str,
) -> Result<(), String> {
    let trimmed = refresh_token.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    let mut map = read_secrets_fallback_map();
    if !account_id.trim().is_empty() {
        map.insert(
            format!("oauth_refresh_{}", account_id.trim()),
            trimmed.to_string(),
        );
    }
    if !email.trim().is_empty() {
        map.insert(
            format!("oauth_refresh_{}", email.trim()),
            trimmed.to_string(),
        );
    }
    write_secrets_fallback_map(&map)
}

pub fn get_oauth_refresh_token(account_id: &str, email: &str) -> Option<String> {
    let map = read_secrets_fallback_map();
    let by_id = format!("oauth_refresh_{}", account_id.trim());
    let by_email = format!("oauth_refresh_{}", email.trim());
    map.get(&by_id)
        .or_else(|| map.get(&by_email))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn get_fallback_plain_password(account_id: &str, email: &str) -> Option<String> {
    let map = read_secrets_fallback_map();
    let by_id = format!("account_pass_{}", account_id.trim());
    for candidate in [map.get(&by_id), map.get(email.trim())] {
        if let Some(val) = candidate {
            let norm = normalize_password(val);
            if !norm.is_empty() && !norm.starts_with("xoauth2:") {
                return Some(norm);
            }
        }
    }
    let mut legacy_keys: Vec<(&String, &String)> = map
        .iter()
        .filter(|(k, v)| {
            k.starts_with("account_pass_")
                && !v.trim().is_empty()
                && !normalize_password(v).starts_with("xoauth2:")
        })
        .collect();
    legacy_keys.sort_by(|a, b| a.0.cmp(b.0));
    legacy_keys
        .into_iter()
        .map(|(_, v)| normalize_password(v))
        .find(|v| !v.is_empty())
}

pub fn resolve_account_password(account_id: &str, email: &str) -> Option<String> {
    get_account_password(account_id, email)
}

pub(crate) fn password_from_fallback_map(
    map: &HashMap<String, String>,
    account_id: &str,
    email: &str,
) -> Option<String> {
    let account_key = format!("account_pass_{account_id}");
    map.get(&account_key)
        .or_else(|| map.get(email))
        .filter(|password| !password.is_empty())
        .map(|password| normalize_password(password))
}

pub fn get_account_password(account_id: &str, email: &str) -> Option<String> {
    // 1. Lecture instantanée depuis le fichier privé local (.secrets_fallback.json)
    let fallback_path = get_secrets_fallback_path();
    if let Ok(content) = std::fs::read_to_string(&fallback_path) {
        if let Ok(map) = serde_json::from_str::<std::collections::HashMap<String, String>>(&content)
        {
            if let Some(password) = password_from_fallback_map(&map, account_id, email) {
                return Some(password);
            }
        }
    }

    // 2. Fallback vers le trousseau système si absent du fichier local
    for service in &[
        "com.auramail.desktop",
        "fr.auramail.desktop.custom",
        "fr.auramail.desktop.google",
    ] {
        if let Ok(entry) = keyring::Entry::new(service, account_id) {
            if let Ok(pwd) = entry.get_password() {
                if !pwd.is_empty() {
                    return Some(normalize_password(&pwd));
                }
            }
        }
        if let Ok(entry) = keyring::Entry::new(service, email) {
            if let Ok(pwd) = entry.get_password() {
                if !pwd.is_empty() {
                    return Some(normalize_password(&pwd));
                }
            }
        }
    }

    None
}

pub fn save_account_to_db(account: &AccountRecord) -> Result<String, String> {
    let conn = open_db()?;

    let existing_id: Option<String> = conn
        .query_row(
            "SELECT id FROM accounts WHERE lower(email) = lower(?1) OR (id != '' AND id = ?2)",
            params![account.email, account.id],
            |row| row.get(0),
        )
        .ok();

    if let Some(id) = existing_id {
        conn.execute(
            r#"
            UPDATE accounts SET
                name = ?1,
                provider = ?2,
                imap_host = ?3,
                imap_port = ?4,
                smtp_host = ?5,
                smtp_port = ?6,
                auth_type = 'password',
                signature = ?7
            WHERE id = ?8
            "#,
            params![
                account.name,
                account.provider,
                account.imap_host,
                account.imap_port as i64,
                account.smtp_host,
                account.smtp_port as i64,
                account.signature,
                id,
            ],
        )
        .map_err(|e| format!("Error updating account {}: {}", id, e))?;
        Ok(id)
    } else {
        let new_id = if account.id.is_empty() {
            format!("acc-{}", uuid::Uuid::new_v4())
        } else {
            account.id.clone()
        };
        conn.execute(
            r#"
            INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type, created_at, signature)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'password', datetime('now'), ?9)
            "#,
            params![
                new_id,
                account.name,
                account.email,
                account.provider,
                account.imap_host,
                account.imap_port as i64,
                account.smtp_host,
                account.smtp_port as i64,
                account.signature,
            ],
        )
        .map_err(|e| format!("Error inserting account: {}", e))?;
        Ok(new_id)
    }
}

pub fn delete_account_from_db(account_id: &str) -> Result<(), String> {
    let mut conn = open_db()?;

    // Get email before deleting the account record so its credentials can be removed too.
    let email: Option<String> = conn
        .query_row(
            "SELECT email FROM accounts WHERE id = ?1",
            params![account_id],
            |row| row.get(0),
        )
        .ok();

    // Account removal also removes its offline mail cache and account-scoped state atomically.
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM ai_triage_feedback WHERE email_id IN (SELECT id FROM emails WHERE account_id = ?1)",
        params![account_id],
    )
    .map_err(|e| format!("Unable to delete triage history: {e}"))?;
    tx.execute(
        "DELETE FROM email_attachments WHERE account_id = ?1",
        params![account_id],
    )
    .map_err(|e| format!("Unable to delete attachments: {e}"))?;
    tx.execute(
        "DELETE FROM emails WHERE account_id = ?1",
        params![account_id],
    )
    .map_err(|e| format!("Unable to delete email cache: {e}"))?;
    tx.execute(
        "DELETE FROM imap_sync_state WHERE account_id = ?1",
        params![account_id],
    )
    .map_err(|e| format!("Unable to delete sync state: {e}"))?;
    tx.execute(
        "DELETE FROM drafts WHERE account_id = ?1",
        params![account_id],
    )
    .map_err(|e| format!("Unable to delete drafts: {e}"))?;
    let _ = tx.execute(
        "DELETE FROM triaged_email_records WHERE account_id = ?1",
        params![account_id],
    );
    let _ = tx.execute(
        "DELETE FROM contacts WHERE account_id = ?1",
        params![account_id],
    );
    tx.execute("DELETE FROM accounts WHERE id = ?1", params![account_id])
        .map_err(|e| format!("Suppression du compte impossible : {e}"))?;
    tx.commit().map_err(|e| e.to_string())?;

    // Keyring
    for service in &[
        "com.auramail.desktop",
        "fr.auramail.desktop.custom",
        "fr.auramail.desktop.google",
    ] {
        if let Ok(entry) = keyring::Entry::new(service, account_id) {
            let _ = entry.delete_credential();
        }
        if let Some(ref email_val) = email {
            if let Ok(entry) = keyring::Entry::new(service, email_val) {
                let _ = entry.delete_credential();
            }
        }
    }

    // Fallback JSON
    let mut map = read_secrets_fallback_map();
    let mut changed = map.remove(&format!("account_pass_{}", account_id)).is_some();
    changed |= map.remove(&format!("oauth_refresh_{}", account_id)).is_some();
    if let Some(ref email_val) = email {
        changed |= map.remove(email_val).is_some();
        changed |= map.remove(&format!("oauth_refresh_{}", email_val)).is_some();
    }
    if changed {
        let _ = write_secrets_fallback_map(&map);
    }

    Ok(())
}
pub fn load_accounts_from_db() -> Result<Vec<AccountRecord>, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare("SELECT id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type, coalesce(signature, '') FROM accounts ORDER BY created_at ASC")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(AccountRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                email: row.get(2)?,
                provider: row.get(3)?,
                imap_host: row.get(4)?,
                imap_port: row.get::<_, i64>(5)? as u16,
                smtp_host: row.get(6)?,
                smtp_port: row.get::<_, i64>(7)? as u16,
                auth_type: row.get(8)?,
                signature: row.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Lecture d’un compte AuraMail impossible : {error}"))
}

pub fn save_draft_db(
    account_id: &str,
    draft_id: Option<String>,
    recipient: &str,
    cc: Option<&str>,
    bcc: Option<&str>,
    subject: &str,
    body: &str,
    body_html: Option<&str>,
    attachments: Option<&str>,
    reply_to: Option<String>,
    thread_id: Option<String>,
) -> Result<String, String> {
    save_draft_db_full(
        account_id,
        draft_id,
        recipient,
        cc,
        bcc,
        subject,
        body,
        body_html,
        attachments,
        reply_to,
        thread_id,
        None,
        None,
        None,
    )
}

pub fn save_draft_db_full(
    account_id: &str,
    draft_id: Option<String>,
    recipient: &str,
    cc: Option<&str>,
    bcc: Option<&str>,
    subject: &str,
    body: &str,
    body_html: Option<&str>,
    attachments: Option<&str>,
    reply_to: Option<String>,
    thread_id: Option<String>,
    remote_uid: Option<u32>,
    remote_folder: Option<&str>,
    message_id: Option<&str>,
) -> Result<String, String> {
    let conn = open_db()?;
    let id = draft_id.unwrap_or_else(|| format!("draft-{}", uuid::Uuid::new_v4()));
    conn.execute(
        r#"
        INSERT INTO drafts (
            id, account_id, recipient, cc, bcc, subject, body, body_html,
            attachments, reply_to_message_id, thread_id, remote_uid, remote_folder, message_id, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
            recipient = excluded.recipient,
            cc = excluded.cc,
            bcc = excluded.bcc,
            subject = excluded.subject,
            body = excluded.body,
            body_html = excluded.body_html,
            attachments = excluded.attachments,
            reply_to_message_id = excluded.reply_to_message_id,
            thread_id = excluded.thread_id,
            remote_uid = COALESCE(excluded.remote_uid, drafts.remote_uid),
            remote_folder = COALESCE(excluded.remote_folder, drafts.remote_folder),
            message_id = COALESCE(excluded.message_id, drafts.message_id),
            updated_at = CURRENT_TIMESTAMP
        "#,
        params![
            id,
            account_id,
            recipient,
            cc,
            bcc,
            subject,
            body,
            body_html,
            attachments,
            reply_to,
            thread_id,
            remote_uid.map(|u| u as i64),
            remote_folder,
            message_id,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn update_draft_remote_sync_db(
    draft_id: &str,
    remote_uid: Option<u32>,
    remote_folder: Option<&str>,
    message_id: Option<&str>,
) -> Result<bool, String> {
    let conn = open_db()?;
    let affected = conn
        .execute(
            r#"
        UPDATE drafts
        SET remote_uid = ?1,
            remote_folder = ?2,
            message_id = ?3,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?4
        "#,
            params![
                remote_uid.map(|u| u as i64),
                remote_folder,
                message_id,
                draft_id
            ],
        )
        .map_err(|e| e.to_string())?;
    Ok(affected > 0)
}

pub fn get_draft_by_id(draft_id: &str) -> Result<Option<GmailDraft>, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare(
            r#"
            SELECT id, recipient, cc, bcc, subject, body, body_html, attachments, updated_at,
                   remote_uid, remote_folder, message_id, account_id
            FROM drafts
            WHERE id = ?1
            "#,
        )
        .map_err(|e| e.to_string())?;

    let mut rows = stmt
        .query_map(params![draft_id], |row| {
            let att_json: Option<String> = row.get(7)?;
            let attachments = att_json.and_then(|s| {
                if s.trim().is_empty() {
                    None
                } else {
                    serde_json::from_str::<Vec<crate::net_mail::OutgoingAttachment>>(&s).ok()
                }
            });
            let remote_uid_val: Option<i64> = row.get(9)?;
            Ok(GmailDraft {
                id: row.get(0)?,
                to: row.get(1)?,
                cc: row.get(2)?,
                bcc: row.get(3)?,
                subject: row.get(4)?,
                body: row.get(5)?,
                body_html: row.get(6)?,
                attachments,
                updated_at: row.get(8)?,
                remote_uid: remote_uid_val.map(|v| v as u32),
                remote_folder: row.get(10)?,
                message_id: row.get(11)?,
                account_id: row.get(12)?,
            })
        })
        .map_err(|e| e.to_string())?;

    match rows.next() {
        Some(Ok(draft)) => Ok(Some(draft)),
        Some(Err(e)) => Err(e.to_string()),
        None => Ok(None),
    }
}

pub fn list_drafts_db(account_id: &str) -> Result<Vec<GmailDraft>, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare(
            r#"
            SELECT id, recipient, cc, bcc, subject, body, body_html, attachments, updated_at,
                   remote_uid, remote_folder, message_id, account_id
            FROM drafts
            WHERE account_id = ?1 OR ?1 = '' OR ?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED'
            ORDER BY updated_at DESC
            "#,
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![account_id], |row| {
            let att_json: Option<String> = row.get(7)?;
            let attachments = att_json.and_then(|s| {
                if s.trim().is_empty() {
                    None
                } else {
                    serde_json::from_str::<Vec<crate::net_mail::OutgoingAttachment>>(&s).ok()
                }
            });
            let remote_uid_val: Option<i64> = row.get(9)?;
            Ok(GmailDraft {
                id: row.get(0)?,
                to: row.get(1)?,
                cc: row.get(2)?,
                bcc: row.get(3)?,
                subject: row.get(4)?,
                body: row.get(5)?,
                body_html: row.get(6)?,
                attachments,
                updated_at: row.get(8)?,
                remote_uid: remote_uid_val.map(|v| v as u32),
                remote_folder: row.get(10)?,
                message_id: row.get(11)?,
                account_id: row.get(12)?,
            })
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Lecture d’un brouillon impossible : {error}"))
}

pub fn delete_draft_db(draft_id: &str) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute("DELETE FROM drafts WHERE id = ?1", params![draft_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn purge_draft_ghost_emails(
    account_id: &str,
    message_id: Option<&str>,
    remote_folder: Option<&str>,
    remote_uid: Option<u32>,
) -> Result<usize, String> {
    let conn = open_db()?;
    let mut deleted = 0;

    if let Some(msg_id) = message_id {
        if !msg_id.trim().is_empty() {
            let n = conn
                .execute(
                    "DELETE FROM emails WHERE account_id = ?1 AND message_id = ?2",
                    params![account_id, msg_id],
                )
                .map_err(|e| format!("Error deleting emails by message_id: {e}"))?;
            deleted += n;
        }
    }

    if let (Some(folder), Some(uid)) = (remote_folder, remote_uid) {
        let expected_id = format!(
            "{}:{}:msg-{}",
            account_id,
            crate::net_mail::encode_imap_id_component(folder),
            uid
        );
        let n = conn.execute(
            "DELETE FROM emails WHERE account_id = ?1 AND (id = ?2 OR (folder = ?3 AND id LIKE ?4))",
            params![account_id, expected_id, folder, format!("%:msg-{}", uid)],
        )
        .map_err(|e| format!("Error deleting emails by UID/id: {e}"))?;
        deleted += n;
    }

    Ok(deleted)
}

pub fn save_sent_email_db(
    account_id: &str,
    from_address: &str,
    to: &str,
    subject: &str,
    body: &str,
    cc: Option<&str>,
    has_attachments: bool,
    body_html: Option<&str>,
) -> Result<String, String> {
    let conn = open_db()?;
    let id = format!("msg-{}", uuid::Uuid::new_v4());
    let now = chrono::Utc::now().to_rfc3339();
    conn.execute(
        r#"
        INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, cc_addresses, subject, date, body_plain, body_html, snippet, is_read, has_attachments)
        VALUES (?1, ?2, 'Sent', ?1, ?1, ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?8, 1, ?10)
        "#,
        params![id, account_id, from_address, to, cc, subject, now, body, body_html, has_attachments as i32],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

/// Rebuilds the entire FTS5 search index from the `emails` table.
/// Useful for database maintenance, testing, and migration verification.
pub fn rebuild_fts_index(conn: &Connection) -> Result<usize, String> {
    conn.execute("DELETE FROM emails_fts", [])
        .map_err(|e| format!("Error clearing emails_fts: {e}"))?;
    let inserted = conn
        .execute(
            r#"
        INSERT OR REPLACE INTO emails_fts(rowid, sender, recipients, subject, body_text)
        SELECT rowid,
               coalesce(from_name, '') || ' ' || coalesce(from_address, ''),
               coalesce(to_addresses, '') || ' ' || coalesce(cc_addresses, ''),
               coalesce(subject, ''),
               coalesce(body_plain, snippet, '')
        FROM emails
        "#,
            [],
        )
        .map_err(|e| format!("Error rebuilding emails_fts: {e}"))?;
    Ok(inserted)
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct AttachmentRecord {
    pub id: String,
    pub email_id: String,
    pub account_id: String,
    pub part_id: String,
    pub filename: String,
    pub mime_type: String,
    pub size: i64,
    pub content_id: Option<String>,
    pub transfer_encoding: Option<String>,
    pub is_inline: bool,
}

pub fn save_attachment_records_batch(
    conn: &Connection,
    records: &[AttachmentRecord],
) -> Result<(), String> {
    if records.is_empty() {
        return Ok(());
    }
    let mut stmt = conn
        .prepare(
            r#"
            INSERT INTO email_attachments (
                id, email_id, account_id, part_id, filename, mime_type, size, content_id, transfer_encoding, is_inline
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(id) DO UPDATE SET
                filename = excluded.filename,
                mime_type = excluded.mime_type,
                size = excluded.size,
                content_id = excluded.content_id,
                transfer_encoding = excluded.transfer_encoding,
                is_inline = excluded.is_inline
            "#,
        )
        .map_err(|e| e.to_string())?;

    for rec in records {
        stmt.execute(params![
            rec.id,
            rec.email_id,
            rec.account_id,
            rec.part_id,
            rec.filename,
            rec.mime_type,
            rec.size,
            rec.content_id,
            rec.transfer_encoding.as_deref().unwrap_or("base64"),
            if rec.is_inline { 1 } else { 0 },
        ])
        .map_err(|e| {
            format!(
                "Failed to insert attachment {}: {}",
                rec.filename, e
            )
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_v3_adds_hardware_profile_with_auto_default() {
        let conn = open_db().expect("open_db should succeed");
        let version: i32 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version query should succeed");
        assert!(version >= 3, "expected schema_version >= 3, got {version}");

        let profile: String = conn
            .query_row(
                "SELECT hardware_profile FROM ai_settings WHERE id = 'default'",
                [],
                |r| r.get(0),
            )
            .expect("hardware_profile column should exist on default row");
        assert_eq!(profile, "auto");
    }

    #[test]
    fn models_and_bin_dirs_resolve_under_data_dir() {
        let data = get_data_dir();
        assert_eq!(get_models_dir(), data.join("models"));
        assert_eq!(get_bin_dir(), data.join("bin"));
    }

    #[test]
    fn migrates_legacy_v2_ai_settings_without_hardware_profile() {
        let db_path = get_db_path();
        if db_path.exists() {
            let _ = std::fs::remove_file(&db_path);
        }
        {
            let legacy_conn = Connection::open(&db_path).expect("create legacy db");
            legacy_conn
                .execute_batch(
                    r#"
                    CREATE TABLE ai_settings (
                        id TEXT PRIMARY KEY DEFAULT 'default',
                        provider TEXT NOT NULL,
                        endpoint_url TEXT NOT NULL,
                        model_name TEXT NOT NULL,
                        language TEXT NOT NULL,
                        api_key TEXT NOT NULL,
                        enabled BOOLEAN NOT NULL DEFAULT 1,
                        background_daemon BOOLEAN NOT NULL DEFAULT 0,
                        triage_model TEXT DEFAULT 'auradecision-v3',
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    );
                    INSERT INTO ai_settings (id, provider, endpoint_url, model_name, language, api_key, enabled, background_daemon)
                    VALUES ('default', 'ollama', 'http://localhost:11434', 'auramate-v1', 'en', '', 1, 0);
                    PRAGMA user_version = 2;
                    "#,
                )
                .expect("seed legacy v2 table");
        }

        let conn = open_db().expect("open_db should migrate legacy v2 db cleanly");
        let version: i32 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert!(version >= 3);
        let profile: String = conn
            .query_row(
                "SELECT hardware_profile FROM ai_settings WHERE id = 'default'",
                [],
                |r| r.get(0),
            )
            .expect("hardware_profile migrated");
        assert_eq!(profile, "auto");
    }
}
