pub mod oauth2;

use keyring::Entry;

pub struct SecretStore;

impl SecretStore {
    const SERVICE_NAME: &'static str = "com.auramail.desktop";

    fn fallback_path() -> Option<std::path::PathBuf> {
        let home = std::env::var("HOME").ok()?;
        let dir = std::path::PathBuf::from(home).join(".local/share/com.auramail.desktop");
        let _ = std::fs::create_dir_all(&dir);
        Some(dir.join(".secrets_fallback.json"))
    }

    fn read_fallback(key_name: &str) -> Option<String> {
        let path = Self::fallback_path()?;
        let content = std::fs::read_to_string(path).ok()?;
        let map: std::collections::HashMap<String, String> = serde_json::from_str(&content).ok()?;
        map.get(key_name).cloned()
    }

    fn write_fallback(key_name: &str, secret: &str) {
        if let Some(path) = Self::fallback_path() {
            let mut map: std::collections::HashMap<String, String> = std::fs::read_to_string(&path)
                .ok()
                .and_then(|c| serde_json::from_str(&c).ok())
                .unwrap_or_default();
            map.insert(key_name.to_string(), secret.to_string());
            if let Ok(json) = serde_json::to_string(&map) {
                let _ = std::fs::write(&path, json);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
                }
            }
        }
    }

    fn remove_fallback(key_name: &str) {
        if let Some(path) = Self::fallback_path() {
            if let Ok(content) = std::fs::read_to_string(&path) {
                if let Ok(mut map) =
                    serde_json::from_str::<std::collections::HashMap<String, String>>(&content)
                {
                    map.remove(key_name);
                    if let Ok(json) = serde_json::to_string(&map) {
                        let _ = std::fs::write(&path, json);
                    }
                }
            }
        }
    }

    /// Stocke les secrets dans le trousseau OS ; ne recourt au fichier local 0600 qu'en cas d'échec.
    pub fn store_secret(key_name: &str, secret: &str) -> Result<(), String> {
        if let Ok(entry) = Entry::new(Self::SERVICE_NAME, key_name) {
            if entry.set_password(secret).is_ok() {
                Self::remove_fallback(key_name);
                return Ok(());
            }
        }
        Self::write_fallback(key_name, secret);
        if Self::read_fallback(key_name).is_some() {
            Ok(())
        } else {
            Err("Impossible d'enregistrer le secret dans le trousseau OS ou le repli local.".into())
        }
    }

    /// Récupère un secret depuis le trousseau de l'OS ou le fichier de secours
    pub fn get_secret(key_name: &str) -> Result<String, String> {
        // 1. Tenter le trousseau officiel OS
        if let Ok(entry) = Entry::new(Self::SERVICE_NAME, key_name) {
            if let Ok(pass) = entry.get_password() {
                if !pass.is_empty() {
                    return Ok(pass);
                }
            }
        }

        // 2. Tenter le secours local
        if let Some(pass) = Self::read_fallback(key_name) {
            if !pass.is_empty() {
                return Ok(pass);
            }
        }

        Err(format!(
            "Secret '{}' introuvable dans le trousseau ou le cache local",
            key_name
        ))
    }

    /// Supprime un secret du trousseau
    pub fn delete_secret(key_name: &str) -> Result<(), String> {
        Self::remove_fallback(key_name);
        if let Ok(entry) = Entry::new(Self::SERVICE_NAME, key_name) {
            let _ = entry.delete_password();
        }
        Ok(())
    }
}
