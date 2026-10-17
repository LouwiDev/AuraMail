use crate::ai::{AuraLLM, EmailContent, OllamaProvider, OpenAICompatibleProvider, TriageResult};
use crate::auth::SecretStore;
use crate::mail::WorkspaceItem;
use crate::{auth, db, mail, AppState};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::sync::Arc;
use tauri::State;

#[derive(Serialize, Deserialize)]
pub struct AiProviderConfig {
    pub provider_type: String, // 'ollama' | 'claude' | 'gemini' | 'openai_compatible'
    pub base_url: Option<String>,
    pub api_key: Option<String>,
    pub model: Option<String>,
}

#[tauri::command]
pub async fn get_workspaces(state: State<'_, Arc<AppState>>) -> Result<Vec<WorkspaceItem>, String> {
    let rows = sqlx::query("SELECT id, name, icon, color FROM workspaces")
        .fetch_all(&state.db)
        .await
        .unwrap_or_default();

    let items = rows
        .into_iter()
        .map(|r| WorkspaceItem {
            id: r.get("id"),
            name: r.get("name"),
            icon: r.get("icon"),
            color: r.get("color"),
            unread_count: 0,
        })
        .collect();

    Ok(items)
}

#[tauri::command]
pub async fn triage_email_direct(
    state: State<'_, Arc<AppState>>,
    email: EmailContent,
    config: AiProviderConfig,
) -> Result<TriageResult, String> {
    // 🧠 Récupérer les corrections et préférences passées de l'utilisateur pour cet expéditeur/sujet
    let learning_context = db::learning::get_relevant_corrections(
        &state.db,
        &email.from,
        &email.subject,
        5,
    )
    .await
    .unwrap_or_default();

    // 🏢 Charger les workspaces utilisateur depuis SQLite pour le prompt thématique
    let ws_rows = sqlx::query("SELECT id, name, icon, color FROM workspaces")
        .fetch_all(&state.db)
        .await
        .unwrap_or_default();

    let workspaces: Vec<mail::WorkspaceItem> = ws_rows
        .into_iter()
        .map(|r| mail::WorkspaceItem {
            id: r.get("id"),
            name: r.get("name"),
            icon: r.get("icon"),
            color: r.get("color"),
            unread_count: 0,
        })
        .collect();

    let provider: Box<dyn AuraLLM> = match config.provider_type.as_str() {
        "ollama" => Box::new(OllamaProvider::new(config.base_url, config.model)),
        "openai_compatible" | "claude" | "gemini" => {
            let base_url = config.base_url.unwrap_or_else(|| "https://api.openai.com/v1".to_string());
            let key = config.api_key.unwrap_or_default();
            let model = config.model.unwrap_or_else(|| "gpt-4o-mini".to_string());
            Box::new(OpenAICompatibleProvider::new(base_url, key, model))
        }
        _ => return Err("Type de fournisseur IA non supporté".to_string()),
    };

    let result = provider.triage_email(&email, &learning_context, &workspaces).await?;

    // Enregistrer le résultat dans la table ai_triage
    let quick_replies_json = serde_json::to_string(&result.suggested_quick_replies).unwrap_or_default();
    sqlx::query(
        r#"
        INSERT OR REPLACE INTO ai_triage (
            email_id, category, priority_score, summary, reasoning, suggested_actions, model_used
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&email.id)
    .bind(&result.category)
    .bind(result.priority_score as i64)
    .bind(&result.summary)
    .bind(&result.reasoning)
    .bind(&quick_replies_json)
    .bind(
        match config.provider_type.as_str() {
            "ollama" => "ollama",
            "openai_compatible" => "openai_compatible",
            "claude" => "claude",
            "gemini" => "gemini",
            _ => "unknown",
        },
    )
    .execute(&state.db)
    .await
    .map_err(|e| format!("Échec enregistrement triage IA : {}", e))?;

    // 💾 Persister l'attribution de workspace dans emails.workspace_id en SQLite si assigné
    if let Some(ref ws_id) = result.assigned_workspace_id {
        let _ = sqlx::query("UPDATE emails SET workspace_id = ? WHERE id = ?")
            .bind(ws_id)
            .bind(&email.id)
            .execute(&state.db)
            .await;
    }

    Ok(result)
}

#[tauri::command]
pub async fn record_triage_correction(
    state: State<'_, Arc<AppState>>,
    correction: db::learning::CorrectionEntry,
) -> Result<(), String> {
    db::learning::save_correction(&state.db, &correction).await
}

#[tauri::command]
pub async fn get_learned_rules(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
) -> Result<Vec<db::learning::LearnedRule>, String> {
    db::learning::get_all_learned_rules(&state.db, &workspace_id).await
}

#[tauri::command]
pub async fn reset_learning(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    db::learning::clear_learning_data(&state.db).await
}

#[tauri::command]
pub async fn generate_reply_direct(
    email: EmailContent,
    intent: String,
    config: AiProviderConfig,
) -> Result<String, String> {
    let provider: Box<dyn AuraLLM> = match config.provider_type.as_str() {
        "ollama" => Box::new(OllamaProvider::new(config.base_url, config.model)),
        _ => {
            let base_url = config.base_url.unwrap_or_else(|| "https://api.openai.com/v1".to_string());
            let key = config.api_key.unwrap_or_default();
            let model = config.model.unwrap_or_else(|| "gpt-4o-mini".to_string());
            Box::new(OpenAICompatibleProvider::new(base_url, key, model))
        }
    };

    provider.generate_reply(&email, &intent).await
}

#[tauri::command]
pub fn store_api_credential(provider: String, key: String) -> Result<(), String> {
    let secret_key = if provider.starts_with("account_pass_") || provider.starts_with("ai_key_") {
        provider
    } else {
        format!("ai_key_{}", provider)
    };
    SecretStore::store_secret(&secret_key, &key)
}

#[tauri::command]
pub fn retrieve_api_credential(provider: String) -> Result<String, String> {
    if let Ok(val) = SecretStore::get_secret(&provider) {
        if !val.is_empty() {
            return Ok(val);
        }
    }
    let ai_key = format!("ai_key_{}", provider);
    SecretStore::get_secret(&ai_key)
}

#[tauri::command]
pub async fn test_imap_connection(config: mail::imap::ImapConfig) -> Result<bool, String> {
    mail::imap::ImapEngine::test_connection(&config).await
}

#[tauri::command]
pub async fn sync_imap_folder(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    mut config: mail::imap::ImapConfig,
    folder: String,
    limit: u32,
) -> Result<Vec<mail::imap::FetchedEmail>, String> {
    // Résolution automatique du mot de passe si non transmis par le frontend
    if config.password_or_token.is_empty() {
        let pass_key = format!("account_pass_{}", account_id);
        if let Ok(pass) = SecretStore::get_secret(&pass_key) {
            config.password_or_token = pass;
        } else if let Ok(pass) = SecretStore::get_secret(&format!("ai_key_{}", pass_key)) {
            config.password_or_token = pass;
        }
    }

    if config.password_or_token.is_empty() {
        return Err("Mot de passe introuvable pour ce compte. Veuillez re-connecter le compte dans AuraMail.".to_string());
    }

    let fetched = mail::imap::ImapEngine::sync_folder(&config, &folder, limit).await?;

    let new_emails: Vec<db::NewEmail> = fetched
        .iter()
        .map(|f| db::NewEmail {
            id: f.id.clone(),
            account_id: account_id.clone(),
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

    if let Err(e) = db::save_emails_batch(&state.db, &new_emails).await {
        eprintln!("Erreur persistance emails SQLite : {:?}", e);
    }

    Ok(fetched)
}

#[tauri::command]
pub async fn send_smtp_email(
    config: mail::smtp::SmtpConfig,
    email: mail::smtp::OutgoingEmail,
) -> Result<String, String> {
    mail::smtp::SmtpEngine::send_email(&config, &email).await
}

#[tauri::command]
pub fn get_oauth2_auth_url(
    provider: String,
    client_id: String,
    port: u16,
    verifier: String,
) -> Result<String, String> {
    match provider.as_str() {
        "google" => Ok(auth::oauth2::OAuthManager::build_google_auth(
            &client_id, port, &verifier,
        )),
        "microsoft" => Ok(auth::oauth2::OAuthManager::build_microsoft_auth(
            &client_id, port, &verifier,
        )),
        _ => Err("Fournisseur OAuth2 non supporté".to_string()),
    }
}

#[tauri::command]
pub async fn listen_oauth2_callback(port: u16) -> Result<String, String> {
    auth::oauth2::OAuthManager::listen_for_code(port).await
}

#[tauri::command]
pub async fn discover_mail_config(email: String) -> Result<mail::autoconfig::DiscoveredMailConfig, String> {
    mail::autoconfig::AutoconfigClient::discover(&email).await
}

#[tauri::command]
pub async fn get_accounts(state: State<'_, Arc<AppState>>) -> Result<Vec<mail::AccountItem>, String> {
    let rows = sqlx::query("SELECT id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type FROM accounts ORDER BY created_at ASC")
        .fetch_all(&state.db)
        .await
        .unwrap_or_default();

    let accounts = rows
        .into_iter()
        .map(|r| mail::AccountItem {
            id: r.get("id"),
            name: r.get("name"),
            email: r.get("email"),
            provider: r.get("provider"),
            imap_host: r.get("imap_host"),
            imap_port: r.get::<i64, _>("imap_port") as u16,
            smtp_host: r.get("smtp_host"),
            smtp_port: r.get::<i64, _>("smtp_port") as u16,
            auth_type: r.get("auth_type"),
        })
        .collect();

    Ok(accounts)
}

#[tauri::command]
pub async fn add_account(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    account: mail::AccountItem,
    password: Option<String>,
) -> Result<mail::AccountItem, String> {
    if let Some(pass) = password {
        let _ = SecretStore::store_secret(&format!("account_pass_{}", account.id), &pass);
    }

    sqlx::query(
        "INSERT OR REPLACE INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(&account.id)
    .bind(&account.name)
    .bind(&account.email)
    .bind(&account.provider)
    .bind(&account.imap_host)
    .bind(account.imap_port as i64)
    .bind(&account.smtp_host)
    .bind(account.smtp_port as i64)
    .bind(&account.auth_type)
    .execute(&state.db)
    .await
    .map_err(|e| format!("Échec enregistrement du compte : {}", e))?;

    // Démarrer immédiatement le worker de synchronisation en arrière-plan
    mail::idle::start_account_idle_worker(app, account.clone(), 30);

    Ok(account)
}

#[tauri::command]
pub async fn delete_account(
    state: State<'_, Arc<AppState>>,
    account_id: String,
) -> Result<(), String> {
    sqlx::query("DELETE FROM accounts WHERE id = ?")
        .bind(&account_id)
        .execute(&state.db)
        .await
        .map_err(|e| format!("Échec suppression compte : {}", e))?;

    let _ = sqlx::query("DELETE FROM emails WHERE account_id = ?")
        .bind(&account_id)
        .execute(&state.db)
        .await;

    let _ = SecretStore::delete_secret(&format!("account_pass_{}", account_id));

    Ok(())
}

#[tauri::command]
pub async fn get_account_folders(
    state: State<'_, Arc<AppState>>,
    account_id: String,
) -> Result<Vec<mail::FolderItem>, String> {
    // 1. Resolve account from SQLite
    let account = sqlx::query(
        "SELECT id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type FROM accounts WHERE id = ?"
    )
    .bind(&account_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| format!("Erreur DB compte : {}", e))?
    .ok_or_else(|| format!("Compte introuvable : {}", account_id))?;

    let imap_host: String = account.get("imap_host");
    let imap_port: i64 = account.get("imap_port");
    let email: String = account.get("email");
    let auth_type: String = account.get("auth_type");

    // 2. Resolve credentials from SecretStore
    let pass_key = format!("account_pass_{}", account_id);
    let password = SecretStore::get_secret(&pass_key)
        .or_else(|_| SecretStore::get_secret(&format!("ai_key_{}", pass_key)))
        .unwrap_or_default();

    let config = mail::imap::ImapConfig {
        server: imap_host,
        port: imap_port as u16,
        username: email,
        password_or_token: password,
        use_ssl: imap_port == 993,
        is_oauth2: auth_type == "oauth2",
    };

    // 3. Discover server mailboxes (with offline fallback in ImapEngine)
    let raw_mailboxes = mail::imap::ImapEngine::list_mailboxes(&config).await?;

    // 4. Query SQLite unread counts aggregated by folder in a single pass
    let rows = sqlx::query(
        r#"
        SELECT folder,
               COUNT(*) AS total_count,
               COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM emails
        WHERE account_id = ?
        GROUP BY folder COLLATE NOCASE
        "#
    )
    .bind(&account_id)
    .fetch_all(&state.db)
    .await
    .unwrap_or_default();

    let mut counts_map = std::collections::HashMap::new();
    let mut sqlite_folders = Vec::new();
    for r in rows {
        let f: String = r.get("folder");
        let unread: i64 = r.get("unread_count");
        let total: i64 = r.get("total_count");
        counts_map.insert(f.to_lowercase(), (unread as u32, total as u32));
        sqlite_folders.push(f);
    }

    // Merge mailboxes: server mailboxes first, then any locally cached folders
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

    // 5. Build structured FolderItem list
    let mut items = Vec::new();
    for raw in all_mailboxes {
        let (label, role) = mail::imap::ImapEngine::normalize_folder_name(&raw);
        let display_name = if !label.is_empty() {
            label.to_string()
        } else {
            let leaf = raw.rsplit('/').next().unwrap_or(&raw);
            leaf.rsplit('.').next().unwrap_or(leaf).to_string()
        };

        let (unread, total) = counts_map.get(&raw.to_lowercase()).cloned().unwrap_or((0, 0));

        items.push(mail::FolderItem {
            id: raw.clone(),
            account_id: account_id.clone(),
            name: display_name,
            path: raw.clone(),
            unread_count: unread,
            total_count: total,
            role: role.to_string(),
        });
    }

    Ok(items)
}

#[tauri::command]
pub async fn get_emails(
    state: State<'_, Arc<AppState>>,
    account_id: Option<String>,
    folder: String,
) -> Result<Vec<mail::EmailItem>, String> {
    let query_str = if account_id.is_some() {
        "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions FROM emails LEFT JOIN ai_triage t ON emails.id = t.email_id WHERE emails.account_id = ? AND emails.folder = ? COLLATE NOCASE ORDER BY emails.date DESC"
    } else {
        "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions FROM emails LEFT JOIN ai_triage t ON emails.id = t.email_id WHERE emails.folder = ? COLLATE NOCASE ORDER BY emails.date DESC"
    };

    let rows = if let Some(ref acc_id) = account_id {
        sqlx::query(query_str).bind(acc_id).bind(&folder).fetch_all(&state.db).await.unwrap_or_default()
    } else {
        sqlx::query(query_str).bind(&folder).fetch_all(&state.db).await.unwrap_or_default()
    };

    let items = rows
        .into_iter()
        .map(|r| {
            let quick_replies: Option<Vec<String>> = r
                .get::<Option<String>, _>("suggested_actions")
                .and_then(|json| serde_json::from_str(&json).ok());
            mail::EmailItem {
                id: r.get("id"),
                account_id: r.get("account_id"),
                folder: r.get("folder"),
                from_name: r.get("from_name"),
                from_address: r.get("from_address"),
                subject: r.get("subject"),
                date: r.get("date"),
                snippet: r.get("snippet"),
                body_plain: r.get("body_plain"),
                body_html: r.get("body_html"),
                is_read: r.get("is_read"),
                is_starred: r.get("is_starred"),
                has_attachments: r.get("has_attachments"),
                workspace_id: r.get("workspace_id"),
                ai_category: r.get::<Option<String>, _>("category"),
                ai_priority: r.get::<Option<i64>, _>("priority_score").map(|v| v as u8),
                ai_summary: r.get::<Option<String>, _>("summary"),
                ai_reasoning: r.get::<Option<String>, _>("reasoning"),
                ai_quick_replies: quick_replies,
            }
        })
        .collect();

    Ok(items)
}

#[tauri::command]
pub async fn search_emails(
    state: State<'_, Arc<AppState>>,
    search_term: String,
    account_id: Option<String>,
) -> Result<Vec<mail::EmailItem>, String> {
    // Use the FTS5 search function from db module
    let db_results = db::search_emails_fts(&state.db, &search_term, account_id.as_deref()).await
        .map_err(|e| format!("Erreur de recherche FTS5 : {}", e))?;

    // Convert EmailRow to mail::EmailItem
    let items = db_results
        .into_iter()
        .map(|row| {
            mail::EmailItem {
                id: row.id,
                account_id: row.account_id,
                folder: row.folder,
                from_name: row.from_name,
                from_address: row.from_address,
                subject: row.subject,
                date: row.date,
                snippet: row.snippet,
                body_plain: row.body_plain,
                body_html: row.body_html,
                is_read: row.is_read,
                is_starred: row.is_starred,
                has_attachments: row.has_attachments,
                workspace_id: row.workspace_id,
                ai_category: row.category,
                ai_priority: row.priority_score.map(|v| v as u8),
                ai_summary: row.summary,
                ai_reasoning: row.reasoning,
                ai_quick_replies: row.suggested_actions.as_ref().and_then(|json| serde_json::from_str(json).ok()),
            }
        })
        .collect();

    Ok(items)
}

#[tauri::command]
pub async fn reassign_email_workspace(
    state: State<'_, Arc<AppState>>,
    email_id: String,
    workspace_id: String,
    sender: String,
    subject: String,
) -> Result<db::learning::LearnedRule, String> {
    let _ = subject;
    // 1. Récupération du nom du workspace pour la règle intelligible
    let ws_name = sqlx::query_scalar::<_, String>("SELECT name FROM workspaces WHERE id = ?")
        .bind(&workspace_id)
        .fetch_optional(&state.db)
        .await
        .map_err(|e| format!("Erreur vérification workspace : {}", e))?
        .unwrap_or_else(|| workspace_id.clone());

    // 2. Mise à jour SQLite de l'email
    sqlx::query("UPDATE emails SET workspace_id = ? WHERE id = ?")
        .bind(&workspace_id)
        .bind(&email_id)
        .execute(&state.db)
        .await
        .map_err(|e| format!("Échec mise à jour workspace email : {}", e))?;

    // 3. Persistance immédiate de la règle apprise avec 0.95 de confiance
    let rule = db::learning::save_reassignment_rule(
        &state.db,
        &workspace_id,
        &ws_name,
        &sender,
    )
    .await?;

    Ok(rule)
}

