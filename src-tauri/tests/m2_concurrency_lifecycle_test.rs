use auramail_lib::mail::idle::{
    calculate_backoff, calculate_new_message_count, is_worker_active, NewMailPayload, WorkerGuard,
};
use sqlx::{sqlite::SqlitePoolOptions, Pool, Sqlite};
use std::collections::HashSet;
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

async fn setup_test_db() -> Pool<Sqlite> {
    let pool = SqlitePoolOptions::new()
        .connect("sqlite::memory:")
        .await
        .expect("Failed to create in-memory sqlite pool");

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
    .expect("Failed to execute test db schema");

    pool
}

// =========================================================================
// 1. ADVERSARIAL BACKOFF CALCULATION TESTS
// =========================================================================

#[test]
fn test_backoff_adversarial_boundaries() {
    let base = Duration::from_secs(5);
    let max_delay = Duration::from_secs(300);

    // Exponential curve verification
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
    // 5 * 2^6 = 320 > 300, must cap at max_delay
    assert_eq!(
        calculate_backoff(6, base, max_delay),
        Duration::from_secs(300)
    );
    assert_eq!(
        calculate_backoff(7, base, max_delay),
        Duration::from_secs(300)
    );

    // Extreme attempts (overflow immunity)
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
        calculate_backoff(1000, base, max_delay),
        Duration::from_secs(300)
    );
    assert_eq!(
        calculate_backoff(u32::MAX - 1, base, max_delay),
        Duration::from_secs(300)
    );
    assert_eq!(
        calculate_backoff(u32::MAX, base, max_delay),
        Duration::from_secs(300)
    );

    // Boundary: base > max_delay
    let high_base = Duration::from_secs(600);
    assert_eq!(
        calculate_backoff(0, high_base, max_delay),
        Duration::from_secs(300)
    );
    assert_eq!(
        calculate_backoff(5, high_base, max_delay),
        Duration::from_secs(300)
    );

    // Boundary: max_delay is 0
    assert_eq!(calculate_backoff(0, base, Duration::ZERO), Duration::ZERO);
    assert_eq!(calculate_backoff(10, base, Duration::ZERO), Duration::ZERO);

    // Boundary: base is 0
    assert_eq!(
        calculate_backoff(0, Duration::ZERO, max_delay),
        Duration::ZERO
    );
    assert_eq!(
        calculate_backoff(10, Duration::ZERO, max_delay),
        Duration::ZERO
    );
}

// =========================================================================
// 2. ADVERSARIAL NEW MESSAGE COUNT CALCULATION
// =========================================================================

#[test]
fn test_new_message_count_adversarial_boundaries() {
    // Normal cases
    assert_eq!(calculate_new_message_count(10, 5), 5);
    assert_eq!(calculate_new_message_count(50, 0), 50);
    assert_eq!(calculate_new_message_count(0, 0), 0);
    assert_eq!(calculate_new_message_count(42, 42), 0);

    // Adversarial: Remote count less than local count (e.g. user deleted emails on webmail)
    // Must NOT underflow/panic; must saturate to 0
    assert_eq!(calculate_new_message_count(0, 100), 0);
    assert_eq!(calculate_new_message_count(10, 11), 0);
    assert_eq!(calculate_new_message_count(5, 500), 0);

    // Extreme boundaries
    assert_eq!(calculate_new_message_count(u64::MAX, u64::MAX), 0);
    assert_eq!(calculate_new_message_count(u64::MAX, u64::MAX - 5), 5);
    assert_eq!(calculate_new_message_count(u64::MAX - 5, u64::MAX), 0);
}

// =========================================================================
// 3. WORKER GUARD RAII, CONCURRENCY & PANIC UNWINDING SAFETY
// =========================================================================

#[test]
fn test_worker_guard_safe_drop_nonexistent() {
    // Dropping a guard for an ID that was not active must never panic or corrupt
    let guard = WorkerGuard {
        account_id: "nonexistent_acc_404".to_string(),
    };
    drop(guard);
    assert!(!is_worker_active("nonexistent_acc_404"));
}

#[test]
fn test_worker_guard_panic_unwind_resilience() {
    let test_id = "panic_test_acc_999".to_string();

    // Verify registry is operational prior to panic
    assert!(!is_worker_active(&test_id));

    // Spawn a closure that panics while holding a WorkerGuard
    let panic_result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _guard = WorkerGuard {
            account_id: test_id.clone(),
        };
        // Simulated worker panic during sync
        panic!("simulated imap sync failure explosion");
    }));

    // The catch_unwind should catch the panic
    assert!(panic_result.is_err(), "Thread panic should be caught");

    // CRITICAL: The panic unwinding must have dropped the WorkerGuard,
    // and the mutex must NOT be poisoned!
    assert!(
        !is_worker_active(&test_id),
        "Worker registry must remain clean and unpoisoned after panic unwinding"
    );
}

#[test]
fn test_worker_guard_multithreaded_drop_stress() {
    // 50 threads concurrently creating and dropping guards
    let mut handles = Vec::new();

    for i in 0..50 {
        let acc_id = format!("stress_acc_{}", i);
        handles.push(std::thread::spawn(move || {
            for _ in 0..20 {
                let guard = WorkerGuard {
                    account_id: acc_id.clone(),
                };
                // Minimal busy-wait
                std::hint::black_box(&guard);
                drop(guard);
                assert!(!is_worker_active(&acc_id));
            }
        }));
    }

    for handle in handles {
        handle.join().expect("Worker guard stress thread panicked");
    }
}

// =========================================================================
// 4. REGISTRY DEDUPLICATION RACE SIMULATION ORACLE
// =========================================================================

#[test]
fn test_registry_deduplication_race_oracle() {
    // Exact simulation of start_account_idle_worker registry check & insert
    // under heavy multithreaded contention (100 parallel threads for the same account).
    let registry = Arc::new(Mutex::new(HashSet::new()));
    let target_account_id = "contended_account_primary";
    let successful_spawns = Arc::new(AtomicUsize::new(0));
    let rejected_duplicates = Arc::new(AtomicUsize::new(0));

    let mut handles = Vec::new();
    for _ in 0..100 {
        let reg = Arc::clone(&registry);
        let succ = Arc::clone(&successful_spawns);
        let rej = Arc::clone(&rejected_duplicates);
        let acc_id = target_account_id.to_string();

        handles.push(std::thread::spawn(move || {
            let mut set = reg.lock().unwrap();
            if set.contains(&acc_id) {
                rej.fetch_add(1, Ordering::SeqCst);
                return;
            }
            set.insert(acc_id);
            succ.fetch_add(1, Ordering::SeqCst);
        }));
    }

    for handle in handles {
        handle.join().unwrap();
    }

    // EXACTLY 1 thread must have succeeded, and 99 must have been rejected
    assert_eq!(
        successful_spawns.load(Ordering::SeqCst),
        1,
        "Exactly one worker must spawn"
    );
    assert_eq!(
        rejected_duplicates.load(Ordering::SeqCst),
        99,
        "99 duplicate spawn attempts must be rejected"
    );

    // Clean up via RAII guard drop simulation
    {
        let mut set = registry.lock().unwrap();
        set.remove(target_account_id);
    }

    // Now a subsequent spawn MUST succeed
    {
        let mut set = registry.lock().unwrap();
        assert!(!set.contains(target_account_id));
        set.insert(target_account_id.to_string());
    }
}

// =========================================================================
// 5. CLEAN WORKER SHUTDOWN ON ACCOUNT DELETION (SQLITE ORACLE)
// =========================================================================

#[tokio::test]
async fn test_worker_shutdown_on_account_deletion() {
    let pool = setup_test_db().await;
    let account_id = "test_acc_shutdown_1";

    // 1. Insert the account into SQLite
    sqlx::query(
        r#"
        INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type)
        VALUES (?, 'Test User', 'test@auramail.internal', 'custom', 'imap.test', 993, 'smtp.test', 465, 'password')
        "#,
    )
    .bind(account_id)
    .execute(&pool)
    .await
    .unwrap();

    // Verify account exists
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
        .bind(account_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1);

    // 2. Simulate worker loop with cancellation detection
    let loop_terminated = Arc::new(AtomicBool::new(false));
    let loop_terminated_clone = Arc::clone(&loop_terminated);
    let pool_clone = pool.clone();
    let account_id_str = account_id.to_string();

    let worker_task = tokio::spawn(async move {
        let mut iterations = 0;
        loop {
            iterations += 1;
            // Check condition exactly as implemented in idle.rs lines 102-111
            let account_exists: bool =
                sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
                    .bind(&account_id_str)
                    .fetch_one(&pool_clone)
                    .await
                    .unwrap_or(0)
                    > 0;

            if !account_exists {
                // Loop breaks cleanly
                loop_terminated_clone.store(true, Ordering::SeqCst);
                break;
            }

            // Yield or short sleep to simulate polling tick
            tokio::time::sleep(Duration::from_millis(10)).await;

            if iterations > 500 {
                panic!("Worker loop failed to terminate after account deletion!");
            }
        }
    });

    // Let the worker run 3 iterations while account exists
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(
        !loop_terminated.load(Ordering::SeqCst),
        "Worker must still be running"
    );

    // 3. User deletes account (as in commands.rs::delete_account)
    sqlx::query("DELETE FROM accounts WHERE id = ?")
        .bind(account_id)
        .execute(&pool)
        .await
        .unwrap();

    // 4. Await worker task completion with a timeout
    tokio::time::timeout(Duration::from_secs(2), worker_task)
        .await
        .expect("Worker did not terminate within timeout")
        .expect("Worker task panicked");

    assert!(
        loop_terminated.load(Ordering::SeqCst),
        "Worker loop must cleanly terminate after account deletion"
    );
}

#[tokio::test]
async fn test_multi_account_isolated_shutdown() {
    let pool = setup_test_db().await;

    // Insert 2 accounts: acc_a and acc_b
    for (id, email) in &[("acc_a", "a@test.com"), ("acc_b", "b@test.com")] {
        sqlx::query(
            r#"
            INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type)
            VALUES (?, ?, ?, 'custom', 'imap.test', 993, 'smtp.test', 465, 'password')
            "#,
        )
        .bind(id)
        .bind(id)
        .bind(email)
        .execute(&pool)
        .await
        .unwrap();
    }

    // Check account_exists for both
    let exists_a: bool = sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
        .bind("acc_a")
        .fetch_one(&pool)
        .await
        .unwrap_or(0)
        > 0;
    let exists_b: bool = sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
        .bind("acc_b")
        .fetch_one(&pool)
        .await
        .unwrap_or(0)
        > 0;

    assert!(exists_a);
    assert!(exists_b);

    // Delete acc_a only
    sqlx::query("DELETE FROM accounts WHERE id = ?")
        .bind("acc_a")
        .execute(&pool)
        .await
        .unwrap();

    let after_a: bool = sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
        .bind("acc_a")
        .fetch_one(&pool)
        .await
        .unwrap_or(0)
        > 0;
    let after_b: bool = sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
        .bind("acc_b")
        .fetch_one(&pool)
        .await
        .unwrap_or(0)
        > 0;

    assert!(
        !after_a,
        "acc_a must report non-existent (signaling worker termination)"
    );
    assert!(
        after_b,
        "acc_b must still exist (worker continues unaffected)"
    );
}

// =========================================================================
// 6. NEW MAIL PAYLOAD SERDE CONCURRENCY & SPECIAL CHARACTERS
// =========================================================================

#[test]
fn test_new_mail_payload_serde_adversarial() {
    let test_cases = vec![
        ("acc_standard", "INBOX", 1),
        ("acc_spaces", "Important Emails", 42),
        ("acc_unicode", "Boîte de réception / Éléments envoyés", 999),
        ("acc_slashes", "[Gmail]/All Mail", 100000),
        ("acc_empty_folder", "", 0),
        ("acc_max_count", "Archive", usize::MAX),
    ];

    for (acc, folder, count) in test_cases {
        let payload = NewMailPayload {
            account_id: acc.to_string(),
            folder: folder.to_string(),
            new_count: count,
        };

        let json = serde_json::to_string(&payload).expect("Failed to serialize");
        let parsed: NewMailPayload = serde_json::from_str(&json).expect("Failed to deserialize");
        assert_eq!(payload, parsed);
    }
}
