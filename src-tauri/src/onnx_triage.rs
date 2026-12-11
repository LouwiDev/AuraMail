use crate::ai_config::download_file_with_progress;
use crate::db_core::get_models_dir;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

static ONNX_INSTALL_CANCEL: AtomicBool = AtomicBool::new(false);

pub const ONNX_LABELS: [&str; 4] = ["newsletter", "phishing", "urgent", "perso"];

const PINNED_ONNX_MODEL_URL: &str =
    "https://huggingface.co/Owsil/auramail-triage-onnx/resolve/main/model_qint8.onnx";
const PINNED_ONNX_MODEL_SHA256: &str =
    "82bf8a62a1b2cf3427ded0d43c31ed5af14ab9e01a3a864a7407898b4159b63d";
const PINNED_TOKENIZER_URL: &str =
    "https://huggingface.co/Owsil/auramail-triage-onnx/resolve/main/tokenizer.json";
const PINNED_TOKENIZER_SHA256: &str =
    "93189c5d9a15db043017cfd920e00cf72fe9a4220bd74b460b635f6aa85a61a2";

pub fn category_for_tag(tag: &str) -> &'static str {
    match tag.trim().to_lowercase().as_str() {
        "newsletter" | "newsletters" => "Newsletters",
        "phishing" => "Phishing",
        "urgent" => "Urgent",
        "perso" | "personnel" => "Personnel",
        _ => "Personnel",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OnnxClassification {
    pub tag: String,
    pub category: String,
    pub confidence: f64,
    pub margin: f64,
    pub calibrated: bool,
}

/// Pure softmax + temperature scaling post-processing on 4-class logits.
pub fn classify_logits(logits: &[f32], temperature: f32) -> Option<OnnxClassification> {
    if logits.len() != ONNX_LABELS.len() || !temperature.is_finite() || temperature <= 0.0 {
        return None;
    }
    if logits.iter().any(|v| !v.is_finite()) {
        return None;
    }

    let scaled: Vec<f64> = logits.iter().map(|&v| (v / temperature) as f64).collect();
    let max_val = scaled.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let exps: Vec<f64> = scaled.iter().map(|v| (v - max_val).exp()).collect();
    let sum: f64 = exps.iter().sum();
    if sum <= 0.0 || !sum.is_finite() {
        return None;
    }

    let mut probs: Vec<(usize, f64)> = exps
        .into_iter()
        .enumerate()
        .map(|(idx, e)| (idx, e / sum))
        .collect();
    probs.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    let (top_idx, top_prob) = probs[0];
    let second_prob = probs.get(1).map(|p| p.1).unwrap_or(0.0);
    let tag = ONNX_LABELS[top_idx].to_string();
    let category = category_for_tag(&tag).to_string();

    Some(OnnxClassification {
        tag,
        category,
        confidence: top_prob,
        margin: (top_prob - second_prob).max(0.0),
        calibrated: (temperature - 1.0).abs() > f32::EPSILON,
    })
}

pub fn onnx_dir() -> PathBuf {
    get_models_dir().join("triage-onnx")
}

pub fn onnx_model_path() -> PathBuf {
    onnx_dir().join("model_qint8.onnx")
}

pub fn onnx_tokenizer_path() -> PathBuf {
    onnx_dir().join("tokenizer.json")
}

pub fn onnx_model_installed() -> bool {
    onnx_model_path().exists() && onnx_tokenizer_path().exists()
}

#[derive(Debug, Serialize, Deserialize)]
struct WorkerRequest {
    id: String,
    text: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct WorkerResponse {
    id: String,
    tag: Option<String>,
    confidence: f64,
    margin: f64,
    calibrated: bool,
    error: Option<String>,
}

/// Entrypoint for `--triage-worker` ephemeral subprocess.
/// Isolates `ort` (C++ ONNX Runtime FFI) from the main Tauri process (`panic = "abort"`).
pub fn run_triage_worker_stdio() -> Result<(), String> {
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();

    #[cfg(feature = "onnx-runtime")]
    {
        use ort::session::{builder::GraphOptimizationLevel, Session};
        use ort::value::Tensor;
        use tokenizers::Tokenizer;

        let model_path = onnx_model_path();
        let tok_path = onnx_tokenizer_path();
        let mut session = Session::builder()
            .map_err(|e| format!("ORT session builder error: {e}"))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("ORT optimization error: {e}"))?
            .with_intra_threads(2)
            .map_err(|e| format!("ORT intra_threads error: {e}"))?
            .with_inter_threads(1)
            .map_err(|e| format!("ORT inter_threads error: {e}"))?
            .commit_from_file(&model_path)
            .map_err(|e| format!("Failed to load ONNX model: {e}"))?;

        let mut tokenizer = Tokenizer::from_file(&tok_path)
            .map_err(|e| format!("Failed to load tokenizer.json: {e}"))?;
        let _ = tokenizer.with_truncation(Some(tokenizers::TruncationParams {
            max_length: 256,
            ..Default::default()
        }));

        for line in stdin.lock().lines() {
            let line = match line {
                Ok(l) if !l.trim().is_empty() => l,
                Ok(_) => continue,
                Err(_) => break,
            };
            let req: WorkerRequest = match serde_json::from_str(&line) {
                Ok(r) => r,
                Err(e) => {
                    let resp = WorkerResponse {
                        id: String::new(),
                        tag: None,
                        confidence: 0.0,
                        margin: 0.0,
                        calibrated: false,
                        error: Some(format!("Invalid request JSON: {e}")),
                    };
                    let _ = writeln!(stdout, "{}", serde_json::to_string(&resp).unwrap_or_default());
                    let _ = stdout.flush();
                    continue;
                }
            };

            let resp = match tokenizer.encode(req.text.as_str(), true) {
                Ok(encoding) => {
                    let ids: Vec<i64> = encoding.get_ids().iter().map(|&v| v as i64).collect();
                    let mask: Vec<i64> = encoding
                        .get_attention_mask()
                        .iter()
                        .map(|&v| v as i64)
                        .collect();
                    let seq_len = ids.len();
                    let ids_tensor = Tensor::from_array(([1usize, seq_len], ids));
                    let mask_tensor = Tensor::from_array(([1usize, seq_len], mask));
                    match (ids_tensor, mask_tensor) {
                        (Ok(it), Ok(mt)) => match session.run(ort::inputs!["input_ids" => it, "attention_mask" => mt]) {
                            Ok(outputs) => {
                                let extracted = outputs["logits"]
                                    .try_extract_tensor::<f32>()
                                    .ok()
                                    .and_then(|(_, slice)| classify_logits(slice, 1.0));
                                match extracted {
                                    Some(cls) => WorkerResponse {
                                        id: req.id,
                                        tag: Some(cls.tag),
                                        confidence: cls.confidence,
                                        margin: cls.margin,
                                        calibrated: cls.calibrated,
                                        error: None,
                                    },
                                    None => WorkerResponse {
                                        id: req.id,
                                        tag: None,
                                        confidence: 0.0,
                                        margin: 0.0,
                                        calibrated: false,
                                        error: Some("Failed to extract 4-class logits".to_string()),
                                    },
                                }
                            }
                            Err(e) => WorkerResponse {
                                id: req.id,
                                tag: None,
                                confidence: 0.0,
                                margin: 0.0,
                                calibrated: false,
                                error: Some(format!("ORT run error: {e}")),
                            },
                        },
                        _ => WorkerResponse {
                            id: req.id,
                            tag: None,
                            confidence: 0.0,
                            margin: 0.0,
                            calibrated: false,
                            error: Some("Failed to build input tensors".to_string()),
                        },
                    }
                }
                Err(e) => WorkerResponse {
                    id: req.id,
                    tag: None,
                    confidence: 0.0,
                    margin: 0.0,
                    calibrated: false,
                    error: Some(format!("Tokenizer error: {e}")),
                },
            };

            let _ = writeln!(stdout, "{}", serde_json::to_string(&resp).unwrap_or_default());
            let _ = stdout.flush();
        }
        Ok(())
    }

    #[cfg(not(feature = "onnx-runtime"))]
    {
        for line in stdin.lock().lines() {
            let line = match line {
                Ok(l) if !l.trim().is_empty() => l,
                Ok(_) => continue,
                Err(_) => break,
            };
            let id = serde_json::from_str::<WorkerRequest>(&line)
                .map(|r| r.id)
                .unwrap_or_default();
            let resp = WorkerResponse {
                id,
                tag: None,
                confidence: 0.0,
                margin: 0.0,
                calibrated: false,
                error: Some("Binary built without onnx-runtime feature".to_string()),
            };
            let _ = writeln!(stdout, "{}", serde_json::to_string(&resp).unwrap_or_default());
            let _ = stdout.flush();
        }
        Ok(())
    }
}

/// Spawns an ephemeral `--triage-worker` process for a batch of `(id, text)` items
/// and collects classifications, returning an error if the ONNX model is not installed.
pub async fn classify_batch_via_worker(
    items: &[(String, String)],
) -> Result<Vec<(String, OnnxClassification)>, String> {
    if items.is_empty() {
        return Ok(Vec::new());
    }
    if !onnx_model_installed() {
        return Err("ONNX triage model is not installed".to_string());
    }

    let exe = std::env::current_exe()
        .map_err(|e| format!("Failed to locate current executable: {e}"))?;

    let mut child = Command::new(exe)
        .arg("--triage-worker")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Failed to spawn --triage-worker: {e}"))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Missing stdin on --triage-worker".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Missing stdout on --triage-worker".to_string())?;

    for (id, text) in items {
        let req = WorkerRequest {
            id: id.clone(),
            text: text.chars().take(1500).collect(),
        };
        let line = serde_json::to_string(&req).map_err(|e| e.to_string())?;
        stdin
            .write_all(format!("{line}\n").as_bytes())
            .await
            .map_err(|e| format!("Failed writing to --triage-worker: {e}"))?;
    }
    stdin.flush().await.map_err(|e| e.to_string())?;
    drop(stdin);

    let mut reader = BufReader::new(stdout).lines();
    let mut results = Vec::new();
    while let Ok(Some(line)) = reader.next_line().await {
        if let Ok(resp) = serde_json::from_str::<WorkerResponse>(&line) {
            if let Some(tag) = resp.tag {
                let category = category_for_tag(&tag).to_string();
                results.push((
                    resp.id,
                    OnnxClassification {
                        tag,
                        category,
                        confidence: resp.confidence,
                        margin: resp.margin,
                        calibrated: resp.calibrated,
                    },
                ));
            }
        }
    }

    let _ = child.wait().await;
    Ok(results)
}

#[tauri::command]
pub async fn install_onnx_triage_model(app: tauri::AppHandle) -> Result<bool, String> {
    ONNX_INSTALL_CANCEL.store(false, std::sync::atomic::Ordering::SeqCst);
    let dir = onnx_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create ONNX dir: {e}"))?;

    let model_dest = onnx_model_path();
    if !model_dest.exists() {
        let tmp = dir.join("model_qint8.onnx.part");
        let sha = if PINNED_ONNX_MODEL_SHA256.is_empty() {
            None
        } else {
            Some(PINNED_ONNX_MODEL_SHA256)
        };
        download_file_with_progress(
            &app,
            "onnx-triage-install-progress",
            &ONNX_INSTALL_CANCEL,
            PINNED_ONNX_MODEL_URL,
            &model_dest,
            &tmp,
            "ONNX Triage Model",
            sha,
        )
        .await?;
    }

    let tok_dest = onnx_tokenizer_path();
    if !tok_dest.exists() {
        let tmp = dir.join("tokenizer.json.part");
        let sha = if PINNED_TOKENIZER_SHA256.is_empty() {
            None
        } else {
            Some(PINNED_TOKENIZER_SHA256)
        };
        download_file_with_progress(
            &app,
            "onnx-triage-install-progress",
            &ONNX_INSTALL_CANCEL,
            PINNED_TOKENIZER_URL,
            &tok_dest,
            &tmp,
            "ONNX Tokenizer",
            sha,
        )
        .await?;
    }

    Ok(onnx_model_installed())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_logits_maps_all_four_classes_and_applies_temperature() {
        let cls = classify_logits(&[0.1, 0.2, 4.0, 0.3], 1.0).expect("valid logits");
        assert_eq!(cls.tag, "urgent");
        assert_eq!(cls.category, "Urgent");
        assert!(cls.confidence > 0.85);
        assert!(!cls.calibrated);

        let calibrated = classify_logits(&[0.1, 4.0, 0.2, 0.3], 1.5).expect("valid logits");
        assert_eq!(calibrated.tag, "phishing");
        assert_eq!(calibrated.category, "Phishing");
        assert!(calibrated.calibrated);
        assert!(calibrated.confidence < cls.confidence);
    }

    #[test]
    fn classify_logits_rejects_invalid_or_nan_inputs() {
        assert!(classify_logits(&[1.0, 2.0, 3.0], 1.0).is_none());
        assert!(classify_logits(&[1.0, f32::NAN, 0.0, 0.0], 1.0).is_none());
        assert!(classify_logits(&[1.0, 2.0, 3.0, 4.0], 0.0).is_none());
    }

    #[tokio::test]
    async fn classify_batch_falls_back_cleanly_when_model_absent() {
        let items = vec![("msg-1".to_string(), "Urgent invoice due tomorrow".to_string())];
        let res = classify_batch_via_worker(&items).await;
        assert!(res.is_err());
    }
}
