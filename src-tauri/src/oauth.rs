use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Debug, Deserialize)]
struct GoogleSecretEntry {
    client_id: Option<String>,
    client_secret: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GoogleClientSecretContainer {
    installed: Option<GoogleSecretEntry>,
    web: Option<GoogleSecretEntry>,
    client_id: Option<String>,
    client_secret: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct MicrosoftOAuthConfigFile {
    client_id: String,
}

pub const DEFAULT_GOOGLE_CLIENT_ID: &str =
    "948875876822-d15vt93bg25q388ojtlcess9io010mjt.apps.googleusercontent.com";
// Remplacer DEFAULT_MICROSOFT_CLIENT_ID par l'ID Entra d'AuraMail dès qu'il est fourni.
pub const DEFAULT_MICROSOFT_CLIENT_ID: &str = "9e5f94bc-e8a4-4e73-b8be-63364c29d753";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OAuthClientSource {
    Explicit,
    Environment,
    UserConfig,
    Embedded,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedOAuthClient {
    pub client_id: String,
    pub client_secret: Option<String>,
    pub source: OAuthClientSource,
}

fn non_empty(v: Option<&str>) -> Option<String> {
    v.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn embedded_google_client_secret() -> Option<String> {
    let secret = non_empty(option_env!("AURAMAIL_EMBEDDED_GOOGLE_CLIENT_SECRET"))?;
    let embedded_id = non_empty(option_env!("AURAMAIL_EMBEDDED_GOOGLE_CLIENT_ID"));
    match embedded_id {
        Some(id) if id != DEFAULT_GOOGLE_CLIENT_ID => None,
        _ => Some(secret),
    }
}

pub fn auramail_config_dir() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            return PathBuf::from(home).join(".config/auramail");
        }
    }
    crate::db_core::get_data_dir()
}

fn write_private_config_file(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        crate::db_core::ensure_private_data_dir(parent)
            .map_err(|e| format!("Impossible de créer le dossier de configuration : {}", e))?;
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .map_err(|e| format!("Impossible d'écrire la configuration OAuth : {}", e))?;
    file.write_all(content.as_bytes())
        .map_err(|e| format!("Impossible d'écrire la configuration OAuth : {}", e))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = file.metadata().map_err(|e| e.to_string())?.permissions();
        perms.set_mode(0o600);
        fs::set_permissions(path, perms).map_err(|e| e.to_string())?;
    }
    file.flush().map_err(|e| e.to_string())?;
    Ok(())
}

/// Parses Google OAuth2 credentials from JSON supporting `installed`, `web`, or flat formats.
pub fn parse_google_client_secret_str(raw: &str) -> Result<(String, String), String> {
    let container: GoogleClientSecretContainer = serde_json::from_str(raw)
        .map_err(|e| format!("Erreur de parsing du JSON de secret Google: {}", e))?;

    let (raw_id, raw_secret) = if let Some(installed) = container.installed {
        (installed.client_id, installed.client_secret)
    } else if let Some(web) = container.web {
        (web.client_id, web.client_secret)
    } else {
        (container.client_id, container.client_secret)
    };

    let client_id = raw_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Le champ client_id est manquant ou vide dans le JSON Google.".to_string())?;
    let client_secret = raw_secret
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "Le champ client_secret est manquant ou vide dans le JSON Google.".to_string()
        })?;

    Ok((client_id, client_secret))
}

/// Loads Google OAuth2 credentials from a JSON file
pub fn load_google_client_secret(path: impl AsRef<Path>) -> Result<(String, String), String> {
    let path = path.as_ref();
    let content = fs::read_to_string(path)
        .map_err(|e| format!("Impossible de lire le fichier de secret: {}", e))?;
    parse_google_client_secret_str(&content)
}

pub fn save_google_client_secret_file(
    client_id: &str,
    client_secret: &str,
) -> Result<PathBuf, String> {
    let cid = client_id.trim();
    let csec = client_secret.trim();
    if cid.is_empty() || csec.is_empty() {
        return Err("Client ID et Client Secret Google sont tous deux requis.".to_string());
    }
    let path = auramail_config_dir().join("client_secret.json");
    let json = serde_json::json!({
        "installed": {
            "client_id": cid,
            "client_secret": csec,
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": ["http://localhost"]
        }
    });
    let serialized = serde_json::to_string_pretty(&json).map_err(|e| e.to_string())?;
    write_private_config_file(&path, &serialized)?;
    Ok(path)
}

pub fn save_google_client_secret_raw_json(
    raw_json: &str,
) -> Result<(PathBuf, String, String), String> {
    let (cid, csec) = parse_google_client_secret_str(raw_json)?;
    let path = save_google_client_secret_file(&cid, &csec)?;
    Ok((path, cid, csec))
}

pub fn microsoft_oauth_config_path() -> PathBuf {
    auramail_config_dir().join("microsoft_oauth.json")
}

pub fn find_microsoft_client_id() -> (String, bool) {
    let resolved = resolve_microsoft_client(None);
    let custom = resolved.source != OAuthClientSource::Embedded;
    (resolved.client_id, custom)
}

pub fn resolve_microsoft_client_from(
    explicit_id: Option<&str>,
    env_id: Option<&str>,
    user_config_id: Option<String>,
) -> ResolvedOAuthClient {
    if let Some(id) = non_empty(explicit_id) {
        return ResolvedOAuthClient {
            client_id: id,
            client_secret: None,
            source: OAuthClientSource::Explicit,
        };
    }
    if let Some(id) = non_empty(env_id) {
        return ResolvedOAuthClient {
            client_id: id,
            client_secret: None,
            source: OAuthClientSource::Environment,
        };
    }
    if let Some(id) = non_empty(user_config_id.as_deref()) {
        return ResolvedOAuthClient {
            client_id: id,
            client_secret: None,
            source: OAuthClientSource::UserConfig,
        };
    }
    ResolvedOAuthClient {
        client_id: DEFAULT_MICROSOFT_CLIENT_ID.to_string(),
        client_secret: None,
        source: OAuthClientSource::Embedded,
    }
}

pub fn resolve_microsoft_client(explicit_id: Option<&str>) -> ResolvedOAuthClient {
    let env_id = std::env::var("AURAMAIL_MICROSOFT_CLIENT_ID").ok();
    let path = microsoft_oauth_config_path();
    let user_config_id = if path.is_file() {
        fs::read_to_string(&path)
            .ok()
            .and_then(|content| serde_json::from_str::<MicrosoftOAuthConfigFile>(&content).ok())
            .and_then(|cfg| non_empty(Some(&cfg.client_id)))
    } else {
        None
    };
    resolve_microsoft_client_from(explicit_id, env_id.as_deref(), user_config_id)
}

pub fn save_microsoft_client_id_file(client_id: &str) -> Result<(), String> {
    let trimmed = client_id.trim();
    let path = microsoft_oauth_config_path();
    if trimmed.is_empty() {
        if path.exists() {
            let _ = fs::remove_file(&path);
        }
        return Ok(());
    }
    let cfg = MicrosoftOAuthConfigFile {
        client_id: trimmed.to_string(),
    };
    let serialized = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    write_private_config_file(&path, &serialized)?;
    Ok(())
}

/// Aucun secret OAuth n'est stocké en clair dans le dépôt. L'ID client Google
/// public par défaut est embarqué (`DEFAULT_GOOGLE_CLIENT_ID`), et le `client_secret`
/// optionnel peut être fourni via variable d'environnement runtime, fichier utilisateur
/// (`~/.config/auramail/client_secret.json`), ou injection à la compilation
/// (`AURAMAIL_GOOGLE_CLIENT_SECRET` au build / fichier racine gitignoré).
pub fn google_client_secret_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    let mut push_unique = |p: PathBuf| {
        if !candidates.contains(&p) {
            candidates.push(p);
        }
    };

    if let Ok(explicit) = std::env::var("AURAMAIL_GOOGLE_CLIENT_SECRET") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() && (trimmed.ends_with(".json") || Path::new(trimmed).exists()) {
            push_unique(PathBuf::from(trimmed));
        }
    }

    let config = auramail_config_dir();
    push_unique(config.join("client_secret.json"));
    push_unique(config.join("google_client_secret.json"));

    if let Ok(data_dir) = std::env::var("AURAMAIL_DATA_DIR") {
        if !data_dir.trim().is_empty() {
            push_unique(PathBuf::from(data_dir).join("client_secret.json"));
        }
    }

    let mut search_dirs: Vec<PathBuf> = vec![
        config,
        PathBuf::from("."),
        PathBuf::from(".."),
    ];
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            let home_path = PathBuf::from(home);
            search_dirs.push(home_path.join("MyMail"));
            search_dirs.push(home_path.join("Téléchargements"));
            search_dirs.push(home_path.join("Downloads"));
        }
    }

    for dir in search_dirs {
        if let Ok(entries) = fs::read_dir(&dir) {
            let mut matched: Vec<PathBuf> = entries
                .flatten()
                .filter_map(|entry| {
                    let name = entry.file_name().to_string_lossy().to_lowercase();
                    if name.starts_with("client_secret") && name.ends_with(".json") {
                        Some(entry.path())
                    } else {
                        None
                    }
                })
                .collect();
            matched.sort();
            for p in matched {
                push_unique(p);
            }
        }
    }

    candidates
}

fn find_google_client_secret_file() -> Option<(PathBuf, String, String)> {
    let canonical_path = auramail_config_dir().join("client_secret.json");
    for path in google_client_secret_candidates() {
        if !path.is_file() {
            continue;
        }
        if let Ok((client_id, client_secret)) = load_google_client_secret(&path) {
            if path != canonical_path && !canonical_path.is_file() {
                let _ = save_google_client_secret_file(&client_id, &client_secret);
            }
            return Some((path, client_id, client_secret));
        }
    }
    None
}

/// Returns the first usable Google client credentials file (or env pair), if any,
/// and mirrors discovered file credentials into `~/.config/auramail/client_secret.json`.
pub fn find_google_client_secret() -> Option<(PathBuf, String, String)> {
    if let (Ok(env_id), Ok(env_secret)) = (
        std::env::var("AURAMAIL_GOOGLE_CLIENT_ID"),
        std::env::var("AURAMAIL_GOOGLE_CLIENT_SECRET"),
    ) {
        let id_trimmed = env_id.trim();
        let sec_trimmed = env_secret.trim();
        if !id_trimmed.is_empty() && !sec_trimmed.is_empty() && !Path::new(sec_trimmed).is_file() {
            return Some((
                PathBuf::from("env:AURAMAIL_GOOGLE_CLIENT_ID"),
                id_trimmed.to_string(),
                sec_trimmed.to_string(),
            ));
        }
    }

    find_google_client_secret_file()
}

pub fn resolve_google_client_from(
    explicit_id: Option<&str>,
    explicit_secret: Option<&str>,
    env_id: Option<&str>,
    env_secret: Option<&str>,
    user_config: Option<(String, String)>,
    embedded_secret: Option<&str>,
) -> ResolvedOAuthClient {
    let clean_explicit_id = non_empty(explicit_id);
    let clean_explicit_secret = non_empty(explicit_secret);
    let clean_env_id = non_empty(env_id);
    let clean_env_secret = non_empty(env_secret)
        .filter(|s| !s.ends_with(".json") && !Path::new(s).exists());
    let clean_user_config = user_config.and_then(|(id, sec)| {
        let cid = non_empty(Some(&id))?;
        let csec = non_empty(Some(&sec))?;
        Some((cid, csec))
    });
    let clean_embedded_secret = non_empty(embedded_secret);

    if let Some(id) = clean_explicit_id {
        let secret = clean_explicit_secret
            .or_else(|| {
                clean_user_config
                    .as_ref()
                    .and_then(|(uid, usec)| (uid == &id).then(|| usec.clone()))
            })
            .or_else(|| {
                clean_env_id
                    .as_ref()
                    .filter(|eid| *eid == &id)
                    .and(clean_env_secret)
            })
            .or_else(|| (id == DEFAULT_GOOGLE_CLIENT_ID).then(|| clean_embedded_secret).flatten());
        return ResolvedOAuthClient {
            client_id: id,
            client_secret: secret,
            source: OAuthClientSource::Explicit,
        };
    }

    if let Some(id) = clean_env_id {
        let secret = clean_env_secret
            .or_else(|| {
                clean_user_config
                    .as_ref()
                    .and_then(|(uid, usec)| (uid == &id).then(|| usec.clone()))
            })
            .or_else(|| (id == DEFAULT_GOOGLE_CLIENT_ID).then(|| clean_embedded_secret).flatten());
        return ResolvedOAuthClient {
            client_id: id,
            client_secret: secret,
            source: OAuthClientSource::Environment,
        };
    }

    if let Some((id, secret)) = clean_user_config {
        return ResolvedOAuthClient {
            client_id: id,
            client_secret: Some(secret),
            source: OAuthClientSource::UserConfig,
        };
    }

    let secret = clean_env_secret.or(clean_embedded_secret);
    ResolvedOAuthClient {
        client_id: DEFAULT_GOOGLE_CLIENT_ID.to_string(),
        client_secret: secret,
        source: OAuthClientSource::Embedded,
    }
}

pub fn resolve_google_client(
    explicit_id: Option<&str>,
    explicit_secret: Option<&str>,
) -> ResolvedOAuthClient {
    let env_id = std::env::var("AURAMAIL_GOOGLE_CLIENT_ID").ok();
    let env_secret = std::env::var("AURAMAIL_GOOGLE_CLIENT_SECRET").ok();
    let user_config = find_google_client_secret_file().map(|(_, id, sec)| (id, sec));
    let embedded_secret = embedded_google_client_secret();
    resolve_google_client_from(
        explicit_id,
        explicit_secret,
        env_id.as_deref(),
        env_secret.as_deref(),
        user_config,
        embedded_secret.as_deref(),
    )
}

pub fn generate_state() -> String {
    use base64::Engine as _;
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).expect("system randomness unavailable");
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// RFC 7636 PKCE pair: a random verifier and its S256 challenge.
pub fn generate_pkce_pair() -> (String, String) {
    use base64::Engine as _;
    use sha2::{Digest, Sha256};
    let mut bytes = [0u8; 48];
    getrandom::fill(&mut bytes).expect("system randomness unavailable");
    let verifier = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

/// Generates the standard SASL XOAUTH2 initial client response payload
/// Specification: `user={email}\x01auth=Bearer {access_token}\x01\x01`
pub fn format_xoauth2_payload(user: &str, access_token: &str) -> String {
    format!("user={}\x01auth=Bearer {}\x01\x01", user, access_token)
}

/// SASL XOAUTH2 Authenticator for async-imap
pub struct XOAuth2Authenticator {
    pub user: String,
    pub access_token: String,
}

impl async_imap::Authenticator for XOAuth2Authenticator {
    type Response = String;
    fn process(&mut self, challenge: &[u8]) -> Self::Response {
        if challenge.is_empty() {
            format_xoauth2_payload(&self.user, &self.access_token)
        } else {
            // SASL XOAUTH2 protocol: when the server sends an error challenge (+ <base64>),
            // the client must respond with an empty line to complete the transaction.
            String::new()
        }
    }
}

/// Utility for Google: exchanges code for tokens using credentials from client_secret JSON

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OAuthProvider {
    Google,
    Microsoft,
}

impl OAuthProvider {
    pub fn auth_url(&self) -> &'static str {
        match self {
            OAuthProvider::Google => "https://accounts.google.com/o/oauth2/v2/auth",
            OAuthProvider::Microsoft => {
                "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
            }
        }
    }

    pub fn token_url(&self) -> &'static str {
        match self {
            OAuthProvider::Google => "https://oauth2.googleapis.com/token",
            OAuthProvider::Microsoft => {
                "https://login.microsoftonline.com/common/oauth2/v2.0/token"
            }
        }
    }

    pub fn default_scopes(&self) -> &'static str {
        match self {
            OAuthProvider::Google => "openid https://mail.google.com/ email profile",
            OAuthProvider::Microsoft => "openid profile email offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
        }
    }

    pub fn userinfo_url(&self) -> &'static str {
        match self {
            OAuthProvider::Google => "https://www.googleapis.com/oauth2/v3/userinfo",
            OAuthProvider::Microsoft => "https://graph.microsoft.com/v1.0/me",
        }
    }

    pub fn default_client_id(&self) -> &'static str {
        match self {
            OAuthProvider::Google => DEFAULT_GOOGLE_CLIENT_ID,
            OAuthProvider::Microsoft => DEFAULT_MICROSOFT_CLIENT_ID,
        }
    }
}

/// Utility for Google: exchanges code for tokens using credentials from client_secret JSON
pub fn build_authorization_url(
    provider: OAuthProvider,
    client_id: &str,
    redirect_uri: &str,
    state: &str,
    code_challenge: &str,
) -> Result<String, String> {
    let mut url = url::Url::parse(provider.auth_url()).map_err(|e| e.to_string())?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("client_id", client_id);
        q.append_pair("response_type", "code");
        q.append_pair("redirect_uri", redirect_uri);
        q.append_pair("scope", provider.default_scopes());
        match provider {
            OAuthProvider::Google => {
                q.append_pair("access_type", "offline");
            }
            OAuthProvider::Microsoft => {
                q.append_pair("response_mode", "query");
            }
        }
        q.append_pair("prompt", "select_account");
        q.append_pair("state", state);
        q.append_pair("code_challenge", code_challenge);
        q.append_pair("code_challenge_method", "S256");
    }
    Ok(url.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthTokens {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: Option<i64>,
    pub token_type: Option<String>,
    pub scope: Option<String>,
    #[serde(default)]
    pub id_token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthUserProfile {
    pub email: String,
    pub name: Option<String>,
}

pub const OAUTH_LOGIN_TIMEOUT_SECS: u64 = 300;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OAuthFlowError {
    AccessDenied,
    Cancelled,
    Timeout { secs: u64 },
    StateMismatch,
    Loopback(String),
    Network(String),
    MissingClientSecret,
    InvalidClient(String),
    InvalidGrant,
    Provider {
        code: String,
        description: Option<String>,
    },
    Token {
        status: u16,
        detail: String,
    },
    Profile(String),
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OAuthErrorPayload {
    pub kind: String,
    pub message: String,
    pub hint: Option<String>,
}

impl OAuthFlowError {
    pub fn kind(&self) -> &'static str {
        match self {
            OAuthFlowError::AccessDenied => "access_denied",
            OAuthFlowError::Cancelled => "cancelled",
            OAuthFlowError::Timeout { .. } => "timeout",
            OAuthFlowError::StateMismatch => "state_mismatch",
            OAuthFlowError::Loopback(_) => "loopback",
            OAuthFlowError::Network(_) => "network",
            OAuthFlowError::MissingClientSecret => "missing_client_secret",
            OAuthFlowError::InvalidClient(_) => "invalid_client",
            OAuthFlowError::InvalidGrant => "invalid_grant",
            OAuthFlowError::Provider { .. } => "provider",
            OAuthFlowError::Token { .. } => "token",
            OAuthFlowError::Profile(_) => "profile",
        }
    }

    pub fn to_payload(&self, provider: OAuthProvider) -> OAuthErrorPayload {
        let p = match provider {
            OAuthProvider::Google => "Google",
            OAuthProvider::Microsoft => "Microsoft",
        };
        let (message, hint) = match self {
            OAuthFlowError::AccessDenied => (
                format!("Connexion annulée : l'accès à AuraMail a été refusé sur la page {p}."),
                Some("Relancez la connexion et acceptez les autorisations demandées.".to_string()),
            ),
            OAuthFlowError::Cancelled => ("Connexion annulée.".to_string(), None),
            OAuthFlowError::Timeout { secs } => {
                let mins = (*secs).div_ceil(60).max(1);
                (
                    format!("Délai dépassé : aucune réponse de {p} après {mins} minutes."),
                    Some("Relancez la connexion et terminez-la dans l'onglet du navigateur.".to_string()),
                )
            }
            OAuthFlowError::StateMismatch => (
                "Redirection OAuth rejetée pour des raisons de sécurité (paramètre state invalide)."
                    .to_string(),
                Some(
                    "Fermez les anciens onglets de connexion et recommencez depuis AuraMail."
                        .to_string(),
                ),
            ),
            OAuthFlowError::Loopback(d) => (
                format!("Impossible d'ouvrir le port local de connexion ({d})."),
                Some("Vérifiez qu'aucun pare-feu ne bloque 127.0.0.1 puis réessayez.".to_string()),
            ),
            OAuthFlowError::Network(d) => (
                format!("Impossible de joindre {p} ({d})."),
                Some("Vérifiez votre connexion Internet puis réessayez.".to_string()),
            ),
            OAuthFlowError::MissingClientSecret => (
                format!("{p} exige un Client Secret pour ce client OAuth."),
                Some(
                    "Importez votre fichier client_secret_*.json via « Utiliser mon propre client »."
                        .to_string(),
                ),
            ),
            OAuthFlowError::InvalidClient(d) => (
                format!("Le client OAuth AuraMail a été refusé par {p} ({d})."),
                Some("Vérifiez le Client ID configuré ou réinitialisez-le par défaut.".to_string()),
            ),
            OAuthFlowError::InvalidGrant => (
                "Le code ou le jeton de connexion a expiré ou a été révoqué.".to_string(),
                Some("Relancez la connexion pour réautoriser AuraMail.".to_string()),
            ),
            OAuthFlowError::Provider { code, description } => {
                let detail = description.as_deref().unwrap_or(code.as_str());
                (
                    format!("{p} a refusé la connexion : {detail}."),
                    Some(
                        "Réessayez ; si le problème persiste, vérifiez les autorisations du compte."
                            .to_string(),
                    ),
                )
            }
            OAuthFlowError::Token { status, detail } => (
                format!("Échec de l'échange du jeton avec {p} (HTTP {status}) : {detail}"),
                Some("Réessayez dans quelques instants.".to_string()),
            ),
            OAuthFlowError::Profile(d) => (
                format!("Connecté, mais impossible de lire le profil du compte ({d})."),
                Some("Réessayez la connexion.".to_string()),
            ),
        };
        OAuthErrorPayload {
            kind: self.kind().to_string(),
            message,
            hint,
        }
    }
}

impl std::fmt::Display for OAuthFlowError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OAuthFlowError::AccessDenied => write!(f, "Accès refusé par l'utilisateur (access_denied)"),
            OAuthFlowError::Cancelled => write!(f, "Connexion OAuth annulée"),
            OAuthFlowError::Timeout { secs } => {
                write!(f, "Délai d'attente OAuth dépassé ({secs} s)")
            }
            OAuthFlowError::StateMismatch => {
                write!(f, "Paramètre state OAuth invalide")
            }
            OAuthFlowError::Loopback(d) => write!(f, "Erreur loopback OAuth: {d}"),
            OAuthFlowError::Network(d) => write!(f, "Erreur réseau OAuth: {d}"),
            OAuthFlowError::MissingClientSecret => write!(f, "Client Secret OAuth manquant"),
            OAuthFlowError::InvalidClient(d) => write!(f, "Client OAuth invalide: {d}"),
            OAuthFlowError::InvalidGrant => write!(f, "Jeton ou code OAuth expiré/révoqué (invalid_grant)"),
            OAuthFlowError::Provider { code, description } => {
                if let Some(desc) = description {
                    write!(f, "Erreur fournisseur OAuth ({code}): {desc}")
                } else {
                    write!(f, "Erreur fournisseur OAuth: {code}")
                }
            }
            OAuthFlowError::Token { status, detail } => {
                write!(f, "Erreur jeton OAuth (HTTP {status}): {detail}")
            }
            OAuthFlowError::Profile(d) => write!(f, "Erreur profil OAuth: {d}"),
        }
    }
}

static ACTIVE_OAUTH_FLOW: std::sync::Mutex<Option<(u64, tokio::sync::oneshot::Sender<()>)>> =
    std::sync::Mutex::new(None);
static OAUTH_FLOW_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Démarre une nouvelle connexion : annule toute connexion précédente encore en attente.
pub fn begin_oauth_flow() -> (u64, tokio::sync::oneshot::Receiver<()>) {
    let id = OAUTH_FLOW_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let (tx, rx) = tokio::sync::oneshot::channel();
    let prev = {
        let mut guard = ACTIVE_OAUTH_FLOW.lock().unwrap_or_else(|p| p.into_inner());
        guard.replace((id, tx))
    };
    if let Some((_, old_tx)) = prev {
        let _ = old_tx.send(());
    }
    (id, rx)
}

/// Annule la connexion active (retourne true si une connexion était en cours).
pub fn cancel_active_oauth_flow() -> bool {
    let prev = {
        let mut guard = ACTIVE_OAUTH_FLOW.lock().unwrap_or_else(|p| p.into_inner());
        guard.take()
    };
    if let Some((_, tx)) = prev {
        let _ = tx.send(());
        true
    } else {
        false
    }
}

/// Libère le slot seulement si l'id correspond toujours (évite d'effacer un flux plus récent).
pub fn finish_oauth_flow(id: u64) {
    let mut guard = ACTIVE_OAUTH_FLOW.lock().unwrap_or_else(|p| p.into_inner());
    if let Some((active_id, _)) = guard.as_ref() {
        if *active_id == id {
            *guard = None;
        }
    }
}

pub fn classify_redirect_error(code: &str, description: Option<&str>) -> OAuthFlowError {
    let code_norm = code.trim();
    let desc_clean = description.map(str::trim).filter(|s| !s.is_empty());
    if code_norm.eq_ignore_ascii_case("access_denied")
        || desc_clean.is_some_and(|d| d.contains("AADSTS65004"))
    {
        return OAuthFlowError::AccessDenied;
    }
    if code_norm.eq_ignore_ascii_case("unauthorized_client")
        || code_norm.eq_ignore_ascii_case("invalid_client")
        || desc_clean.is_some_and(|d| d.contains("AADSTS700016"))
    {
        return OAuthFlowError::InvalidClient(desc_clean.unwrap_or(code_norm).to_string());
    }
    OAuthFlowError::Provider {
        code: code_norm.to_string(),
        description: desc_clean.map(str::to_string),
    }
}

pub fn classify_token_error(status: u16, body: &str) -> OAuthFlowError {
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(code) = json.get("error").and_then(serde_json::Value::as_str) {
            let desc = json
                .get("error_description")
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if code == "invalid_grant" {
                return OAuthFlowError::InvalidGrant;
            }
            if code == "invalid_client"
                || code == "unauthorized_client"
                || desc.is_some_and(|d| d.contains("AADSTS700016") || d.contains("AADSTS7000215"))
            {
                return OAuthFlowError::InvalidClient(desc.unwrap_or(code).to_string());
            }
            if code == "invalid_request"
                && desc.is_some_and(|d| d.to_ascii_lowercase().contains("client_secret"))
            {
                return OAuthFlowError::MissingClientSecret;
            }
            if code == "access_denied" {
                return OAuthFlowError::AccessDenied;
            }
            return OAuthFlowError::Provider {
                code: code.to_string(),
                description: desc.map(str::to_string),
            };
        }
    }
    let truncated: String = body.trim().chars().take(200).collect();
    OAuthFlowError::Token {
        status,
        detail: if truncated.is_empty() {
            "réponse vide".to_string()
        } else {
            truncated
        },
    }
}

pub fn classify_reqwest_error(e: &reqwest::Error) -> OAuthFlowError {
    if e.is_timeout() {
        OAuthFlowError::Network("délai réseau dépassé".to_string())
    } else {
        OAuthFlowError::Network(e.to_string())
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct OAuthRedirect {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

/// Parses the query string of the loopback redirect without trusting its contents.
pub fn parse_oauth_redirect(raw_request: &str) -> Result<OAuthRedirect, String> {
    let first_line = raw_request.lines().next().ok_or("Requête HTTP vide")?;
    let path_with_query = first_line
        .split_whitespace()
        .nth(1)
        .ok_or("Ligne de requête HTTP invalide")?;

    let mut redirect = OAuthRedirect::default();
    let Some((_path, query_str)) = path_with_query.split_once('?') else {
        return Ok(redirect);
    };

    for pair in query_str.split('&') {
        let Some((key, value)) = pair.split_once('=') else {
            continue;
        };
        let decoded = urlencoding_decode(value).unwrap_or_else(|_| value.to_string());
        match key {
            "code" => redirect.code = Some(decoded),
            "state" => redirect.state = Some(decoded),
            "error" => redirect.error = Some(decoded),
            "error_description" => redirect.error_description = Some(decoded),
            _ => {}
        }
    }
    Ok(redirect)
}

/// Extracts the authorization code from an incoming HTTP GET request
pub fn extract_code_from_http_request(raw_request: &str) -> Result<String, String> {
    let redirect = parse_oauth_redirect(raw_request)?;
    if let Some(error) = redirect.error {
        return Err(
            classify_redirect_error(&error, redirect.error_description.as_deref()).to_string(),
        );
    }
    redirect
        .code
        .ok_or_else(|| "Code d'autorisation introuvable dans la redirection".to_string())
}

fn urlencoding_decode(s: &str) -> Result<String, String> {
    let mut bytes = Vec::new();
    let mut chars = s.bytes();
    while let Some(b) = chars.next() {
        if b == b'%' {
            let h1 = chars.next().ok_or("Encodage URL incomplet")?;
            let h2 = chars.next().ok_or("Encodage URL incomplet")?;
            let hex_slice = [h1, h2];
            let hex_str = std::str::from_utf8(&hex_slice).map_err(|e| e.to_string())?;
            let byte = u8::from_str_radix(hex_str, 16).map_err(|e| e.to_string())?;
            bytes.push(byte);
        } else if b == b'+' {
            bytes.push(b' ');
        } else {
            bytes.push(b);
        }
    }
    String::from_utf8(bytes).map_err(|e| e.to_string())
}

/// Manages the local loopback TCP listener for receiving the OAuth redirect code
pub struct OAuthLoopbackServer {
    pub listener: TcpListener,
    pub port: u16,
}

impl OAuthLoopbackServer {
    pub async fn bind() -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Impossible d'ouvrir le port loopback OAuth: {}", e))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        Ok(Self { listener, port })
    }

    /// Waits for the authorization redirect and verifies its `state` value before
    /// accepting the code, so another local process cannot inject its own code.
    #[allow(dead_code)]
    pub async fn wait_for_code(
        self,
        timeout_secs: u64,
        expected_state: &str,
    ) -> Result<String, String> {
        let (_tx, rx) = tokio::sync::oneshot::channel();
        self.wait_for_code_cancellable(timeout_secs, expected_state, rx)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn wait_for_code_cancellable(
        self,
        timeout_secs: u64,
        expected_state: &str,
        cancel: tokio::sync::oneshot::Receiver<()>,
    ) -> Result<String, OAuthFlowError> {
        let cancel_fut = async {
            match cancel.await {
                Ok(()) => (),
                Err(_) => std::future::pending::<()>().await,
            }
        };
        let accept_fut = self.accept_loop(timeout_secs, expected_state);
        tokio::pin!(accept_fut);
        tokio::select! {
            res = &mut accept_fut => res,
            _ = cancel_fut => Err(OAuthFlowError::Cancelled),
        }
    }

    async fn accept_loop(
        &self,
        timeout_secs: u64,
        expected_state: &str,
    ) -> Result<String, OAuthFlowError> {
        let deadline = Instant::now() + Duration::from_secs(timeout_secs);
        let success_page = r#"<!DOCTYPE html>
<html lang="fr">
<head>
    <meta charset="utf-8">
    <title>AuraMail · Authentification réussie</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; background: #fafaf9; color: #1c1917; }
        .card { background: white; padding: 32px 40px; border-radius: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.06); text-align: center; max-width: 420px; }
        h1 { font-size: 20px; margin-bottom: 8px; color: #9c5149; }
        p { font-size: 14px; color: #78716c; line-height: 1.5; }
    </style>
</head>
<body>
    <div class="card">
        <h1>Connexion réussie à AuraMail</h1>
        <p>Votre compte a été authentifié avec succès via OAuth 2.0 (SASL XOAUTH2). Vous pouvez fermer cet onglet et revenir à l'application.</p>
    </div>
</body>
</html>"#;

        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(OAuthFlowError::Timeout { secs: timeout_secs });
            }

            let (mut socket, _) = match tokio::time::timeout(remaining, self.listener.accept())
                .await
            {
                Ok(Ok(pair)) => pair,
                Ok(Err(error)) => return Err(OAuthFlowError::Loopback(error.to_string())),
                Err(_) => return Err(OAuthFlowError::Timeout { secs: timeout_secs }),
            };

            let mut buffer = [0u8; 8192];
            let read = match tokio::time::timeout(Duration::from_secs(5), socket.read(&mut buffer))
                .await
            {
                Ok(Ok(read)) => read,
                _ => {
                    write_http_response(&mut socket, "400 Bad Request", "<p>Requête invalide.</p>")
                        .await;
                    continue;
                }
            };
            if read == 0 {
                continue;
            }

            let request_str = String::from_utf8_lossy(&buffer[..read]).to_string();
            let redirect = match parse_oauth_redirect(&request_str) {
                Ok(redirect) => redirect,
                Err(_) => {
                    write_http_response(&mut socket, "400 Bad Request", "<p>Requête invalide.</p>")
                        .await;
                    continue;
                }
            };

            if let Some(error) = redirect.error {
                write_http_response(
                    &mut socket,
                    "400 Bad Request",
                    "<p>Autorisation refusée. Retournez dans AuraMail pour réessayer.</p>",
                )
                .await;
                return Err(classify_redirect_error(
                    &error,
                    redirect.error_description.as_deref(),
                ));
            }

            let Some(code) = redirect.code else {
                // Favicon or unrelated probe: keep waiting for the real redirect.
                write_http_response(&mut socket, "404 Not Found", "<p>Page introuvable.</p>").await;
                continue;
            };

            if redirect.state.as_deref() != Some(expected_state) {
                write_http_response(
                    &mut socket,
                    "400 Bad Request",
                    "<p>État de sécurité OAuth invalide. Recommencez la connexion depuis AuraMail.</p>",
                )
                .await;
                return Err(OAuthFlowError::StateMismatch);
            }

            write_http_response(&mut socket, "200 OK", success_page).await;
            return Ok(code);
        }
    }
}

async fn write_http_response(socket: &mut tokio::net::TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    let _ = socket.write_all(response.as_bytes()).await;
    let _ = socket.flush().await;
    let _ = socket.shutdown().await;
}

/// Runs a short-lived local HTTP loopback server on `127.0.0.1:0` to capture the OAuth redirect
#[allow(dead_code)]
pub async fn listen_for_oauth_code(
    timeout_secs: u64,
    expected_state: &str,
) -> Result<(String, u16), String> {
    let server = OAuthLoopbackServer::bind().await?;
    let port = server.port;
    let code = server.wait_for_code(timeout_secs, expected_state).await?;
    Ok((code, port))
}

fn build_oauth_http_client() -> Result<reqwest::Client, OAuthFlowError> {
    reqwest::Client::builder()
        .local_address(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED))
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| OAuthFlowError::Network(e.to_string()))
}

/// Exchanges an authorization code for access and refresh tokens
pub async fn exchange_oauth_code(
    provider: OAuthProvider,
    code: &str,
    client_id: &str,
    client_secret: Option<&str>,
    redirect_uri: &str,
    code_verifier: &str,
) -> Result<OAuthTokens, OAuthFlowError> {
    let client = build_oauth_http_client()?;
    let mut params = HashMap::new();
    params.insert("grant_type", "authorization_code");
    params.insert("code", code);
    params.insert("client_id", client_id);
    if let Some(sec) = client_secret {
        if !sec.is_empty() {
            params.insert("client_secret", sec);
        }
    }
    params.insert("redirect_uri", redirect_uri);
    params.insert("code_verifier", code_verifier);

    let form_body: String = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(params.iter())
        .finish();

    let res = client
        .post(provider.token_url())
        .header("content-type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await
        .map_err(|e| classify_reqwest_error(&e))?;

    if !res.status().is_success() {
        let status = res.status().as_u16();
        let err_text = res.text().await.unwrap_or_default();
        return Err(classify_token_error(status, &err_text));
    }

    res.json::<OAuthTokens>()
        .await
        .map_err(|e| OAuthFlowError::Token {
            status: 200,
            detail: format!("réponse illisible: {e}"),
        })
}

/// Refreshes an expired access token using the stored refresh token
pub async fn refresh_oauth_token(
    provider: OAuthProvider,
    refresh_token: &str,
    client_id: &str,
    client_secret: Option<&str>,
) -> Result<OAuthTokens, OAuthFlowError> {
    let client = build_oauth_http_client()?;
    let mut params = HashMap::new();
    params.insert("grant_type", "refresh_token");
    params.insert("refresh_token", refresh_token);
    params.insert("client_id", client_id);
    if let Some(sec) = client_secret {
        if !sec.is_empty() {
            params.insert("client_secret", sec);
        }
    }

    let form_body: String = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(params.iter())
        .finish();

    let res = client
        .post(provider.token_url())
        .header("content-type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await
        .map_err(|e| classify_reqwest_error(&e))?;

    if !res.status().is_success() {
        let status = res.status().as_u16();
        let err_text = res.text().await.unwrap_or_default();
        return Err(classify_token_error(status, &err_text));
    }

    res.json::<OAuthTokens>()
        .await
        .map_err(|e| OAuthFlowError::Token {
            status: 200,
            detail: format!("réponse illisible: {e}"),
        })
}

/// Retrieves the user profile (email and name) using the access token
pub async fn fetch_user_profile(
    provider: OAuthProvider,
    access_token: &str,
) -> Result<OAuthUserProfile, String> {
    let client = build_oauth_http_client().map_err(|e| e.to_string())?;
    let res = client
        .get(provider.userinfo_url())
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|e| format!("Erreur requête profil utilisateur: {}", e))?;

    if !res.status().is_success() {
        let err_text = res.text().await.unwrap_or_default();
        return Err(format!(
            "Échec récupération profil utilisateur: {}",
            err_text
        ));
    }

    let v: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Erreur décodage JSON profil: {}", e))?;

    let email = v
        .get("email")
        .or_else(|| v.get("mail"))
        .or_else(|| v.get("userPrincipalName"))
        .and_then(|v| v.as_str())
        .ok_or("Adresse email non trouvée dans le profil OAuth")?
        .to_string();

    let name = v
        .get("name")
        .or_else(|| v.get("displayName"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    Ok(OAuthUserProfile { email, name })
}

/// Decodes the payload segment of an OpenID Connect `id_token` JWT to extract email & name
/// when Graph/UserInfo endpoints cannot be queried with an Outlook-scoped access token.
pub fn extract_profile_from_id_token(id_token: &str) -> Option<OAuthUserProfile> {
    use base64::Engine as _;
    let payload_b64 = id_token.split('.').nth(1)?;
    let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload_b64)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(payload_b64))
        .ok()?;
    let v: serde_json::Value = serde_json::from_slice(&decoded).ok()?;
    let email = v
        .get("email")
        .or_else(|| v.get("preferred_username"))
        .or_else(|| v.get("upn"))
        .or_else(|| v.get("unique_name"))
        .and_then(|val| val.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;
    let name = v
        .get("name")
        .or_else(|| v.get("given_name"))
        .and_then(|val| val.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    Some(OAuthUserProfile { email, name })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_format_xoauth2_payload() {
        let user = "user@example.com";
        let token = "ya29.vErY_sEcReT_tOkEn";
        let payload = format_xoauth2_payload(user, token);
        assert_eq!(
            payload,
            "user=user@example.com\x01auth=Bearer ya29.vErY_sEcReT_tOkEn\x01\x01"
        );
    }

    #[test]
    fn test_extract_code_from_http_request() {
        let req = "GET /?code=4%2F0AX4XfWh8&scope=email HTTP/1.1\r\nHost: 127.0.0.1:8080\r\n\r\n";
        let code = extract_code_from_http_request(req).unwrap();
        assert_eq!(code, "4/0AX4XfWh8");
    }

    #[test]
    fn test_oauth_providers_urls() {
        assert_eq!(
            OAuthProvider::Google.auth_url(),
            "https://accounts.google.com/o/oauth2/v2/auth"
        );
        assert_eq!(
            OAuthProvider::Microsoft.auth_url(),
            "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
        );
    }

    #[test]
    fn test_build_authorization_url() {
        let url = build_authorization_url(
            OAuthProvider::Google,
            "test-client-id",
            "http://127.0.0.1:8080",
            "state-value",
            "challenge-value",
        )
        .unwrap();
        assert!(url.contains("client_id=test-client-id"));
        assert!(url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A8080"));
        assert!(url.contains("response_type=code"));
        assert!(url.contains("state=state-value"));
        assert!(url.contains("code_challenge=challenge-value"));
        assert!(url.contains("code_challenge_method=S256"));
    }

    #[test]
    fn test_parse_oauth_redirect_extracts_state_and_code() {
        let req = "GET /?code=abc123&state=xyz HTTP/1.1\r\nHost: 127.0.0.1:8080\r\n\r\n";
        let redirect = parse_oauth_redirect(req).unwrap();
        assert_eq!(redirect.code.as_deref(), Some("abc123"));
        assert_eq!(redirect.state.as_deref(), Some("xyz"));
        assert!(redirect.error.is_none());
    }

    #[test]
    fn test_parse_oauth_redirect_reports_provider_error() {
        let req = "GET /?error=access_denied&error_description=User%20denied HTTP/1.1\r\n\r\n";
        let redirect = parse_oauth_redirect(req).unwrap();
        assert!(redirect.code.is_none());
        assert_eq!(redirect.error.as_deref(), Some("access_denied"));
        assert_eq!(redirect.error_description.as_deref(), Some("User denied"));
    }

    #[test]
    fn test_parse_oauth_redirect_ignores_favicon_request() {
        let req = "GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1:8080\r\n\r\n";
        let redirect = parse_oauth_redirect(req).unwrap();
        assert!(redirect.code.is_none());
        assert!(redirect.state.is_none());
        assert!(redirect.error.is_none());
    }

    #[test]
    fn test_pkce_challenge_is_s256_of_verifier() {
        use base64::Engine as _;
        use sha2::{Digest, Sha256};
        let (verifier, challenge) = generate_pkce_pair();
        assert!(verifier.len() >= 43);
        let expected = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(Sha256::digest(verifier.as_bytes()));
        assert_eq!(challenge, expected);
    }

    #[test]
    fn test_generate_state_is_unique_and_url_safe() {
        let first = generate_state();
        let second = generate_state();
        assert_ne!(first, second);
        assert!(first
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    }

    #[test]
    fn test_default_google_client_id_is_embedded() {
        let resolved = resolve_google_client_from(None, None, None, None, None, None);
        assert_eq!(
            resolved.client_id,
            "948875876822-d15vt93bg25q388ojtlcess9io010mjt.apps.googleusercontent.com"
        );
        assert_eq!(resolved.client_secret, None);
        assert_eq!(resolved.source, OAuthClientSource::Embedded);
        assert_eq!(
            OAuthProvider::Google.default_client_id(),
            "948875876822-d15vt93bg25q388ojtlcess9io010mjt.apps.googleusercontent.com"
        );
    }

    #[test]
    fn test_google_env_and_explicit_override_default() {
        let env_res = resolve_google_client_from(None, None, Some("env-id"), None, None, None);
        assert_eq!(env_res.client_id, "env-id");
        assert_eq!(env_res.source, OAuthClientSource::Environment);

        let exp_res =
            resolve_google_client_from(Some("x"), Some("s"), Some("env-id"), None, None, None);
        assert_eq!(exp_res.client_id, "x");
        assert_eq!(exp_res.client_secret.as_deref(), Some("s"));
        assert_eq!(exp_res.source, OAuthClientSource::Explicit);

        let blank_res =
            resolve_google_client_from(Some("  "), Some(""), Some(" "), Some(""), None, None);
        assert_eq!(blank_res.client_id, DEFAULT_GOOGLE_CLIENT_ID);
        assert_eq!(blank_res.client_secret, None);
        assert_eq!(blank_res.source, OAuthClientSource::Embedded);
    }

    #[test]
    fn test_google_user_config_beats_embedded() {
        let res = resolve_google_client_from(
            None,
            None,
            None,
            None,
            Some(("user-id".to_string(), "user-sec".to_string())),
            Some("emb-sec"),
        );
        assert_eq!(res.client_id, "user-id");
        assert_eq!(res.client_secret.as_deref(), Some("user-sec"));
        assert_eq!(res.source, OAuthClientSource::UserConfig);
    }

    #[test]
    fn test_embedded_secret_used_for_default_id() {
        let res = resolve_google_client_from(None, None, None, None, None, Some("sec"));
        assert_eq!(res.client_id, DEFAULT_GOOGLE_CLIENT_ID);
        assert_eq!(res.client_secret.as_deref(), Some("sec"));
        assert_eq!(res.source, OAuthClientSource::Embedded);
    }

    #[test]
    fn test_default_microsoft_client_id_is_embedded() {
        let res = resolve_microsoft_client_from(None, None, None);
        assert_eq!(res.client_id, DEFAULT_MICROSOFT_CLIENT_ID);
        assert_eq!(res.client_secret, None);
        assert_eq!(res.source, OAuthClientSource::Embedded);

        let env_res = resolve_microsoft_client_from(None, Some("ms-env-id"), None);
        assert_eq!(env_res.client_id, "ms-env-id");
        assert_eq!(env_res.source, OAuthClientSource::Environment);
    }

    #[test]
    fn test_classify_redirect_error_variants() {
        assert_eq!(
            classify_redirect_error("access_denied", Some("User denied")),
            OAuthFlowError::AccessDenied
        );
        assert_eq!(
            classify_redirect_error("invalid_request", Some("AADSTS65004: user declined")),
            OAuthFlowError::AccessDenied
        );
        assert_eq!(
            classify_redirect_error("unauthorized_client", Some("AADSTS700016: app not found")),
            OAuthFlowError::InvalidClient("AADSTS700016: app not found".to_string())
        );
        assert_eq!(
            classify_redirect_error("server_error", Some("temporarily unavailable")),
            OAuthFlowError::Provider {
                code: "server_error".to_string(),
                description: Some("temporarily unavailable".to_string()),
            }
        );
    }

    #[test]
    fn test_classify_token_error_variants() {
        assert_eq!(
            classify_token_error(
                400,
                r#"{"error":"invalid_grant","error_description":"Bad Request"}"#
            ),
            OAuthFlowError::InvalidGrant
        );
        assert_eq!(
            classify_token_error(
                400,
                r#"{"error":"invalid_request","error_description":"client_secret is missing."}"#
            ),
            OAuthFlowError::MissingClientSecret
        );
        assert_eq!(
            classify_token_error(401, r#"{"error":"invalid_client"}"#),
            OAuthFlowError::InvalidClient("invalid_client".to_string())
        );
        assert_eq!(
            classify_token_error(500, "oops"),
            OAuthFlowError::Token {
                status: 500,
                detail: "oops".to_string(),
            }
        );
    }

    #[test]
    fn test_error_payload_kinds_and_messages() {
        let timeout_payload = OAuthFlowError::Timeout { secs: 300 }.to_payload(OAuthProvider::Google);
        assert_eq!(timeout_payload.kind, "timeout");
        assert!(timeout_payload.message.contains("5 minutes"));
        assert!(timeout_payload.message.contains("Google"));
        assert!(timeout_payload.hint.is_some());

        let denied_payload = OAuthFlowError::AccessDenied.to_payload(OAuthProvider::Microsoft);
        assert_eq!(denied_payload.kind, "access_denied");
        assert!(denied_payload.message.contains("Microsoft"));
        assert!(denied_payload.hint.is_some());

        let cancelled_payload = OAuthFlowError::Cancelled.to_payload(OAuthProvider::Google);
        assert_eq!(cancelled_payload.kind, "cancelled");
        assert!(cancelled_payload.hint.is_none());
    }

    #[tokio::test]
    async fn test_loopback_rejects_mismatched_state() {
        let server = OAuthLoopbackServer::bind().await.unwrap();
        let port = server.port;
        let (_tx, rx) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .unwrap();
            let _ = stream
                .write_all(b"GET /?code=abc&state=WRONG HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .await;
            let _ = stream.flush().await;
            let mut buf = [0u8; 512];
            let _ = tokio::time::timeout(Duration::from_secs(1), stream.read(&mut buf)).await;
        });
        let res = server.wait_for_code_cancellable(5, "GOOD", rx).await;
        assert_eq!(res, Err(OAuthFlowError::StateMismatch));
    }

    #[tokio::test]
    async fn test_loopback_accepts_valid_state_after_favicon() {
        let server = OAuthLoopbackServer::bind().await.unwrap();
        let port = server.port;
        let (_tx, rx) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let mut s1 = tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .unwrap();
            let _ = s1
                .write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .await;
            let _ = s1.flush().await;
            let mut buf = [0u8; 512];
            let _ = tokio::time::timeout(Duration::from_secs(1), s1.read(&mut buf)).await;

            let mut s2 = tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .unwrap();
            let _ = s2
                .write_all(b"GET /?code=abc&state=GOOD HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .await;
            let _ = s2.flush().await;
            let _ = tokio::time::timeout(Duration::from_secs(1), s2.read(&mut buf)).await;
        });
        let res = server.wait_for_code_cancellable(5, "GOOD", rx).await;
        assert_eq!(res, Ok("abc".to_string()));
    }

    #[tokio::test]
    async fn test_loopback_reports_access_denied() {
        let server = OAuthLoopbackServer::bind().await.unwrap();
        let port = server.port;
        let (_tx, rx) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .unwrap();
            let _ = stream
                .write_all(b"GET /?error=access_denied&state=GOOD HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .await;
            let _ = stream.flush().await;
            let mut buf = [0u8; 512];
            let _ = tokio::time::timeout(Duration::from_secs(1), stream.read(&mut buf)).await;
        });
        let res = server.wait_for_code_cancellable(5, "GOOD", rx).await;
        assert_eq!(res, Err(OAuthFlowError::AccessDenied));
    }

    #[tokio::test]
    async fn test_loopback_cancellation() {
        let server = OAuthLoopbackServer::bind().await.unwrap();
        let (tx, rx) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let _ = tx.send(());
        });
        let res = server.wait_for_code_cancellable(10, "GOOD", rx).await;
        assert_eq!(res, Err(OAuthFlowError::Cancelled));
    }

    #[tokio::test]
    async fn test_loopback_timeout() {
        let server = OAuthLoopbackServer::bind().await.unwrap();
        let (_tx, rx) = tokio::sync::oneshot::channel();
        let res = server.wait_for_code_cancellable(1, "GOOD", rx).await;
        assert_eq!(res, Err(OAuthFlowError::Timeout { secs: 1 }));
    }

    #[test]
    fn test_begin_flow_cancels_previous() {
        let (_id1, mut rx1) = begin_oauth_flow();
        let (id2, _rx2) = begin_oauth_flow();
        assert!(rx1.try_recv().is_ok());
        finish_oauth_flow(id2);
        assert!(!cancel_active_oauth_flow());
    }
}
