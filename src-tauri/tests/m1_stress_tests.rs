use auramail_lib::mail::{imap::ImapConfig, imap::ImapEngine, FolderItem};
use chrono::Utc;
use sqlx::{sqlite::SqlitePoolOptions, Pool, Row, Sqlite};

async fn setup_test_db() -> Pool<Sqlite> {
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
            has_attachments BOOLEAN DEFAULT 0
        );
        "#,
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type) VALUES ('acc-zero', 'Zero Account', 'zero@example.com', 'IMAP', '127.0.0.1', 65530, 'smtp.example.com', 465, 'password')"
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type) VALUES ('acc-mixed', 'Mixed Account', 'mixed@example.com', 'IMAP', '127.0.0.1', 65530, 'smtp.example.com', 465, 'password')"
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type) VALUES ('acc-offline', 'Offline Account', 'offline@example.com', 'IMAP', '127.0.0.1', 65530, 'smtp.example.com', 465, 'password')"
    )
    .execute(&pool)
    .await
    .unwrap();

    pool
}

#[tokio::test]
async fn test_offline_fallback() {
    let config = ImapConfig {
        server: "127.0.0.1".to_string(),
        port: 65530,
        username: "user@offline.test".to_string(),
        password_or_token: "fake".to_string(),
        use_ssl: false,
        is_oauth2: false,
    };

    let mailboxes = ImapEngine::list_mailboxes(&config)
        .await
        .expect("Should return fallback");
    assert_eq!(
        mailboxes,
        vec!["INBOX", "Sent", "Drafts", "Trash", "Archive"]
    );
}

#[tokio::test]
async fn test_single_pass_aggregation_zero_emails() {
    let pool = setup_test_db().await;

    // Zero emails in DB for acc-zero
    let rows = sqlx::query(
        r#"
        SELECT folder,
               COUNT(*) AS total_count,
               COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM emails
        WHERE account_id = ?
        GROUP BY folder COLLATE NOCASE
        "#,
    )
    .bind("acc-zero")
    .fetch_all(&pool)
    .await
    .unwrap_or_default();

    assert!(
        rows.is_empty(),
        "Zero emails should yield zero rows in aggregation"
    );

    // Simulate get_account_folders processing
    let mut counts_map = std::collections::HashMap::new();
    let mut sqlite_folders = Vec::new();
    for r in rows {
        let f: String = r.get("folder");
        let unread: i64 = r.get("unread_count");
        let total: i64 = r.get("total_count");
        counts_map.insert(f.to_lowercase(), (unread as u32, total as u32));
        sqlite_folders.push(f);
    }

    let raw_mailboxes = vec!["INBOX".to_string(), "Sent".to_string()];
    let mut items = Vec::new();
    for raw in raw_mailboxes {
        let (label, role) = ImapEngine::normalize_folder_name(&raw);
        let display_name = if !label.is_empty() {
            label.to_string()
        } else {
            let leaf = raw.rsplit('/').next().unwrap_or(&raw);
            leaf.rsplit('.').next().unwrap_or(leaf).to_string()
        };

        let (unread, total) = counts_map
            .get(&raw.to_lowercase())
            .cloned()
            .unwrap_or((0, 0));
        items.push(FolderItem {
            id: raw.clone(),
            account_id: "acc-zero".to_string(),
            name: display_name,
            path: raw.clone(),
            unread_count: unread,
            total_count: total,
            role: role.to_string(),
        });
    }

    assert_eq!(items.len(), 2);
    for item in items {
        assert_eq!(
            item.unread_count, 0,
            "Unread count must be 0 for empty account"
        );
        assert_eq!(
            item.total_count, 0,
            "Total count must be 0 for empty account"
        );
    }
}

#[tokio::test]
async fn test_single_pass_aggregation_mixed_casing() {
    let pool = setup_test_db().await;
    let now = Utc::now().to_rfc3339();

    // Insert emails with mixed casing for same folder
    let sql = r#"
        INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, date, is_read)
        VALUES (?, 'acc-mixed', ?, ?, 'sender@test.com', 'me@test.com', ?, ?)
    "#;

    sqlx::query(sql)
        .bind("m1")
        .bind("INBOX")
        .bind("<m1@test.com>")
        .bind(&now)
        .bind(false)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(sql)
        .bind("m2")
        .bind("inbox")
        .bind("<m2@test.com>")
        .bind(&now)
        .bind(true)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(sql)
        .bind("m3")
        .bind("InBoX")
        .bind("<m3@test.com>")
        .bind(&now)
        .bind(false)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(sql)
        .bind("m4")
        .bind("TRASH")
        .bind("<m4@test.com>")
        .bind(&now)
        .bind(true)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(sql)
        .bind("m5")
        .bind("trash")
        .bind("<m5@test.com>")
        .bind(&now)
        .bind(false)
        .execute(&pool)
        .await
        .unwrap();

    let rows = sqlx::query(
        r#"
        SELECT folder,
               COUNT(*) AS total_count,
               COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM emails
        WHERE account_id = ?
        GROUP BY folder COLLATE NOCASE
        ORDER BY folder COLLATE NOCASE ASC
        "#,
    )
    .bind("acc-mixed")
    .fetch_all(&pool)
    .await
    .unwrap();

    assert_eq!(
        rows.len(),
        2,
        "Should group INBOX and TRASH into exactly 2 groups"
    );

    let mut counts_map = std::collections::HashMap::new();
    for r in rows {
        let f: String = r.get("folder");
        let unread: i64 = r.get("unread_count");
        let total: i64 = r.get("total_count");
        counts_map.insert(f.to_lowercase(), (unread as u32, total as u32));
    }

    assert_eq!(
        counts_map.get("inbox"),
        Some(&(2, 3)),
        "INBOX should have 2 unread, 3 total"
    );
    assert_eq!(
        counts_map.get("trash"),
        Some(&(1, 2)),
        "TRASH should have 1 unread, 2 total"
    );
}

#[tokio::test]
async fn test_single_pass_aggregation_null_and_zero_unread() {
    let pool = setup_test_db().await;
    let now = Utc::now().to_rfc3339();

    let sql = r#"
        INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, date, is_read)
        VALUES (?, 'acc-mixed', ?, ?, 'sender@test.com', 'me@test.com', ?, ?)
    "#;

    // Folder with all read (0 unread)
    sqlx::query(sql)
        .bind("s1")
        .bind("Sent")
        .bind("<s1@test.com>")
        .bind(&now)
        .bind(true)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(sql)
        .bind("s2")
        .bind("Sent")
        .bind("<s2@test.com>")
        .bind(&now)
        .bind(true)
        .execute(&pool)
        .await
        .unwrap();

    // Folder with NULL is_read (if legacy data has NULL)
    sqlx::query(r#"
        INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, date, is_read)
        VALUES ('d1', 'acc-mixed', 'Drafts', '<d1@test.com>', 'sender@test.com', 'me@test.com', ?, NULL)
    "#).bind(&now).execute(&pool).await.unwrap();

    let rows = sqlx::query(
        r#"
        SELECT folder,
               COUNT(*) AS total_count,
               COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM emails
        WHERE account_id = ? AND folder IN ('Sent', 'Drafts')
        GROUP BY folder COLLATE NOCASE
        ORDER BY folder ASC
        "#,
    )
    .bind("acc-mixed")
    .fetch_all(&pool)
    .await
    .unwrap();

    assert_eq!(rows.len(), 2);
    for r in rows {
        let f: String = r.get("folder");
        let unread: i64 = r.get("unread_count");
        let total: i64 = r.get("total_count");
        if f.eq_ignore_ascii_case("Sent") {
            assert_eq!(total, 2);
            assert_eq!(unread, 0, "Sent should have 0 unread");
        } else if f.eq_ignore_ascii_case("Drafts") {
            assert_eq!(total, 1);
            assert_eq!(
                unread, 0,
                "Drafts with NULL is_read should safely coalesce to 0 unread"
            );
        }
    }
}

#[tokio::test]
async fn test_offline_fallback_union_with_cached_db_folders() {
    let pool = setup_test_db().await;
    let now = Utc::now().to_rfc3339();

    // Offline account has custom and standard folders in SQLite
    let sql = r#"
        INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, date, is_read)
        VALUES (?, 'acc-offline', ?, ?, 'sender@test.com', 'me@test.com', ?, ?)
    "#;

    sqlx::query(sql)
        .bind("o1")
        .bind("INBOX")
        .bind("<o1@test.com>")
        .bind(&now)
        .bind(false)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(sql)
        .bind("o2")
        .bind("Custom/ProjectA")
        .bind("<o2@test.com>")
        .bind(&now)
        .bind(false)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(sql)
        .bind("o3")
        .bind("Archives 2025")
        .bind("<o3@test.com>")
        .bind(&now)
        .bind(true)
        .execute(&pool)
        .await
        .unwrap();

    // Simulate ImapEngine fallback when offline
    let raw_mailboxes = vec![
        "INBOX".to_string(),
        "Sent".to_string(),
        "Drafts".to_string(),
        "Trash".to_string(),
        "Archive".to_string(),
    ];

    // Query SQLite aggregation
    let rows = sqlx::query(
        r#"
        SELECT folder,
               COUNT(*) AS total_count,
               COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM emails
        WHERE account_id = ?
        GROUP BY folder COLLATE NOCASE
        "#,
    )
    .bind("acc-offline")
    .fetch_all(&pool)
    .await
    .unwrap();

    let mut counts_map = std::collections::HashMap::new();
    let mut sqlite_folders = Vec::new();
    for r in rows {
        let f: String = r.get("folder");
        let unread: i64 = r.get("unread_count");
        let total: i64 = r.get("total_count");
        counts_map.insert(f.to_lowercase(), (unread as u32, total as u32));
        sqlite_folders.push(f);
    }

    // Merge: server (fallback) first, then cached SQLite folders
    let mut seen = std::collections::HashSet::new();
    let mut all_mailboxes = Vec::new();
    for raw in raw_mailboxes {
        if seen.insert(raw.to_lowercase()) {
            all_mailboxes.push(raw);
        }
    }
    for f in sqlite_folders {
        if seen.insert(f.to_lowercase()) {
            all_mailboxes.push(f);
        }
    }

    // Convert to FolderItem
    let mut items = Vec::new();
    for raw in all_mailboxes {
        let (label, role) = ImapEngine::normalize_folder_name(&raw);
        let display_name = if !label.is_empty() {
            label.to_string()
        } else {
            let leaf = raw.rsplit('/').next().unwrap_or(&raw);
            leaf.rsplit('.').next().unwrap_or(leaf).to_string()
        };

        let (unread, total) = counts_map
            .get(&raw.to_lowercase())
            .cloned()
            .unwrap_or((0, 0));

        items.push(FolderItem {
            id: raw.clone(),
            account_id: "acc-offline".to_string(),
            name: display_name,
            path: raw.clone(),
            unread_count: unread,
            total_count: total,
            role: role.to_string(),
        });
    }

    // Assertions:
    // 1. Fallback mailboxes are present: INBOX, Sent, Drafts, Trash, Archive
    // 2. Cached custom mailboxes are unioned: Custom/ProjectA, Archives 2025
    // 3. No duplicates (INBOX should only appear once)
    let paths: Vec<String> = items.iter().map(|f| f.path.clone()).collect();
    assert_eq!(
        paths.len(),
        7,
        "5 fallback + 2 cached unique folders = 7 folders total"
    );
    assert!(paths.contains(&"INBOX".to_string()));
    assert!(paths.contains(&"Sent".to_string()));
    assert!(paths.contains(&"Drafts".to_string()));
    assert!(paths.contains(&"Trash".to_string()));
    assert!(paths.contains(&"Archive".to_string()));
    assert!(paths.contains(&"Custom/ProjectA".to_string()));
    assert!(paths.contains(&"Archives 2025".to_string()));

    let inbox_item = items.iter().find(|f| f.path == "INBOX").unwrap();
    assert_eq!(inbox_item.unread_count, 1);
    assert_eq!(inbox_item.total_count, 1);
    assert_eq!(inbox_item.role, "inbox");

    let custom_item = items.iter().find(|f| f.path == "Custom/ProjectA").unwrap();
    assert_eq!(custom_item.name, "ProjectA");
    assert_eq!(custom_item.role, "custom");
    assert_eq!(custom_item.unread_count, 1);
    assert_eq!(custom_item.total_count, 1);

    let archive_item = items.iter().find(|f| f.path == "Archives 2025").unwrap();
    assert_eq!(archive_item.name, "Archives 2025");
    assert_eq!(archive_item.role, "custom");
    assert_eq!(archive_item.unread_count, 0);
    assert_eq!(archive_item.total_count, 1);
}

#[tokio::test]
async fn test_non_ascii_casing_limitation_empirical_check() {
    let pool = setup_test_db().await;
    let now = Utc::now().to_rfc3339();

    // Insert 2 emails with French accented folder names differing only in case:
    // 'Éléments envoyés' vs 'éléments envoyés'
    let sql = r#"
        INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, date, is_read)
        VALUES (?, 'acc-mixed', ?, ?, 'sender@test.com', 'me@test.com', ?, ?)
    "#;
    sqlx::query(sql)
        .bind("fr1")
        .bind("Éléments envoyés")
        .bind("<fr1@test.com>")
        .bind(&now)
        .bind(false)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(sql)
        .bind("fr2")
        .bind("éléments envoyés")
        .bind("<fr2@test.com>")
        .bind(&now)
        .bind(true)
        .execute(&pool)
        .await
        .unwrap();

    let rows = sqlx::query(
        r#"
        SELECT folder,
               COUNT(*) AS total_count,
               COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM emails
        WHERE account_id = ? AND folder LIKE '%léments envoyés%'
        GROUP BY folder COLLATE NOCASE
        "#,
    )
    .bind("acc-mixed")
    .fetch_all(&pool)
    .await
    .unwrap();

    // Empirically verify: SQLite's default NOCASE only handles ASCII!
    // So rows.len() is 2 instead of 1.
    assert_eq!(
        rows.len(),
        2,
        "SQLite built-in NOCASE is ASCII-only and does not fold non-ASCII letters like É/é"
    );

    // Observe: in current implementation, counts_map.insert overwrites instead of accumulating:
    let mut counts_map = std::collections::HashMap::new();
    for r in &rows {
        let f: String = r.get("folder");
        let unread: i64 = r.get("unread_count");
        let total: i64 = r.get("total_count");
        // As currently written in commands.rs:
        counts_map.insert(f.to_lowercase(), (unread as u32, total as u32));
    }
    // Key "éléments envoyés" was inserted twice, overwriting the first one!
    let (_unread, total) = counts_map.get("éléments envoyés").unwrap();
    assert_eq!(
        *total, 1,
        "Because of HashMap::insert overwrite without accumulator, total is 1 instead of 2"
    );
}

#[test]
fn test_normalization_stress_matrix() {
    // 1. Standard cases
    assert_eq!(
        ImapEngine::normalize_folder_name("INBOX"),
        ("Boîte de réception", "inbox")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("inbox"),
        ("Boîte de réception", "inbox")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("InBoX"),
        ("Boîte de réception", "inbox")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("inbox."),
        ("Boîte de réception", "inbox")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("inbox/"),
        ("Boîte de réception", "inbox")
    );

    // 2. French variations
    assert_eq!(
        ImapEngine::normalize_folder_name("Boîte de réception"),
        ("Boîte de réception", "inbox")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("boite de reception"),
        ("Boîte de réception", "inbox")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Courrier entrant"),
        ("Boîte de réception", "inbox")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Messages envoyés"),
        ("Messages envoyés", "sent")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("messages envoyes"),
        ("Messages envoyés", "sent")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Éléments envoyés"),
        ("Sent", "sent")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("elements envoyes"),
        ("Sent", "sent")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Corbeille"),
        ("Corbeille", "trash")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Éléments supprimés"),
        ("Corbeille", "trash")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("elements supprimes"),
        ("Corbeille", "trash")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Brouillons"),
        ("Brouillons", "drafts")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Brouillon"),
        ("Brouillons", "drafts")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Courrier indésirable"),
        ("Spam", "spam")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("courrier indesirable"),
        ("Spam", "spam")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Pourriel"),
        ("Spam", "spam")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Tous les messages"),
        ("Tous les messages", "archive")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Archives"),
        ("Archives", "archive")
    );
    // assert_eq!(ImapEngine::normalize_folder_name("Épinglés"), ("Épinglés", "starred"));
    assert_eq!(
        ImapEngine::normalize_folder_name("étoilés"),
        ("Épinglés", "starred")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("etoiles"),
        ("Épinglés", "starred")
    );

    // 3. Gmail namespaces with french/english
    assert_eq!(
        ImapEngine::normalize_folder_name("[Gmail]/Sent Mail"),
        ("Sent", "sent")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("[gmail]/all mail"),
        ("Tous les messages", "archive")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("[Google Mail]/Starred"),
        ("Épinglés", "starred")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("[gmail]/corbeille"),
        ("Corbeille", "trash")
    );

    // 4. Outlook
    assert_eq!(
        ImapEngine::normalize_folder_name("Sent Items"),
        ("Sent", "sent")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Deleted Items"),
        ("Corbeille", "trash")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Junk Email"),
        ("Spam", "spam")
    );

    // 5. Hierarchy prefixes
    assert_eq!(
        ImapEngine::normalize_folder_name("INBOX.Sent"),
        ("Sent", "sent")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("INBOX.Drafts"),
        ("Brouillons", "drafts")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("INBOX/Trash"),
        ("Corbeille", "trash")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("INBOX.Archive"),
        ("Archives", "archive")
    );

    // 6. Custom folders and edge cases
    assert_eq!(
        ImapEngine::normalize_folder_name("INBOX.Projects.2026"),
        ("", "custom")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Finance/Invoices"),
        ("", "custom")
    );
    assert_eq!(
        ImapEngine::normalize_folder_name("Dossier avec accents éàçù"),
        ("", "custom")
    );
    assert_eq!(ImapEngine::normalize_folder_name("日本語"), ("", "custom"));
    assert_eq!(
        ImapEngine::normalize_folder_name("Folder with emojis 📁🚀"),
        ("", "custom")
    );
    assert_eq!(ImapEngine::normalize_folder_name(""), ("", "custom"));
    assert_eq!(ImapEngine::normalize_folder_name("   "), ("", "custom"));
    assert_eq!(
        ImapEngine::normalize_folder_name("[Gmail]/"),
        ("", "custom")
    );
}
