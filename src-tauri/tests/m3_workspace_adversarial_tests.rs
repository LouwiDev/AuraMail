use auramail_lib::ai::{build_workspace_triage_prompt, sanitize_assigned_workspace_id};
use auramail_lib::db::{self, NewEmail};
use auramail_lib::mail::WorkspaceItem;
use chrono::Utc;
use sqlx::sqlite::SqlitePoolOptions;

async fn create_m3_test_db() -> db::DbPool {
    let pool = SqlitePoolOptions::new()
        .connect("sqlite::memory:")
        .await
        .unwrap();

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

    sqlx::query("INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type) VALUES ('acc-1', 'Test Acc', 'test@test.com', 'custom', 'localhost', 993, 'localhost', 587, 'password')")
        .execute(&pool)
        .await
        .unwrap();

    pool
}

#[test]
fn test_workspace_prompt_adversarial_utf8_and_special_chars() {
    let workspaces = vec![
        WorkspaceItem {
            id: "ws-quotes".into(),
            name: "L'Espace \"Pro\" & Cie".into(),
            icon: "briefcase".into(),
            color: "#ff0000".into(),
            unread_count: 0,
        },
        WorkspaceItem {
            id: "ws-unicode".into(),
            name: "Projet 🚀 Électron 💡 / Spécial".into(),
            icon: "rocket".into(),
            color: "#00ff00".into(),
            unread_count: 0,
        },
        WorkspaceItem {
            id: "ws-newlines".into(),
            name: "Workspace\nWith\nLinebreaks".into(),
            icon: "tag".into(),
            color: "#0000ff".into(),
            unread_count: 0,
        },
    ];

    let prompt = build_workspace_triage_prompt(&workspaces);
    assert!(prompt.contains(&serde_json::to_string("L'Espace \"Pro\" & Cie").unwrap()));
    assert!(prompt.contains("ws-quotes"));
    assert!(prompt.contains(&serde_json::to_string("Projet 🚀 Électron 💡 / Spécial").unwrap()));
    assert!(prompt.contains("ws-unicode"));
    assert!(prompt.contains(&serde_json::to_string("Workspace\nWith\nLinebreaks").unwrap()));
    assert!(prompt.contains("assigned_workspace_id"));
}

#[test]
fn test_sanitize_assigned_workspace_id_adversarial_injection() {
    let workspaces = vec![
        WorkspaceItem {
            id: "primary".into(),
            name: "Primary".into(),
            icon: "star".into(),
            color: "#123456".into(),
            unread_count: 0,
        },
        WorkspaceItem {
            id: "secondary".into(),
            name: "Secondary".into(),
            icon: "tag".into(),
            color: "#654321".into(),
            unread_count: 0,
        },
    ];

    // Unrecognized payloads never produce an arbitrary assignment.
    let sqli = Some("' OR '1'='1".to_string());
    assert_eq!(sanitize_assigned_workspace_id(sqli, &workspaces), None);

    let sqli2 = Some("'; DROP TABLE emails; --".to_string());
    assert_eq!(sanitize_assigned_workspace_id(sqli2, &workspaces), None);

    // Control characters and tabs
    let control = Some("\t\n\r  primary  \t".to_string());
    assert_eq!(
        sanitize_assigned_workspace_id(control, &workspaces),
        Some("primary".to_string())
    );

    let control_sec = Some("\n secondary \r\n".to_string());
    assert_eq!(
        sanitize_assigned_workspace_id(control_sec, &workspaces),
        Some("secondary".to_string())
    );

    // Unicode homoglyphs or non-matching case
    let upper = Some("PRIMARY".to_string());
    assert_eq!(sanitize_assigned_workspace_id(upper, &workspaces), None);

    // Non-existent id
    let random_uuid = Some("f864f96e-643e-4241-b84b-b70837867713".to_string());
    assert_eq!(
        sanitize_assigned_workspace_id(random_uuid, &workspaces),
        None
    );

    // Empty workspaces list
    assert_eq!(
        sanitize_assigned_workspace_id(Some("primary".to_string()), &[]),
        None
    );
    assert_eq!(sanitize_assigned_workspace_id(None, &[]), None);
}

#[tokio::test]
async fn test_workspace_cascade_delete_stress() {
    let pool = create_m3_test_db().await;
    let now = Utc::now();

    // 1. Create two workspaces
    sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('ws-a', 'WS A', 'tag', '#111111'), ('ws-b', 'WS B', 'tag', '#222222')")
        .execute(&pool)
        .await
        .unwrap();

    // 2. Insert 100 emails (50 in ws-a, 50 in ws-b)
    let mut emails = Vec::new();
    for i in 0..100 {
        let ws_id = if i < 50 { "ws-a" } else { "ws-b" };
        emails.push(NewEmail {
            id: format!("email-stress-{}", i),
            account_id: "acc-1".to_string(),
            folder: "INBOX".to_string(),
            message_id: format!("<stress-{}@example.com>", i),
            thread_id: None,
            from_name: Some("Stress Tester".to_string()),
            from_address: "stress@example.com".to_string(),
            to_addresses: "test@test.com".to_string(),
            cc_addresses: None,
            subject: Some(format!("Stress Subject {}", i)),
            date: now,
            body_plain: Some("Stress Body".to_string()),
            body_html: None,
            snippet: Some("Stress Snippet".to_string()),
            is_read: false,
            is_starred: false,
            has_attachments: false,
            workspace_id: Some(ws_id.to_string()),
        });
    }

    db::save_emails_batch(&pool, &emails).await.unwrap();

    // 3. Insert rules for both workspaces
    sqlx::query("INSERT INTO ai_learned_rules (workspace_id, rule_text, confidence, sample_count) VALUES ('ws-a', 'Rule A', 0.95, 1), ('ws-b', 'Rule B', 0.90, 2)")
        .execute(&pool)
        .await
        .unwrap();

    // Verify initial counts
    let count_a: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM emails WHERE workspace_id = 'ws-a'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count_a.0, 50);

    let count_b: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM emails WHERE workspace_id = 'ws-b'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count_b.0, 50);

    // 4. Delete workspace 'ws-a'
    sqlx::query("DELETE FROM workspaces WHERE id = 'ws-a'")
        .execute(&pool)
        .await
        .unwrap();

    // Invariant 1: Total emails must STILL be 100 (non-destructive!)
    let total_count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM emails")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(total_count.0, 100);

    // Invariant 2: 50 emails that belonged to ws-a must now have workspace_id = NULL
    let null_count: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM emails WHERE workspace_id IS NULL")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(null_count.0, 50);

    // Invariant 3: ws-b emails must remain strictly intact
    let count_b_after: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM emails WHERE workspace_id = 'ws-b'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(count_b_after.0, 50);

    // Invariant 4: Rules for ws-a purged, ws-b rules retained
    let rules_a: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM ai_learned_rules WHERE workspace_id = 'ws-a'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(rules_a.0, 0);

    let rules_b: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM ai_learned_rules WHERE workspace_id = 'ws-b'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(rules_b.0, 1);
}

#[tokio::test]
async fn test_upsert_workspace_id_retention_adversarial_matrix() {
    let pool = create_m3_test_db().await;
    let now = Utc::now();

    sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('ws-x', 'WS X', 'tag', '#333333'), ('ws-y', 'WS Y', 'tag', '#444444')")
        .execute(&pool)
        .await
        .unwrap();

    let make_email = |id: &str, ws: Option<&str>| NewEmail {
        id: id.to_string(),
        account_id: "acc-1".to_string(),
        folder: "INBOX".to_string(),
        message_id: format!("<{}@example.com>", id),
        thread_id: None,
        from_name: Some("Matrix".to_string()),
        from_address: "matrix@example.com".to_string(),
        to_addresses: "test@test.com".to_string(),
        cc_addresses: None,
        subject: Some("Matrix Subject".to_string()),
        date: now,
        body_plain: Some("Matrix Body".to_string()),
        body_html: None,
        snippet: Some("Matrix Snippet".to_string()),
        is_read: false,
        is_starred: false,
        has_attachments: false,
        workspace_id: ws.map(|s| s.to_string()),
    };

    // Case 1: Initial None -> Resync None => None
    db::save_emails_batch(&pool, &[make_email("case-1", None)])
        .await
        .unwrap();
    db::save_emails_batch(&pool, &[make_email("case-1", None)])
        .await
        .unwrap();
    let r1 = db::get_emails(&pool, Some("acc-1".to_string()), "INBOX")
        .await
        .unwrap();
    assert_eq!(
        r1.iter().find(|e| e.id == "case-1").unwrap().workspace_id,
        None
    );

    // Case 2: Initial None -> Resync Some("ws-x") => Some("ws-x")
    db::save_emails_batch(&pool, &[make_email("case-2", None)])
        .await
        .unwrap();
    db::save_emails_batch(&pool, &[make_email("case-2", Some("ws-x"))])
        .await
        .unwrap();
    let r2 = db::get_emails(&pool, Some("acc-1".to_string()), "INBOX")
        .await
        .unwrap();
    assert_eq!(
        r2.iter()
            .find(|e| e.id == "case-2")
            .unwrap()
            .workspace_id
            .as_deref(),
        Some("ws-x")
    );

    // Case 3: Initial Some("ws-x") -> Resync None (Background IMAP fetch) => Retains Some("ws-x")
    db::save_emails_batch(&pool, &[make_email("case-3", Some("ws-x"))])
        .await
        .unwrap();
    db::save_emails_batch(&pool, &[make_email("case-3", None)])
        .await
        .unwrap();
    let r3 = db::get_emails(&pool, Some("acc-1".to_string()), "INBOX")
        .await
        .unwrap();
    assert_eq!(
        r3.iter()
            .find(|e| e.id == "case-3")
            .unwrap()
            .workspace_id
            .as_deref(),
        Some("ws-x")
    );

    // Case 4: Initial Some("ws-x") -> Reassignment to Some("ws-y") => Updates to Some("ws-y")
    db::save_emails_batch(&pool, &[make_email("case-4", Some("ws-x"))])
        .await
        .unwrap();
    db::save_emails_batch(&pool, &[make_email("case-4", Some("ws-y"))])
        .await
        .unwrap();
    let r4 = db::get_emails(&pool, Some("acc-1".to_string()), "INBOX")
        .await
        .unwrap();
    assert_eq!(
        r4.iter()
            .find(|e| e.id == "case-4")
            .unwrap()
            .workspace_id
            .as_deref(),
        Some("ws-y")
    );
}
