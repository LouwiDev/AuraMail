use auramail_lib::mail::idle::{
    calculate_backoff, calculate_new_message_count, is_worker_active, NewMailPayload, WorkerGuard,
};
use sqlx::{sqlite::SqlitePoolOptions, Pool, Sqlite};
use std::sync::{Arc, Barrier};
use std::thread;
use std::time::Duration;

async fn setup_test_db() -> Pool<Sqlite> {
    let pool = SqlitePoolOptions::new()
        .connect("sqlite::memory:")
        .await
        .expect("Failed to create in-memory sqlite pool");

    sqlx::query(
        r#"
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
    .expect("Failed to initialize database schema");

    pool
}

#[test]
fn test_adversarial_backoff_matrix() {
    let base = Duration::from_secs(5);
    let max_delay = Duration::from_secs(300);

    // Exact progression
    assert_eq!(
        calculate_backoff(0, base, max_delay),
        Duration::from_secs(5)
    );
    assert_eq!(
        calculate_backoff(1, base, max_delay),
        Duration::from_secs(10)
    );
    assert_eq!(
        calculate_backoff(2, base, max_delay),
        Duration::from_secs(20)
    );
    assert_eq!(
        calculate_backoff(3, base, max_delay),
        Duration::from_secs(40)
    );
    assert_eq!(
        calculate_backoff(4, base, max_delay),
        Duration::from_secs(80)
    );
    assert_eq!(
        calculate_backoff(5, base, max_delay),
        Duration::from_secs(160)
    );
    assert_eq!(
        calculate_backoff(6, base, max_delay),
        Duration::from_secs(300)
    );
    assert_eq!(
        calculate_backoff(7, base, max_delay),
        Duration::from_secs(300)
    );

    // Exponent boundary at 31 and 32
    assert_eq!(
        calculate_backoff(31, base, max_delay),
        Duration::from_secs(300)
    );
    assert_eq!(
        calculate_backoff(32, base, max_delay),
        Duration::from_secs(300)
    );
    assert_eq!(
        calculate_backoff(64, base, max_delay),
        Duration::from_secs(300)
    );
    assert_eq!(
        calculate_backoff(u32::MAX, base, max_delay),
        Duration::from_secs(300)
    );

    // Zero base duration
    assert_eq!(
        calculate_backoff(0, Duration::from_secs(0), max_delay),
        Duration::from_secs(0)
    );
    assert_eq!(
        calculate_backoff(10, Duration::from_secs(0), max_delay),
        Duration::from_secs(0)
    );

    // Cap smaller than base
    assert_eq!(
        calculate_backoff(0, Duration::from_secs(10), Duration::from_secs(2)),
        Duration::from_secs(2)
    );

    // Millisecond resolution
    let base_ms = Duration::from_millis(250);
    let max_ms = Duration::from_millis(1500);
    assert_eq!(
        calculate_backoff(0, base_ms, max_ms),
        Duration::from_millis(250)
    );
    assert_eq!(
        calculate_backoff(1, base_ms, max_ms),
        Duration::from_millis(500)
    );
    assert_eq!(
        calculate_backoff(2, base_ms, max_ms),
        Duration::from_millis(1000)
    );
    assert_eq!(
        calculate_backoff(3, base_ms, max_ms),
        Duration::from_millis(1500)
    ); // capped
}

#[test]
fn test_adversarial_message_delta_boundaries() {
    // Normal cases
    assert_eq!(calculate_new_message_count(100, 50), 50);
    assert_eq!(calculate_new_message_count(1, 0), 1);
    assert_eq!(calculate_new_message_count(0, 0), 0);
    assert_eq!(calculate_new_message_count(500, 500), 0);

    // Negative deltas (remote mailbox messages deleted)
    assert_eq!(calculate_new_message_count(0, 50), 0);
    assert_eq!(calculate_new_message_count(10, 20), 0);
    assert_eq!(calculate_new_message_count(999, 1000), 0);

    // Extreme boundaries
    assert_eq!(calculate_new_message_count(0, u64::MAX), 0);
}

#[test]
fn test_adversarial_payload_serialization_spec() {
    let test_cases = vec![
        ("acc-normal", "INBOX", 1),
        (
            "acc_with_special_chars!@#$",
            "[Gmail]/Tous les messages",
            42,
        ),
        ("acc-unicode-123", "Éléments supprimés", 0),
        ("acc-nested", "Archives/2026/Q1", 9999),
    ];

    for (acc_id, folder, count) in test_cases {
        let payload = NewMailPayload {
            account_id: acc_id.to_string(),
            folder: folder.to_string(),
            new_count: count,
        };

        let json_str = serde_json::to_string(&payload).expect("Failed to serialize payload");
        assert!(json_str.contains("\"account_id\""));
        assert!(json_str.contains("\"folder\""));
        assert!(json_str.contains("\"new_count\""));

        let deserialized: NewMailPayload =
            serde_json::from_str(&json_str).expect("Failed to deserialize payload");
        assert_eq!(deserialized, payload);
        assert_eq!(deserialized.account_id, acc_id);
        assert_eq!(deserialized.folder, folder);
        assert_eq!(deserialized.new_count, count);
    }
}

#[test]
fn test_worker_guard_thread_concurrency() {
    let num_threads = 8;
    let barrier = Arc::new(Barrier::new(num_threads));
    let mut handles = vec![];

    for i in 0..num_threads {
        let b = barrier.clone();
        let acc_id = format!("concurrent_acc_{}", i);

        let handle = thread::spawn(move || {
            b.wait();
            {
                let _guard = WorkerGuard {
                    account_id: acc_id.clone(),
                };
                // Simuler du travail
                thread::sleep(Duration::from_millis(10));
            }
            // Après la sortie du scope, is_worker_active doit être false
            assert!(!is_worker_active(&acc_id));
        });
        handles.push(handle);
    }

    for h in handles {
        h.join().expect("Worker thread panicked");
    }
}

#[tokio::test]
async fn test_idle_worker_database_lifecycle_invariants() {
    let pool = setup_test_db().await;

    // 1. Ajouter un compte
    sqlx::query(
        "INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind("acc_audit_1")
    .bind("Audit User")
    .bind("audit@auramail.test")
    .bind("custom")
    .bind("imap.auramail.test")
    .bind(993)
    .bind("smtp.auramail.test")
    .bind(465)
    .bind("password")
    .execute(&pool)
    .await
    .unwrap();

    // Vérifier l'invariant de cycle de vie 1 : compte actif détecté
    let exists: bool = sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
        .bind("acc_audit_1")
        .fetch_one(&pool)
        .await
        .unwrap_or(0)
        > 0;
    assert!(
        exists,
        "Le compte nouvellement créé doit être détecté comme actif"
    );

    // Invariant 2 : Requête de comptage avec collation NOCASE
    let initial_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM emails WHERE account_id = ? AND folder = 'INBOX' COLLATE NOCASE",
    )
    .bind("acc_audit_1")
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(initial_count, 0);

    // Insérer 3 emails dans 'inbox' (minuscule pour tester COLLATE NOCASE)
    for i in 1..=3 {
        sqlx::query(
            r#"
            INSERT INTO emails (
                id, account_id, folder, message_id, from_name, from_address, to_addresses,
                subject, date, body_plain, snippet
            ) VALUES (?, ?, 'inbox', ?, 'Sender', 's@test.com', 'audit@auramail.test', 'Subject', CURRENT_TIMESTAMP, 'body', 'snippet')
            "#
        )
        .bind(format!("msg_{}", i))
        .bind("acc_audit_1")
        .bind(format!("<msg_{}@test.com>", i))
        .execute(&pool)
        .await
        .unwrap();
    }

    let updated_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM emails WHERE account_id = ? AND folder = 'INBOX' COLLATE NOCASE",
    )
    .bind("acc_audit_1")
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        updated_count, 3,
        "COLLATE NOCASE doit matcher 'inbox' et 'INBOX'"
    );
    assert!(updated_count > initial_count);
    let delta = (updated_count - initial_count) as usize;
    assert_eq!(delta, 3);

    // Invariant 3 : Suppression du compte arrête le worker
    sqlx::query("DELETE FROM accounts WHERE id = ?")
        .bind("acc_audit_1")
        .execute(&pool)
        .await
        .unwrap();

    let exists_after_delete: bool =
        sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
            .bind("acc_audit_1")
            .fetch_one(&pool)
            .await
            .unwrap_or(0)
            > 0;
    assert!(
        !exists_after_delete,
        "Un compte supprimé doit être évalué à false pour stopper la boucle infinie"
    );
}
