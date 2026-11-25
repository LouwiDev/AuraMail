#![allow(dead_code, unused_imports, unused_variables)]
use serde::{Deserialize, Serialize};

pub const CUSTOM_ACCOUNT_KEYRING_SERVICE: &str = "fr.auramail.desktop.custom";
const CUSTOM_ACCOUNT_INDEX_KEY: &str = "custom-account-index";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomMailboxDraft {
    pub provider: String,
    pub email: String,
    pub display_name: String,
    pub imap_host: String,
    pub imap_port: String,
    pub smtp_host: String,
    pub smtp_port: String,
    pub username: String,
    pub security: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedMailboxInfo {
    pub id: String,
    pub provider: String,
    pub email: String,
    pub display_name: String,
    pub added_at: String,
    #[serde(default)]
    pub signature: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredCustomAccount {
    pub info: ConnectedMailboxInfo,
    pub config: CustomMailboxDraft,
}

fn validate_email(email: &str) -> Result<(), String> {
    let email = email.trim();
    let Some((local, domain)) = email.split_once('@') else {
        return Err("Adresse e-mail invalide.".into());
    };
    if local.is_empty()
        || domain.is_empty()
        || domain.starts_with('.')
        || domain.ends_with('.')
        || !domain.contains('.')
        || domain.split('.').any(str::is_empty)
        || email.chars().any(char::is_whitespace)
        || email.chars().any(char::is_control)
        || email.matches('@').count() != 1
    {
        return Err("Adresse e-mail invalide.".into());
    }
    Ok(())
}

fn generate_account_id(email: &str) -> String {
    use sha2::{Digest, Sha256};
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut hasher = Sha256::new();
    hasher.update(email.as_bytes());
    hasher.update(now.to_string().as_bytes());
    let hash = format!("{:x}", hasher.finalize());
    format!("custom-{}", &hash[..16])
}

fn load_custom_account_ids() -> Result<Vec<String>, String> {
    match keyring::Entry::new(CUSTOM_ACCOUNT_KEYRING_SERVICE, CUSTOM_ACCOUNT_INDEX_KEY) {
        Ok(entry) => match entry.get_password() {
            Ok(value) => serde_json::from_str(&value).map_err(|_| {
                "Index des comptes personnalisés illisible dans le coffre-fort.".to_string()
            }),
            Err(keyring::Error::NoEntry) => Ok(Vec::new()),
            Err(_) => {
                Err("Impossible de lire l’index des comptes dans le coffre-fort système.".into())
            }
        },
        Err(_) => Err("Le coffre-fort sécurisé du système est indisponible.".into()),
    }
}

fn save_custom_account_ids(ids: &[String]) -> Result<(), String> {
    let entry = keyring::Entry::new(CUSTOM_ACCOUNT_KEYRING_SERVICE, CUSTOM_ACCOUNT_INDEX_KEY)
        .map_err(|_| "Impossible d’ouvrir le coffre-fort sécurisé du système.".to_string())?;
    if ids.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => {
                Err("Impossible de mettre à jour l’index des comptes dans le coffre-fort.".into())
            }
        }
    } else {
        let serialized = serde_json::to_string(ids)
            .map_err(|_| "Impossible de préparer l’index des comptes.".to_string())?;
        entry.set_password(&serialized).map_err(|_| {
            "Impossible de sauvegarder l’index des comptes dans le coffre-fort.".into()
        })
    }
}

#[tauri::command]
pub async fn save_custom_mailbox(
    config: CustomMailboxDraft,
    password: Option<String>,
) -> Result<ConnectedMailboxInfo, String> {
    validate_email(&config.email)?;
    if config.imap_host.trim().is_empty() {
        return Err("Le serveur IMAP est requis.".into());
    }
    if config.smtp_host.trim().is_empty() {
        return Err("Le serveur SMTP est requis.".into());
    }
    if config.username.trim().is_empty() {
        return Err("L'identifiant / nom d'utilisateur est requis.".into());
    }

    let clean_pwd = if let Some(pwd) = password.filter(|p| !p.trim().is_empty()) {
        crate::db_core::normalize_password(&pwd)
    } else {
        crate::db_core::get_account_password("", &config.email)
            .ok_or_else(|| "Mot de passe manquant et introuvable dans le coffre-fort".to_string())?
    };

    let imap_port = config
        .imap_port
        .parse::<u16>()
        .map_err(|_| "Port IMAP invalide".to_string())?;
    if !clean_pwd.starts_with("xoauth2:") {
        crate::net_mail::verify_imap_credentials(
            &config.imap_host,
            imap_port,
            &config.username,
            &clean_pwd,
        )
        .await
        .map_err(|e| format!("Échec de l'authentification IMAP: {}", e))?;
    }

    let smtp_port = config.smtp_port.parse::<u16>().unwrap_or(465);
    let record = crate::db_core::AccountRecord {
        id: generate_account_id(&config.email),
        name: if config.display_name.trim().is_empty() {
            config.email.clone()
        } else {
            config.display_name.trim().to_owned()
        },
        email: config.email.trim().to_owned(),
        provider: config.provider.clone(),
        imap_host: config.imap_host.clone(),
        imap_port,
        smtp_host: config.smtp_host.clone(),
        smtp_port,
        auth_type: "password".to_string(),
        signature: String::new(),
    };

    let real_id = crate::db_core::save_account_to_db(&record)?;
    crate::db_core::save_account_password(&real_id, &record.email, &clean_pwd)?;
    if clean_pwd.starts_with("xoauth2:") {
        if let Some(rt) = crate::db_core::get_oauth_refresh_token("", &record.email) {
            let _ = crate::db_core::save_oauth_refresh_token(&real_id, &record.email, &rt);
        }
    }

    let info = ConnectedMailboxInfo {
        id: real_id.clone(),
        provider: record.provider,
        email: record.email,
        display_name: record.name,
        added_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs().to_string())
            .unwrap_or_default(),
        signature: None,
    };

    Ok(info)
}

#[tauri::command]
pub async fn get_custom_mailboxes() -> Result<Vec<ConnectedMailboxInfo>, String> {
    let db_accounts = crate::db_core::load_accounts_from_db()
        .map_err(|e| format!("Erreur lors de la lecture des comptes: {}", e))?;

    let mailboxes = db_accounts
        .into_iter()
        .map(|a| ConnectedMailboxInfo {
            id: a.id,
            provider: a.provider,
            email: a.email,
            display_name: if a.name.is_empty() {
                "Boîte personnalisée".into()
            } else {
                a.name
            },
            added_at: "local".into(),
            signature: Some(a.signature),
        })
        .collect();

    Ok(mailboxes)
}

#[tauri::command]
pub async fn remove_custom_mailbox(id: String) -> Result<(), String> {
    crate::db_core::delete_account_from_db(&id)
        .map_err(|e| format!("Erreur lors de la suppression du compte: {}", e))?;

    if let Ok(entry) = keyring::Entry::new(CUSTOM_ACCOUNT_KEYRING_SERVICE, &format!("pwd:{id}")) {
        let _ = entry.delete_credential();
    }

    if let Ok(entry) = keyring::Entry::new(CUSTOM_ACCOUNT_KEYRING_SERVICE, &format!("cfg:{id}")) {
        let _ = entry.delete_credential();
    }

    if let Ok(mut ids) = load_custom_account_ids() {
        ids.retain(|item| item != &id);
        let _ = save_custom_account_ids(&ids);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_email_format() {
        assert!(validate_email("user@example.com").is_ok());
        assert!(validate_email("invalid-email").is_err());
        assert!(validate_email("user@example\n.com").is_err());
        assert!(validate_email("user@").is_err());
        assert!(validate_email("user@.example.com").is_err());
        assert!(validate_email("user@example..com").is_err());
        assert!(validate_email("").is_err());
    }

    #[test]
    fn custom_mailbox_draft_serialization_roundtrip() {
        let draft = CustomMailboxDraft {
            provider: "custom".to_string(),
            email: "alice@exemple.fr".to_string(),
            display_name: "Alice".to_string(),
            imap_host: "imap.exemple.fr".to_string(),
            imap_port: "993".to_string(),
            smtp_host: "smtp.exemple.fr".to_string(),
            smtp_port: "465".to_string(),
            username: "alice".to_string(),
            security: "ssl".to_string(),
        };
        let serialized = serde_json::to_string(&draft).unwrap();
        let deserialized: CustomMailboxDraft = serde_json::from_str(&serialized).unwrap();
        assert_eq!(draft, deserialized);
    }
}

#[tauri::command]
pub async fn update_account_signature(account_id: String, signature: String) -> Result<(), String> {
    let conn = crate::db_core::open_db()?;
    conn.execute(
        "UPDATE accounts SET signature = ?1 WHERE id = ?2",
        rusqlite::params![signature, account_id],
    )
    .map_err(|e| format!("Erreur signature: {e}"))?;
    Ok(())
}
