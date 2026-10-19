use chrono::{DateTime, Utc};
use sqlx::{sqlite::SqlitePoolOptions, Pool, Row, Sqlite};
use std::path::PathBuf;

pub mod learning;
pub mod tags;

pub type DbPool = Pool<Sqlite>;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct EmailTagItem {
    pub id: i64,
    pub name: String,
}

/// Represents an email to be inserted into the database
#[derive(Debug, Clone)]
pub struct NewEmail {
    pub id: String,
    pub account_id: String,
    pub folder: String,
    pub message_id: String,
    pub thread_id: Option<String>,
    pub from_name: Option<String>,
    pub from_address: String,
    pub to_addresses: String,
    pub cc_addresses: Option<String>,
    pub subject: Option<String>,
    pub date: DateTime<Utc>,
    pub body_plain: Option<String>,
    pub body_html: Option<String>,
    pub snippet: Option<String>,
    pub is_read: bool,
    pub is_starred: bool,
    pub has_attachments: bool,
    pub workspace_id: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
pub struct EmailRow {
    pub id: String,
    pub account_id: String,
    pub folder: String,
    pub message_id: String,
    pub thread_id: Option<String>,
    pub from_name: Option<String>,
    pub from_address: String,
    pub to_addresses: String,
    pub cc_addresses: Option<String>,
    pub subject: Option<String>,
    pub date: String, // Stored as TIMESTAMP string in SQLite
    pub body_plain: Option<String>,
    pub body_html: Option<String>,
    pub snippet: Option<String>,
    pub is_read: bool,
    pub is_starred: bool,
    pub has_attachments: bool,
    pub workspace_id: Option<String>,
    // AI triage fields (optional, from left join)
    pub category: Option<String>,
    pub priority_score: Option<i64>,
    pub summary: Option<String>,
    pub reasoning: Option<String>,
    pub suggested_actions: Option<String>,
    pub category_confidence: Option<String>,
    pub priority_confidence: Option<String>,
    pub evidence: Option<String>,
    pub workspace_confidence: Option<String>,
}

pub async fn init_db(data_dir: PathBuf) -> Result<DbPool, String> {
    tokio::fs::create_dir_all(&data_dir)
        .await
        .map_err(|e| format!("Impossible de créer le dossier data : {}", e))?;

    let db_path = data_dir.join("auramail.db");
    let conn_str = format!("sqlite://{}?mode=rwc", db_path.to_string_lossy());

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect(&conn_str)
        .await
        .map_err(|e| format!("Échec connexion SQLite : {}", e))?;

    // Migration FTS5 automatique si l'ancienne table virtuelle ne contient pas la colonne 'id'
    let needs_fts_recreate = match sqlx::query("SELECT id FROM emails_fts LIMIT 0")
        .execute(&pool)
        .await
    {
        Ok(_) => false,
        Err(_) => {
            let table_exists: bool = sqlx::query_scalar::<_, i32>(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='emails_fts'",
            )
            .fetch_one(&pool)
            .await
            .unwrap_or(0)
                > 0;
            table_exists
        }
    };

    if needs_fts_recreate {
        let _ = sqlx::query("DROP TRIGGER IF EXISTS emails_fts_insert")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DROP TRIGGER IF EXISTS emails_fts_delete")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DROP TRIGGER IF EXISTS emails_fts_update")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DROP TABLE IF EXISTS emails_fts")
            .execute(&pool)
            .await;
    }

    // Exécution des migrations et création des tables FTS5
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS workspaces (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            icon TEXT NOT NULL,
            color TEXT NOT NULL,
            ai_prompt_override TEXT
        );

        CREATE TABLE IF NOT EXISTS accounts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            provider TEXT NOT NULL,
            imap_host TEXT NOT NULL,
            imap_port INTEGER NOT NULL,
            smtp_host TEXT NOT NULL,
            smtp_port INTEGER NOT NULL,
            auth_type TEXT NOT NULL,
            workspace_id TEXT REFERENCES workspaces(id),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS emails (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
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
            workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS ai_triage (
            email_id TEXT PRIMARY KEY REFERENCES emails(id) ON DELETE CASCADE,
            category TEXT,
            category_confidence TEXT NOT NULL DEFAULT 'reliable',
            priority_score INTEGER,
            priority_confidence TEXT NOT NULL DEFAULT 'reliable',
            summary TEXT NOT NULL,
            reasoning TEXT,
            evidence TEXT NOT NULL DEFAULT '[]',
            suggested_actions TEXT,
            assigned_workspace_id TEXT,
            workspace_confidence TEXT NOT NULL DEFAULT 'needs_review',
            model_used TEXT NOT NULL,
            triaged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS ai_triage_pending (
            email_id TEXT PRIMARY KEY REFERENCES emails(id) ON DELETE CASCADE,
            result_json TEXT NOT NULL,
            original_json TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS ai_triage_examples (
            id INTEGER PRIMARY KEY AUTOINCREMENT, email_id TEXT NOT NULL, sender TEXT NOT NULL,
            subject_keywords TEXT NOT NULL, original_category TEXT, corrected_category TEXT,
            original_priority INTEGER, corrected_priority INTEGER, original_workspace_id TEXT,
            corrected_workspace_id TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS ai_triage_examples_sender_created ON ai_triage_examples(sender, created_at DESC);
        CREATE TABLE IF NOT EXISTS email_tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 40)
        );
        CREATE TABLE IF NOT EXISTS email_tag_assignments (
            email_id TEXT NOT NULL REFERENCES emails(id) ON DELETE CASCADE,
            tag_id INTEGER NOT NULL REFERENCES email_tags(id) ON DELETE CASCADE,
            PRIMARY KEY (email_id, tag_id)
        );
        CREATE INDEX IF NOT EXISTS idx_email_tag_assignments_tag_email ON email_tag_assignments(tag_id, email_id);

        -- Table virtuelle FTS5 pour recherche instantanée (standalone avec triggers)
        CREATE VIRTUAL TABLE IF NOT EXISTS emails_fts USING fts5(
            id UNINDEXED,
            account_id UNINDEXED,
            subject,
            from_name,
            from_address,
            snippet,
            body_plain
        );

        -- Trigger pour synchronisation INSERT
        CREATE TRIGGER IF NOT EXISTS emails_fts_insert AFTER INSERT ON emails BEGIN
            INSERT INTO emails_fts (id, account_id, subject, from_name, from_address, snippet, body_plain)
            VALUES (new.id, new.account_id, new.subject, new.from_name, new.from_address, new.snippet, new.body_plain);
        END;

        -- Trigger pour synchronisation DELETE
        CREATE TRIGGER IF NOT EXISTS emails_fts_delete AFTER DELETE ON emails BEGIN
            DELETE FROM emails_fts WHERE id = old.id;
        END;

        -- Trigger pour synchronisation UPDATE
        CREATE TRIGGER IF NOT EXISTS emails_fts_update AFTER UPDATE ON emails BEGIN
            UPDATE emails_fts SET
                account_id = new.account_id,
                subject = new.subject,
                from_name = new.from_name,
                from_address = new.from_address,
                snippet = new.snippet,
                body_plain = new.body_plain
            WHERE id = new.id;
        END;

        -- Corrections manuelles de l'utilisateur (pour Few-Shot Learning)
        CREATE TABLE IF NOT EXISTS ai_corrections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email_id TEXT NOT NULL,
            sender TEXT NOT NULL,
            subject_keywords TEXT,
            original_category TEXT NOT NULL,
            corrected_category TEXT NOT NULL,
            original_priority INTEGER NOT NULL,
            corrected_priority INTEGER NOT NULL,
            user_note TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        -- Règles synthétisées apprises au fil de l'eau
        CREATE TABLE IF NOT EXISTS ai_learned_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            workspace_id TEXT NOT NULL,
            rule_text TEXT NOT NULL,
            confidence REAL NOT NULL,
            sample_count INTEGER NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        -- Index d'accélération pour les requêtes courantes
        CREATE INDEX IF NOT EXISTS idx_emails_acc_folder_date ON emails(account_id, folder, date DESC);
        CREATE INDEX IF NOT EXISTS idx_emails_message_id ON emails(message_id);
        "#
    )
    .execute(&pool)
    .await
    .map_err(|e| format!("Échec initialisation schéma DB : {}", e))?;

    let has_confidence_column: bool = sqlx::query_scalar(
        "SELECT COUNT(*) FROM pragma_table_info('ai_triage') WHERE name='category_confidence'",
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| e.to_string())?;
    if !has_confidence_column {
        sqlx::query("ALTER TABLE ai_triage RENAME TO ai_triage_legacy")
            .execute(&pool)
            .await
            .map_err(|e| e.to_string())?;
        sqlx::query("CREATE TABLE ai_triage (email_id TEXT PRIMARY KEY REFERENCES emails(id) ON DELETE CASCADE, category TEXT, category_confidence TEXT NOT NULL DEFAULT 'reliable', priority_score INTEGER, priority_confidence TEXT NOT NULL DEFAULT 'reliable', summary TEXT NOT NULL, reasoning TEXT, evidence TEXT NOT NULL DEFAULT '[]', suggested_actions TEXT, assigned_workspace_id TEXT, workspace_confidence TEXT NOT NULL DEFAULT 'needs_review', model_used TEXT NOT NULL, triaged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)").execute(&pool).await.map_err(|e| e.to_string())?;
        sqlx::query("INSERT INTO ai_triage (email_id, category, priority_score, summary, reasoning, suggested_actions, model_used, triaged_at) SELECT email_id, category, priority_score, summary, reasoning, suggested_actions, model_used, triaged_at FROM ai_triage_legacy").execute(&pool).await.map_err(|e| e.to_string())?;
        sqlx::query("DROP TABLE ai_triage_legacy")
            .execute(&pool)
            .await
            .map_err(|e| e.to_string())?;
    }
    sqlx::query("CREATE TABLE IF NOT EXISTS ai_triage_pending (email_id TEXT PRIMARY KEY REFERENCES emails(id) ON DELETE CASCADE, result_json TEXT NOT NULL, original_json TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)")
        .execute(&pool).await.map_err(|e| e.to_string())?;
    let has_original_json: bool = sqlx::query_scalar(
        "SELECT COUNT(*) FROM pragma_table_info('ai_triage_pending') WHERE name='original_json'",
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| e.to_string())?;
    if !has_original_json {
        sqlx::query("ALTER TABLE ai_triage_pending ADD COLUMN original_json TEXT")
            .execute(&pool)
            .await
            .map_err(|e| e.to_string())?;
    }
    sqlx::query(
        "UPDATE ai_triage_pending SET original_json = result_json WHERE original_json IS NULL",
    )
    .execute(&pool)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query("CREATE TABLE IF NOT EXISTS ai_triage_examples (id INTEGER PRIMARY KEY AUTOINCREMENT, email_id TEXT NOT NULL, sender TEXT NOT NULL, subject_keywords TEXT NOT NULL, original_category TEXT, corrected_category TEXT, original_priority INTEGER, corrected_priority INTEGER, original_workspace_id TEXT, corrected_workspace_id TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)").execute(&pool).await.map_err(|e| e.to_string())?;
    sqlx::query("CREATE INDEX IF NOT EXISTS ai_triage_examples_sender_created ON ai_triage_examples(sender, created_at DESC)").execute(&pool).await.map_err(|e| e.to_string())?;

    // Migration dynamique pour bases existantes : ajout de la colonne workspace_id sur emails
    let has_ws_column: bool = sqlx::query_scalar::<_, i32>(
        "SELECT COUNT(*) FROM pragma_table_info('emails') WHERE name='workspace_id'",
    )
    .fetch_one(&pool)
    .await
    .unwrap_or(0)
        > 0;

    if !has_ws_column {
        sqlx::query("ALTER TABLE emails ADD COLUMN workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL")
            .execute(&pool)
            .await
            .map_err(|e| format!("Échec migration colonne workspace_id : {}", e))?;
    }

    sqlx::query("CREATE INDEX IF NOT EXISTS idx_emails_workspace_id ON emails(workspace_id)")
        .execute(&pool)
        .await
        .map_err(|e| format!("Échec création index idx_emails_workspace_id : {}", e))?;

    // Trigger de nettoyage en cascade sans orphelins en cas de suppression d'un workspace
    sqlx::query(
        r#"
        CREATE TRIGGER IF NOT EXISTS workspace_delete_cleanup
        AFTER DELETE ON workspaces
        BEGIN
            UPDATE emails SET workspace_id = NULL WHERE workspace_id = old.id;
            DELETE FROM ai_learned_rules WHERE workspace_id = old.id;
        END;
        "#,
    )
    .execute(&pool)
    .await
    .map_err(|e| format!("Échec création trigger workspace_delete_cleanup : {}", e))?;

    // Peupler la table FTS5 avec les emails existants si elle est vide
    let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM emails_fts")
        .fetch_one(&pool)
        .await
        .map_err(|e| format!("Échec de comptage des lignes FTS5 : {}", e))?;
    if count.0 == 0 {
        sqlx::query(
            r#"
            INSERT INTO emails_fts (id, account_id, subject, from_name, from_address, snippet, body_plain)
            SELECT id, account_id, subject, from_name, from_address, snippet, body_plain FROM emails
            "#
        )
        .execute(&pool)
        .await
        .map_err(|e| format!("Échec de remplissage de la table FTS5 : {}", e))?;
    }

    // Insérer un workspace par défaut si vide
    let _ = sqlx::query(
        "INSERT OR IGNORE INTO workspaces (id, name, icon, color) VALUES ('default', 'Personnel', 'user', '#6366f1')"
    )
    .execute(&pool)
    .await;

    Ok(pool)
}

pub async fn save_emails_batch(pool: &DbPool, emails: &[NewEmail]) -> Result<(), sqlx::Error> {
    for email in emails {
        sqlx::query(
            r#"
            INSERT INTO emails (
                id, account_id, folder, message_id, thread_id, from_name, from_address,
                to_addresses, cc_addresses, subject, date, body_plain, body_html,
                snippet, is_read, is_starred, has_attachments, workspace_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                account_id = excluded.account_id,
                folder = excluded.folder,
                message_id = excluded.message_id,
                thread_id = excluded.thread_id,
                from_name = excluded.from_name,
                from_address = excluded.from_address,
                to_addresses = excluded.to_addresses,
                cc_addresses = excluded.cc_addresses,
                subject = excluded.subject,
                date = excluded.date,
                body_plain = excluded.body_plain,
                body_html = excluded.body_html,
                snippet = excluded.snippet,
                is_read = excluded.is_read,
                is_starred = excluded.is_starred,
                has_attachments = excluded.has_attachments,
                workspace_id = COALESCE(excluded.workspace_id, emails.workspace_id)
            "#,
        )
        .bind(&email.id)
        .bind(&email.account_id)
        .bind(&email.folder)
        .bind(&email.message_id)
        .bind(&email.thread_id)
        .bind(&email.from_name)
        .bind(&email.from_address)
        .bind(&email.to_addresses)
        .bind(&email.cc_addresses)
        .bind(&email.subject)
        .bind(email.date.to_rfc3339())
        .bind(&email.body_plain)
        .bind(&email.body_html)
        .bind(&email.snippet)
        .bind(email.is_read)
        .bind(email.is_starred)
        .bind(email.has_attachments)
        .bind(&email.workspace_id)
        .execute(pool)
        .await?;
    }
    Ok(())
}

pub async fn get_emails(
    pool: &DbPool,
    account_id: Option<String>,
    folder: &str,
) -> Result<Vec<EmailRow>, sqlx::Error> {
    let query_str = if account_id.is_some() {
        "SELECT id, account_id, folder, message_id, from_name, from_address, to_addresses, subject, date, snippet, is_read, is_starred, has_attachments, workspace_id FROM emails WHERE account_id = ? AND folder = ? ORDER BY date DESC"
    } else {
        "SELECT id, account_id, folder, message_id, from_name, from_address, to_addresses, subject, date, snippet, is_read, is_starred, has_attachments, workspace_id FROM emails WHERE folder = ? ORDER BY date DESC"
    };

    let rows = if let Some(ref acc_id) = account_id {
        sqlx::query(query_str)
            .bind(acc_id)
            .bind(folder)
            .fetch_all(pool)
            .await
            .unwrap_or_default()
    } else {
        sqlx::query(query_str)
            .bind(folder)
            .fetch_all(pool)
            .await
            .unwrap_or_default()
    };

    let items = rows
        .into_iter()
        .map(|r| EmailRow {
            id: r.get("id"),
            account_id: r.get("account_id"),
            folder: r.get("folder"),
            message_id: r.get("message_id"),
            thread_id: None, // Not selected in query, set to None
            from_name: r.get("from_name"),
            from_address: r.get("from_address"),
            to_addresses: r.get("to_addresses"),
            cc_addresses: None, // Not selected in query, set to None
            subject: r.get("subject"),
            date: r.get("date"),
            body_plain: None, // Not selected in query, set to None
            body_html: None,  // Not selected in query, set to None
            snippet: r.get("snippet"),
            is_read: r.get("is_read"),
            is_starred: r.get("is_starred"),
            has_attachments: r.get("has_attachments"),
            workspace_id: r.get("workspace_id"),
            category: None,          // Not selected in query, set to None
            priority_score: None,    // Not selected in query, set to None
            summary: None,           // Not selected in query, set to None
            reasoning: None,         // Not selected in query, set to None
            suggested_actions: None, // Not selected in query, set to None
            category_confidence: None,
            priority_confidence: None,
            evidence: None,
            workspace_confidence: None,
        })
        .collect();

    Ok(items)
}

pub fn sanitize_fts5_query(term: &str) -> String {
    let clean = term.replace('"', "\"\"");
    let tokens: Vec<String> = clean
        .split_whitespace()
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{}*\"", t))
        .collect();
    tokens.join(" ")
}

pub async fn search_emails_fts(
    pool: &DbPool,
    search_term: &str,
    account_id: Option<&str>,
) -> Result<Vec<EmailRow>, sqlx::Error> {
    let sanitized = sanitize_fts5_query(search_term);
    if sanitized.is_empty() {
        return Ok(Vec::new());
    }

    // Recherche FTS5 avec MATCH et jointure avec ai_triage pour obtenir les champs d'IA
    let query = r#"
        SELECT e.*,
               t.category,
               t.priority_score,
               t.summary,
               t.reasoning,
               t.suggested_actions,
               t.category_confidence,
               t.priority_confidence,
               t.evidence,
               t.workspace_confidence
        FROM emails e
        INNER JOIN emails_fts f ON e.id = f.id
        LEFT JOIN ai_triage t ON e.id = t.email_id
        WHERE f.emails_fts MATCH ?1
          AND (?2 IS NULL OR e.account_id = ?2)
    "#;

    sqlx::query_as::<_, EmailRow>(query)
        .bind(sanitized)
        .bind(account_id)
        .fetch_all(pool)
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn create_test_pool() -> DbPool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .connect("sqlite::memory:")
            .await
            .unwrap();

        // Create tables
        sqlx::query(
            r#"
            CREATE TABLE workspaces (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                icon TEXT NOT NULL,
                color TEXT NOT NULL,
                ai_prompt_override TEXT
            );

            CREATE TABLE accounts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                provider TEXT NOT NULL,
                imap_host TEXT NOT NULL,
                imap_port INTEGER NOT NULL,
                smtp_host TEXT NOT NULL,
                smtp_port INTEGER NOT NULL,
                auth_type TEXT NOT NULL,
                workspace_id TEXT REFERENCES workspaces(id),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE emails (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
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
                workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL
            );

            CREATE TRIGGER IF NOT EXISTS workspace_delete_cleanup
            AFTER DELETE ON workspaces
            BEGIN
                UPDATE emails SET workspace_id = NULL WHERE workspace_id = old.id;
                DELETE FROM ai_learned_rules WHERE workspace_id = old.id;
            END;

            CREATE TABLE IF NOT EXISTS ai_triage (
                email_id TEXT PRIMARY KEY REFERENCES emails(id) ON DELETE CASCADE,
                category TEXT,
                category_confidence TEXT NOT NULL DEFAULT 'reliable',
                priority_score INTEGER,
                priority_confidence TEXT NOT NULL DEFAULT 'reliable',
                summary TEXT NOT NULL,
                reasoning TEXT,
                suggested_actions TEXT,
                evidence TEXT NOT NULL DEFAULT '[]',
                workspace_confidence TEXT NOT NULL DEFAULT 'needs_review',
                model_used TEXT NOT NULL,
                triaged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Table virtuelle FTS5 pour recherche instantanée (standalone avec triggers)
            CREATE VIRTUAL TABLE IF NOT EXISTS emails_fts USING fts5(
                id UNINDEXED,
                account_id UNINDEXED,
                subject,
                from_name,
                from_address,
                snippet,
                body_plain
            );

            -- Trigger pour synchronisation INSERT
            CREATE TRIGGER IF NOT EXISTS emails_fts_insert AFTER INSERT ON emails BEGIN
                INSERT INTO emails_fts (id, account_id, subject, from_name, from_address, snippet, body_plain)
                VALUES (new.id, new.account_id, new.subject, new.from_name, new.from_address, new.snippet, new.body_plain);
            END;

            -- Trigger pour synchronisation DELETE
            CREATE TRIGGER IF NOT EXISTS emails_fts_delete AFTER DELETE ON emails BEGIN
                DELETE FROM emails_fts WHERE id = old.id;
            END;

            -- Trigger pour synchronisation UPDATE
            CREATE TRIGGER IF NOT EXISTS emails_fts_update AFTER UPDATE ON emails BEGIN
                UPDATE emails_fts SET
                    account_id = new.account_id,
                    subject = new.subject,
                    from_name = new.from_name,
                    from_address = new.from_address,
                    snippet = new.snippet,
                    body_plain = new.body_plain
                WHERE id = new.id;
            END;

            -- Corrections manuelles de l'utilisateur (pour Few-Shot Learning)
            CREATE TABLE IF NOT EXISTS ai_corrections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email_id TEXT NOT NULL,
                sender TEXT NOT NULL,
                subject_keywords TEXT,
                original_category TEXT NOT NULL,
                corrected_category TEXT NOT NULL,
                original_priority INTEGER NOT NULL,
                corrected_priority INTEGER NOT NULL,
                user_note TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Règles synthétisées apprises au fil de l'eau
            CREATE TABLE IF NOT EXISTS ai_learned_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workspace_id TEXT NOT NULL,
                rule_text TEXT NOT NULL,
                confidence REAL NOT NULL,
                sample_count INTEGER NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            "#,
        )
        .execute(&pool)
        .await
        .unwrap();

        // Insert workspace and account for testing
        let _ = sqlx::query(
            "INSERT OR IGNORE INTO workspaces (id, name, icon, color) VALUES ('default', 'Personnel', 'user', '#6366f1')"
        )
        .execute(&pool)
        .await;

        let _ = sqlx::query(
            "INSERT OR IGNORE INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type, workspace_id) VALUES ('acc-123', 'Test Account', 'test@example.com', 'IMAP', 'imap.example.com', 993, 'smtp.example.com', 465, 'password', 'default')"
        )
        .execute(&pool)
        .await;

        pool
    }

    #[tokio::test]
    async fn test_save_and_get_emails() {
        let pool = create_test_pool().await;

        let now = Utc::now();
        let emails = vec![
            NewEmail {
                id: "email-1".to_string(),
                account_id: "acc-123".to_string(),
                folder: "INBOX".to_string(),
                message_id: "<msg1@example.com>".to_string(),
                thread_id: Some("thread-1".to_string()),
                from_name: Some("Sender One".to_string()),
                from_address: "sender1@example.com".to_string(),
                to_addresses: "test@example.com".to_string(),
                cc_addresses: None,
                subject: Some("Hello World".to_string()),
                date: now,
                body_plain: Some("Hello body".to_string()),
                body_html: Some("<p>Hello body</p>".to_string()),
                snippet: Some("Hello body".to_string()),
                is_read: false,
                is_starred: true,
                has_attachments: false,
                workspace_id: Some("default".to_string()),
            },
            NewEmail {
                id: "email-2".to_string(),
                account_id: "acc-123".to_string(),
                folder: "INBOX".to_string(),
                message_id: "<msg2@example.com>".to_string(),
                thread_id: None,
                from_name: Some("Sender Two".to_string()),
                from_address: "sender2@example.com".to_string(),
                to_addresses: "test@example.com".to_string(),
                cc_addresses: Some("cc@example.com".to_string()),
                subject: Some("Another email".to_string()),
                date: now,
                body_plain: Some("Another body".to_string()),
                body_html: Some("<p>Another body</p>".to_string()),
                snippet: Some("Another body".to_string()),
                is_read: true,
                is_starred: false,
                has_attachments: true,
                workspace_id: None,
            },
        ];

        // Test batch insert
        save_emails_batch(&pool, &emails)
            .await
            .expect("Batch insert should succeed");

        // Test retrieval
        let retrieved = get_emails(&pool, Some("acc-123".to_string()), "INBOX")
            .await
            .expect("Get emails should succeed");
        assert_eq!(retrieved.len(), 2);
        assert_eq!(retrieved[0].id, "email-1");
        assert_eq!(retrieved[0].subject.as_deref(), Some("Hello World"));
        assert_eq!(retrieved[0].workspace_id.as_deref(), Some("default"));
        assert_eq!(retrieved[1].id, "email-2");
        assert_eq!(retrieved[1].subject.as_deref(), Some("Another email"));
        assert_eq!(retrieved[1].workspace_id, None);

        // Test retrieval without account filter
        let all_emails = get_emails(&pool, None, "INBOX")
            .await
            .expect("Get emails without account filter should succeed");
        assert_eq!(all_emails.len(), 2);
    }

    #[tokio::test]
    async fn test_workspace_id_retention_and_cascade_delete() {
        let pool = create_test_pool().await;
        let now = Utc::now();

        // 0. Create dedicated workspace for this test
        sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('test-ws', 'Test WS', 'tag', '#10b981')")
            .execute(&pool)
            .await
            .expect("Insert test-ws should succeed");

        // 1. Initial insert with workspace_id = "test-ws"
        let email = NewEmail {
            id: "email-retention".to_string(),
            account_id: "acc-123".to_string(),
            folder: "INBOX".to_string(),
            message_id: "<retention@example.com>".to_string(),
            thread_id: None,
            from_name: Some("Sender".to_string()),
            from_address: "sender@example.com".to_string(),
            to_addresses: "test@example.com".to_string(),
            cc_addresses: None,
            subject: Some("Retention Test".to_string()),
            date: now,
            body_plain: Some("Body".to_string()),
            body_html: None,
            snippet: Some("Snippet".to_string()),
            is_read: false,
            is_starred: false,
            has_attachments: false,
            workspace_id: Some("test-ws".to_string()),
        };
        save_emails_batch(&pool, &[email])
            .await
            .expect("Insert with workspace_id should succeed");

        let retrieved = get_emails(&pool, Some("acc-123".to_string()), "INBOX")
            .await
            .expect("Get emails should succeed");
        assert_eq!(retrieved[0].workspace_id.as_deref(), Some("test-ws"));

        // 2. Re-sync with workspace_id = None: MUST retain "test-ws" via COALESCE
        let resync_email = NewEmail {
            id: "email-retention".to_string(),
            account_id: "acc-123".to_string(),
            folder: "INBOX".to_string(),
            message_id: "<retention@example.com>".to_string(),
            thread_id: None,
            from_name: Some("Sender Updated".to_string()),
            from_address: "sender@example.com".to_string(),
            to_addresses: "test@example.com".to_string(),
            cc_addresses: None,
            subject: Some("Retention Test Updated".to_string()),
            date: now,
            body_plain: Some("Body Updated".to_string()),
            body_html: None,
            snippet: Some("Snippet Updated".to_string()),
            is_read: true,
            is_starred: false,
            has_attachments: false,
            workspace_id: None,
        };
        save_emails_batch(&pool, &[resync_email])
            .await
            .expect("Re-sync should succeed");

        let retrieved_resync = get_emails(&pool, Some("acc-123".to_string()), "INBOX")
            .await
            .expect("Get emails after resync should succeed");
        assert_eq!(retrieved_resync[0].workspace_id.as_deref(), Some("test-ws"));
        assert_eq!(retrieved_resync[0].is_read, true);

        // 3. Insert rule into ai_learned_rules for "test-ws"
        sqlx::query("INSERT INTO ai_learned_rules (workspace_id, rule_text, confidence, sample_count) VALUES ('test-ws', 'Rule 1', 0.95, 1)")
            .execute(&pool)
            .await
            .expect("Insert rule should succeed");

        // 4. Delete workspace "test-ws" -> trigger workspace_delete_cleanup must set emails.workspace_id = NULL and delete rules
        sqlx::query("DELETE FROM workspaces WHERE id = 'test-ws'")
            .execute(&pool)
            .await
            .expect("Delete workspace should succeed");

        let retrieved_after_ws_del = get_emails(&pool, Some("acc-123".to_string()), "INBOX")
            .await
            .expect("Get emails after workspace deletion should succeed");
        assert_eq!(retrieved_after_ws_del[0].workspace_id, None);

        let rules_count: (i64,) =
            sqlx::query_as("SELECT COUNT(*) FROM ai_learned_rules WHERE workspace_id = 'test-ws'")
                .fetch_one(&pool)
                .await
                .expect("Count rules should succeed");
        assert_eq!(rules_count.0, 0);
    }

    #[tokio::test]
    async fn test_search_emails_fts() {
        let pool = create_test_pool().await;

        let now = Utc::now();
        let emails = vec![
            NewEmail {
                id: "email-fts-1".to_string(),
                account_id: "acc-123".to_string(),
                folder: "INBOX".to_string(),
                message_id: "<fts1@example.com>".to_string(),
                thread_id: None,
                from_name: Some("Test User".to_string()),
                from_address: "test@example.com".to_string(),
                to_addresses: "user@example.com".to_string(),
                cc_addresses: None,
                subject: Some("Important meeting tomorrow".to_string()),
                date: now,
                body_plain: Some("Please remember the meeting at 3pm".to_string()),
                body_html: Some("<p>Please remember the meeting at 3pm</p>".to_string()),
                snippet: Some("Please remember the meeting".to_string()),
                is_read: false,
                is_starred: false,
                has_attachments: false,
                workspace_id: Some("default".to_string()),
            },
            NewEmail {
                id: "email-fts-2".to_string(),
                account_id: "acc-123".to_string(),
                folder: "INBOX".to_string(),
                message_id: "<fts2@example.com>".to_string(),
                thread_id: None,
                from_name: Some("Another User".to_string()),
                from_address: "another@example.com".to_string(),
                to_addresses: "user@example.com".to_string(),
                cc_addresses: None,
                subject: None,
                date: now,
                body_plain: Some("No subject here just content".to_string()),
                body_html: Some("<p>No subject here just content</p>".to_string()),
                snippet: Some("No subject here".to_string()),
                is_read: true,
                is_starred: false,
                has_attachments: false,
                workspace_id: None,
            },
        ];

        save_emails_batch(&pool, &emails)
            .await
            .expect("Batch insert for FTS should succeed");

        // Test FTS search
        let results = search_emails_fts(&pool, "meeting", None)
            .await
            .expect("FTS search should succeed");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, "email-fts-1");
        assert_eq!(
            results[0].subject.as_deref(),
            Some("Important meeting tomorrow")
        );
        assert_eq!(results[0].workspace_id.as_deref(), Some("default"));

        let results2 = search_emails_fts(&pool, "content", None)
            .await
            .expect("FTS search should succeed");
        assert_eq!(results2.len(), 1);
        assert_eq!(results2[0].id, "email-fts-2");
        assert_eq!(results2[0].workspace_id, None);

        let results3 = search_emails_fts(&pool, "nonexistent", None)
            .await
            .expect("FTS search should succeed");
        assert_eq!(results3.len(), 0);

        // Test with account filter
        let results4 = search_emails_fts(&pool, "meeting", Some("acc-123"))
            .await
            .expect("FTS search with account filter should succeed");
        assert_eq!(results4.len(), 1);
    }

    #[tokio::test]
    async fn test_legacy_db_migration_adds_workspace_id() {
        let temp_dir =
            std::env::temp_dir().join(format!("auramail_legacy_mig_{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&temp_dir).await.unwrap();
        let db_path = temp_dir.join("auramail.db");
        let conn_str = format!("sqlite://{}?mode=rwc", db_path.to_string_lossy());

        // Simulate legacy database where `emails` table exists without `workspace_id`
        let legacy_pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect(&conn_str)
            .await
            .unwrap();
        sqlx::query(
            r#"
            CREATE TABLE emails (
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
                has_attachments BOOLEAN DEFAULT 0
            );
            "#,
        )
        .execute(&legacy_pool)
        .await
        .unwrap();
        legacy_pool.close().await;

        // Running init_db on the existing legacy DB must migrate cleanly without panic
        let migrated_pool = init_db(temp_dir.clone())
            .await
            .expect("Legacy DB migration should succeed without 'no such column: workspace_id'");

        let has_col: i32 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_table_info('emails') WHERE name='workspace_id'",
        )
        .fetch_one(&migrated_pool)
        .await
        .unwrap();
        assert_eq!(has_col, 1);

        migrated_pool.close().await;
        let _ = tokio::fs::remove_dir_all(&temp_dir).await;
    }
}
