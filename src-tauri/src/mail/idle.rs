use crate::auth::SecretStore;
use crate::db;
use crate::mail::{self, imap::ImapEngine, AccountItem};
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct NewMailPayload {
    pub account_id: String,
    pub folder: String,
    pub new_count: usize,
}

static ACTIVE_WORKERS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn get_active_workers() -> &'static Mutex<HashSet<String>> {
    ACTIVE_WORKERS.get_or_init(|| Mutex::new(HashSet::new()))
}

pub fn is_worker_active(account_id: &str) -> bool {
    get_active_workers()
        .lock()
        .map(|set| set.contains(account_id))
        .unwrap_or(false)
}

pub struct WorkerGuard {
    pub account_id: String,
}

impl Drop for WorkerGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = get_active_workers().lock() {
            set.remove(&self.account_id);
            tracing::info!("Worker arrêté pour le compte {}", self.account_id);
        }
    }
}

/// Calcule le délai de réessai exponentiel (5s, 10s, 20s, 40s... plafonné à max_backoff)
/// Garanti sans dépassement de capacité (overflow-safe).
pub fn calculate_backoff(attempt: u32, base: Duration, max_backoff: Duration) -> Duration {
    let multiplier = 2u64.saturating_pow(attempt.min(31));
    let base_millis = base.as_millis() as u64;
    let backoff_millis = base_millis.saturating_mul(multiplier);
    let backoff = Duration::from_millis(backoff_millis);
    if backoff > max_backoff {
        max_backoff
    } else {
        backoff
    }
}

/// Détecte le delta de nouveaux messages entre le serveur et la base locale.
/// Utilise une soustraction saturante pour éviter tout dépassement d'entier négatif.
pub fn calculate_new_message_count(remote_count: u64, local_count: u64) -> usize {
    remote_count.saturating_sub(local_count) as usize
}

/// Démarre la tâche de fond Tokio pour synchroniser un compte en temps réel.
pub fn start_account_idle_worker(
    app_handle: AppHandle,
    account: AccountItem,
    poll_interval_secs: u64,
) {
    {
        let mut set = match get_active_workers().lock() {
            Ok(s) => s,
            Err(_) => return,
        };
        if set.contains(&account.id) {
            tracing::info!("Worker pour le compte {} déjà actif, ignoré.", account.id);
            return;
        }
        set.insert(account.id.clone());
    }

    tokio::spawn(async move {
        let _guard = WorkerGuard {
            account_id: account.id.clone(),
        };
        let mut attempt = 0u32;
        let base_delay = Duration::from_secs(5);
        let max_delay = Duration::from_secs(300);

        loop {
            // 1. Vérifier si l'application est en cours d'arrêt
            let state_opt = app_handle.try_state::<Arc<AppState>>();
            let state = match state_opt {
                Some(s) => s,
                None => break,
            };

            // 2. Vérifier si le compte existe toujours dans SQLite (arrêt propre si supprimé)
            let account_exists: bool =
                sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
                    .bind(&account.id)
                    .fetch_one(&state.db)
                    .await
                    .unwrap_or(0)
                    > 0;

            if !account_exists {
                tracing::info!("Compte {} supprimé ; arrêt du worker de fond.", account.id);
                break;
            }

            // 3. Récupérer les identifiants depuis le SecretStore
            let pass_key = format!("account_pass_{}", account.id);
            let password = SecretStore::get_secret(&pass_key)
                .or_else(|_| SecretStore::get_secret(&format!("ai_key_{}", pass_key)))
                .unwrap_or_default();

            if password.is_empty() {
                tokio::time::sleep(calculate_backoff(attempt, base_delay, max_delay)).await;
                attempt = attempt.saturating_add(1);
                continue;
            }

            let config = mail::imap::ImapConfig {
                server: account.imap_host.clone(),
                port: account.imap_port,
                username: account.email.clone(),
                password_or_token: password,
                use_ssl: account.imap_port == 993,
                is_oauth2: account.auth_type == "oauth2",
            };

            // 4. Compter les messages locaux actuels dans INBOX
            let local_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM emails WHERE account_id = ? AND folder = 'INBOX' COLLATE NOCASE"
            )
            .bind(&account.id)
            .fetch_one(&state.db)
            .await
            .unwrap_or(0);

            // 5. Synchroniser le dossier INBOX
            match ImapEngine::sync_folder(&config, "INBOX", 50).await {
                Ok(fetched) => {
                    attempt = 0; // Réinitialisation du backoff en cas de succès

                    let new_emails: Vec<db::NewEmail> = fetched
                        .iter()
                        .map(|f| db::NewEmail {
                            id: f.id.clone(),
                            account_id: account.id.clone(),
                            folder: f.folder.clone(),
                            message_id: f.message_id.clone(),
                            thread_id: None,
                            from_name: f.from_name.clone(),
                            from_address: f.from_address.clone(),
                            to_addresses: f.to_addresses.join(", "),
                            cc_addresses: None,
                            subject: f.subject.clone(),
                            date: chrono::DateTime::parse_from_rfc3339(&f.date)
                                .map(|dt| dt.with_timezone(&chrono::Utc))
                                .unwrap_or_else(|_| chrono::Utc::now()),
                            body_plain: f.body_plain.clone(),
                            body_html: f.body_html.clone(),
                            snippet: f.snippet.clone(),
                            is_read: f.is_read,
                            is_starred: f.is_starred,
                            has_attachments: f.has_attachments,
                            workspace_id: None,
                        })
                        .collect();

                    if !new_emails.is_empty() {
                        let _ = db::save_emails_batch(&state.db, &new_emails).await;
                    }

                    // 6. Vérifier le nouveau compte local
                    let updated_local_count: i64 = sqlx::query_scalar(
                        "SELECT COUNT(*) FROM emails WHERE account_id = ? AND folder = 'INBOX' COLLATE NOCASE"
                    )
                    .bind(&account.id)
                    .fetch_one(&state.db)
                    .await
                    .unwrap_or(0);

                    if updated_local_count > local_count {
                        let new_count = (updated_local_count - local_count) as usize;
                        let payload = NewMailPayload {
                            account_id: account.id.clone(),
                            folder: "INBOX".to_string(),
                            new_count,
                        };
                        let _ = app_handle.emit("auramail://new-mail", payload);
                    }

                    tokio::time::sleep(Duration::from_secs(poll_interval_secs)).await;
                }
                Err(err) => {
                    tracing::warn!(
                        "Erreur sync/IDLE sur {} : {:?} ; backoff en cours.",
                        account.email,
                        err
                    );
                    let backoff = calculate_backoff(attempt, base_delay, max_delay);
                    attempt = attempt.saturating_add(1);
                    tokio::time::sleep(backoff).await;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_idle_sync_detection() {
        // Nouveaux messages détectés
        assert_eq!(calculate_new_message_count(15, 10), 5);
        assert_eq!(calculate_new_message_count(50, 0), 50);

        // Aucun nouveau message (comptes égaux)
        assert_eq!(calculate_new_message_count(10, 10), 0);
        assert_eq!(calculate_new_message_count(0, 0), 0);

        // Messages supprimés sur le serveur (remote < local) -> pas de panique, 0
        assert_eq!(calculate_new_message_count(7, 10), 0);
    }

    #[test]
    fn test_calculate_backoff() {
        let base = Duration::from_secs(5);
        let max_b = Duration::from_secs(300);

        assert_eq!(calculate_backoff(0, base, max_b), Duration::from_secs(5));
        assert_eq!(calculate_backoff(1, base, max_b), Duration::from_secs(10));
        assert_eq!(calculate_backoff(2, base, max_b), Duration::from_secs(20));
        assert_eq!(calculate_backoff(3, base, max_b), Duration::from_secs(40));
        assert_eq!(calculate_backoff(4, base, max_b), Duration::from_secs(80));
        assert_eq!(calculate_backoff(5, base, max_b), Duration::from_secs(160));
        assert_eq!(calculate_backoff(6, base, max_b), Duration::from_secs(300)); // Plafonné (320 > 300)
        assert_eq!(calculate_backoff(7, base, max_b), Duration::from_secs(300));
        assert_eq!(calculate_backoff(20, base, max_b), Duration::from_secs(300));
    }

    #[test]
    fn test_calculate_backoff_overflow_safety() {
        let base = Duration::from_secs(5);
        let max_b = Duration::from_secs(300);

        // Tentative extrême sans panique
        assert_eq!(
            calculate_backoff(u32::MAX, base, max_b),
            Duration::from_secs(300)
        );
        assert_eq!(
            calculate_backoff(1000, base, max_b),
            Duration::from_secs(300)
        );
    }

    #[test]
    fn test_new_mail_payload_serde() {
        let payload = NewMailPayload {
            account_id: "acc_demo".to_string(),
            folder: "INBOX".to_string(),
            new_count: 3,
        };
        let serialized = serde_json::to_string(&payload).expect("Serialization failed");
        assert_eq!(
            serialized,
            r#"{"account_id":"acc_demo","folder":"INBOX","new_count":3}"#
        );

        let deserialized: NewMailPayload =
            serde_json::from_str(&serialized).expect("Deserialization failed");
        assert_eq!(deserialized, payload);
    }

    #[test]
    fn test_worker_guard_deduplication() {
        let test_account_id = "test_acc_dedup_123".to_string();

        assert!(!is_worker_active(&test_account_id));

        {
            get_active_workers()
                .lock()
                .unwrap()
                .insert(test_account_id.clone());
            let _guard = WorkerGuard {
                account_id: test_account_id.clone(),
            };
            assert!(is_worker_active(&test_account_id));
        }

        // Après la sortie du bloc, le guard doit avoir retiré l'id
        assert!(!is_worker_active(&test_account_id));
    }
}
