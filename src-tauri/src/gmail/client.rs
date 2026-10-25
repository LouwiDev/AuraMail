#![allow(dead_code, unused_imports, unused_variables)]
use reqwest::{Client, Method, Url};
use serde_json::Value;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const API_ROOT: &str = "https://gmail.googleapis.com/gmail/v1/users/me";

pub fn gmail_url(segments: &[&str]) -> Result<Url, String> {
    if segments
        .iter()
        .any(|segment| segment.is_empty() || segment.contains(['/', '\\', '?', '#']))
    {
        return Err("Chemin de requête Gmail invalide.".into());
    }
    let mut url = Url::parse(API_ROOT).map_err(|_| "URL de l’API Gmail invalide.".to_string())?;
    {
        let mut path = url
            .path_segments_mut()
            .map_err(|_| "URL de l’API Gmail invalide.".to_string())?;
        for segment in segments {
            path.push(segment);
        }
    }
    Ok(url)
}

pub fn is_quota_error(status: u16, body: &str) -> bool {
    (status == 429 || status == 403)
        && (body.contains("rateLimitExceeded")
            || body.contains("userRateLimitExceeded")
            || body.contains("Quota exceeded")
            || body.contains("quotaExceeded"))
}

pub fn safe_google_error_from(status: u16, body: &str) -> String {
    if is_quota_error(status, body) {
        return "Limite de requêtes Gmail temporairement atteinte (Quota Total Query Cost dépassé). Veuillez patienter quelques instants avant de rafraîchir.".to_string();
    }
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|json| {
            json.pointer("/error/message")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control())
        .take(180)
        .collect::<String>();
    match status {
        401 => "La session Gmail a expiré. Reconnectez ce compte Google.".to_string(),
        403 => format!("Google a refusé l’accès à Gmail (HTTP 403). Vérifiez que Gmail API est activée et que le compte a accordé l’autorisation gmail.modify. {}", message),
        404 => format!("Le message ou dossier Gmail demandé n’existe plus. {}", message),
        429 => "Limite temporaire de requêtes Gmail atteinte. Réessayez dans un instant.".to_string(),
        _ if message.is_empty() => format!("Échec de l’API Gmail (HTTP {status}). Réessayez."),
        _ => format!("Échec de l’API Gmail (HTTP {status}) : {message}"),
    }
}

pub async fn authorized_client(account_id: &str) -> Result<(Client, String), String> {
    let token = crate::gmail_api_access_token(account_id).await?;
    Ok((Client::new(), token))
}

pub async fn request_json(
    client: &Client,
    method: Method,
    url: Url,
    token: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    let max_retries = 3;
    let mut attempt = 0;
    loop {
        let mut request = client
            .request(method.clone(), url.clone())
            .bearer_auth(token);
        if let Some(ref body) = body {
            request = request.json(body);
        }
        let response = request.send().await.map_err(|_| {
            "Impossible de contacter l’API Gmail. Vérifiez votre connexion internet.".to_string()
        })?;
        let status = response.status();
        if status.is_success() {
            if status == reqwest::StatusCode::NO_CONTENT {
                return Ok(Value::Null);
            }
            return response
                .json::<Value>()
                .await
                .map_err(|_| "Réponse de l’API Gmail illisible.".to_string());
        }

        let status_code = status.as_u16();
        let err_body = response.text().await.unwrap_or_default();

        if attempt < max_retries && is_quota_error(status_code, &err_body) {
            attempt += 1;
            let base_delay_ms = match attempt {
                1 => 600,
                2 => 1500,
                _ => 3000,
            };
            let jitter_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| (d.subsec_millis() % 250) as u64)
                .unwrap_or(100);
            tokio::time::sleep(Duration::from_millis(base_delay_ms + jitter_ms)).await;
            continue;
        }

        return Err(safe_google_error_from(status_code, &err_body));
    }
}
