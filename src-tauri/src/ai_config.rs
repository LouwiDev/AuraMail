#![allow(dead_code, unused_imports, unused_variables)]
use crate::db_core::open_db;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

fn default_triage_model() -> String {
    "auradecision-v3".to_string()
}

fn default_hardware_profile() -> String {
    "auto".to_string()
}

fn is_generic_local_model(model: &str) -> bool {
    let lower = model.trim().to_lowercase();
    ["qwen", "llama", "mistral", "gemma", "phi", "deepseek"]
        .iter()
        .any(|prefix| lower.starts_with(prefix))
}

/// Ensures the triage model always resolves to `auradecision-v3` (or another explicit
/// `auradecision-*` model other than `auradecision-v1` / `auradecision-v2`), preventing
/// fallback to `qwen*`, `llama*`, `mistral*`, `gemma*`, `phi*`, or `deepseek*`.
pub fn sanitize_triage_model(model: &str) -> String {
    let trimmed = model.trim();
    let lower = trimmed.to_lowercase();
    if trimmed.is_empty()
        || lower == "auradecision-v1"
        || lower.starts_with("auradecision-v1:")
        || lower == "auradecision-v2"
        || lower.starts_with("auradecision-v2:")
        || !lower.starts_with("auradecision")
    {
        default_triage_model()
    } else {
        trimmed.to_string()
    }
}

/// Migrates legacy `ai_settings.triage_model` entries (`auradecision-v1*`, `auradecision-v2*`,
/// empty, or non-AuraDecision fallback models) to `auradecision-v3` on an open connection.
pub fn migrate_triage_model_to_v3_on_conn(conn: &rusqlite::Connection) -> Result<usize, String> {
    conn.execute(
        "UPDATE ai_settings
         SET triage_model = 'auradecision-v3'
         WHERE triage_model IS NULL
            OR trim(triage_model) = ''
            OR lower(trim(triage_model)) LIKE 'auradecision-v2%'
            OR lower(trim(triage_model)) LIKE 'auradecision-v1%'
            OR lower(trim(triage_model)) NOT LIKE 'auradecision%'",
        [],
    )
    .map_err(|e| e.to_string())
}

/// Migrates legacy `ai_settings.triage_model` entries (`auradecision-v1*`, `auradecision-v2*`,
/// empty, or non-AuraDecision fallback models) to `auradecision-v3`.
pub fn migrate_triage_model_to_v3() -> Result<usize, String> {
    let conn = open_db()?;
    migrate_triage_model_to_v3_on_conn(&conn)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    pub id: String,
    pub provider: String,
    pub endpoint_url: String,
    pub model_name: String,
    #[serde(default = "default_triage_model")]
    pub triage_model: String,
    pub language: String,
    pub api_key: String,
    pub enabled: bool,
    pub background_daemon: bool,
    #[serde(default = "default_hardware_profile")]
    pub hardware_profile: String,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            id: "default".to_string(),
            provider: "embedded".to_string(),
            endpoint_url: "http://localhost:11434".to_string(),
            model_name: "auramate-v1".to_string(),
            triage_model: default_triage_model(),
            language: "en".to_string(),
            api_key: "".to_string(),
            enabled: true,
            background_daemon: false,
            hardware_profile: default_hardware_profile(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConnectionStatus {
    pub ok: bool,
    pub provider: String,
    pub endpoint_url: String,
    pub model_name: String,
    pub latency_ms: u64,
    pub message: String,
    pub available_models: Vec<String>,
}

pub fn get_ai_settings_from_db() -> Result<AiSettings, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare("SELECT id, provider, endpoint_url, model_name, COALESCE(triage_model, 'auradecision-v3'), language, api_key, enabled, background_daemon, COALESCE(hardware_profile, 'auto') FROM ai_settings WHERE id = 'default'")
        .map_err(|e| e.to_string())?;

    let mut row = stmt
        .query_row([], |r| {
            Ok(AiSettings {
                id: r.get(0)?,
                provider: r.get(1)?,
                endpoint_url: r.get(2)?,
                model_name: r.get(3)?,
                triage_model: r.get(4)?,
                language: r.get(5)?,
                api_key: r.get(6)?,
                enabled: r.get(7)?,
                background_daemon: r.get(8)?,
                hardware_profile: r.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let lower_provider = row.provider.trim().to_lowercase();
    if (lower_provider == "embedded" || lower_provider == "ollama" || lower_provider == "auramate" || lower_provider.is_empty())
        && (row.model_name.trim().is_empty() || is_generic_local_model(&row.model_name))
    {
        row.model_name = "auramate-v1".to_string();
        let _ = conn.execute(
            "UPDATE ai_settings SET model_name = 'auramate-v1' WHERE id = 'default'",
            [],
        );
    }
    let sanitized_triage = sanitize_triage_model(&row.triage_model);
    if sanitized_triage != row.triage_model {
        row.triage_model = sanitized_triage;
        let _ = conn.execute(
            "UPDATE ai_settings SET triage_model = ?1 WHERE id = 'default'",
            params![row.triage_model],
        );
    }

    // Unit tests assert the deterministic offline heuristics; they must never depend
    // on (or send mail content to) a model that happens to run on the developer machine.
    #[cfg(test)]
    let row = {
        let mut row = row;
        row.provider = "rules_only".to_string();
        row
    };
    Ok(row)
}

pub fn save_ai_settings_to_db(settings: &AiSettings) -> Result<(), String> {
    let conn = open_db()?;
    let lower_provider = settings.provider.trim().to_lowercase();
    let effective_model_name = if (lower_provider == "embedded" || lower_provider == "ollama" || lower_provider == "auramate")
        && (settings.model_name.trim().is_empty() || is_generic_local_model(&settings.model_name))
    {
        "auramate-v1".to_string()
    } else {
        settings.model_name.clone()
    };
    let effective_triage_model = sanitize_triage_model(&settings.triage_model);
    let effective_profile = if settings.hardware_profile.trim().is_empty() {
        default_hardware_profile()
    } else {
        settings.hardware_profile.trim().to_lowercase()
    };
    conn.execute(
        "INSERT INTO ai_settings (id, provider, endpoint_url, model_name, triage_model, language, api_key, enabled, background_daemon, hardware_profile) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(id) DO UPDATE SET provider=excluded.provider, endpoint_url=excluded.endpoint_url, model_name=excluded.model_name, triage_model=excluded.triage_model, language=excluded.language, api_key=excluded.api_key, enabled=excluded.enabled, background_daemon=excluded.background_daemon, hardware_profile=excluded.hardware_profile",
        params![settings.id, settings.provider, settings.endpoint_url, effective_model_name, effective_triage_model, settings.language, settings.api_key, settings.enabled, settings.background_daemon, effective_profile],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AuraDecisionResult {
    pub tag: String,
    #[serde(default)]
    pub deadline: Option<String>,
}

/// Builds the deterministic Ollama `/api/chat` JSON payload for `auradecision-v3`.
pub fn build_ollama_decision_payload(model: &str, email_content: &str) -> serde_json::Value {
    let effective_model = sanitize_triage_model(model);
    let truncated: String = email_content.chars().take(1200).collect();

    serde_json::json!({
        "model": effective_model,
        "messages": [
            { "role": "user", "content": truncated }
        ],
        "stream": false,
        "format": "json",
        "options": {
            "num_ctx": 1024,
            "num_predict": 48,
            "temperature": 0.0,
            "top_p": 0.1,
            "repeat_penalty": 1.1,
            "seed": 42
        }
    })
}

/// Calls the local Ollama `/api/chat` endpoint with `format: "json"` for `auradecision-v3`.
pub async fn call_ollama_decision(
    endpoint_url: &str,
    model: &str,
    email_content: &str,
) -> Result<AuraDecisionResult, String> {
    let base = endpoint_url.trim_end_matches('/');
    let base = if base.is_empty() {
        "http://localhost:11434"
    } else {
        base
    };
    let chat_url = format!("{}/api/chat", base);
    let payload = build_ollama_decision_payload(model, email_content);

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .post(&chat_url)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Ollama decision request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Ollama decision HTTP {}", resp.status()));
    }

    let json = resp
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid Ollama JSON wrapper: {}", e))?;

    let content = json["message"]["content"]
        .as_str()
        .ok_or_else(|| "Missing message.content in Ollama response".to_string())?;

    let mut parsed: AuraDecisionResult = serde_json::from_str(content)
        .map_err(|e| format!("Failed to parse AuraDecisionResult: {}", e))?;

    let normalized_tag = parsed.tag.trim().to_lowercase();
    if !matches!(
        normalized_tag.as_str(),
        "newsletter" | "phishing" | "urgent" | "perso"
    ) {
        return Err(format!("Invalid auradecision tag: {}", parsed.tag));
    }
    parsed.tag = normalized_tag;

    if parsed.tag != "urgent" {
        parsed.deadline = None;
    } else {
        parsed.deadline = parsed
            .deadline
            .map(|d| d.trim().to_string())
            .filter(|d| {
                !d.is_empty()
                    && !d.eq_ignore_ascii_case("null")
                    && !d.eq_ignore_ascii_case("none")
            });
    }

    Ok(parsed)
}

fn normalize_endpoint(endpoint: &str, provider: &str) -> String {
    let ep = endpoint.trim().trim_end_matches('/');
    if ep.is_empty() {
        if provider == "ollama" || provider == "auramate" {
            "http://localhost:11434".to_string()
        } else {
            "http://localhost:8080/v1".to_string()
        }
    } else {
        ep.to_string()
    }
}

pub async fn call_llm(
    settings: &AiSettings,
    system_prompt: &str,
    user_prompt: &str,
    temperature: Option<f32>,
) -> Result<String, String> {
    if !settings.enabled {
        return Err("AI is disabled in settings".to_string());
    }

    let provider = settings.provider.to_lowercase();
    if provider == "rules_only" {
        return Err("Strict rules-only mode is configured".to_string());
    }
    if provider == "embedded" {
        return crate::ai_engine::call_embedded_llm(settings, system_prompt, user_prompt, temperature).await;
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {}", e))?;

    let endpoint = normalize_endpoint(&settings.endpoint_url, &provider);
    let temp = temperature.unwrap_or(0.2);

    let model = if settings.model_name.trim().is_empty() {
        "auramate-v1".to_string()
    } else {
        settings.model_name.trim().to_string()
    };

    let is_local_ollama = provider == "ollama"
        || provider == "auramate"
        || (provider == "local" && endpoint.contains("11434"));

    if is_local_ollama {
        // Seul le modèle local auramate-v1 est autorisé pour AuraMate (aucun repli vers qwen/llama/mistral)
        let mut candidates: Vec<String> = Vec::new();
        let tags_url = format!("{}/api/tags", endpoint);
        let mut ollama_reachable = false;
        if let Ok(tags_resp) = client.get(&tags_url).send().await {
            if tags_resp.status().is_success() {
                ollama_reachable = true;
                if let Ok(tags_json) = tags_resp.json::<serde_json::Value>().await {
                    if let Some(models) = tags_json["models"].as_array() {
                        for m in models {
                            if let Some(name) = m["name"].as_str() {
                                if name.starts_with("auramate-v1") {
                                    candidates.push(name.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }

        if ollama_reachable && candidates.is_empty() {
            return Err("The local AuraMate model (auramate-v1) is not installed in Ollama. Install it from Settings → Aura AI or select an external provider.".to_string());
        }
        if candidates.is_empty() {
            candidates.push("auramate-v1".to_string());
        }

        let bounded_system: String = system_prompt.chars().take(2000).collect();
        let bounded_user: String = user_prompt.chars().take(4000).collect();

        for candidate in candidates {
            // Try Ollama native /api/chat
            let chat_url = format!("{}/api/chat", endpoint);
            let payload = serde_json::json!({
                "model": candidate,
                "messages": [
                    { "role": "system", "content": bounded_system },
                    { "role": "user", "content": bounded_user }
                ],
                "stream": false,
                "options": {
                    "num_ctx": 2048,
                    "num_predict": 384,
                    "temperature": temp
                }
            });

            if let Ok(resp) = client.post(&chat_url).json(&payload).send().await {
                if resp.status().is_success() {
                    if let Ok(json) = resp.json::<serde_json::Value>().await {
                        if let Some(content) = json["message"]["content"].as_str() {
                            return Ok(content.to_string());
                        }
                    }
                }
            }

            // Fallback to /api/generate on auramate-v1 only
            let gen_url = format!("{}/api/generate", endpoint);
            let gen_payload = serde_json::json!({
                "model": candidate,
                "prompt": format!("{}\n\n{}", bounded_system, bounded_user),
                "stream": false,
                "options": {
                    "num_ctx": 2048,
                    "num_predict": 384,
                    "temperature": temp
                }
            });

            if let Ok(resp) = client.post(&gen_url).json(&gen_payload).send().await {
                if resp.status().is_success() {
                    if let Ok(json) = resp.json::<serde_json::Value>().await {
                        if let Some(response) = json["response"].as_str() {
                            return Ok(response.to_string());
                        }
                    }
                }
            }
        }

        return Err("Unable to reach AuraMate (auramate-v1) on Ollama. Check that Ollama is running or configure an external provider.".to_string());
    }

    // OpenAI compatible endpoint (/v1/chat/completions or /chat/completions)
    let completions_url = if endpoint.ends_with("/v1") {
        format!("{}/chat/completions", endpoint)
    } else if endpoint.ends_with("/chat/completions") {
        endpoint.clone()
    } else {
        format!("{}/v1/chat/completions", endpoint)
    };

    let mut req = client.post(&completions_url).json(&serde_json::json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": temp,
        "stream": false
    }));

    if !settings.api_key.trim().is_empty() {
        req = req.header(
            "Authorization",
            format!("Bearer {}", settings.api_key.trim()),
        );
    }

    let resp = req.send().await.map_err(|e| {
        format!(
            "Failed to connect to AI provider ({}): {}",
            completions_url, e
        )
    })?;

    if !resp.status().is_success() {
        let err_text = resp.text().await.unwrap_or_default();
        return Err(format!("AI server returned an error: {}", err_text));
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if let Some(content) = json["choices"][0]["message"]["content"].as_str() {
        return Ok(content.to_string());
    }

    Err("Invalid or empty response from AI model".to_string())
}

pub async fn test_ai_connection(
    settings_opt: Option<AiSettings>,
) -> Result<AiConnectionStatus, String> {
    let settings = match settings_opt {
        Some(s) => s,
        None => get_ai_settings_from_db().unwrap_or_default(),
    };

    let provider = settings.provider.to_lowercase();
    let endpoint = normalize_endpoint(&settings.endpoint_url, &provider);
    let start = Instant::now();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|e| e.to_string())?;

    let mut available_models = Vec::new();

    if provider == "ollama" {
        let tags_url = format!("{}/api/tags", endpoint);
        match client.get(&tags_url).send().await {
            Ok(resp) => {
                if resp.status().is_success() {
                    if let Ok(json) = resp.json::<serde_json::Value>().await {
                        if let Some(models) = json["models"].as_array() {
                            for m in models {
                                if let Some(name) = m["name"].as_str() {
                                    available_models.push(name.to_string());
                                }
                            }
                        }
                    }
                    let latency = start.elapsed().as_millis() as u64;
                    return Ok(AiConnectionStatus {
                        ok: true,
                        provider: settings.provider,
                        endpoint_url: endpoint,
                        model_name: settings.model_name,
                        latency_ms: latency,
                        message: format!(
                            "Connected to Ollama ({} model(s) detected)",
                            available_models.len()
                        ),
                        available_models,
                    });
                }
            }
            Err(e) => {
                return Ok(AiConnectionStatus {
                    ok: false,
                    provider: settings.provider,
                    endpoint_url: endpoint,
                    model_name: settings.model_name,
                    latency_ms: start.elapsed().as_millis() as u64,
                    message: format!("Unable to reach Ollama: {}", e),
                    available_models: vec![],
                });
            }
        }
    }

    // Generic OpenAI-compatible test
    let models_url = if endpoint.ends_with("/v1") {
        format!("{}/models", endpoint)
    } else {
        format!("{}/v1/models", endpoint)
    };

    let mut req = client.get(&models_url);
    if !settings.api_key.trim().is_empty() {
        req = req.header(
            "Authorization",
            format!("Bearer {}", settings.api_key.trim()),
        );
    }

    match req.send().await {
        Ok(resp) => {
            let latency = start.elapsed().as_millis() as u64;
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(data) = json["data"].as_array() {
                        for m in data {
                            if let Some(id) = m["id"].as_str() {
                                available_models.push(id.to_string());
                            }
                        }
                    }
                }
                Ok(AiConnectionStatus {
                    ok: true,
                    provider: settings.provider,
                    endpoint_url: endpoint,
                    model_name: settings.model_name,
                    latency_ms: latency,
                    message: "AI provider reachable".to_string(),
                    available_models,
                })
            } else {
                Ok(AiConnectionStatus {
                    ok: false,
                    provider: settings.provider,
                    endpoint_url: endpoint,
                    model_name: settings.model_name,
                    latency_ms: latency,
                    message: format!("HTTP error {}", resp.status()),
                    available_models: vec![],
                })
            }
        }
        Err(e) => Ok(AiConnectionStatus {
            ok: false,
            provider: settings.provider,
            endpoint_url: endpoint,
            model_name: settings.model_name,
            latency_ms: start.elapsed().as_millis() as u64,
            message: format!("Serveur inaccessible : {}", e),
            available_models: vec![],
        }),
    }
}

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Emitter;

static AURAMATE_CANCEL_FLAG: AtomicBool = AtomicBool::new(false);
static AURADECISION_CANCEL_FLAG: AtomicBool = AtomicBool::new(false);

const DEFAULT_AURAMATE_GGUF_URL: &str =
    "https://huggingface.co/Owsil/auramate-v1-gguf/resolve/main/auramate-v1-Q4_K_M.gguf";
const DEFAULT_AURADECISION_GGUF_URL: &str =
    "https://huggingface.co/Owsil/auradecision-v3-gguf/resolve/main/auradecision-v3-Q4_K_M.gguf";

const AURADECISION_TEMPLATE: &str = r#"{{- if .Messages }}
{{- if .System }}<|im_start|>system
{{ .System }}<|im_end|>
{{ end }}
{{- range $i, $_ := .Messages }}
{{- $last := eq (len (slice $.Messages $i)) 1 -}}
{{- if and $last (eq .Role "user") }}<|im_start|>user
{{ .Content }}<|im_end|>
<|im_start|>assistant
{{ end }}
{{- end }}
{{- else }}
{{- if .System }}<|im_start|>system
{{ .System }}<|im_end|>
{{ end }}{{ if .Prompt }}<|im_start|>user
{{ .Prompt }}<|im_end|>
{{ end }}<|im_start|>assistant
{{ end }}{{ .Response }}{{ if .Response }}<|im_end|>{{ end }}"#;

const AURADECISION_SYSTEM: &str = "Tu es AuraDecision, un classifieur d'emails ultra-précis. Analyse le message et réponds UNIQUEMENT par un objet JSON valide contenant \"tag\" (parmi: \"urgent\", \"perso\", \"newsletter\", \"phishing\") et, UNIQUEMENT si une date limite ou un événement daté est explicitement mentionné, \"deadline\" au format \"YYYY-MM-DD\" calculé par rapport à la date du jour fournie. N'invente jamais de date.";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuraMateStatus {
    pub installed: bool,
    pub ollama_available: bool,
    pub model_name: String,
    pub gguf_path: Option<String>,
    pub gguf_size_bytes: Option<u64>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuraMateProgressPayload {
    pub percent: f64,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub status: String,
}

fn auramate_models_dir() -> std::path::PathBuf {
    crate::db_core::get_models_dir()
}

async fn query_ollama_models(client: &reqwest::Client) -> (bool, Vec<String>) {
    if let Ok(resp) = client.get("http://localhost:11434/api/tags").send().await {
        if resp.status().is_success() {
            let names = resp
                .json::<serde_json::Value>()
                .await
                .ok()
                .and_then(|json| json.get("models").and_then(|m| m.as_array()).cloned())
                .unwrap_or_default()
                .into_iter()
                .filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(str::to_string))
                .collect();
            return (true, names);
        }
    }
    (false, Vec::new())
}

pub async fn download_file_with_progress(
    app: &tauri::AppHandle,
    event_name: &str,
    cancel_flag: &AtomicBool,
    download_url: &str,
    dest_path: &std::path::Path,
    tmp_path: &std::path::Path,
    label: &str,
    expected_sha256: Option<&str>,
) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    use tokio::io::AsyncWriteExt;

    let _ = app.emit(
        event_name,
        AuraMateProgressPayload {
            percent: 0.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            status: format!("Connecting to download {label}…"),
        },
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3600))
        .build()
        .map_err(|e| e.to_string())?;

    let mut resp = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Download failed (HTTP {}): {}",
            resp.status(),
            download_url
        ));
    }

    let total_bytes = resp.content_length().unwrap_or(986_000_000);
    let total_mb = total_bytes as f64 / (1024.0 * 1024.0);
    let mut downloaded: u64 = 0;
    let mut hasher = Sha256::new();

    if let Some(parent) = tmp_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    let mut file = tokio::fs::File::create(tmp_path)
        .await
        .map_err(|e| format!("Unable to create temporary file: {e}"))?;

    let mut last_emit = Instant::now();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Stream read error: {e}"))? {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = tokio::fs::remove_file(tmp_path).await;
            let _ = app.emit(
                event_name,
                AuraMateProgressPayload {
                    percent: 0.0,
                    downloaded_mb: 0.0,
                    total_mb,
                    status: "Download cancelled.".to_string(),
                },
            );
            return Err("Download cancelled by user.".to_string());
        }
        hasher.update(&chunk);
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Disk write error: {e}"))?;
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(250) {
            let pct = ((downloaded as f64 / total_bytes.max(1) as f64) * 100.0).min(99.5);
            let _ = app.emit(
                event_name,
                AuraMateProgressPayload {
                    percent: pct,
                    downloaded_mb: downloaded as f64 / (1024.0 * 1024.0),
                    total_mb,
                    status: format!("Downloading {label}… {:.1}%", pct),
                },
            );
            last_emit = Instant::now();
        }
    }

    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);

    if let Some(expected) = expected_sha256.map(str::trim).filter(|s| !s.is_empty()) {
        let actual = format!("{:x}", hasher.finalize());
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = tokio::fs::remove_file(tmp_path).await;
            return Err(format!(
                "SHA-256 verification failed for {label}: expected {expected}, got {actual}"
            ));
        }
    }

    tokio::fs::rename(tmp_path, dest_path)
        .await
        .map_err(|e| format!("Unable to finalize file: {e}"))?;
    Ok(())
}

async fn download_gguf_with_progress(
    app: &tauri::AppHandle,
    event_name: &str,
    cancel_flag: &AtomicBool,
    download_url: &str,
    gguf_path: &std::path::Path,
    tmp_path: &std::path::Path,
    label: &str,
) -> Result<(), String> {
    download_file_with_progress(
        app,
        event_name,
        cancel_flag,
        download_url,
        gguf_path,
        tmp_path,
        label,
        None,
    )
    .await
}

fn create_ollama_model_from_modelfile(
    app: &tauri::AppHandle,
    event_name: &str,
    model_name: &str,
    modelfile_path: &std::path::Path,
    modelfile_content: &str,
    final_mb: f64,
) -> Result<(), String> {
    let _ = app.emit(
        event_name,
        AuraMateProgressPayload {
            percent: 99.5,
            downloaded_mb: final_mb,
            total_mb: final_mb,
            status: format!("Creating {model_name} model in Ollama…"),
        },
    );

    std::fs::write(modelfile_path, modelfile_content)
        .map_err(|e| format!("Failed to write Modelfile: {e}"))?;

    let output = std::process::Command::new("ollama")
        .args(["create", model_name, "-f"])
        .arg(modelfile_path)
        .output();

    if let Ok(out) = output {
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!("Failed `ollama create {model_name}`: {stderr}"));
        }
    }
    Ok(())
}

async fn check_local_model_status(
    model_name: &str,
    gguf_filename: &str,
    display_name: &str,
) -> Result<AuraMateStatus, String> {
    let dir = auramate_models_dir();
    let gguf_path = dir.join(gguf_filename);
    let gguf_exists = gguf_path.exists();
    let gguf_size = std::fs::metadata(&gguf_path).ok().map(|m| m.len());

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|e| e.to_string())?;

    let (ollama_available, models) = query_ollama_models(&client).await;
    let ollama_has_model = models.iter().any(|s| s.starts_with(model_name));

    let installed = ollama_has_model || gguf_exists;
    let message = if ollama_has_model {
        format!("{display_name} ({model_name}) ready in Ollama.")
    } else if gguf_exists {
        "GGUF file present locally (pending Ollama import).".to_string()
    } else if !ollama_available {
        "Ollama not detected on localhost:11434. Optional download available.".to_string()
    } else {
        format!("{display_name} not installed (optional · ~986 MB).")
    };

    Ok(AuraMateStatus {
        installed,
        ollama_available,
        model_name: model_name.to_string(),
        gguf_path: if gguf_exists {
            Some(gguf_path.to_string_lossy().to_string())
        } else {
            None
        },
        gguf_size_bytes: gguf_size,
        message,
    })
}

#[tauri::command]
pub async fn check_auramate_status() -> Result<AuraMateStatus, String> {
    check_local_model_status("auramate-v1", "auramate-v1-Q4_K_M.gguf", "AuraMate").await
}

#[tauri::command]
pub async fn check_auradecision_status() -> Result<AuraMateStatus, String> {
    check_local_model_status("auradecision-v3", "auradecision-v3-Q4_K_M.gguf", "AuraDecision v3").await
}

#[tauri::command]
pub async fn cancel_auramate_install() -> Result<(), String> {
    AURAMATE_CANCEL_FLAG.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn cancel_auradecision_install() -> Result<(), String> {
    AURADECISION_CANCEL_FLAG.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn install_auramate_model(
    app: tauri::AppHandle,
    url: Option<String>,
) -> Result<AuraMateStatus, String> {
    AURAMATE_CANCEL_FLAG.store(false, Ordering::SeqCst);
    let download_url = url
        .as_deref()
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| DEFAULT_AURAMATE_GGUF_URL.to_string());

    let dir = auramate_models_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create models directory: {e}"))?;
    let gguf_path = dir.join("auramate-v1-Q4_K_M.gguf");
    let tmp_path = dir.join("auramate-v1-Q4_K_M.gguf.part");

    let local_dist_gguf = std::path::PathBuf::from("ml/auramate/dist/auramate-v1-Q4_K_M.gguf");
    let parent_dist_gguf = std::path::PathBuf::from("../ml/auramate/dist/auramate-v1-Q4_K_M.gguf");
    let has_custom_url = url.as_deref().map(|u| !u.trim().is_empty()).unwrap_or(false);

    if !has_custom_url && !gguf_path.exists() {
        let source = if local_dist_gguf.exists() {
            Some(local_dist_gguf)
        } else if parent_dist_gguf.exists() {
            Some(parent_dist_gguf)
        } else {
            None
        };
        if let Some(src) = source {
            let _ = app.emit(
                "auramate-download-progress",
                AuraMateProgressPayload {
                    percent: 50.0,
                    downloaded_mb: 470.0,
                    total_mb: 941.0,
                    status: "Copying local AuraMate model…".to_string(),
                },
            );
            tokio::fs::copy(&src, &gguf_path)
                .await
                .map_err(|e| format!("Failed to copy local GGUF: {e}"))?;
        }
    }

    if !gguf_path.exists() {
        download_gguf_with_progress(
            &app,
            "auramate-download-progress",
            &AURAMATE_CANCEL_FLAG,
            &download_url,
            &gguf_path,
            &tmp_path,
            "AuraMate",
        )
        .await?;
    }

    let final_mb = std::fs::metadata(&gguf_path)
        .map(|m| m.len() as f64 / (1024.0 * 1024.0))
        .unwrap_or(941.0);

    let mut active_settings = get_ai_settings_from_db().unwrap_or_default();
    if active_settings.provider.eq_ignore_ascii_case("ollama") {
        let modelfile_path = dir.join("Modelfile");
        let modelfile_content = format!(
            "FROM {}\nPARAMETER num_ctx 2048\nPARAMETER temperature 0.3\nPARAMETER top_p 0.9\nSYSTEM \"You are AuraMate, AuraMail's local AI assistant. Respond in the user's or email's language (default to English).\"\n",
            gguf_path.to_string_lossy()
        );
        create_ollama_model_from_modelfile(
            &app,
            "auramate-download-progress",
            "auramate-v1",
            &modelfile_path,
            &modelfile_content,
            final_mb,
        )?;
        active_settings.endpoint_url = "http://localhost:11434".to_string();
    } else {
        active_settings.provider = "embedded".to_string();
    }
    active_settings.model_name = "auramate-v1".to_string();
    active_settings.enabled = true;
    let _ = save_ai_settings_to_db(&active_settings);

    let _ = app.emit(
        "auramate-download-progress",
        AuraMateProgressPayload {
            percent: 100.0,
            downloaded_mb: final_mb,
            total_mb: final_mb,
            status: "AuraMate installed and ready!".to_string(),
        },
    );

    check_auramate_status().await
}

#[tauri::command]
pub async fn install_auradecision_model(
    app: tauri::AppHandle,
    url: Option<String>,
) -> Result<AuraMateStatus, String> {
    AURADECISION_CANCEL_FLAG.store(false, Ordering::SeqCst);
    let download_url = url
        .as_deref()
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| DEFAULT_AURADECISION_GGUF_URL.to_string());

    let dir = auramate_models_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create models directory: {e}"))?;
    let decision_gguf = dir.join("auradecision-v3-Q4_K_M.gguf");
    let decision_tmp = dir.join("auradecision-v3-Q4_K_M.gguf.part");

    if !decision_gguf.exists() {
        download_gguf_with_progress(
            &app,
            "auradecision-download-progress",
            &AURADECISION_CANCEL_FLAG,
            &download_url,
            &decision_gguf,
            &decision_tmp,
            "AuraDecision v3",
        )
        .await?;
    }

    let decision_mb = std::fs::metadata(&decision_gguf)
        .map(|m| m.len() as f64 / (1024.0 * 1024.0))
        .unwrap_or(941.0);
    let decision_modelfile_path = dir.join("Modelfile.auradecision");
    let decision_modelfile_content = format!(
        "FROM {}\nTEMPLATE \"\"\"{}\"\"\"\nSYSTEM \"{}\"\nPARAMETER temperature 0\nPARAMETER top_p 0.1\nPARAMETER num_predict 96\nPARAMETER repeat_penalty 1.1\nPARAMETER seed 42\nPARAMETER stop \"<|im_end|>\"\nPARAMETER stop \"<|endoftext|>\"\n",
        decision_gguf.to_string_lossy(),
        AURADECISION_TEMPLATE,
        AURADECISION_SYSTEM.replace('"', "\\\"")
    );
    create_ollama_model_from_modelfile(
        &app,
        "auradecision-download-progress",
        "auradecision-v3",
        &decision_modelfile_path,
        &decision_modelfile_content,
        decision_mb,
    )?;

    let mut active_settings = get_ai_settings_from_db().unwrap_or_default();
    active_settings.triage_model = "auradecision-v3".to_string();
    let _ = save_ai_settings_to_db(&active_settings);

    let _ = app.emit(
        "auradecision-download-progress",
        AuraMateProgressPayload {
            percent: 100.0,
            downloaded_mb: decision_mb,
            total_mb: decision_mb,
            status: "AuraDecision v3 installed and ready!".to_string(),
        },
    );

    check_auradecision_status().await
}

#[tauri::command]
pub async fn remove_auramate_model() -> Result<AuraMateStatus, String> {
    let _ = std::process::Command::new("ollama")
        .args(["rm", "auramate-v1"])
        .output();

    let dir = auramate_models_dir();
    let _ = std::fs::remove_file(dir.join("auramate-v1-Q4_K_M.gguf"));
    let _ = std::fs::remove_file(dir.join("auramate-v1-Q4_K_M.gguf.part"));
    let _ = std::fs::remove_file(dir.join("Modelfile"));

    check_auramate_status().await
}

#[tauri::command]
pub async fn remove_auradecision_model() -> Result<AuraMateStatus, String> {
    let _ = std::process::Command::new("ollama")
        .args(["rm", "auradecision-v3"])
        .output();

    let dir = auramate_models_dir();
    let _ = std::fs::remove_file(dir.join("auradecision-v3-Q4_K_M.gguf"));
    let _ = std::fs::remove_file(dir.join("auradecision-v3-Q4_K_M.gguf.part"));
    let _ = std::fs::remove_file(dir.join("Modelfile.auradecision"));

    check_auradecision_status().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ai_settings_default_and_serialization() {
        let default_settings = AiSettings::default();
        assert_eq!(default_settings.provider, "embedded");
        assert_eq!(default_settings.hardware_profile, "auto");
        assert_eq!(default_settings.endpoint_url, "http://localhost:11434");
        assert_eq!(default_settings.triage_model, "auradecision-v3");
        assert!(default_settings.enabled);

        let json = serde_json::to_string(&default_settings).unwrap();
        let deserialized: AiSettings = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized, default_settings);
    }

    #[test]
    fn test_sanitize_triage_model() {
        assert_eq!(sanitize_triage_model(""), "auradecision-v3");
        assert_eq!(sanitize_triage_model("auradecision-v1"), "auradecision-v3");
        assert_eq!(
            sanitize_triage_model("auradecision-v1:latest"),
            "auradecision-v3"
        );
        assert_eq!(sanitize_triage_model("auradecision-v2"), "auradecision-v3");
        assert_eq!(
            sanitize_triage_model("auradecision-v2:latest"),
            "auradecision-v3"
        );
        assert_eq!(sanitize_triage_model("qwen2.5:3b"), "auradecision-v3");
        assert_eq!(sanitize_triage_model("llama3.2"), "auradecision-v3");
        assert_eq!(sanitize_triage_model("mistral"), "auradecision-v3");
        assert_eq!(sanitize_triage_model("gemma2"), "auradecision-v3");
        assert_eq!(sanitize_triage_model("auradecision-v3"), "auradecision-v3");
    }

    #[test]
    fn test_build_ollama_decision_payload_options() {
        let payload = build_ollama_decision_payload("auradecision-v2", "Date du jour : 2026-11-21");
        assert_eq!(payload["model"], "auradecision-v3");
        assert_eq!(payload["stream"], false);
        assert_eq!(payload["format"], "json");
        assert_eq!(payload["options"]["num_ctx"], 1024);
        assert_eq!(payload["options"]["num_predict"], 48);
        assert_eq!(payload["options"]["temperature"], 0.0);
        assert_eq!(payload["options"]["top_p"], 0.1);
        assert_eq!(payload["options"]["repeat_penalty"], 1.1);
        assert_eq!(payload["options"]["seed"], 42);

        let fallback_payload = build_ollama_decision_payload("qwen2.5:3b", "Test");
        assert_eq!(fallback_payload["model"], "auradecision-v3");
    }

    #[test]
    fn test_migrate_triage_model_to_v3_on_conn() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE ai_settings (
                id TEXT PRIMARY KEY,
                triage_model TEXT
            );
            INSERT INTO ai_settings (id, triage_model) VALUES
                ('r1', 'auradecision-v2'),
                ('r2', 'auradecision-v2:latest'),
                ('r3', 'qwen2.5:3b'),
                ('r4', 'llama3.2'),
                ('r5', ''),
                ('r6', NULL),
                ('r7', 'auradecision-v3');
            "#,
        )
        .unwrap();

        let updated = migrate_triage_model_to_v3_on_conn(&conn).unwrap();
        assert_eq!(updated, 6);

        let mut stmt = conn
            .prepare("SELECT id, triage_model FROM ai_settings ORDER BY id")
            .unwrap();
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        for (id, model) in rows {
            assert_eq!(model, "auradecision-v3", "Row {id} was not migrated");
        }
    }

    #[test]
    fn test_normalize_endpoint() {
        assert_eq!(normalize_endpoint("", "ollama"), "http://localhost:11434");
        assert_eq!(
            normalize_endpoint("http://localhost:11434/", "ollama"),
            "http://localhost:11434"
        );
        assert_eq!(
            normalize_endpoint("http://example.com/v1/", "openai_compatible"),
            "http://example.com/v1"
        );
    }

    #[tokio::test]
    #[ignore]
    async fn test_auradecision_live() {
        let email = "Date du jour : 2026-11-20\nDate de réception : 2026-11-20\nExpéditeur : direction@entreprise.fr\nObjet : URGENT : Validation du budget Q4 avant vendredi\nContenu : Bonjour, merci de valider impérativement le budget Q4 avant le 2026-11-20 à 17h00. C'est bloquant pour la clôture.";
        let res = call_ollama_decision("http://localhost:11434", "auradecision-v3", email)
            .await
            .expect("call_ollama_decision failed");
        println!("AuraDecisionResult: {:?}", res);
        assert!(
            ["newsletter", "phishing", "urgent", "perso"].contains(&res.tag.as_str()),
            "Unexpected tag: {}",
            res.tag
        );
    }
}
