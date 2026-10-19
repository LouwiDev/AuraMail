use auramail_lib::db::learning::save_reassignment_rule;
use auramail_lib::db::DbPool;
use sqlx::sqlite::SqlitePoolOptions;
use sqlx::Row;

async fn create_m4_test_db() -> DbPool {
    let pool = SqlitePoolOptions::new()
        .connect("sqlite::memory:")
        .await
        .expect("In-memory SQLite initialization failed");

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

        CREATE TABLE ai_learned_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            workspace_id TEXT NOT NULL,
            rule_text TEXT NOT NULL,
            confidence REAL NOT NULL,
            sample_count INTEGER NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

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
    .expect("Schema migration failed");

    pool
}

#[tokio::test]
async fn test_m4_save_reassignment_rule_nominal() {
    let pool = create_m4_test_db().await;

    let rule = save_reassignment_rule(&pool, "pro", "Professionnel", "boss@corp.com")
        .await
        .expect("Creation of reassignment rule should succeed");

    assert_eq!(rule.workspace_id, "pro");
    assert_eq!(rule.confidence, 0.95);
    assert_eq!(rule.sample_count, 1);
    assert_eq!(
        rule.rule_text,
        "Classer les emails de 'boss@corp.com' dans le workspace 'Professionnel'"
    );

    // Verify stored directly in SQLite
    let row = sqlx::query("SELECT id, workspace_id, rule_text, confidence, sample_count FROM ai_learned_rules WHERE id = ?1")
        .bind(rule.id)
        .fetch_one(&pool)
        .await
        .expect("Must fetch stored rule");

    let count: i32 = row.get("sample_count");
    let conf: f64 = row.get("confidence");
    assert_eq!(count, 1);
    assert_eq!(conf, 0.95);
}

#[tokio::test]
async fn test_m4_save_reassignment_rule_increment() {
    let pool = create_m4_test_db().await;

    let r1 = save_reassignment_rule(&pool, "tech", "Technologie", "newsletter@tech.io")
        .await
        .expect("First rule creation");
    assert_eq!(r1.sample_count, 1);
    assert_eq!(r1.confidence, 0.95);

    let r2 = save_reassignment_rule(&pool, "tech", "Technologie", "newsletter@tech.io")
        .await
        .expect("Second rule creation");
    assert_eq!(r2.id, r1.id);
    assert_eq!(r2.sample_count, 2);
    assert_eq!(r2.confidence, 0.95);

    let r3 = save_reassignment_rule(&pool, "tech", "Technologie", "newsletter@tech.io")
        .await
        .expect("Third rule creation");
    assert_eq!(r3.id, r1.id);
    assert_eq!(r3.sample_count, 3);
    assert_eq!(r3.confidence, 0.95);

    // Ensure no duplicate rows were inserted
    let total_rows: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM ai_learned_rules WHERE workspace_id = 'tech'")
            .fetch_one(&pool)
            .await
            .expect("Count query");
    assert_eq!(total_rows, 1);
}

#[tokio::test]
async fn test_m4_save_reassignment_rule_different_workspaces() {
    let pool = create_m4_test_db().await;

    let r_work = save_reassignment_rule(&pool, "work", "Travail", "shared@partner.org")
        .await
        .expect("Work rule");
    let r_personal = save_reassignment_rule(&pool, "perso", "Personnel", "shared@partner.org")
        .await
        .expect("Perso rule");

    assert_ne!(r_work.id, r_personal.id);
    assert_eq!(r_work.workspace_id, "work");
    assert_eq!(r_personal.workspace_id, "perso");
    assert_eq!(r_work.sample_count, 1);
    assert_eq!(r_personal.sample_count, 1);

    let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ai_learned_rules")
        .fetch_one(&pool)
        .await
        .expect("Count");
    assert_eq!(total, 2);
}

#[tokio::test]
async fn test_m4_save_reassignment_rule_special_chars() {
    let pool = create_m4_test_db().await;

    let sender = "l'équipe d'ingénierie \"Alpha\" <dev+ops@test.fr>";
    let ws_name = "Projets & R&D 'Spéciaux' 🚀";

    let rule = save_reassignment_rule(&pool, "rd_special", ws_name, sender)
        .await
        .expect("Rule with quotes and unicode");

    assert_eq!(rule.workspace_id, "rd_special");
    assert!(rule.rule_text.contains(sender));
    assert!(rule.rule_text.contains(ws_name));
    assert_eq!(rule.confidence, 0.95);
    assert_eq!(rule.sample_count, 1);

    // Increment again with same special characters
    let rule2 = save_reassignment_rule(&pool, "rd_special", ws_name, sender)
        .await
        .expect("Second call with special chars");
    assert_eq!(rule2.id, rule.id);
    assert_eq!(rule2.sample_count, 2);
}

#[tokio::test]
async fn test_m4_workspace_deletion_cascades_rules_and_emails() {
    let pool = create_m4_test_db().await;

    // 1. Create workspace
    sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('ws_temp', 'Temporaire', 'trash', '#999999')")
        .execute(&pool)
        .await
        .expect("Insert workspace");

    // 2. Create account & email assigned to ws_temp
    sqlx::query(
        r#"
        INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type)
        VALUES ('acc_1', 'Test Acc', 'test@domain.com', 'imap', 'imap.test.com', 993, 'smtp.test.com', 465, 'password')
        "#,
    )
    .execute(&pool)
    .await
    .expect("Insert account");

    sqlx::query(
        r#"
        INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, date, workspace_id)
        VALUES ('email_temp', 'acc_1', 'inbox', 'msg_1', 'contact@temp.com', 'test@domain.com', CURRENT_TIMESTAMP, 'ws_temp')
        "#,
    )
    .execute(&pool)
    .await
    .expect("Insert email");

    // 3. Create learned rule
    let rule = save_reassignment_rule(&pool, "ws_temp", "Temporaire", "contact@temp.com")
        .await
        .expect("Create rule");
    assert_eq!(rule.workspace_id, "ws_temp");

    // 4. Delete workspace
    sqlx::query("DELETE FROM workspaces WHERE id = 'ws_temp'")
        .execute(&pool)
        .await
        .expect("Delete workspace");

    // 5. Verify trigger set email.workspace_id to NULL
    let email_ws: Option<String> =
        sqlx::query_scalar("SELECT workspace_id FROM emails WHERE id = 'email_temp'")
            .fetch_one(&pool)
            .await
            .expect("Fetch email workspace");
    assert!(
        email_ws.is_none(),
        "email.workspace_id should be set to NULL after workspace deletion"
    );

    // 6. Verify trigger deleted learned rules for ws_temp
    let rule_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM ai_learned_rules WHERE workspace_id = 'ws_temp'")
            .fetch_one(&pool)
            .await
            .expect("Fetch rule count");
    assert_eq!(
        rule_count, 0,
        "Learned rules for deleted workspace must be purged"
    );
}
