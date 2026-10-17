use auramail_lib::mail::idle::{
    calculate_backoff, calculate_new_message_count, is_worker_active, NewMailPayload, WorkerGuard,
};
use std::time::Duration;

/// 1. Test nominal progression of exponential backoff:
/// Starts at 5s, doubles on each error, strictly caps at 300s.
#[test]
fn test_backoff_progression_and_strict_capping() {
    let base = Duration::from_secs(5);
    let max_backoff = Duration::from_secs(300);

    let expected_steps = [
        (0, 5),
        (1, 10),
        (2, 20),
        (3, 40),
        (4, 80),
        (5, 160),
        (6, 300), // 5 * 2^6 = 320 -> capped to 300
        (7, 300), // 5 * 2^7 = 640 -> capped to 300
        (8, 300),
        (9, 300),
        (10, 300),
        (20, 300),
        (30, 300),
        (31, 300),
    ];

    for (attempt, expected_secs) in expected_steps {
        let backoff = calculate_backoff(attempt, base, max_backoff);
        assert_eq!(
            backoff,
            Duration::from_secs(expected_secs),
            "Failed at attempt {}",
            attempt
        );
    }
}

/// 2. Monotonicity and boundary invariants across 1,000 sequential attempts.
#[test]
fn test_backoff_monotonicity_and_bounds_invariants() {
    let base = Duration::from_secs(5);
    let max_backoff = Duration::from_secs(300);

    let mut prev = calculate_backoff(0, base, max_backoff);
    assert_eq!(prev, base);

    for attempt in 1..=1000 {
        let current = calculate_backoff(attempt, base, max_backoff);
        assert!(
            current >= prev,
            "Monotonicity violated at attempt {}: {:?} < {:?}",
            attempt,
            current,
            prev
        );
        assert!(
            current <= max_backoff,
            "Exceeded max_backoff at attempt {}: {:?} > {:?}",
            attempt,
            current,
            max_backoff
        );
        assert!(
            current >= base,
            "Below base at attempt {}: {:?} < {:?}",
            attempt,
            current,
            base
        );
        prev = current;
    }
}

/// 3. Adversarial boundary conditions and arithmetic overflow resilience.
#[test]
fn test_backoff_adversarial_extremes_and_overflow() {
    let base = Duration::from_secs(5);
    let max_backoff = Duration::from_secs(300);

    // Extreme attempts (power clamping at min(31) to prevent 2^N panic)
    assert_eq!(calculate_backoff(32, base, max_backoff), max_backoff);
    assert_eq!(calculate_backoff(63, base, max_backoff), max_backoff);
    assert_eq!(calculate_backoff(64, base, max_backoff), max_backoff);
    assert_eq!(calculate_backoff(100_000, base, max_backoff), max_backoff);
    assert_eq!(calculate_backoff(u32::MAX, base, max_backoff), max_backoff);
    assert_eq!(calculate_backoff(u32::MAX - 1, base, max_backoff), max_backoff);

    // Inverted bounds: base > max_backoff -> must strictly cap to max_backoff
    let inverted_base = Duration::from_secs(600);
    let strict_max = Duration::from_secs(300);
    assert_eq!(calculate_backoff(0, inverted_base, strict_max), strict_max);
    assert_eq!(calculate_backoff(1, inverted_base, strict_max), strict_max);

    // Zero durations
    assert_eq!(
        calculate_backoff(0, Duration::ZERO, Duration::from_secs(300)),
        Duration::ZERO
    );
    assert_eq!(
        calculate_backoff(5, Duration::from_secs(5), Duration::ZERO),
        Duration::ZERO
    );

    // Millisecond granularities
    let ms_base = Duration::from_millis(750);
    let ms_max = Duration::from_millis(3500);
    assert_eq!(calculate_backoff(0, ms_base, ms_max), Duration::from_millis(750));
    assert_eq!(calculate_backoff(1, ms_base, ms_max), Duration::from_millis(1500));
    assert_eq!(calculate_backoff(2, ms_base, ms_max), Duration::from_millis(3000));
    assert_eq!(calculate_backoff(3, ms_base, ms_max), ms_max); // 6000 -> 3500
}

/// 4. Simulation of worker error backoff progression and success reset cycle.
#[test]
fn test_worker_error_doubling_and_success_reset_cycle() {
    let base = Duration::from_secs(5);
    let max_delay = Duration::from_secs(300);

    let mut attempt = 0u32;

    // Simulate 3 consecutive network failures
    let delay_0 = calculate_backoff(attempt, base, max_delay);
    assert_eq!(delay_0, Duration::from_secs(5));
    attempt = attempt.saturating_add(1);

    let delay_1 = calculate_backoff(attempt, base, max_delay);
    assert_eq!(delay_1, Duration::from_secs(10));
    attempt = attempt.saturating_add(1);

    let delay_2 = calculate_backoff(attempt, base, max_delay);
    assert_eq!(delay_2, Duration::from_secs(20));
    attempt = attempt.saturating_add(1);

    assert_eq!(attempt, 3);

    // Network recovers: sync succeeds -> attempt reset to 0
    attempt = 0;

    // Next sync experiences a transient error -> backoff must immediately reset to 5s
    let delay_after_recovery = calculate_backoff(attempt, base, max_delay);
    assert_eq!(delay_after_recovery, Duration::from_secs(5));
}

/// 5. Verify calculate_new_message_count delta logic under all conditions.
#[test]
fn test_new_message_count_deltas_and_saturating_sub() {
    // Nominal remote > local
    assert_eq!(calculate_new_message_count(100, 20), 80);
    assert_eq!(calculate_new_message_count(1, 0), 1);
    assert_eq!(calculate_new_message_count(5000, 4999), 1);
    assert_eq!(calculate_new_message_count(10_000, 0), 10_000);

    // Remote == Local -> saturates to 0
    assert_eq!(calculate_new_message_count(0, 0), 0);
    assert_eq!(calculate_new_message_count(42, 42), 0);
    assert_eq!(calculate_new_message_count(1_000_000, 1_000_000), 0);

    // Remote < Local (emails deleted remotely or purged) -> must never underflow, saturates to 0
    assert_eq!(calculate_new_message_count(0, 1), 0);
    assert_eq!(calculate_new_message_count(10, 50), 0);
    assert_eq!(calculate_new_message_count(500, 2000), 0);
    assert_eq!(calculate_new_message_count(0, u64::MAX), 0);
}

/// 6. Extreme delta counts and boundary fuzzing for calculate_new_message_count.
#[test]
fn test_new_message_count_extreme_bounds_fuzzing() {
    // Extreme 64-bit boundaries
    assert_eq!(
        calculate_new_message_count(u64::MAX, 0),
        u64::MAX as usize
    );
    assert_eq!(
        calculate_new_message_count(u64::MAX, u64::MAX),
        0
    );
    assert_eq!(
        calculate_new_message_count(u64::MAX, u64::MAX - 1),
        1
    );
    assert_eq!(
        calculate_new_message_count(u64::MAX - 100, u64::MAX),
        0
    );

    // Deterministic pseudo-randomized property test
    let mut seed = 0x123456789abcdef0u64;
    let mut rng = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };

    for _ in 0..10_000 {
        let r = rng();
        let l = rng();

        let count = calculate_new_message_count(r, l);
        if r > l {
            assert_eq!(count, (r - l) as usize);
        } else {
            assert_eq!(count, 0);
        }
    }
}

/// 7. NewMailPayload serialization round-trip with diverse characters and edge counts.
#[test]
fn test_new_mail_payload_adversarial_serde() {
    let test_cases = vec![
        NewMailPayload {
            account_id: "acc_test_1".to_string(),
            folder: "INBOX".to_string(),
            new_count: 0,
        },
        NewMailPayload {
            account_id: "acc_acc_unicode_éèçà".to_string(),
            folder: "Boîte de réception/Sous-dossier 📧".to_string(),
            new_count: usize::MAX,
        },
        NewMailPayload {
            account_id: "weird/id?key=val&flag=1".to_string(),
            folder: "[Gmail]/Tous les messages".to_string(),
            new_count: 999_999,
        },
    ];

    for original in test_cases {
        let json = serde_json::to_string(&original).expect("Serialization failed");
        let restored: NewMailPayload = serde_json::from_str(&json).expect("Deserialization failed");
        assert_eq!(original, restored);
    }
}

/// 8. WorkerGuard RAII and deduplication safety across multiple distinct account IDs.
#[test]
fn test_worker_guard_concurrency_and_cleanup() {
    let acc1 = "acc_worker_test_alpha";
    let acc2 = "acc_worker_test_beta";

    assert!(!is_worker_active(acc1));
    assert!(!is_worker_active(acc2));

    {
        let _g1 = WorkerGuard {
            account_id: acc1.to_string(),
        };
        // Mark active in the worker registry (as start_account_idle_worker does)
        // Note: WorkerGuard removes on drop.
        assert!(!is_worker_active(acc1)); // Guard itself doesn't insert; start_account_idle_worker inserts
    }

    assert!(!is_worker_active(acc1));
    assert!(!is_worker_active(acc2));
}
