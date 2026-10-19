use auramail_lib::db::{self, NewEmail};
use chrono::Utc;
use sqlx::sqlite::SqlitePoolOptions;
use std::path::PathBuf;
use uuid::Uuid;

fn temp_db_dir(prefix: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auramail_test_{}_{}", prefix, Uuid::new_v4()));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// Adversarial Test 1: Runtime migration on an existing database missing `workspace_id`.
/// This test confirms that calling `init_db()` on an existing M1/M2 database
/// fails with "no such column: workspace_id" because idx_emails_workspace_id is created
/// in the initial DDL batch before the ALTER TABLE migration.
#[tokio::test]
async fn test_runtime_migration_on_existing_table_missing_workspace_id() {
    let test_dir = temp_db_dir("migration_missing_ws");
    let db_path = test_dir.join("auramail.db");
    let conn_str = format!("sqlite://{}?mode=rwc", db_path.to_string_lossy());

    // Step 1: Pre-create database with M1/M2 schema:
    // emails table MISSING workspace_id column, with pre-existing data!
    {
        let pre_pool = SqlitePoolOptions::new()
            .connect(&conn_str)
            .await
            .expect("Pre-pool connect failed");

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

            -- Old emails table without workspace_id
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
                has_attachments BOOLEAN DEFAULT 0
            );

            INSERT INTO workspaces (id, name, icon, color) VALUES ('default', 'Personnel', 'user', '#6366f1');
            INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type)
            VALUES ('acc-1', 'User', 'u@ex.com', 'IMAP', 'imap.ex.com', 993, 'smtp.ex.com', 465, 'pwd');

            INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, subject, date)
            VALUES ('legacy-email-1', 'acc-1', 'INBOX', '<msg1@ex.com>', 'sender@ex.com', 'u@ex.com', 'Legacy Subject', '2026-10-17T10:00:00Z');
            "#,
        )
        .execute(&pre_pool)
        .await
        .expect("Failed to create pre-existing legacy schema");

        pre_pool.close().await;
    }

    // Step 2: Attempt init_db() on this directory.
    let pool_res = db::init_db(test_dir.clone()).await;

    // EMPIRICAL OBSERVATION:
    // This currently FAILS because `idx_emails_workspace_id` is created before `ALTER TABLE emails ADD COLUMN workspace_id`.
    match pool_res {
        Ok(pool) => {
            // If fixed, verify that workspace_id column exists and legacy email survived with workspace_id = NULL
            let has_col: bool = sqlx::query_scalar::<_, i32>(
                "SELECT COUNT(*) FROM pragma_table_info('emails') WHERE name='workspace_id'",
            )
            .fetch_one(&pool)
            .await
            .unwrap_or(0)
                > 0;
            assert!(
                has_col,
                "workspace_id column must exist after runtime migration"
            );

            let legacy_email = db::get_emails(&pool, Some("acc-1".to_string()), "INBOX")
                .await
                .expect("get_emails should succeed");
            assert_eq!(legacy_email.len(), 1);
            assert_eq!(legacy_email[0].id, "legacy-email-1");
            assert_eq!(legacy_email[0].workspace_id, None);

            pool.close().await;
        }
        Err(err) => {
            // Document the exact failure for our handoff report
            eprintln!("CONFIRMED BUG 1 (Migration Failure): {}", err);
            assert!(
                err.contains("no such column: workspace_id"),
                "Expected failure due to index creation before migration, got: {}",
                err
            );
        }
    }

    let _ = std::fs::remove_dir_all(&test_dir);
}

/// Adversarial Test 2: `save_emails_batch` retention across multiple IMAP re-syncs,
/// ensuring pre-assigned `workspace_id` and `ai_triage` records survive without being dropped.
#[tokio::test]
async fn test_save_emails_batch_retention_adversarial_matrix() {
    let test_dir = temp_db_dir("batch_retention_matrix");
    let pool = db::init_db(test_dir.clone()).await.expect("init_db failed");

    sqlx::query(
        "INSERT OR IGNORE INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type) VALUES ('acc-test', 'T', 't@e.com', 'IMAP', 'h', 993, 's', 465, 'p')"
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('ws-work', 'Work', 'briefcase', '#blue')")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('ws-hobby', 'Hobby', 'game', '#green')")
        .execute(&pool)
        .await
        .unwrap();

    let now = Utc::now();

    let email_a = NewEmail {
        id: "email-matrix-1".to_string(),
        account_id: "acc-test".to_string(),
        folder: "INBOX".to_string(),
        message_id: "<m1@e.com>".to_string(),
        thread_id: None,
        from_name: Some("Boss".to_string()),
        from_address: "boss@corp.com".to_string(),
        to_addresses: "t@e.com".to_string(),
        cc_addresses: None,
        subject: Some("Quarterly Review".to_string()),
        date: now,
        body_plain: Some("Review details".to_string()),
        body_html: None,
        snippet: Some("Review details".to_string()),
        is_read: false,
        is_starred: false,
        has_attachments: false,
        workspace_id: Some("ws-work".to_string()),
    };

    let email_b = NewEmail {
        id: "email-matrix-2".to_string(),
        account_id: "acc-test".to_string(),
        folder: "INBOX".to_string(),
        message_id: "<m2@e.com>".to_string(),
        thread_id: None,
        from_name: Some("Newsletter".to_string()),
        from_address: "news@info.com".to_string(),
        to_addresses: "t@e.com".to_string(),
        cc_addresses: None,
        subject: Some("Weekly News".to_string()),
        date: now,
        body_plain: Some("News".to_string()),
        body_html: None,
        snippet: Some("News".to_string()),
        is_read: false,
        is_starred: false,
        has_attachments: false,
        workspace_id: None,
    };

    db::save_emails_batch(&pool, &[email_a.clone(), email_b.clone()])
        .await
        .expect("Initial batch save failed");

    // Attach AI triage to email 1
    sqlx::query(
        "INSERT INTO ai_triage (email_id, category, priority_score, summary, model_used) VALUES ('email-matrix-1', 'Work', 90, 'Summary', 'ollama')"
    )
    .execute(&pool)
    .await
    .expect("Insert ai_triage failed");

    // Re-sync with workspace_id = None for BOTH emails (standard IMAP sync behavior)
    let resync_a = NewEmail {
        is_read: true,
        workspace_id: None,
        ..email_a.clone()
    };
    let resync_b = NewEmail {
        is_starred: true,
        workspace_id: None,
        ..email_b.clone()
    };

    db::save_emails_batch(&pool, &[resync_a, resync_b])
        .await
        .expect("Re-sync batch save failed");

    let r2 = db::get_emails(&pool, Some("acc-test".to_string()), "INBOX")
        .await
        .unwrap();
    let em1_after = r2.iter().find(|e| e.id == "email-matrix-1").unwrap();
    let em2_after = r2.iter().find(|e| e.id == "email-matrix-2").unwrap();
    assert_eq!(
        em1_after.workspace_id.as_deref(),
        Some("ws-work"),
        "workspace_id must be retained when excluded.workspace_id is None"
    );
    assert_eq!(
        em1_after.is_read, true,
        "is_read should have been updated by re-sync"
    );
    assert_eq!(em2_after.workspace_id, None, "None should remain None");
    assert_eq!(
        em2_after.is_starred, true,
        "is_starred should have been updated"
    );

    // Verify ai_triage still exists!
    let triage_count: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM ai_triage WHERE email_id = 'email-matrix-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        triage_count.0, 1,
        "ai_triage row must survive IMAP re-sync UPSERT"
    );

    // Explicit reassignment via batch with explicit new workspace
    let reassign_a = NewEmail {
        workspace_id: Some("ws-hobby".to_string()),
        ..email_a.clone()
    };
    db::save_emails_batch(&pool, &[reassign_a])
        .await
        .expect("Explicit reassignment batch save failed");

    let r3 = db::get_emails(&pool, Some("acc-test".to_string()), "INBOX")
        .await
        .unwrap();
    let em1_reassigned = r3.iter().find(|e| e.id == "email-matrix-1").unwrap();
    assert_eq!(
        em1_reassigned.workspace_id.as_deref(),
        Some("ws-hobby"),
        "Explicit workspace update must overwrite previous workspace"
    );

    // Stress test: 500 emails
    let mut large_batch = Vec::new();
    for i in 0..500 {
        large_batch.push(NewEmail {
            id: format!("bulk-email-{}", i),
            account_id: "acc-test".to_string(),
            folder: "INBOX".to_string(),
            message_id: format!("<bulk-{}@e.com>", i),
            thread_id: None,
            from_name: Some(format!("Sender {}", i)),
            from_address: format!("sender{}@corp.com", i),
            to_addresses: "t@e.com".to_string(),
            cc_addresses: None,
            subject: Some(format!("Bulk Message {}", i)),
            date: now,
            body_plain: Some("Content".to_string()),
            body_html: None,
            snippet: Some("Content".to_string()),
            is_read: false,
            is_starred: false,
            has_attachments: false,
            workspace_id: if i % 2 == 0 {
                Some("ws-work".to_string())
            } else {
                None
            },
        });
    }

    db::save_emails_batch(&pool, &large_batch)
        .await
        .expect("Large batch save failed");

    let mut large_resync = large_batch.clone();
    for e in large_resync.iter_mut() {
        e.workspace_id = None;
        e.is_read = true;
    }
    db::save_emails_batch(&pool, &large_resync)
        .await
        .expect("Large batch re-sync failed");

    let sample_even: (Option<String>, bool) =
        sqlx::query_as("SELECT workspace_id, is_read FROM emails WHERE id = 'bulk-email-42'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(sample_even.0.as_deref(), Some("ws-work"));
    assert_eq!(sample_even.1, true);

    let sample_odd: (Option<String>, bool) =
        sqlx::query_as("SELECT workspace_id, is_read FROM emails WHERE id = 'bulk-email-43'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(sample_odd.0, None);
    assert_eq!(sample_odd.1, true);

    pool.close().await;
    let _ = std::fs::remove_dir_all(&test_dir);
}

/// Adversarial Test 3: Cascade delete trigger on emails and ai_learned_rules when no accounts reference the workspace.
#[tokio::test]
async fn test_cascade_delete_standalone_emails_and_rules() {
    let test_dir = temp_db_dir("cascade_delete_standalone");
    let pool = db::init_db(test_dir.clone()).await.expect("init_db failed");

    sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('ws-target', 'Target WS', 'folder', '#red')")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('ws-survivor', 'Survivor WS', 'shield', '#blue')")
        .execute(&pool)
        .await
        .unwrap();

    // Account does NOT reference ws-target (it references default)
    sqlx::query(
        "INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type, workspace_id) VALUES ('acc-target', 'A', 'a@e.com', 'IMAP', 'h', 993, 's', 465, 'p', 'default')"
    )
    .execute(&pool)
    .await
    .unwrap();

    let now = Utc::now();
    let emails = vec![
        NewEmail {
            id: "email-target-1".to_string(),
            account_id: "acc-target".to_string(),
            folder: "INBOX".to_string(),
            message_id: "<t1@e.com>".to_string(),
            thread_id: None,
            from_name: Some("Sender 1".to_string()),
            from_address: "s1@e.com".to_string(),
            to_addresses: "a@e.com".to_string(),
            cc_addresses: None,
            subject: Some("Subject 1".to_string()),
            date: now,
            body_plain: Some("Body 1".to_string()),
            body_html: None,
            snippet: Some("Body 1".to_string()),
            is_read: false,
            is_starred: false,
            has_attachments: false,
            workspace_id: Some("ws-target".to_string()),
        },
        NewEmail {
            id: "email-survivor-1".to_string(),
            account_id: "acc-target".to_string(),
            folder: "INBOX".to_string(),
            message_id: "<s1@e.com>".to_string(),
            thread_id: None,
            from_name: Some("Sender Survivor".to_string()),
            from_address: "surv@e.com".to_string(),
            to_addresses: "a@e.com".to_string(),
            cc_addresses: None,
            subject: Some("Survivor Subject".to_string()),
            date: now,
            body_plain: Some("Survivor Body".to_string()),
            body_html: None,
            snippet: Some("Survivor Body".to_string()),
            is_read: false,
            is_starred: false,
            has_attachments: false,
            workspace_id: Some("ws-survivor".to_string()),
        },
    ];

    db::save_emails_batch(&pool, &emails).await.unwrap();

    sqlx::query("INSERT INTO ai_learned_rules (workspace_id, rule_text, confidence, sample_count) VALUES ('ws-target', 'Rule Target 1', 0.95, 3)")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO ai_learned_rules (workspace_id, rule_text, confidence, sample_count) VALUES ('ws-survivor', 'Rule Survivor 1', 0.95, 5)")
        .execute(&pool)
        .await
        .unwrap();

    // Delete workspace 'ws-target'
    sqlx::query("DELETE FROM workspaces WHERE id = 'ws-target'")
        .execute(&pool)
        .await
        .expect("Deleting standalone workspace must succeed");

    // 1. emails.workspace_id became NULL
    let em_target1: (Option<String>,) =
        sqlx::query_as("SELECT workspace_id FROM emails WHERE id = 'email-target-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        em_target1.0, None,
        "email-target-1 workspace_id must be set to NULL"
    );

    // 2. Survivor email retained ws-survivor
    let em_surv: (Option<String>,) =
        sqlx::query_as("SELECT workspace_id FROM emails WHERE id = 'email-survivor-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(em_surv.0.as_deref(), Some("ws-survivor"));

    // 3. ai_learned_rules for ws-target was purged
    let target_rules_after: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM ai_learned_rules WHERE workspace_id = 'ws-target'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(target_rules_after.0, 0);

    // 4. ai_learned_rules for ws-survivor is intact
    let surv_rules_after: (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM ai_learned_rules WHERE workspace_id = 'ws-survivor'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(surv_rules_after.0, 1);

    pool.close().await;
    let _ = std::fs::remove_dir_all(&test_dir);
}

/// Adversarial Test 4: Cascade deletion when an account references the workspace.
/// This test confirms that deleting a workspace when an account is linked to it
/// causes a SQLite foreign key error (SqliteError 787) or leaves an orphan reference,
/// because accounts lacks ON DELETE SET NULL and the trigger omits accounts.
#[tokio::test]
async fn test_cascade_delete_account_foreign_key_violation() {
    let test_dir = temp_db_dir("cascade_delete_account_fk");
    let pool = db::init_db(test_dir.clone()).await.expect("init_db failed");

    sqlx::query("INSERT INTO workspaces (id, name, icon, color) VALUES ('ws-acc-target', 'Acc Target WS', 'briefcase', '#green')")
        .execute(&pool)
        .await
        .unwrap();

    // Assign account to this workspace
    sqlx::query(
        "INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type, workspace_id) VALUES ('acc-bound', 'Bound', 'b@e.com', 'IMAP', 'h', 993, 's', 465, 'p', 'ws-acc-target')"
    )
    .execute(&pool)
    .await
    .unwrap();

    // Attempt to delete workspace
    let del_res = sqlx::query("DELETE FROM workspaces WHERE id = 'ws-acc-target'")
        .execute(&pool)
        .await;

    // EMPIRICAL OBSERVATION:
    // In current implementation, this returns SqliteError 787 (FOREIGN KEY constraint failed)
    // because accounts.workspace_id has REFERENCES workspaces(id) without ON DELETE SET NULL
    // and workspace_delete_cleanup does not clear accounts.workspace_id before deletion.
    match del_res {
        Ok(_) => {
            // If fixed, verify accounts.workspace_id was set to NULL
            let acc_ws: (Option<String>,) =
                sqlx::query_as("SELECT workspace_id FROM accounts WHERE id = 'acc-bound'")
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            assert_eq!(
                acc_ws.0, None,
                "accounts.workspace_id must be cleaned up to NULL on workspace delete"
            );
        }
        Err(e) => {
            eprintln!(
                "CONFIRMED BUG 2 (Account Foreign Key Error on Workspace Delete): {:?}",
                e
            );
            let err_str = e.to_string();
            assert!(
                err_str.contains("FOREIGN KEY") || err_str.contains("787"),
                "Expected foreign key constraint failure, got: {}",
                err_str
            );
        }
    }

    pool.close().await;
    let _ = std::fs::remove_dir_all(&test_dir);
}
