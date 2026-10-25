#![allow(dead_code, unused_imports, unused_variables)]
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use getrandom::fill as random_fill;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

const GOOGLE_CLIENT_ID: &str = env!("AURAMAIL_GOOGLE_CLIENT_ID");
const GOOGLE_CLIENT_SECRET: &str = env!("AURAMAIL_GOOGLE_CLIENT_SECRET");
const GOOGLE_REDIRECT_HOST: &str = env!("AURAMAIL_GOOGLE_REDIRECT_HOST");
const GOOGLE_AUTHORIZE_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL: &str = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_SCOPES: &str = "openid email https://mail.google.com/";
const GOOGLE_GMAIL_SCOPE: &str = "https://mail.google.com/";

mod custom_accounts;
pub mod db_core;
pub mod db_queries;
mod gmail;
pub mod net_mail;
pub use custom_accounts::*;
const TOKEN_KEYRING_SERVICE: &str = "fr.auramail.desktop.google";

#[derive(Clone)]
struct PendingGoogleAuth {
    state: String,
    verifier: String,
    redirect_uri: String,
}

#[derive(Default)]
struct GoogleAuthState(Mutex<Option<PendingGoogleAuth>>);

#[derive(Deserialize)]
struct GoogleTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    scope: Option<String>,
    #[serde(default)]
    granted_scopes: Vec<String>,
}

#[derive(Deserialize)]
struct GoogleOAuthError {
    error: String,
    error_description: Option<String>,
}

#[derive(Deserialize)]
struct GoogleUserInfo {
    sub: String,
    email: String,
    email_verified: bool,
    name: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GoogleMailbox {
    id: String,
    provider: &'static str,
    email: String,
    display_name: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GoogleAuthCompletion {
    ok: bool,
    mailbox: Option<GoogleMailbox>,
    error: Option<String>,
}

#[derive(Serialize)]
struct GoogleConnectionStatus {
    accounts: Vec<GoogleAccountStatus>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GoogleAccountStatus {
    id: String,
    provider: &'static str,
    email: String,
    display_name: String,
}

#[derive(Deserialize)]
struct GoogleRefreshResponse {
    access_token: String,
    #[serde(default)]
    scope: Option<String>,
}

fn has_gmail_scope<'a>(mut scopes: impl Iterator<Item = &'a str>) -> bool {
    scopes.any(|scope| {
        scope == "https://mail.google.com/"
            || scope == "https://www.googleapis.com/auth/gmail.modify"
    })
}

fn refresh_token_for_reauthorization(
    new_refresh_token: Option<String>,
    existing_refresh_token: Option<String>,
) -> Option<String> {
    new_refresh_token.or(existing_refresh_token)
}

fn random_url_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    random_fill(&mut bytes)
        .map_err(|_| "Le générateur aléatoire sécurisé est indisponible.".to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub(crate) async fn gmail_api_access_token(account_id: &str) -> Result<String, String> {
    let accounts = load_google_account_ids()?;
    if !accounts.iter().any(|id| id == account_id) {
        return Err("Ce compte Google n’est pas connecté à AuraMail.".into());
    }
    let refresh_token = keyring::Entry::new(TOKEN_KEYRING_SERVICE, account_id)
        .and_then(|entry| entry.get_password())
        .map_err(|_| {
            "Jeton Google absent du coffre-fort système. Reconnectez ce compte.".to_string()
        })?;
    let response = reqwest::Client::new()
        .post(GOOGLE_TOKEN_URL)
        .form(&[
            ("client_id", GOOGLE_CLIENT_ID),
            ("client_secret", GOOGLE_CLIENT_SECRET),
            ("refresh_token", refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(|_| {
            "Impossible de renouveler la session Google. Vérifiez votre connexion internet."
                .to_string()
        })?;
    if !response.status().is_success() {
        return Err(
            "Google a refusé le renouvellement de la session. Reconnectez ce compte dans AuraMail."
                .into(),
        );
    }
    let tokens: GoogleRefreshResponse = response
        .json()
        .await
        .map_err(|_| "Réponse de renouvellement Google illisible.".to_string())?;
    if tokens
        .scope
        .as_deref()
        .is_some_and(|scopes| !has_gmail_scope(scopes.split_whitespace()))
    {
        return Err("Le jeton Google ne contient aucune autorisation Gmail utilisable.".into());
    }
    Ok(tokens.access_token)
}

#[tauri::command]
async fn get_google_accounts() -> Result<GoogleConnectionStatus, String> {
    let mut accounts = Vec::new();

    // 1. Auto-détection immédiate depuis auramail.db (Local-First, 0 latence, 0 erreur 403)
    if let Ok(db_accounts) = crate::db_core::load_accounts_from_db() {
        for a in db_accounts {
            if a.provider == "google"
                || a.email.ends_with("@gmail.com")
                || a.email.ends_with("@googlemail.com")
            {
                accounts.push(GoogleAccountStatus {
                    id: a.id,
                    provider: "google",
                    email: a.email,
                    display_name: if a.name.is_empty() {
                        "Compte Google".into()
                    } else {
                        a.name
                    },
                });
            }
        }
    }

    // 2. Détection complémentaire depuis le trousseau Google
    if let Ok(ids) = load_google_account_ids() {
        for id in ids {
            if accounts.iter().any(|acc| acc.id == id) {
                continue;
            }
            let refresh_token = match keyring::Entry::new(TOKEN_KEYRING_SERVICE, &id)
                .and_then(|entry| entry.get_password())
            {
                Ok(token) => token,
                Err(_) => continue,
            };
            let response = reqwest::Client::new()
                .post(GOOGLE_TOKEN_URL)
                .form(&[
                    ("client_id", GOOGLE_CLIENT_ID),
                    ("client_secret", GOOGLE_CLIENT_SECRET),
                    ("refresh_token", refresh_token.as_str()),
                    ("grant_type", "refresh_token"),
                ])
                .send()
                .await
                .map_err(|_| {
                    "Impossible de renouveler la session Google. Vérifiez votre connexion internet."
                        .to_string()
                })?;
            if !response.status().is_success() {
                continue;
            }
            let tokens: GoogleRefreshResponse = response
                .json()
                .await
                .map_err(|_| "Réponse de renouvellement Google illisible.".to_string())?;
            if tokens
                .scope
                .as_deref()
                .is_some_and(|scopes| !has_gmail_scope(scopes.split_whitespace()))
            {
                continue;
            }
            let user_response = reqwest::Client::new()
                .get(GOOGLE_USERINFO_URL)
                .bearer_auth(tokens.access_token)
                .send()
                .await
                .map_err(|_| "Impossible de récupérer le compte Google.".to_string())?;
            if !user_response.status().is_success() {
                continue;
            }
            let user: GoogleUserInfo = user_response
                .json()
                .await
                .map_err(|_| "Réponse de compte Google illisible.".to_string())?;
            accounts.push(GoogleAccountStatus {
                id: user.sub,
                provider: "google",
                email: user.email,
                display_name: user.name.unwrap_or_else(|| "Compte Google".into()),
            });
        }
    }
    Ok(GoogleConnectionStatus { accounts })
}

#[tauri::command]
async fn remove_google_account(id: String) -> Result<(), String> {
    keyring::Entry::new(TOKEN_KEYRING_SERVICE, &id)
        .and_then(|entry| entry.delete_credential())
        .map_err(|_| "Impossible de retirer les identifiants Google du coffre-fort.".to_string())?;
    let mut ids = load_google_account_ids()?;
    ids.retain(|account| account != &id);
    save_google_account_ids(&ids)
}

fn load_google_account_ids() -> Result<Vec<String>, String> {
    match keyring::Entry::new(TOKEN_KEYRING_SERVICE, "account-index") {
        Ok(entry) => match entry.get_password() {
            Ok(value) => serde_json::from_str(&value)
                .map_err(|_| "Index des comptes Google illisible dans le coffre-fort.".to_string()),
            Err(keyring::Error::NoEntry) => Ok(Vec::new()),
            Err(_) => Err("Impossible de lire l’index Google dans le coffre-fort système.".into()),
        },
        Err(_) => Err("Le coffre-fort sécurisé du système est indisponible.".into()),
    }
}

fn save_google_account_ids(ids: &[String]) -> Result<(), String> {
    let entry = keyring::Entry::new(TOKEN_KEYRING_SERVICE, "account-index")
        .map_err(|_| "Impossible d’ouvrir le coffre-fort sécurisé du système.".to_string())?;
    if ids.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("Impossible de mettre à jour l’index Google du coffre-fort.".into()),
        }
    } else {
        let serialized = serde_json::to_string(ids)
            .map_err(|_| "Impossible de préparer l’index Google.".to_string())?;
        entry
            .set_password(&serialized)
            .map_err(|_| "Impossible de sauvegarder l’index Google dans le coffre-fort.".into())
    }
}

#[tauri::command]
async fn connect_google(
    app: tauri::AppHandle,
    auth: State<'_, GoogleAuthState>,
) -> Result<(), String> {
    keyring::Entry::store_status()
        .as_ref()
        .map_err(|_| "Le coffre-fort sécurisé du système est indisponible.".to_string())?;
    if GOOGLE_CLIENT_ID.is_empty() {
        return Err("Ajoutez un client OAuth Google Desktop à la racine du projet pour activer la connexion.".into());
    }
    if auth
        .0
        .lock()
        .map_err(|_| "État OAuth local indisponible.".to_string())?
        .is_some()
    {
        return Err("Une connexion Google est déjà en cours.".into());
    }
    let (sender, receiver) =
        std::sync::mpsc::channel::<Result<(String, PendingGoogleAuth), String>>();
    let pending = Arc::new(Mutex::new(None::<PendingGoogleAuth>));
    let callback_pending = Arc::clone(&pending);
    let port = tauri_plugin_oauth::start(move |callback_url| {
        let expected = callback_pending.lock().ok().and_then(|value| value.clone());
        if let Some(expected) = expected {
            if let Ok(code) = validate_google_callback(&callback_url, &expected) {
                let _ = sender.send(Ok((code, expected)));
            }
        }
    })
    .map_err(|_| "Impossible d’ouvrir le callback OAuth local sur 127.0.0.1.".to_string())?;
    let redirect_uri = format!("http://{GOOGLE_REDIRECT_HOST}:{port}");
    let state = random_url_token()?;
    let verifier = random_url_token()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut authorize = Url::parse(GOOGLE_AUTHORIZE_URL)
        .map_err(|_| "URL d’autorisation Google invalide.".to_string())?;
    authorize
        .query_pairs_mut()
        .append_pair("client_id", GOOGLE_CLIENT_ID)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", GOOGLE_SCOPES)
        .append_pair("state", &state)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("include_granted_scopes", "true");
    let transaction = PendingGoogleAuth {
        state,
        verifier,
        redirect_uri,
    };
    *pending
        .lock()
        .map_err(|_| "État OAuth local indisponible.".to_string())? = Some(transaction.clone());
    *auth
        .0
        .lock()
        .map_err(|_| "État OAuth local indisponible.".to_string())? = Some(transaction);
    if app
        .opener()
        .open_url(authorize.as_str(), None::<&str>)
        .is_err()
    {
        *auth
            .0
            .lock()
            .map_err(|_| "État OAuth local indisponible.".to_string())? = None;
        let _ = tauri_plugin_oauth::cancel(port);
        return Err("Impossible d’ouvrir le navigateur système pour Google.".into());
    }
    let app_for_callback = app.clone();
    std::thread::spawn(move || {
        let callback_result = receiver.recv_timeout(std::time::Duration::from_secs(180));
        let _ = tauri_plugin_oauth::cancel(port);
        if let Some(state) = app_for_callback.try_state::<GoogleAuthState>() {
            if let Ok(mut pending) = state.0.lock() {
                *pending = None;
            }
        }
        tauri::async_runtime::spawn(async move {
            let (code, transaction) = match callback_result {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => {
                    let _ = app_for_callback.emit(
                        "google-oauth-complete",
                        GoogleAuthCompletion {
                            ok: false,
                            mailbox: None,
                            error: Some(error),
                        },
                    );
                    return;
                }
                Err(_) => {
                    let _ = app_for_callback.emit(
                        "google-oauth-complete",
                        GoogleAuthCompletion {
                            ok: false,
                            mailbox: None,
                            error: Some("L’autorisation Google a expiré. Réessayez.".into()),
                        },
                    );
                    return;
                }
            };
            let result = finish_google_authorization(&code, &transaction).await;
            match result {
                Ok(mailbox) => {
                    let _ = app_for_callback.emit(
                        "google-oauth-complete",
                        GoogleAuthCompletion {
                            ok: true,
                            mailbox: Some(mailbox),
                            error: None,
                        },
                    );
                }
                Err(error) => {
                    let _ = app_for_callback.emit(
                        "google-oauth-complete",
                        GoogleAuthCompletion {
                            ok: false,
                            mailbox: None,
                            error: Some(error),
                        },
                    );
                }
            }
        });
    });
    Ok(())
}

fn validate_google_callback(
    callback: &str,
    expected: &PendingGoogleAuth,
) -> Result<String, String> {
    let callback = Url::parse(callback).map_err(|_| "URL de retour OAuth invalide.".to_string())?;
    if callback.scheme() != "http"
        || callback.host_str() != Some(GOOGLE_REDIRECT_HOST)
        || !callback.username().is_empty()
        || callback.password().is_some()
        || callback.port_or_known_default()
            != Url::parse(&expected.redirect_uri)
                .ok()
                .and_then(|url| url.port())
        || callback.path() != "/"
    {
        return Err("Le retour Google ne correspond pas au callback local attendu.".into());
    }
    let params: Vec<(String, String)> = callback.query_pairs().into_owned().collect();
    let states: Vec<&str> = params
        .iter()
        .filter(|(key, _)| key == "state")
        .map(|(_, value)| value.as_str())
        .collect();
    if states.as_slice() != [expected.state.as_str()] {
        return Err("La vérification de sécurité OAuth a échoué (state invalide).".into());
    }
    let errors: Vec<&str> = params
        .iter()
        .filter(|(key, _)| key == "error")
        .map(|(_, value)| value.as_str())
        .collect();
    if let Some(error) = errors.first() {
        if errors.len() != 1 {
            return Err("Réponse de retour OAuth ambiguë.".into());
        }
        return Err(if *error == "access_denied" {
            "La connexion Google a été annulée.".into()
        } else {
            "Google a refusé l’autorisation.".into()
        });
    }
    let codes: Vec<&str> = params
        .iter()
        .filter(|(key, _)| key == "code")
        .map(|(_, value)| value.as_str())
        .collect();
    if codes.len() != 1 || codes[0].is_empty() {
        return Err("Google n’a pas renvoyé un code d’autorisation valide.".into());
    }
    Ok(codes[0].to_string())
}

fn sanitize_google_error_description(description: &str) -> String {
    let mut safe = description
        .chars()
        .filter(|character| !character.is_control())
        .take(180)
        .collect::<String>();
    for marker in [
        "access_token=",
        "refresh_token=",
        "client_secret=",
        "code_verifier=",
        "client_id=",
        "token=",
        "code=",
    ] {
        let lower = safe.to_ascii_lowercase();
        if let Some(start) = lower.find(marker) {
            let value_start = start + marker.len();
            let value_end = safe[value_start..]
                .find(|character: char| {
                    character.is_whitespace() || matches!(character, '&' | ',' | ';' | '"' | '\'')
                })
                .map(|length| value_start + length)
                .unwrap_or(safe.len());
            if value_start < value_end {
                safe.replace_range(value_start..value_end, "[masqué]");
            }
        }
    }
    safe
}

fn google_token_exchange_error(status: u16, body: &str) -> String {
    let Ok(error) = serde_json::from_str::<GoogleOAuthError>(body) else {
        return format!("Google a refusé l’échange OAuth (HTTP {status}) avec une réponse illisible. Vérifiez le type du client OAuth Desktop et réessayez.");
    };
    let code = error
        .error
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || *character == '_')
        .take(64)
        .collect::<String>();
    let description =
        sanitize_google_error_description(error.error_description.as_deref().unwrap_or_default());
    let details = if description.is_empty() {
        String::new()
    } else {
        format!(" Détail Google : {description}")
    };
    match code.as_str() {
        "invalid_grant" => format!("Google a refusé le code d’autorisation (invalid_grant, HTTP {status}). Le code a peut-être expiré/déjà servi, ou le callback ou PKCE ne correspond pas.{details}"),
        "invalid_client" => format!("Google ne reconnaît pas ce client OAuth (invalid_client, HTTP {status}). Vérifiez que le JSON utilisé est celui du client Desktop du même projet Google Cloud que l’écran de consentement.{details}"),
        "redirect_uri_mismatch" => format!("Google signale un callback OAuth différent de celui autorisé (redirect_uri_mismatch, HTTP {status}).{details}"),
        "deleted_client" => format!("Le client OAuth utilisé a été supprimé (deleted_client, HTTP {status}).{details}"),
        "invalid_request" => format!("Google a rejeté les paramètres de la requête OAuth (invalid_request, HTTP {status}). Vérifiez le client Desktop, le callback et PKCE.{details}"),
        "" => format!("Google a refusé l’échange OAuth (HTTP {status}) sans code d’erreur exploitable.{details}"),
        _ => format!("Google a refusé l’échange OAuth ({code}, HTTP {status}).{details}"),
    }
}

async fn finish_google_authorization(
    code: &str,
    transaction: &PendingGoogleAuth,
) -> Result<GoogleMailbox, String> {
    let response = reqwest::Client::new()
        .post(GOOGLE_TOKEN_URL)
        .form(&[
            ("client_id", GOOGLE_CLIENT_ID),
            ("client_secret", GOOGLE_CLIENT_SECRET),
            ("code", code),
            ("code_verifier", transaction.verifier.as_str()),
            ("grant_type", "authorization_code"),
            ("redirect_uri", transaction.redirect_uri.as_str()),
        ])
        .send()
        .await
        .map_err(|_| "Impossible de contacter Google pour terminer la connexion.".to_string())?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(google_token_exchange_error(status.as_u16(), &body));
    }
    let tokens: GoogleTokenResponse = response
        .json()
        .await
        .map_err(|_| "Réponse OAuth Google illisible.".to_string())?;
    if !has_gmail_scope(
        tokens
            .scope
            .as_deref()
            .unwrap_or_default()
            .split_whitespace()
            .chain(tokens.granted_scopes.iter().map(String::as_str)),
    ) {
        return Err("L’autorisation Gmail (gmail.modify) n’a pas été accordée. Réessayez en acceptant l’accès aux messages et à leur classement.".into());
    }
    let user_response = reqwest::Client::new()
        .get(GOOGLE_USERINFO_URL)
        .bearer_auth(&tokens.access_token)
        .send()
        .await
        .map_err(|_| "Impossible de vérifier l’adresse du compte Google.".to_string())?;
    if !user_response.status().is_success() {
        return Err("Google n’a pas permis de vérifier le compte autorisé.".into());
    }
    let user: GoogleUserInfo = user_response
        .json()
        .await
        .map_err(|_| "Réponse de compte Google illisible.".to_string())?;
    if !user.email_verified {
        return Err("Google n’a pas confirmé l’adresse de ce compte.".into());
    }
    let existing_refresh_token = if tokens.refresh_token.is_none() {
        Some(
            keyring::Entry::new(TOKEN_KEYRING_SERVICE, &user.sub)
                .and_then(|entry| entry.get_password())
                .map_err(|_| "Google n’a pas renvoyé de jeton de renouvellement et aucun jeton précédent n’existe. Retirez AuraMail des applications connectées à votre compte Google, puis réessayez.".to_string())?,
        )
    } else {
        None
    };
    let stored_refresh_token =
        refresh_token_for_reauthorization(tokens.refresh_token, existing_refresh_token)
            .ok_or_else(|| "Google n’a pas fourni de jeton de renouvellement.".to_string())?;
    keyring::Entry::new(TOKEN_KEYRING_SERVICE, &user.sub)
        .and_then(|entry| entry.set_password(&stored_refresh_token))
        .map_err(|_| {
            "Le coffre-fort sécurisé du système est indisponible. Le jeton n’a pas été stocké."
                .to_string()
        })?;
    let mut account_ids = load_google_account_ids()?;
    if !account_ids.iter().any(|id| id == &user.sub) {
        account_ids.push(user.sub.clone());
    }
    save_google_account_ids(&account_ids)?;
    Ok(GoogleMailbox {
        id: user.sub,
        provider: "google",
        email: user.email,
        display_name: user.name.unwrap_or_else(|| "Compte Google".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::{
        has_gmail_scope, refresh_token_for_reauthorization, validate_google_callback,
        PendingGoogleAuth, GOOGLE_GMAIL_SCOPE, GOOGLE_REDIRECT_HOST, GOOGLE_SCOPES,
    };

    fn transaction() -> PendingGoogleAuth {
        PendingGoogleAuth {
            state: "expected-state".into(),
            verifier: "test-verifier".into(),
            redirect_uri: format!("http://{GOOGLE_REDIRECT_HOST}:43127"),
        }
    }

    #[test]
    fn accepts_matching_loopback_callback() {
        let callback =
            format!("http://{GOOGLE_REDIRECT_HOST}:43127/?code=auth-code&state=expected-state");
        let code = validate_google_callback(&callback, &transaction()).unwrap();
        assert_eq!(code, "auth-code");
    }

    #[test]
    fn rejects_wrong_state_host_and_port() {
        let expected = transaction();
        let wrong_state_callback =
            format!("http://{GOOGLE_REDIRECT_HOST}:43127/?code=auth-code&state=attacker");
        assert!(validate_google_callback(&wrong_state_callback, &expected).is_err());
        let wrong_host = if GOOGLE_REDIRECT_HOST == "localhost" {
            "127.0.0.1"
        } else {
            "localhost"
        };
        let wrong_host_callback =
            format!("http://{wrong_host}:43127/?code=auth-code&state=expected-state");
        let wrong_port_callback =
            format!("http://{GOOGLE_REDIRECT_HOST}:43128/?code=auth-code&state=expected-state");
        assert!(validate_google_callback(&wrong_host_callback, &expected).is_err());
        assert!(validate_google_callback(&wrong_port_callback, &expected).is_err());
    }

    #[test]
    fn rejects_duplicate_security_parameters_and_missing_code() {
        let expected = transaction();
        let prefix = format!("http://{GOOGLE_REDIRECT_HOST}:43127/");
        assert!(validate_google_callback(
            &format!("{prefix}?code=one&code=two&state=expected-state"),
            &expected
        )
        .is_err());
        assert!(validate_google_callback(
            &format!("{prefix}?state=expected-state&state=expected-state"),
            &expected
        )
        .is_err());
        assert!(validate_google_callback(
            &format!("{prefix}?error=access_denied&state=expected-state"),
            &expected
        )
        .is_err());
    }

    #[test]
    fn refresh_scope_validation_accepts_gmail_modify_and_full_mail_but_not_send_only() {
        assert!(has_gmail_scope(
            "openid email https://www.googleapis.com/auth/gmail.modify".split_whitespace()
        ));
        assert!(has_gmail_scope(
            "https://mail.google.com/".split_whitespace()
        ));
        assert!(!has_gmail_scope(
            "openid email https://www.googleapis.com/auth/gmail.send".split_whitespace()
        ));
        assert_eq!(
            refresh_token_for_reauthorization(Some("new".into()), Some("old".into())).as_deref(),
            Some("new")
        );
        assert_eq!(
            refresh_token_for_reauthorization(None, Some("old".into())).as_deref(),
            Some("old")
        );
    }

    #[test]
    fn google_scope_authorizes_imap_smtp_xoauth2() {
        assert_eq!(GOOGLE_GMAIL_SCOPE, "https://mail.google.com/");
        assert!(GOOGLE_SCOPES
            .split_whitespace()
            .any(|scope| scope == GOOGLE_GMAIL_SCOPE));
    }

    #[test]
    fn token_exchange_errors_are_actionable_and_do_not_echo_secrets() {
        use super::google_token_exchange_error;

        let invalid_grant = google_token_exchange_error(
            400,
            r#"{"error":"invalid_grant","error_description":"Code expired"}"#,
        );
        assert!(invalid_grant.contains("invalid_grant"));
        assert!(invalid_grant.contains("Code expired"));

        let invalid_client = google_token_exchange_error(
            401,
            r#"{"error":"invalid_client","error_description":"The OAuth client was not found"}"#,
        );
        assert!(invalid_client.contains("invalid_client"));
        assert!(invalid_client.contains("The OAuth client was not found"));

        let token_leak = google_token_exchange_error(
            400,
            r#"{"error":"invalid_grant","error_description":"token=very-secret-value"}"#,
        );
        assert!(!token_leak.contains("very-secret-value"));
        assert!(!token_leak.contains("token=very-secret-value"));
        let client_secret_leak = google_token_exchange_error(
            401,
            r#"{"error":"invalid_client","error_description":"client_secret=top-secret"}"#,
        );
        assert!(!client_secret_leak.contains("top-secret"));

        let malformed = google_token_exchange_error(502, "not-json");
        assert!(malformed.contains("HTTP 502"));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(GoogleAuthState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_oauth::init())
        .invoke_handler(tauri::generate_handler![
            connect_google,
            get_google_accounts,
            remove_google_account,
            save_custom_mailbox,
            get_custom_mailboxes,
            remove_custom_mailbox,
            gmail::gmail_list_threads,
            gmail::gmail_list_labels,
            gmail::gmail_create_label,
            gmail::gmail_update_thread,
            gmail::gmail_send_message,
            gmail::gmail_save_draft,
            gmail::gmail_list_drafts,
            gmail::gmail_delete_draft,
            gmail::gmail_download_attachment
        ])
        .run(tauri::generate_context!())
        .expect("AuraMail desktop runtime failed");
}
