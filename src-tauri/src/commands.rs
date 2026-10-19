use crate::ai::{
    AuraLLM, EmailContent, FieldConfidence, OllamaProvider, OpenAICompatibleProvider, TriageResult,
};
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

fn ai_provider_secret_key(provider_type: &str) -> String {
    format!("ai_key_{provider_type}")
}

fn configured_ai_key(key: Option<String>, provider_type: &str) -> Result<String, String> {
    key.filter(|key| !key.is_empty())
        .or_else(|| SecretStore::get_secret(&ai_provider_secret_key(provider_type)).ok())
        .filter(|key| !key.is_empty())
        .ok_or_else(|| {
            "La clé API du fournisseur choisi est absente des réglages sécurisés.".into()
        })
}

#[cfg(test)]
mod ai_settings_tests {
    use super::normalize_ai_settings;
    use serde_json::json;

    #[test]
    fn settings_never_keep_keys_or_enable_background_triage() {
        let (provider, settings, key) = normalize_ai_settings(
            json!({"providerType":"claude", "apiKey":"raw-secret", "autoTriage":true}),
            None,
        )
        .unwrap();
        assert_eq!(provider, "claude");
        assert_eq!(key.as_deref(), Some("raw-secret"));
        assert!(settings.get("apiKey").is_none());
        assert_eq!(settings["autoTriage"], false);
    }

    #[test]
    fn settings_reject_unknown_provider_and_preserve_keyless_update() {
        assert!(normalize_ai_settings(json!({"providerType":"unknown"}), None).is_err());
        let (_, _, key) = normalize_ai_settings(json!({"providerType":"gemini"}), None).unwrap();
        assert_eq!(key, None);
    }
}

fn normalize_ai_settings(
    mut settings: serde_json::Value,
    supplied_key: Option<String>,
) -> Result<(String, serde_json::Value, Option<String>), String> {
    let object = settings
        .as_object_mut()
        .ok_or_else(|| "Les réglages IA doivent être un objet JSON.".to_string())?;
    let embedded_key = object
        .remove("apiKey")
        .and_then(|value| value.as_str().map(str::to_owned))
        .filter(|key| !key.trim().is_empty());
    let key = supplied_key
        .filter(|key| !key.trim().is_empty())
        .or(embedded_key);
    let provider = settings
        .get("providerType")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| "Le fournisseur IA choisi est manquant dans les réglages.".to_string())?;
    if !["ollama", "claude", "gemini", "openai_compatible"].contains(&provider) {
        return Err("Fournisseur IA non reconnu.".into());
    }
    let provider = provider.to_owned();
    settings["autoTriage"] = serde_json::Value::Bool(false);
    Ok((provider, settings, key))
}

#[tauri::command]
pub async fn triage_email_direct(
    state: State<'_, Arc<AppState>>,
    email: EmailContent,
    config: AiProviderConfig,
) -> Result<TriageResult, String> {
    let stored_email =
        sqlx::query("SELECT from_address, subject, body_plain, date FROM emails WHERE id = ?")
            .bind(&email.id)
            .fetch_optional(&state.db)
            .await
            .map_err(|e| format!("Impossible de vérifier le message local : {e}"))?
            .ok_or_else(|| "Le message n'existe plus dans la base locale.".to_string())?;
    let email = EmailContent {
        id: email.id,
        from: stored_email
            .try_get::<String, _>("from_address")
            .map_err(|e| e.to_string())?,
        subject: stored_email
            .try_get::<Option<String>, _>("subject")
            .map_err(|e| e.to_string())?
            .unwrap_or_default(),
        body_plain: stored_email
            .try_get::<Option<String>, _>("body_plain")
            .map_err(|e| e.to_string())?
            .unwrap_or_default(),
        date: stored_email
            .try_get::<String, _>("date")
            .map_err(|e| e.to_string())?,
    };
    // Utiliser uniquement les corrections explicites de propositions déjà examinées.
    let candidates =
        db::learning::get_relevant_triage_examples(&state.db, &email.from, &email.subject, 200)
            .await
            .map_err(|error| format!("Impossible de charger les corrections locales : {error}"))?;
    let learning_context = crate::ai::triage_examples::select_relevant_examples(
        &candidates,
        &email.from,
        &email.subject,
        3,
    )
    .into_iter()
    .cloned()
    .collect::<Vec<_>>();

    // 🏢 Charger les workspaces utilisateur depuis SQLite pour le prompt thématique
    let ws_rows = sqlx::query("SELECT id, name, icon, color FROM workspaces")
        .fetch_all(&state.db)
        .await
        .map_err(|error| format!("Impossible de charger les espaces pour le tri IA : {error}"))?;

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

    let result = match config.provider_type.as_str() {
        "ollama" => {
            OllamaProvider::new(
                config.base_url.filter(|url| !url.trim().is_empty()),
                config.model.filter(|model| !model.trim().is_empty()),
            )
            .triage_email(&email, &learning_context, &workspaces)
            .await?
        }
        "openai_compatible" => {
            let base_url = config
                .base_url
                .filter(|url| !url.trim().is_empty())
                .unwrap_or_else(|| "https://api.openai.com/v1".to_string());
            let key = configured_ai_key(config.api_key, "openai_compatible")?;
            let model = config
                .model
                .filter(|model| !model.trim().is_empty())
                .unwrap_or_else(|| "gpt-4o-mini".to_string());
            OpenAICompatibleProvider::new(base_url, key, model)
                .triage_email(&email, &learning_context, &workspaces)
                .await?
        }
        "claude" => {
            let key = configured_ai_key(config.api_key, "claude")?;
            let model = config
                .model
                .filter(|model| !model.trim().is_empty())
                .unwrap_or_else(|| "claude-haiku-5-5".to_string());
            crate::ai::triage_anthropic(&key, &model, &email, &learning_context, &workspaces)
                .await?
        }
        "gemini" => {
            let key = configured_ai_key(config.api_key, "gemini")?;
            let model = config
                .model
                .filter(|model| !model.trim().is_empty())
                .unwrap_or_else(|| "gemini-3.8-flash".to_string());
            crate::ai::triage_gemini(&key, &model, &email, &learning_context, &workspaces).await?
        }
        _ => return Err("Type de fournisseur IA non supporté".to_string()),
    };
    let json = serde_json::to_string(&result).map_err(|e| e.to_string())?;
    let mut transaction = state.db.begin().await.map_err(|e| e.to_string())?;
    sqlx::query("INSERT OR REPLACE INTO ai_triage_pending (email_id, result_json, original_json) VALUES (?, ?, ?)")
        .bind(&email.id).bind(&json).bind(&json).execute(&mut *transaction).await
        .map_err(|e| format!("Impossible de conserver la proposition IA : {e}"))?;
    transaction.commit().await.map_err(|e| e.to_string())?;
    Ok(result)
}

#[tauri::command]
pub async fn get_pending_email_triage(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<(String, TriageResult)>, String> {
    let rows =
        sqlx::query("SELECT email_id, result_json FROM ai_triage_pending ORDER BY created_at")
            .fetch_all(&state.db)
            .await
            .map_err(|e| e.to_string())?;
    rows.into_iter()
        .map(|row| {
            let id: String = row.try_get("email_id").map_err(|e| e.to_string())?;
            let json: String = row.try_get("result_json").map_err(|e| e.to_string())?;
            let result = serde_json::from_str(&json)
                .map_err(|e| format!("Proposition conservée invalide : {e}"))?;
            Ok((id, result))
        })
        .collect()
}

#[tauri::command]
pub async fn update_pending_email_triage(
    state: State<'_, Arc<AppState>>,
    email_id: String,
    result: TriageResult,
) -> Result<(), String> {
    let rows = sqlx::query("SELECT id, name, icon, color FROM workspaces")
        .fetch_all(&state.db)
        .await
        .map_err(|e| e.to_string())?;
    let workspaces: Vec<WorkspaceItem> = rows
        .into_iter()
        .map(|r| WorkspaceItem {
            id: r.get("id"),
            name: r.get("name"),
            icon: r.get("icon"),
            color: r.get("color"),
            unread_count: 0,
        })
        .collect();
    result.validate(&workspaces)?;
    let json = serde_json::to_string(&result).map_err(|e| e.to_string())?;
    let updated = sqlx::query("UPDATE ai_triage_pending SET result_json = ? WHERE email_id = ?")
        .bind(json)
        .bind(email_id)
        .execute(&state.db)
        .await
        .map_err(|e| e.to_string())?;
    if updated.rows_affected() == 0 {
        return Err("Cette proposition n'existe plus.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn apply_email_triage(
    state: State<'_, Arc<AppState>>,
    email_id: String,
    result: TriageResult,
) -> Result<(), String> {
    let rows = sqlx::query("SELECT id, name, icon, color FROM workspaces")
        .fetch_all(&state.db)
        .await
        .map_err(|e| e.to_string())?;
    let workspaces: Vec<WorkspaceItem> = rows
        .into_iter()
        .map(|r| WorkspaceItem {
            id: r.get("id"),
            name: r.get("name"),
            icon: r.get("icon"),
            color: r.get("color"),
            unread_count: 0,
        })
        .collect();
    result.validate(&workspaces)?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM emails WHERE id = ?)")
        .bind(&email_id)
        .fetch_one(&state.db)
        .await
        .map_err(|e| e.to_string())?;
    if !exists {
        return Err("Le message n'existe plus ; le classement n'a pas été appliqué.".into());
    }
    let (current_json, original_json) = sqlx::query_as::<_, (String, Option<String>)>(
        "SELECT result_json, original_json FROM ai_triage_pending WHERE email_id = ?",
    )
    .bind(&email_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| e.to_string())?
    .ok_or_else(|| "Aucune proposition en attente à valider pour ce message.".to_string())?;
    let current: TriageResult = serde_json::from_str(&current_json).map_err(|_| {
        "La proposition modifiée est invalide ; aucun classement n'a été appliqué.".to_string()
    })?;
    if current != result {
        return Err("Enregistrez d'abord les modifications de la proposition.".into());
    }
    // Les anciennes propositions n'ont pas de snapshot initial ; les appliquer reste
    // possible, mais elles ne peuvent pas être comptées comme correction apprenante.
    let original = original_json
        .as_deref()
        .and_then(|json| serde_json::from_str::<TriageResult>(json).ok());
    let category_corrected = original
        .as_ref()
        .is_some_and(|original| original.category != result.category);
    let priority_corrected = original
        .as_ref()
        .is_some_and(|original| original.priority_score != result.priority_score);
    let workspace_corrected = original
        .as_ref()
        .is_some_and(|original| original.assigned_workspace_id != result.assigned_workspace_id);
    let explicitly_corrected = category_corrected || priority_corrected || workspace_corrected;
    let mut transaction = state.db.begin().await.map_err(|e| e.to_string())?;
    sqlx::query("INSERT OR REPLACE INTO ai_triage (email_id, category, category_confidence, priority_score, priority_confidence, summary, reasoning, evidence, assigned_workspace_id, workspace_confidence, suggested_actions, model_used) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'user-approved')")
        .bind(&email_id).bind(&result.category)
        .bind(match result.category_confidence { FieldConfidence::Reliable => "reliable", FieldConfidence::NeedsReview => "needs_review" })
        .bind(result.priority_score.map(i64::from))
        .bind(match result.priority_confidence { FieldConfidence::Reliable => "reliable", FieldConfidence::NeedsReview => "needs_review" })
        .bind(&result.summary).bind(&result.reasoning)
        .bind(serde_json::to_string(&result.evidence).unwrap_or_else(|_| "[]".into()))
        .bind(&result.assigned_workspace_id)
        .bind(match result.workspace_confidence { FieldConfidence::Reliable => "reliable", FieldConfidence::NeedsReview => "needs_review" })
        .execute(&mut *transaction).await.map_err(|e| e.to_string())?;
    sqlx::query("UPDATE emails SET workspace_id = ? WHERE id = ?")
        .bind(&result.assigned_workspace_id)
        .bind(&email_id)
        .execute(&mut *transaction)
        .await
        .map_err(|e| e.to_string())?;
    if explicitly_corrected {
        let sender: String = sqlx::query_scalar("SELECT from_address FROM emails WHERE id = ?")
            .bind(&email_id)
            .fetch_one(&mut *transaction)
            .await
            .map_err(|e| e.to_string())?;
        let subject: String =
            sqlx::query_scalar::<_, Option<String>>("SELECT subject FROM emails WHERE id = ?")
                .bind(&email_id)
                .fetch_one(&mut *transaction)
                .await
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
        if let Some(original) = original.as_ref() {
            sqlx::query("INSERT INTO ai_triage_examples (email_id, sender, subject_keywords, original_category, corrected_category, original_priority, corrected_priority, original_workspace_id, corrected_workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .bind(&email_id).bind(sender).bind(subject.chars().take(80).collect::<String>())
                .bind(category_corrected.then_some(original.category.as_deref()).flatten())
                .bind(category_corrected.then_some(result.category.as_deref()).flatten())
                .bind(priority_corrected.then_some(original.priority_score.map(i64::from)).flatten())
                .bind(priority_corrected.then_some(result.priority_score.map(i64::from)).flatten())
                .bind(workspace_corrected.then_some(original.assigned_workspace_id.as_deref()).flatten())
                .bind(workspace_corrected.then_some(result.assigned_workspace_id.as_deref()).flatten())
                .execute(&mut *transaction).await.map_err(|e| format!("Échec sauvegarde correction explicite : {e}"))?;
        }
    }
    sqlx::query("DELETE FROM ai_triage_pending WHERE email_id = ?")
        .bind(&email_id)
        .execute(&mut *transaction)
        .await
        .map_err(|e| e.to_string())?;
    transaction.commit().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn discard_email_triage(
    state: State<'_, Arc<AppState>>,
    email_id: String,
) -> Result<(), String> {
    sqlx::query("DELETE FROM ai_triage_pending WHERE email_id = ?")
        .bind(email_id)
        .execute(&state.db)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn test_ai_provider(
    config: AiProviderConfig,
    api_key: Option<String>,
) -> Result<String, String> {
    let provider_type = config.provider_type.as_str();
    let key = api_key
        .filter(|key| !key.trim().is_empty())
        .or_else(|| SecretStore::get_secret(&ai_provider_secret_key(provider_type)).ok())
        .filter(|key| !key.trim().is_empty())
        .unwrap_or_default();
    let model = config
        .model
        .as_deref()
        .filter(|model| !model.trim().is_empty());
    match config.provider_type.as_str() {
        "ollama" => crate::ai::test_provider(&config, "").await,
        "openai_compatible" => crate::ai::test_provider(&config, &key).await,
        "claude" => {
            crate::ai::test_anthropic_provider(model.unwrap_or("claude-haiku-5-5"), &key).await
        }
        "gemini" => {
            crate::ai::test_gemini_provider(model.unwrap_or("gemini-3.8-flash"), &key).await
        }
        _ => Err("Type de fournisseur IA non supporté".into()),
    }
}

#[tauri::command]
pub fn get_ai_settings() -> Result<serde_json::Value, String> {
    let raw = SecretStore::get_secret("ai_settings").unwrap_or_else(|_| "{}".into());
    serde_json::from_str(&raw).map_err(|_| "Réglages IA enregistrés invalides.".into())
}

#[tauri::command]
pub fn set_ai_settings(settings: serde_json::Value, api_key: Option<String>) -> Result<(), String> {
    let (provider_type, safe, key) = normalize_ai_settings(settings, api_key)?;
    if let Some(key) = key {
        SecretStore::store_secret(&ai_provider_secret_key(&provider_type), &key)?;
    }
    SecretStore::store_secret("ai_settings", &safe.to_string())
}

#[cfg(test)]
mod legacy_settings_tests {
    #[test]
    fn credentials_are_scoped_to_provider_names() {
        assert_ne!(
            super::ai_provider_secret_key("claude"),
            super::ai_provider_secret_key("gemini")
        );
        assert_eq!(super::ai_provider_secret_key("ollama"), "ai_key_ollama");
    }
}

#[tauri::command]
pub fn get_ai_api_key(provider_type: Option<String>) -> Result<String, String> {
    let Some(provider_type) = provider_type else {
        return Ok(String::new());
    };
    if !["ollama", "claude", "gemini", "openai_compatible"].contains(&provider_type.as_str()) {
        return Err("Fournisseur IA non reconnu.".into());
    }
    match SecretStore::get_secret(&ai_provider_secret_key(&provider_type)) {
        Ok(key) if !key.is_empty() => Ok(key),
        _ => {
            // Compatibility: migrate the old shared key only for the provider it was saved with.
            let settings = SecretStore::get_secret("ai_settings")
                .ok()
                .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).ok());
            let legacy_provider = settings
                .as_ref()
                .and_then(|value| value.get("providerType"))
                .and_then(serde_json::Value::as_str);
            if legacy_provider == Some(provider_type.as_str()) {
                if let Ok(key) = SecretStore::get_secret("ai_key_active") {
                    SecretStore::store_secret(&ai_provider_secret_key(&provider_type), &key)?;
                    SecretStore::delete_secret("ai_key_active")?;
                    return Ok(key);
                }
            }
            Ok(String::new())
        }
    }
}

#[tauri::command]
pub async fn record_triage_correction(
    state: State<'_, Arc<AppState>>,
    correction: db::learning::TriageExample,
) -> Result<(), String> {
    db::learning::save_triage_example(&state.db, &correction).await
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
    let mailbox_role = mail::imap::ImapEngine::normalize_folder_name(&folder).1;
    let is_sent_folder = mailbox_role == "sent";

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
            is_read: f.is_read || is_sent_folder,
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
    state: State<'_, Arc<AppState>>,
    account_id: String,
    config: mail::smtp::SmtpConfig,
    email: mail::smtp::OutgoingEmail,
) -> Result<mail::smtp::SentEmailReceipt, String> {
    let (message_id, raw_message) = mail::smtp::SmtpEngine::send_email(&config, &email).await?;
    let account_row = sqlx::query("SELECT email, name, imap_host, imap_port, auth_type FROM accounts WHERE id = ?")
        .bind(&account_id)
        .fetch_optional(&state.db)
        .await
        .map_err(|error| format!("Message envoyé, mais impossible de charger le compte : {error}"))?
        .ok_or_else(|| "Message envoyé, mais le compte n'existe plus localement.".to_string())?;
    let imap_host: String = account_row.get("imap_host");
    let imap_port: i64 = account_row.get("imap_port");
    let sender_email: String = account_row.get("email");
    let sender_name: String = account_row.get("name");
    let auth_type: String = account_row.get("auth_type");
    let password = config.password_or_token.clone();
    let imap_config = mail::imap::ImapConfig {
        server: imap_host,
        port: imap_port as u16,
        username: sender_email.clone(),
        password_or_token: password.clone(),
        use_ssl: imap_port == 993,
        is_oauth2: auth_type == "oauth2",
    };
    let (sent_folder, copy_error) = if password.is_empty() {
        ("sent".to_string(), Some("Identifiants IMAP absents : la copie serveur dans Envoyés n’a pas été tentée.".to_string()))
    } else {
        match mail::imap::ImapEngine::append_sent(&imap_config, &raw_message).await {
            Ok(folder) => (folder, None),
            Err(error) => ("sent".to_string(), Some(error)),
        }
    };
    let now = chrono::Utc::now();
    let body_plain = Some(email.body_plain.clone());
    let snippet = Some(email.body_plain.chars().take(120).collect::<String>());
    let sent = db::NewEmail {
        id: message_id.clone(),
        account_id,
        folder: sent_folder,
        message_id: message_id.clone(),
        thread_id: email.reply_to_id.clone(),
        from_name: Some(sender_name),
        from_address: sender_email,
        to_addresses: email.to.join(", "),
        cc_addresses: (!email.cc.is_empty()).then(|| email.cc.join(", ")),
        subject: Some(email.subject.clone()),
        date: now,
        body_plain,
        body_html: email.body_html.clone(),
        snippet,
        is_read: true,
        is_starred: false,
        has_attachments: false,
        workspace_id: None,
    };
    db::save_emails_batch(&state.db, &[sent])
        .await
        .map_err(|error| format!("Message envoyé, mais échec de sauvegarde locale : {error}"))?;
    Ok(mail::smtp::SentEmailReceipt { message_id, copy_error })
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
pub async fn discover_mail_config(
    email: String,
) -> Result<mail::autoconfig::DiscoveredMailConfig, String> {
    mail::autoconfig::AutoconfigClient::discover(&email).await
}

#[tauri::command]
pub async fn get_accounts(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<mail::AccountItem>, String> {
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
        "#,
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

        let (unread, total) = counts_map
            .get(&raw.to_lowercase())
            .cloned()
            .unwrap_or((0, 0));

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
    let view = folder.as_str();
    let tag_id = view
        .strip_prefix("tag:")
        .map(|raw| {
            raw.parse::<i64>()
                .ok()
                .filter(|id| *id > 0 && id.to_string() == raw)
                .ok_or_else(|| "Identifiant de tag invalide.".to_string())
        })
        .transpose()?;
    if let Some(tag_id) = tag_id {
        return get_emails_by_tag(&state.db, account_id.as_deref(), tag_id).await;
    }
    let ai_filter = matches!(view, "ai_urgent" | "ai_action" | "ai_review");
    let query_str = if ai_filter {
        if view == "ai_urgent" || view == "ai_action" {
            if account_id.is_some() {
                "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions, t.category_confidence, t.priority_confidence, t.evidence, t.workspace_confidence FROM emails JOIN ai_triage t ON emails.id = t.email_id WHERE emails.account_id = ? AND t.category = ? AND t.category_confidence = 'reliable' ORDER BY emails.date DESC"
            } else {
                "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions, t.category_confidence, t.priority_confidence, t.evidence, t.workspace_confidence FROM emails JOIN ai_triage t ON emails.id = t.email_id WHERE t.category = ? AND t.category_confidence = 'reliable' ORDER BY emails.date DESC"
            }
        } else if account_id.is_some() {
            "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions, t.category_confidence, t.priority_confidence, t.evidence, t.workspace_confidence FROM emails LEFT JOIN ai_triage t ON emails.id = t.email_id WHERE emails.account_id = ? AND (t.email_id IS NULL OR t.category_confidence = 'needs_review') ORDER BY emails.date DESC"
        } else {
            "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions, t.category_confidence, t.priority_confidence, t.evidence, t.workspace_confidence FROM emails LEFT JOIN ai_triage t ON emails.id = t.email_id WHERE (t.email_id IS NULL OR t.category_confidence = 'needs_review') ORDER BY emails.date DESC"
        }
    } else if account_id.is_some() {
        "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions, t.category_confidence, t.priority_confidence, t.evidence, t.workspace_confidence FROM emails LEFT JOIN ai_triage t ON emails.id = t.email_id WHERE emails.account_id = ? AND emails.folder = ? COLLATE NOCASE ORDER BY emails.date DESC"
    } else {
        "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions, t.category_confidence, t.priority_confidence, t.evidence, t.workspace_confidence FROM emails LEFT JOIN ai_triage t ON emails.id = t.email_id WHERE emails.folder = ? COLLATE NOCASE ORDER BY emails.date DESC"
    };

    let mut query = sqlx::query(query_str);
    if let Some(ref acc_id) = account_id {
        query = query.bind(acc_id);
    }
    if ai_filter {
        if view != "ai_review" {
            query = query.bind(if view == "ai_urgent" {
                "urgent"
            } else {
                "action_required"
            });
        }
    } else {
        query = query.bind(&folder);
    }
    let rows = query
        .fetch_all(&state.db)
        .await
        .map_err(|e| format!("Erreur lecture des messages : {e}"))?;
    let ids = rows
        .iter()
        .map(|row| row.get::<String, _>("id"))
        .collect::<Vec<_>>();
    let tags_by_email = db::tags::load_for_emails(&state.db, &ids).await?;
    let items = rows
        .into_iter()
        .map(|r| {
            let id: String = r.get("id");
            let quick_replies: Option<Vec<String>> = r
                .get::<Option<String>, _>("suggested_actions")
                .and_then(|json| serde_json::from_str(&json).ok());
            mail::EmailItem {
                tags: tags_by_email.get(&id).cloned().unwrap_or_default(),
                id,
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
                ai_category: r.get("category"),
                ai_priority: r.get::<Option<i64>, _>("priority_score").map(|v| v as u8),
                ai_summary: r.get("summary"),
                ai_reasoning: r.get("reasoning"),
                ai_quick_replies: quick_replies,
                ai_category_confidence: r.get("category_confidence"),
                ai_priority_confidence: r.get("priority_confidence"),
                ai_evidence: r
                    .get::<Option<String>, _>("evidence")
                    .and_then(|json| serde_json::from_str(&json).ok()),
                ai_workspace_confidence: r.get("workspace_confidence"),
            }
        })
        .collect();
    Ok(items)
}

async fn get_emails_by_tag(
    pool: &db::DbPool,
    account_id: Option<&str>,
    tag_id: i64,
) -> Result<Vec<mail::EmailItem>, String> {
    let base = "SELECT emails.id, emails.account_id, emails.folder, emails.from_name, emails.from_address, emails.subject, emails.date, emails.snippet, emails.body_plain, emails.body_html, emails.is_read, emails.is_starred, emails.has_attachments, emails.workspace_id, t.category, t.priority_score, t.summary, t.reasoning, t.suggested_actions, t.category_confidence, t.priority_confidence, t.evidence, t.workspace_confidence FROM emails JOIN email_tag_assignments a ON emails.id = a.email_id LEFT JOIN ai_triage t ON emails.id = t.email_id WHERE a.tag_id = ?";
    let query_str = if account_id.is_some() {
        format!("{base} AND emails.account_id = ? ORDER BY emails.date DESC")
    } else {
        format!("{base} ORDER BY emails.date DESC")
    };
    let mut query = sqlx::query(&query_str).bind(tag_id);
    if let Some(account_id) = account_id {
        query = query.bind(account_id);
    }
    let rows = query.fetch_all(pool).await.map_err(|e| format!("Erreur lecture des messages du tag : {e}"))?;
    let ids = rows.iter().map(|row| row.get::<String, _>("id")).collect::<Vec<_>>();
    let tags_by_email = db::tags::load_for_emails(pool, &ids).await?;
    Ok(rows.into_iter().map(|row| {
        let id: String = row.get("id");
        let quick_replies: Option<Vec<String>> = row.get::<Option<String>, _>("suggested_actions").and_then(|json| serde_json::from_str(&json).ok());
        mail::EmailItem {
            tags: tags_by_email.get(&id).cloned().unwrap_or_default(),
            id,
            account_id: row.get("account_id"),
            folder: row.get("folder"),
            from_name: row.get("from_name"),
            from_address: row.get("from_address"),
            subject: row.get("subject"),
            date: row.get("date"),
            snippet: row.get("snippet"),
            body_plain: row.get("body_plain"),
            body_html: row.get("body_html"),
            is_read: row.get("is_read"),
            is_starred: row.get("is_starred"),
            has_attachments: row.get("has_attachments"),
            workspace_id: row.get("workspace_id"),
            ai_category: row.get("category"),
            ai_priority: row.get::<Option<i64>, _>("priority_score").map(|v| v as u8),
            ai_summary: row.get("summary"),
            ai_reasoning: row.get("reasoning"),
            ai_quick_replies: quick_replies,
            ai_category_confidence: row.get("category_confidence"),
            ai_priority_confidence: row.get("priority_confidence"),
            ai_evidence: row.get::<Option<String>, _>("evidence").and_then(|json| serde_json::from_str(&json).ok()),
            ai_workspace_confidence: row.get("workspace_confidence"),
        }
    }).collect())
}

#[tauri::command]
pub async fn list_email_tags(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<db::EmailTagItem>, String> {
    db::tags::list(&state.db).await
}

#[tauri::command]
pub async fn create_email_tag(
    state: State<'_, Arc<AppState>>,
    name: String,
) -> Result<db::EmailTagItem, String> {
    db::tags::create(&state.db, &name).await
}

#[tauri::command]
pub async fn set_email_tag(
    state: State<'_, Arc<AppState>>,
    email_id: String,
    tag_id: i64,
    assigned: bool,
) -> Result<(), String> {
    db::tags::set_for_email(&state.db, &email_id, tag_id, assigned).await
}

#[tauri::command]
pub async fn search_emails(
    state: State<'_, Arc<AppState>>,
    search_term: String,
    account_id: Option<String>,
) -> Result<Vec<mail::EmailItem>, String> {
    // Use the FTS5 search function from db module
    let db_results = db::search_emails_fts(&state.db, &search_term, account_id.as_deref())
        .await
        .map_err(|e| format!("Erreur de recherche FTS5 : {}", e))?;
    let ids = db_results
        .iter()
        .map(|row| row.id.clone())
        .collect::<Vec<_>>();
    let tags_by_email = db::tags::load_for_emails(&state.db, &ids).await?;

    // Convert EmailRow to mail::EmailItem
    let items = db_results
        .into_iter()
        .map(|row| {
            let tags = tags_by_email.get(&row.id).cloned().unwrap_or_default();
            mail::EmailItem {
                tags,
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
                ai_quick_replies: row
                    .suggested_actions
                    .as_ref()
                    .and_then(|json| serde_json::from_str(json).ok()),
                ai_category_confidence: row.category_confidence,
                ai_priority_confidence: row.priority_confidence,
                ai_evidence: row
                    .evidence
                    .as_ref()
                    .and_then(|json| serde_json::from_str(json).ok()),
                ai_workspace_confidence: row.workspace_confidence,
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
) -> Result<(), String> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM workspaces WHERE id = ?)")
        .bind(&workspace_id)
        .fetch_one(&state.db)
        .await
        .map_err(|e| e.to_string())?;
    if !exists {
        return Err("L'espace cible n'existe plus.".into());
    }
    let original_workspace_id: Option<String> =
        sqlx::query_scalar("SELECT workspace_id FROM emails WHERE id = ?")
            .bind(&email_id)
            .fetch_optional(&state.db)
            .await
            .map_err(|e| e.to_string())?
            .flatten();
    let mut transaction = state.db.begin().await.map_err(|e| e.to_string())?;
    let updated = sqlx::query("UPDATE emails SET workspace_id = ? WHERE id = ?")
        .bind(&workspace_id)
        .bind(&email_id)
        .execute(&mut *transaction)
        .await
        .map_err(|e| e.to_string())?;
    if updated.rows_affected() == 0 {
        return Err("Le message n'existe plus.".into());
    }
    sqlx::query("INSERT INTO ai_triage_examples (email_id, sender, subject_keywords, original_category, corrected_category, original_priority, corrected_priority, original_workspace_id, corrected_workspace_id) VALUES (?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)")
        .bind(&email_id).bind(sender).bind(subject.chars().take(80).collect::<String>())
        .bind(original_workspace_id).bind(&workspace_id).execute(&mut *transaction).await
        .map_err(|e| format!("Échec sauvegarde correction de workspace : {e}"))?;
    transaction.commit().await.map_err(|e| e.to_string())
}
