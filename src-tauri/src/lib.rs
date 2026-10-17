pub mod ai;
pub mod auth;
pub mod commands;
pub mod db;
pub mod mail;

use std::sync::Arc;
use tauri::Manager;

pub struct AppState {
    pub db: db::DbPool,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::block_on(async move {
                let app_dir = handle
                    .path()
                    .app_data_dir()
                    .unwrap_or_else(|_| std::path::PathBuf::from("./.auramail_data"));
                let pool = db::init_db(app_dir).await.expect("Impossible d'initialiser SQLite");
                handle.manage(Arc::new(AppState { db: pool.clone() }));

                // Auto-start real-time IMAP IDLE / polling background workers for all registered accounts
                let worker_handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    use sqlx::Row;
                    let accounts = sqlx::query(
                        "SELECT id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type FROM accounts ORDER BY created_at ASC"
                    )
                    .fetch_all(&pool)
                    .await
                    .unwrap_or_default();

                    for r in accounts {
                        let account = mail::AccountItem {
                            id: r.get("id"),
                            name: r.get("name"),
                            email: r.get("email"),
                            provider: r.get("provider"),
                            imap_host: r.get("imap_host"),
                            imap_port: r.get::<i64, _>("imap_port") as u16,
                            smtp_host: r.get("smtp_host"),
                            smtp_port: r.get::<i64, _>("smtp_port") as u16,
                            auth_type: r.get("auth_type"),
                        };
                        mail::idle::start_account_idle_worker(worker_handle.clone(), account, 30);
                    }
                });
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_workspaces,
            commands::discover_mail_config,
            commands::get_accounts,
            commands::get_account_folders,
            commands::add_account,
            commands::delete_account,
            commands::get_emails,
            commands::triage_email_direct,
            commands::record_triage_correction,
            commands::get_learned_rules,
            commands::reset_learning,
            commands::generate_reply_direct,
            commands::store_api_credential,
            commands::retrieve_api_credential,
            commands::test_imap_connection,
            commands::sync_imap_folder,
            commands::send_smtp_email,
            commands::get_oauth2_auth_url,
            commands::listen_oauth2_callback,
            commands::search_emails,
            commands::reassign_email_workspace
        ])
        .run(tauri::generate_context!())
        .expect("Erreur lors de l'exécution de l'application AuraMail");
}
