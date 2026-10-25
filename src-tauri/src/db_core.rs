#![allow(dead_code, unused_imports, unused_variables)]
use crate::gmail::types::GmailDraft;
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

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
}

pub fn get_data_dir() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let dir = PathBuf::from(home).join(".local/share/com.auramail.desktop");
        if dir.exists() {
            return dir;
        }
    }
    PathBuf::from("./.auramail_data")
}

pub fn get_db_path() -> PathBuf {
    get_data_dir().join("auramail.db")
}

pub fn get_secrets_fallback_path() -> PathBuf {
    get_data_dir().join(".secrets_fallback.json")
}

pub fn open_db() -> Result<Connection, String> {
    let db_path = get_db_path();
    if let Some(parent) = db_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE
        | OpenFlags::SQLITE_OPEN_CREATE
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(&db_path, flags)
        .map_err(|e| format!("Impossible d'ouvrir SQLite {:?}: {}", db_path, e))?;

    let _ = conn.execute_batch(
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
            created_at TEXT NOT NULL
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
        CREATE TABLE IF NOT EXISTS drafts (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            recipient TEXT NOT NULL,
            subject TEXT NOT NULL,
            body TEXT NOT NULL,
            reply_to_message_id TEXT,
            thread_id TEXT,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        "#,
    );
    Ok(conn)
}

pub fn normalize_password(pwd: &str) -> String {
    pwd.chars().filter(|c| !c.is_whitespace()).collect()
}

pub fn save_account_password(account_id: &str, email: &str, password: &str) -> Result<(), String> {
    let normalized = normalize_password(password);

    // Keyring
    for service in &["fr.auramail.desktop.custom", "com.auramail.desktop"] {
        if let Ok(entry) = keyring::Entry::new(service, account_id) {
            let _ = entry.set_password(&normalized);
        }
        if let Ok(entry) = keyring::Entry::new(service, email) {
            let _ = entry.set_password(&normalized);
        }
    }

    // Fallback JSON
    let fallback_path = get_secrets_fallback_path();
    let mut map = if fallback_path.exists() {
        let content = std::fs::read_to_string(&fallback_path).unwrap_or_default();
        serde_json::from_str::<std::collections::HashMap<String, String>>(&content)
            .unwrap_or_default()
    } else {
        std::collections::HashMap::new()
    };

    map.insert(format!("account_pass_{}", account_id), normalized.clone());
    map.insert(email.to_string(), normalized);

    let json = serde_json::to_string_pretty(&map).map_err(|e| e.to_string())?;
    std::fs::write(fallback_path, json).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn resolve_account_password(account_id: &str, email: &str) -> Option<String> {
    get_account_password(account_id, email)
}

pub fn get_account_password(account_id: &str, email: &str) -> Option<String> {
    // 1. Keyring first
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

    // 2. Fallback JSON
    let fallback_path = get_secrets_fallback_path();
    if let Ok(content) = std::fs::read_to_string(&fallback_path) {
        if let Ok(map) = serde_json::from_str::<std::collections::HashMap<String, String>>(&content)
        {
            let key = format!("account_pass_{}", account_id);
            if let Some(p) = map.get(&key).filter(|s| !s.is_empty()) {
                return Some(normalize_password(p));
            }
            if let Some(p) = map.get(email).filter(|s| !s.is_empty()) {
                return Some(normalize_password(p));
            }
            for (k, v) in &map {
                if (k.contains(account_id) || k.contains(email)) && !v.is_empty() {
                    return Some(normalize_password(v));
                }
            }
            if map.len() == 1 {
                if let Some(v) = map.values().next().filter(|s| !s.is_empty()) {
                    return Some(normalize_password(v));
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
                auth_type = 'password'
            WHERE id = ?7
            "#,
            params![
                account.name,
                account.provider,
                account.imap_host,
                account.imap_port as i64,
                account.smtp_host,
                account.smtp_port as i64,
                id,
            ],
        )
        .map_err(|e| format!("Erreur UPDATE account {}: {}", id, e))?;
        Ok(id)
    } else {
        let new_id = if account.id.is_empty() {
            format!(
                "acc-{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_millis()
            )
        } else {
            account.id.clone()
        };
        conn.execute(
            r#"
            INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type, created_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'password', datetime('now'))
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
            ],
        )
        .map_err(|e| format!("Erreur INSERT account: {}", e))?;
        Ok(new_id)
    }
}

pub fn delete_account_from_db(account_id: &str) -> Result<(), String> {
    let conn = open_db()?;

    // Get email before deleting record
    let email: Option<String> = conn
        .query_row(
            "SELECT email FROM accounts WHERE id = ?1",
            params![account_id],
            |row| row.get(0),
        )
        .ok();

    // DB
    conn.execute("DELETE FROM accounts WHERE id = ?1", params![account_id])
        .map_err(|e| e.to_string())?;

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
    let fallback_path = get_secrets_fallback_path();
    if fallback_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&fallback_path) {
            if let Ok(mut map) =
                serde_json::from_str::<std::collections::HashMap<String, String>>(&content)
            {
                map.remove(&format!("account_pass_{}", account_id));
                if let Some(ref email_val) = email {
                    map.remove(email_val);
                }
                if let Ok(json) = serde_json::to_string_pretty(&map) {
                    let _ = std::fs::write(fallback_path, json);
                }
            }
        }
    }

    Ok(())
}
pub fn load_accounts_from_db() -> Result<Vec<AccountRecord>, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare("SELECT id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type FROM accounts ORDER BY created_at ASC")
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
            })
        })
        .map_err(|e| e.to_string())?;

    let mut accounts = Vec::new();
    for r in rows.flatten() {
        accounts.push(r);
    }
    Ok(accounts)
}

pub fn save_draft_db(
    account_id: &str,
    draft_id: Option<String>,
    recipient: &str,
    subject: &str,
    body: &str,
    reply_to: Option<String>,
    thread_id: Option<String>,
) -> Result<String, String> {
    let conn = open_db()?;
    let id = draft_id.unwrap_or_else(|| format!("draft-{}", uuid::Uuid::new_v4()));
    conn.execute(
        r#"
        INSERT INTO drafts (id, account_id, recipient, subject, body, reply_to_message_id, thread_id, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
            recipient = excluded.recipient,
            subject = excluded.subject,
            body = excluded.body,
            updated_at = CURRENT_TIMESTAMP
        "#,
        params![id, account_id, recipient, subject, body, reply_to, thread_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn list_drafts_db(account_id: &str) -> Result<Vec<GmailDraft>, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare("SELECT id, recipient, subject, body, updated_at FROM drafts WHERE account_id = ?1 OR ?1 = '' ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![account_id], |row| {
            Ok(GmailDraft {
                id: row.get(0)?,
                to: row.get(1)?,
                subject: row.get(2)?,
                body: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;

    Ok(rows.flatten().collect())
}

pub fn delete_draft_db(draft_id: &str) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute("DELETE FROM drafts WHERE id = ?1", params![draft_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn save_sent_email_db(
    account_id: &str,
    from_address: &str,
    to: &str,
    subject: &str,
    body: &str,
) -> Result<String, String> {
    let conn = open_db()?;
    let id = format!("msg-{}", uuid::Uuid::new_v4());
    let now = chrono::Utc::now().to_rfc3339();
    conn.execute(
        r#"
        INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, snippet, is_read)
        VALUES (?1, ?2, 'Sent', ?1, ?1, ?3, ?3, ?4, ?5, ?6, ?7, ?7, 1)
        "#,
        params![id, account_id, from_address, to, subject, now, body],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}
