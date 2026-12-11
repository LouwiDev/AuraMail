#![allow(dead_code, unused_imports, unused_variables)]
pub use crate::ai_config::{
    call_llm, call_ollama_decision, get_ai_settings_from_db, sanitize_triage_model,
    save_ai_settings_to_db, test_ai_connection, AiConnectionStatus, AiSettings,
    AuraDecisionResult,
};
pub use crate::ai_copilot::{
    copilot_chat_turn, draft_contextual_reply, extract_action_items_from_text,
    summarize_thread_content, ActionItem, CopilotChatMessage, CopilotChatResponse,
    DraftReplyResult, EmailCitation, ExtractedContact, ExtractedDeadline, ExtractionResult,
    ThreadSummaryResult,
};
pub use crate::ai_search::{
    parse_smart_query, search_emails_smart, SmartSearchFilter, SmartSearchResult,
};
use crate::db_core::open_db;
use rusqlite::params;
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::command;

pub static FULL_SCAN_CANCELLED: AtomicBool = AtomicBool::new(false);

use crate::gmail::gmail_update_thread;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartDeleteInput {
    pub account_id: String,
    pub thread_id: String,
    pub message_id: Option<String>,
    pub sender: String,
    pub subject: String,
    pub snippet: String,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmartDeleteDecision {
    pub thread_id: String,
    pub category: String,
    pub confidence: f64,
    pub action: String,
    pub status: String,
    pub reason: String,
}

/// Safe intelligent deletion with local Laya.
/// Auto-deletes only when:
/// - confidence >= 0.95
/// - !ambiguous (not uncertain)
/// - category is exactly "Newsletters" (safe allowlist)
/// - No invoices, personal, urgent, dev, or other unsafe categories
pub fn should_auto_delete(confidence: f64, ambiguous: bool, category: &str) -> bool {
    confidence >= 0.95 && !ambiguous && category == "Newsletters"
}

/// Guardrail for ONNX predictions: blocks auto-deletion unless probabilities are temperature-calibrated.
pub fn should_auto_delete_onnx(
    confidence: f64,
    ambiguous: bool,
    category: &str,
    calibrated: bool,
) -> bool {
    calibrated && should_auto_delete(confidence, ambiguous, category)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayaScoreInput {
    pub message_id: Option<String>,
    pub sender: String,
    pub subject: String,
    pub snippet: String,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LayaScoreResult {
    pub message_id: Option<String>,
    pub category: String,
    pub action: String,
    pub confidence: f64,
    pub is_ambiguous: bool,
    pub top_category: String,
    pub second_category: Option<String>,
    pub margin: f64,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TriageCategory {
    pub id: String,
    pub name: String,
    pub color: String,
    pub description: String,
    pub strict_senders: String,
    pub strict_keywords: String,
    pub priority: i64,
    pub suggested_action: String,
    pub is_system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TriageDecision {
    pub category: String,
    pub priority: i64,
    pub suggested_action: String,
    pub summary: String,
    pub confidence: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TriageFeedback {
    pub id: Option<String>,
    pub email_id: String,
    pub sender: String,
    pub subject: String,
    pub snippet: String,
    pub predicted_category: String,
    pub corrected_category: String,
    pub user_action: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HarnessDatasetItem {
    pub instruction: String,
    pub input: String,
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchTriageInput {
    pub id: String,
    pub sender: String,
    pub subject: String,
    pub snippet: String,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchTriageResult {
    pub id: String,
    pub decision: TriageDecision,
}

pub fn evaluate_strict_rules(
    categories: &[TriageCategory],
    sender: &str,
    subject: &str,
    snippet: &str,
    body: Option<&str>,
) -> Option<TriageDecision> {
    let mut cats: Vec<&TriageCategory> = categories.iter().collect();
    cats.sort_by_key(|c| -c.priority);
    for cat in cats {
        // strict_senders
        if !cat.strict_senders.is_empty() {
            let senders: Vec<&str> = cat.strict_senders.split(',').map(|s| s.trim()).collect();
            if senders
                .iter()
                .any(|s| !s.is_empty() && sender.to_lowercase().contains(&s.to_lowercase()))
            {
                return Some(TriageDecision {
                    category: cat.name.clone(),
                    priority: cat.priority,
                    suggested_action: cat.suggested_action.clone(),
                    summary: format!("Strict sender rule match: {}", cat.name),
                    confidence: 1.0,
                });
            }
        }
        // strict_keywords
        if !cat.strict_keywords.is_empty() {
            let keywords: Vec<&str> = cat.strict_keywords.split(',').map(|s| s.trim()).collect();
            let haystack = format!("{} {} {}", subject, snippet, body.unwrap_or(""));
            if keywords
                .iter()
                .any(|kw| !kw.is_empty() && haystack.to_lowercase().contains(&kw.to_lowercase()))
            {
                return Some(TriageDecision {
                    category: cat.name.clone(),
                    priority: cat.priority,
                    suggested_action: cat.suggested_action.clone(),
                    summary: format!("Strict keyword rule match: {}", cat.name),
                    confidence: 1.0,
                });
            }
        }
    }
    None
}

pub fn category_for_email_heuristic(
    sender_name: &str,
    from_address: &str,
    subject: &str,
    snippet: &str,
    body: Option<&str>,
) -> String {
    let full = format!(
        "{} {} {} {} {}",
        sender_name,
        from_address,
        subject,
        snippet,
        body.unwrap_or("")
    )
    .to_lowercase();

    // 1. Factures / Finance
    if full.contains("facture")
        || full.contains("invoice")
        || full.contains("quittance")
        || full.contains("reçu")
        || full.contains("receipt")
        || full.contains("paiement")
        || full.contains("prélèvement")
        || full.contains("virement")
        || full.contains("prestation")
        || full.contains("relevé")
        || full.contains("banque")
        || full.contains("avis de débit")
    {
        return "Factures".to_string();
    }

    // 2. Urgent
    if full.contains("urgent")
        || full.contains("asap")
        || full.contains("action requise")
        || full.contains("à traiter aujourd'hui")
        || full.contains("immédiat")
        || full.contains("rappel urgent")
    {
        return "Urgent".to_string();
    }

    // 3. Dev / GitHub
    if full.contains("github.com")
        || full.contains("gitlab.com")
        || full.contains("pull request")
        || full.contains("build failed")
        || full.contains("pipeline")
        || full.contains("commit")
        || full.contains("repository")
        || full.contains("deploy")
        || full.contains("ci/cd")
    {
        return "Dev".to_string();
    }

    // 4. Newsletters
    if full.contains("newsletter")
        || full.contains("désabonner")
        || full.contains("unsubscribe")
        || full.contains("digest")
        || full.contains("hebdomadaire")
        || full.contains("no-reply")
        || full.contains("noreply")
    {
        return "Newsletters".to_string();
    }

    "Personnel".to_string()
}

pub fn build_auramate_system_prompt(categories: &[TriageCategory], language: &str) -> String {
    let mut prompt = format!(
        "You are AuraMail AI triage system. Language: {}. Classify the email into exactly one category.\n\
Categories:\n",
        language
    );
    for cat in categories {
        prompt.push_str(&format!(
            "- {} (priority {}): {}\n",
            cat.name, cat.priority, cat.description
        ));
    }
    prompt.push_str("\nRespond strictly in valid JSON format: {\"category\": \"<name>\", \"confidence\": <float 0-1>, \"summary\": \"<short reason>\"}");
    prompt
}

#[command]
pub async fn get_ai_settings() -> Result<AiSettings, String> {
    get_ai_settings_from_db()
}

#[command]
pub async fn save_ai_settings(settings: AiSettings) -> Result<(), String> {
    save_ai_settings_to_db(&settings)
}

#[command]
pub async fn ai_test_connection(
    settings: Option<AiSettings>,
) -> Result<AiConnectionStatus, String> {
    test_ai_connection(settings).await
}

#[command]
pub async fn list_triage_categories() -> Result<Vec<TriageCategory>, String> {
    let conn = open_db()?;
    let mut stmt = conn.prepare("SELECT id, name, color, description, strict_senders, strict_keywords, priority, suggested_action, is_system FROM custom_categories ORDER BY priority DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(TriageCategory {
                id: r.get(0)?,
                name: r.get(1)?,
                color: r.get(2)?,
                description: r.get(3)?,
                strict_senders: r.get(4)?,
                strict_keywords: r.get(5)?,
                priority: r.get(6)?,
                suggested_action: r.get(7)?,
                is_system: r.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut vec = Vec::new();
    for r in rows {
        vec.push(r.map_err(|e| e.to_string())?);
    }
    Ok(vec)
}

#[command]
pub async fn save_triage_category(mut category: TriageCategory) -> Result<String, String> {
    if category.id.is_empty() {
        category.id = format!("cat-{}", uuid::Uuid::new_v4());
    }
    let conn = open_db()?;
    let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
    let previous_name: Option<String> = conn
        .query_row(
            "SELECT name FROM custom_categories WHERE id = ?1",
            params![category.id],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None);

    conn.execute(
        "INSERT INTO custom_categories (id, name, color, description, strict_senders, strict_keywords, priority, suggested_action, is_system) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, description=excluded.description, strict_senders=excluded.strict_senders, strict_keywords=excluded.strict_keywords, priority=excluded.priority, suggested_action=excluded.suggested_action, is_system=excluded.is_system",
        params![category.id, category.name, category.color, category.description, category.strict_senders, category.strict_keywords, category.priority, category.suggested_action, category.is_system],
    ).map_err(|e| e.to_string())?;

    if let Some(old_name) = previous_name {
        if old_name.trim() != category.name.trim() && !old_name.trim().is_empty() {
            let _ = conn.execute(
                "UPDATE triaged_email_records SET category = ?1 WHERE lower(category) = lower(?2)",
                params![category.name.trim(), old_name.trim()],
            );
            let _ = conn.execute(
                "UPDATE learned_triage_rules SET target_category = ?1, updated_at = CURRENT_TIMESTAMP WHERE lower(target_category) = lower(?2)",
                params![category.name.trim(), old_name.trim()],
            );
        }
    }

    sync_category_rules_to_learned_on_conn(
        &conn,
        &category.name,
        &category.strict_senders,
        &category.strict_keywords,
    );
    Ok(category.id)
}

#[command]
pub async fn delete_triage_category(id: String) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute("DELETE FROM custom_categories WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}


#[command]
pub async fn triage_email(
    sender: String,
    subject: String,
    snippet: String,
    body: Option<String>,
) -> Result<TriageDecision, String> {
    let categories = list_triage_categories().await.unwrap_or_default();

    // 1. Strict rules first
    if let Some(dec) =
        evaluate_strict_rules(&categories, &sender, &subject, &snippet, body.as_deref())
    {
        return Ok(dec);
    }

    // 2. LLM categorization if enabled
    let settings = get_ai_settings_from_db().unwrap_or_default();
    if settings.enabled && settings.provider != "rules_only" {
        let user_prompt = format!(
            "Sender: {}\nSubject: {}\nSnippet: {}\nContent: {}",
            sender,
            subject,
            snippet,
            body.as_deref().unwrap_or("")
        );

        let lower_provider = settings.provider.to_lowercase();
        if lower_provider == "ollama" || lower_provider == "auramate" {
            let effective_model = sanitize_triage_model(&settings.triage_model);
            let raw_body = body.as_deref().unwrap_or("");
            let excerpt = clean_email_excerpt(&snippet, raw_body);

            // Stage 1: Deterministic local rules (0% Ollama unless strong deadline cues exist)
            if let Ok(conn) = open_db() {
                if let Some(matched) =
                    try_triage_with_local_rules_on_conn(&conn, "", &sender, &subject, &excerpt)
                {
                    let (priority, suggested_action) = categories
                        .iter()
                        .find(|c| c.name.eq_ignore_ascii_case(&matched.target_category))
                        .map(|c| (c.priority, c.suggested_action.clone()))
                        .unwrap_or_else(|| match matched.target_category.as_str() {
                            "urgent" => (5, "pin".to_string()),
                            "phishing" => (5, "quarantine".to_string()),
                            "newsletter" => (1, "archive".to_string()),
                            _ => (2, "inbox".to_string()),
                        });
                    return Ok(TriageDecision {
                        category: matched.target_category,
                        priority,
                        suggested_action,
                        summary: matched.reason,
                        confidence: 0.98,
                    });
                }
            }

            let triage_prompt = build_auradecision_user_prompt(
                None,
                &sender,
                &subject,
                &snippet,
                raw_body,
            );
            let started = std::time::Instant::now();
            if let Ok(decision) =
                call_ollama_decision(&settings.endpoint_url, &effective_model, &triage_prompt)
                    .await
            {
                let elapsed_ms = started.elapsed().as_millis();
                let filtered_deadline = resolve_auradecision_deadline(
                    &decision.tag,
                    decision.deadline.as_deref(),
                    None,
                    &subject,
                    &excerpt,
                );
                eprintln!(
                    "[AuraDecision] triage_email -> tag={} deadline={:?} ({} ms)",
                    decision.tag, filtered_deadline, elapsed_ms
                );
                let (priority, suggested_action) = match decision.tag.as_str() {
                    "urgent" => (5, "pin".to_string()),
                    "phishing" => (5, "quarantine".to_string()),
                    "newsletter" => (1, "archive".to_string()),
                    _ => (2, "inbox".to_string()),
                };
                let summary = match &filtered_deadline {
                    Some(dl) => format!("Categorized as '{}' (deadline: {})", decision.tag, dl),
                    None => format!("Categorized as '{}' by {}", decision.tag, effective_model),
                };
                return Ok(TriageDecision {
                    category: decision.tag,
                    priority,
                    suggested_action,
                    summary,
                    confidence: 0.92,
                });
            }
        } else if !categories.is_empty() {
            let system_prompt = build_auramate_system_prompt(&categories, &settings.language);

        if let Ok(response) = call_llm(&settings, &system_prompt, &user_prompt, Some(0.1)).await {
            if let Some(start) = response.find('{') {
                if let Some(end) = response.rfind('}') {
                    let json_str = &response[start..=end];
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_str) {
                        if let Some(cat_name) = val["category"].as_str() {
                            if let Some(cat) = categories
                                .iter()
                                .find(|c| c.name.eq_ignore_ascii_case(cat_name))
                            {
                                let conf = val["confidence"].as_f64().unwrap_or(0.85);
                                let sum =
                                    val["summary"].as_str().unwrap_or("Categorized by AuraMail AI");
                                return Ok(TriageDecision {
                                    category: cat.name.clone(),
                                    priority: cat.priority,
                                    suggested_action: cat.suggested_action.clone(),
                                    summary: sum.to_string(),
                                    confidence: conf,
                                });
                            }
                        }
                    }
                }
            }
        }
        }
    }

    // 3. Fallback heuristic rules
    let fallback_name =
        category_for_email_heuristic(&sender, &sender, &subject, &snippet, body.as_deref());
    if let Some(cat) = categories
        .iter()
        .find(|c| c.name.eq_ignore_ascii_case(&fallback_name))
    {
        return Ok(TriageDecision {
            category: cat.name.clone(),
            priority: cat.priority,
            suggested_action: cat.suggested_action.clone(),
            summary: format!("Heuristic auto-triage: {}", cat.name),
            confidence: 0.75,
        });
    }

    if let Some(personnel) = categories.iter().find(|c| c.name == "Personnel") {
        return Ok(TriageDecision {
            category: personnel.name.clone(),
            priority: personnel.priority,
            suggested_action: personnel.suggested_action.clone(),
            summary: "Default category: Personal".to_string(),
            confidence: 0.5,
        });
    }

    Ok(TriageDecision {
        category: "Personnel".to_string(),
        priority: 2,
        suggested_action: "inbox".to_string(),
        summary: "Default triage".to_string(),
        confidence: 0.5,
    })
}

#[command]
pub async fn batch_triage_emails(
    emails: Vec<BatchTriageInput>,
) -> Result<Vec<BatchTriageResult>, String> {
    let categories = list_triage_categories().await.unwrap_or_default();
    let mut results = Vec::new();

    for item in emails {
        // Evaluate strict rule first
        let decision = if let Some(dec) = evaluate_strict_rules(
            &categories,
            &item.sender,
            &item.subject,
            &item.snippet,
            item.body.as_deref(),
        ) {
            dec
        } else {
            let cat_name = category_for_email_heuristic(
                &item.sender,
                &item.sender,
                &item.subject,
                &item.snippet,
                item.body.as_deref(),
            );
            let matched_cat = categories
                .iter()
                .find(|c| c.name.eq_ignore_ascii_case(&cat_name));
            TriageDecision {
                category: cat_name.clone(),
                priority: matched_cat.map(|c| c.priority).unwrap_or(2),
                suggested_action: matched_cat
                    .map(|c| c.suggested_action.clone())
                    .unwrap_or_else(|| "inbox".to_string()),
                summary: format!("Tri heuristique : {}", cat_name),
                confidence: 0.75,
            }
        };

        results.push(BatchTriageResult {
            id: item.id,
            decision,
        });
    }

    Ok(results)
}

#[command]
pub async fn record_triage_feedback(feedback: TriageFeedback) -> Result<(), String> {
    let conn = open_db()?;
    let id = feedback
        .id
        .unwrap_or_else(|| format!("fb-{}", uuid::Uuid::new_v4()));
    conn.execute(
        "INSERT INTO ai_triage_feedback (id, email_id, sender, subject, snippet, predicted_category, corrected_category, user_action) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, feedback.email_id, feedback.sender, feedback.subject, feedback.snippet, feedback.predicted_category, feedback.corrected_category, feedback.user_action],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[command]
pub async fn export_harness_dataset() -> Result<Vec<HarnessDatasetItem>, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare("SELECT subject, snippet, predicted_category FROM ai_triage_feedback")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(HarnessDatasetItem {
                instruction: "Classify email".to_string(),
                input: format!(
                    "Subject: {}\nSnippet: {}",
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?
                ),
                output: r.get::<_, String>(2)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut vec = Vec::new();
    for r in rows {
        vec.push(r.map_err(|e| e.to_string())?);
    }
    Ok(vec)
}

// Smart Search commands
#[command]
pub async fn ai_smart_search(
    account_id: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SmartSearchResult>, String> {
    let lim = limit.unwrap_or(50);
    search_emails_smart(&account_id, &query, lim)
}

#[command]
pub async fn ai_parse_search_query(query: String) -> Result<SmartSearchFilter, String> {
    Ok(parse_smart_query(&query))
}

// Copilot Swiss-knife commands
#[command]
pub async fn ai_summarize_thread(
    subject: String,
    sender: String,
    content: String,
) -> Result<ThreadSummaryResult, String> {
    summarize_thread_content(&subject, &sender, &content).await
}

#[command]
pub async fn ai_draft_reply(
    subject: String,
    sender: String,
    content: String,
    intent: String,
    custom_instructions: Option<String>,
    user_name: Option<String>,
) -> Result<DraftReplyResult, String> {
    draft_contextual_reply(
        &subject,
        &sender,
        &content,
        &intent,
        custom_instructions.as_deref(),
        user_name.as_deref(),
    )
    .await
}

#[command]
pub async fn ai_extract_action_items(
    subject: String,
    content: String,
) -> Result<ExtractionResult, String> {
    extract_action_items_from_text(&subject, &content).await
}

#[command]
pub async fn ai_copilot_chat(
    messages: Vec<CopilotChatMessage>,
    account_id: Option<String>,
) -> Result<CopilotChatResponse, String> {
    copilot_chat_turn(messages, account_id).await
}

pub fn laya_compute_score(
    categories: &[TriageCategory],
    input: &LayaScoreInput,
) -> LayaScoreResult {
    // Priorité 1 : Règles strictes du harnais
    if let Some(dec) = evaluate_strict_rules(
        categories,
        &input.sender,
        &input.subject,
        &input.snippet,
        input.body.as_deref(),
    ) {
        return LayaScoreResult {
            message_id: input.message_id.clone(),
            category: dec.category.clone(),
            action: dec.suggested_action,
            confidence: 1.0,
            is_ambiguous: false,
            top_category: dec.category,
            second_category: None,
            margin: 1.0,
            reason: dec.summary,
        };
    }

    if categories.is_empty() {
        return LayaScoreResult {
            message_id: input.message_id.clone(),
            category: "Personnel".to_string(),
            action: "inbox".to_string(),
            confidence: 0.5,
            is_ambiguous: true,
            top_category: "Personnel".to_string(),
            second_category: None,
            margin: 0.0,
            reason: "No category configured".to_string(),
        };
    }

    // Priorité 2 : Scoring multi-critères pondéré
    // On calcule un score pour chaque catégorie existante.
    let sender_lower = input.sender.to_lowercase();
    let subject_lower = input.subject.to_lowercase();
    let snippet_lower = input.snippet.to_lowercase();
    let body_lower = input.body.as_deref().unwrap_or("").to_lowercase();

    // Map des mots-clés spécifiques aux catégories standards/connues
    let invoice_keywords = [
        "facture",
        "invoice",
        "quittance",
        "reçu",
        "receipt",
        "paiement",
        "payment",
        "prélèvement",
        "virement",
        "prestation",
        "relevé",
        "banque",
        "avis de débit",
        "solde",
        "somme due",
        "échéance",
        "fiscal",
        "fiscale",
        "fiscales",
        "impôt",
        "impots",
        "taxe",
        "taxes",
        "justificatif",
        "cotisation",
        "déclaration",
        "bourse",
        "crous",
        "bulletin de paie",
        "attestation",
        "commande confirmée",
        "confirmation de commande",
        "order confirmation",
        "ticket de caisse",
        "abonnement",
        "subscription",
    ];
    let invoice_domains = [
        "paypal.com",
        "stripe.com",
        "edf.fr",
        "engie.fr",
        "free.fr",
        "orange.fr",
        "sfr.fr",
        "bouyguestelecom.fr",
        "ameli.fr",
        "impots.gouv.fr",
        "banque-populaire.fr",
        "bnpparibas.com",
        "credit-agricole.fr",
        "societegenerale.fr",
        "revolut.com",
        "boursobank.com",
        "boursorama.com",
        "lcl.fr",
        "labanquepostale.fr",
        "lescrous.fr",
        "crous-",
        "messervices.etudiant.gouv.fr",
    ];

    let urgent_keywords = [
        "urgent",
        "asap",
        "action requise",
        "action required",
        "à traiter aujourd'hui",
        "immédiat",
        "immediate",
        "rappel urgent",
        "important",
        "critique",
        "alerte",
        "dernier rappel",
        "alerte sécurité",
        "security alert",
        "connexion suspecte",
        "tentative de connexion",
        "mise en demeure",
        "code de sécurité",
        "code de vérification",
        "code de validation",
        "mot de passe oublié",
        "password reset",
    ];

    let dev_keywords = [
        "pull request",
        "build failed",
        "pipeline",
        "commit",
        "repository",
        "deploy",
        "ci/cd",
        "merge",
        "issue",
        "branch",
        "git",
        "release",
        "stacktrace",
        "bug",
        "crash report",
        "incident",
        "docker",
        "kubernetes",
        "webhook",
    ];
    let dev_domains = [
        "github.com",
        "gitlab.com",
        "bitbucket.org",
        "sentry.io",
        "vercel.com",
        "netlify.com",
        "aws.amazon.com",
        "docker.com",
        "cloudflare.com",
        "datadoghq.com",
        "linear.app",
        "postman.com",
    ];

    let newsletter_keywords = [
        "newsletter",
        "désabonner",
        "unsubscribe",
        "se désinscrire",
        "digest",
        "hebdomadaire",
        "no-reply",
        "noreply",
        "bulletin",
        "actualités",
        "marketing",
        "promotion",
        "offre",
        "remise",
        "soldes",
        "bon plan",
        "réduction",
        "code promo",
        "exclusive",
        "livraison offerte",
        "catalogue",
        "black friday",
        "cyber monday",
        "vente flash",
        "cliquez ici",
        "opt-out",
        "nouveautés",
        "découvrez",
        "save up to",
        "discount",
        "special offer",
        "preferences",
        "update your preferences",
        "téléchargement",
        "vos fichiers sont prêts",
        "fichiers expirant",
        "panier abandonné",
    ];
    let newsletter_domains = [
        "wetransfer.com",
        "toogoodtogo",
        "mcdonalds",
        "deliveroo",
        "ubereats",
        "uber.com",
        "vinted",
        "leboncoin",
        "fnac.com",
        "darty.com",
        "cdiscount.com",
        "amazon.fr",
        "aliexpress.com",
        "shein.com",
        "temu.com",
        "zalando",
        "spotify.com",
        "deezer.com",
        "netflix.com",
        "disneyplus.com",
        "medium.com",
        "linkedin.com",
        "twitter.com",
        "x.com",
        "instagram.com",
        "facebookmail.com",
        "tiktok.com",
    ];

    let mut scores: Vec<(&TriageCategory, f64, Vec<String>)> = Vec::new();

    for cat in categories {
        let mut score = 0.0;
        let mut reasons = Vec::new();

        // Analyse basée sur le nom de la catégorie ou ses descriptions
        let cat_name_lower = cat.name.to_lowercase();

        // Mots-clés définis sur la catégorie
        let cat_keywords: Vec<&str> = if !cat.strict_keywords.is_empty() {
            cat.strict_keywords
                .split(',')
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .collect()
        } else {
            Vec::new()
        };

        for kw in &cat_keywords {
            let kw_lower = kw.to_lowercase();
            let mut kw_matched = false;
            if subject_lower.contains(&kw_lower) {
                score += 3.0;
                kw_matched = true;
            }
            if snippet_lower.contains(&kw_lower) {
                score += 1.0;
                kw_matched = true;
            }
            if body_lower.contains(&kw_lower) {
                score += 0.5;
                kw_matched = true;
            }
            if kw_matched {
                reasons.push(format!("keyword '{}'", kw));
            }
        }

        let cat_senders: Vec<&str> = if !cat.strict_senders.is_empty() {
            cat.strict_senders
                .split(',')
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .collect()
        } else {
            Vec::new()
        };
        for snd in &cat_senders {
            let snd_lower = snd.to_lowercase();
            if sender_lower.contains(&snd_lower) {
                score += 4.0;
                reasons.push(format!("domain/sender '{}'", snd));
            }
        }

        // Patterns intégrés selon la sémantique de la catégorie
        if cat_name_lower.contains("factur") || cat_name_lower.contains("invoic") {
            for kw in invoice_keywords {
                if subject_lower.contains(kw) {
                    score += 3.0;
                    reasons.push(format!("finance subject '{}'", kw));
                }
                if snippet_lower.contains(kw) {
                    score += 1.0;
                }
                if body_lower.contains(kw) {
                    score += 0.5;
                }
            }
            for d in invoice_domains {
                if sender_lower.contains(d) {
                    score += 3.5;
                    reasons.push(format!("finance sender '{}'", d));
                }
            }
        } else if cat_name_lower.contains("urgent") {
            for kw in urgent_keywords {
                if subject_lower.contains(kw) {
                    score += 3.0;
                    reasons.push(format!("urgent subject '{}'", kw));
                }
                if snippet_lower.contains(kw) {
                    score += 1.0;
                }
                if body_lower.contains(kw) {
                    score += 0.5;
                }
            }
        } else if cat_name_lower.contains("dev") || cat_name_lower.contains("code") {
            for kw in dev_keywords {
                if subject_lower.contains(kw) {
                    score += 3.0;
                    reasons.push(format!("tech term '{}'", kw));
                }
                if snippet_lower.contains(kw) {
                    score += 1.0;
                }
                if body_lower.contains(kw) {
                    score += 0.5;
                }
            }
            for d in dev_domains {
                if sender_lower.contains(d) {
                    score += 3.5;
                    reasons.push(format!("dev service '{}'", d));
                }
            }
        } else if cat_name_lower.contains("news") || cat_name_lower.contains("newsletter") {
            for kw in newsletter_keywords {
                if subject_lower.contains(kw) {
                    score += 3.0;
                    reasons.push(format!("newsletter signal '{}'", kw));
                }
                if snippet_lower.contains(kw) {
                    score += 1.0;
                }
                if body_lower.contains(kw) {
                    score += 0.5;
                }
            }
            for d in &newsletter_domains {
                if sender_lower.contains(d) {
                    score += 3.5;
                    reasons.push(format!("newsletter/service sender '{}'", d));
                }
            }
            if sender_lower.contains("no-reply")
                || sender_lower.contains("noreply")
                || sender_lower.contains("newsletter")
                || sender_lower.contains("marketing")
                || sender_lower.contains("news@")
            {
                score += 2.5;
                reasons.push("no-reply/marketing sender".to_string());
            }
        } else if cat_name_lower.contains("personnel") || cat_name_lower.contains("personal") {
            // Catégorie par défaut ou base de contact direct
            let is_automated = sender_lower.contains("no-reply")
                || sender_lower.contains("noreply")
                || sender_lower.contains("notifications@")
                || sender_lower.contains("mailer-daemon");
            if !is_automated {
                score += 2.0;
                reasons.push("direct / non-automated contact".to_string());
            }
            if subject_lower.starts_with("re:")
                || subject_lower.starts_with("fwd:")
                || subject_lower.starts_with("tr:")
            {
                score += 2.5;
                reasons.push("active thread".to_string());
            }
        }

        scores.push((cat, score, reasons));
    }

    // Trier par score décroissant, avec bris d'égalité par priorité de catégorie
    scores.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.0.priority.cmp(&a.0.priority))
    });

    let top = &scores[0];
    let second = scores.get(1);

    let max_score = top.1;
    let second_score = second.map(|s| s.1).unwrap_or(0.0);

    // Calcul de confiance normalisé
    let (confidence, margin) = if max_score <= 0.0 {
        (0.75, 0.5)
    } else {
        let raw_conf = 0.70 + (max_score / (max_score + 2.5)) * 0.28; // entre 0.70 et 0.98
        let conf = raw_conf.min(0.98);
        let m = if max_score > 0.0 {
            (max_score - second_score).max(0.0) / (max_score + 0.5)
        } else {
            0.5
        };
        (conf, m)
    };

    // Un email n'est ambigu QUE s'il y a un réel dilemme critique entre deux catégories fortes :
    // - Les deux catégories en tête doivent avoir chacune un score élevé (>= 2.5)
    // - L'écart absolu entre la 1ère et la 2ème doit être minime (<= 0.40)
    let is_ambiguous =
        max_score >= 2.5 && second_score >= 2.5 && (max_score - second_score).abs() <= 0.40;

    let reason = if !top.2.is_empty() {
        format!("Laya score: {}", top.2.join(", "))
    } else {
        format!("Default categorization: {}", top.0.name)
    };

    LayaScoreResult {
        message_id: input.message_id.clone(),
        category: top.0.name.clone(),
        action: top.0.suggested_action.clone(),
        confidence: (confidence * 100.0).round() / 100.0,
        is_ambiguous,
        top_category: top.0.name.clone(),
        second_category: second.map(|s| s.0.name.clone()),
        margin: (margin * 100.0).round() / 100.0,
        reason,
    }
}

const DEFAULT_LAYA_ASK_URL: &str = "http://127.0.0.1:8787/ask";

fn laya_ask_url() -> String {
    std::env::var("AURAMAIL_LAYA_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_LAYA_ASK_URL.to_string())
}

/// Construit le payload JSON attendu par le microservice Laya (ModernBERT ONNX).
fn build_laya_payload(categories: &[TriageCategory], input: &LayaScoreInput) -> serde_json::Value {
    let mut criteria = serde_json::Map::new();
    let defaults = [
        (
            "Urgent",
            "needs immediate action, response required, critical deadline",
        ),
        ("Factures", "invoices, receipts, payments, billing, orders"),
        (
            "Newsletters",
            "marketing, newsletters, digests, promotional",
        ),
        (
            "Dev",
            "code, GitHub, GitLab, programming, technical commits or pull requests",
        ),
        (
            "Personnel",
            "personal communications from friends and family",
        ),
    ];
    for (name, desc) in defaults {
        criteria.insert(
            name.to_string(),
            serde_json::Value::String(desc.to_string()),
        );
    }
    for cat in categories {
        if defaults
            .iter()
            .any(|(n, _)| n.eq_ignore_ascii_case(&cat.name))
        {
            continue;
        }
        let desc = if cat.description.trim().is_empty() {
            format!("user category {}", cat.name)
        } else {
            cat.description.clone()
        };
        criteria.insert(cat.name.clone(), serde_json::Value::String(desc));
    }

    let extract: String = if input.snippet.trim().is_empty() {
        input
            .body
            .as_deref()
            .unwrap_or("")
            .chars()
            .take(1500)
            .collect()
    } else {
        input.snippet.clone()
    };

    serde_json::json!({
        "state": format!("De: {}\nObjet: {}\nExtrait: {}", input.sender, input.subject, extract),
        "questions": {
            "category": {
                "type": "choice",
                "instructions": "Which category best fits this email?",
                "criteria": criteria
            }
        }
    })
}

/// Interprète la réponse du microservice Laya.
fn parse_laya_response(
    categories: &[TriageCategory],
    input: &LayaScoreInput,
    resp: &serde_json::Value,
) -> Result<LayaScoreResult, String> {
    if resp.get("ok").and_then(|v| v.as_bool()) == Some(false) {
        return Err("Laya returned ok=false".to_string());
    }
    let ans = resp
        .get("answers")
        .and_then(|a| a.get("category"))
        .ok_or_else(|| "Invalid Laya response: missing answers.category".to_string())?;
    let choice = ans
        .get("choice")
        .and_then(|c| c.as_str())
        .ok_or_else(|| "Invalid Laya response: missing choice".to_string())?
        .to_string();

    let mut probs: Vec<(String, f64)> = ans
        .get("probabilities")
        .and_then(|p| p.as_object())
        .map(|o| {
            o.iter()
                .filter_map(|(k, v)| v.as_f64().map(|f| (k.clone(), f)))
                .collect()
        })
        .unwrap_or_default();
    probs.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    let confidence = ans
        .get("answer_confidence")
        .and_then(|c| c.as_f64())
        .or_else(|| probs.iter().find(|(k, _)| *k == choice).map(|(_, v)| *v))
        .unwrap_or(0.0);
    let max_prob = probs
        .iter()
        .find(|(k, _)| *k == choice)
        .map(|(_, v)| *v)
        .unwrap_or(confidence);
    let second = probs.iter().find(|(k, _)| *k != choice);
    let second_prob = second.map(|(_, v)| *v).unwrap_or(0.0);
    let margin = (max_prob - second_prob).max(0.0);
    let is_ambiguous = confidence < 0.70 || margin < 0.18;

    let matched = categories
        .iter()
        .find(|c| c.name.eq_ignore_ascii_case(&choice));
    let category = matched
        .map(|c| c.name.clone())
        .unwrap_or_else(|| choice.clone());
    let action = matched
        .map(|c| c.suggested_action.clone())
        .unwrap_or_else(|| "inbox".to_string());

    Ok(LayaScoreResult {
        message_id: input.message_id.clone(),
        category: category.clone(),
        action,
        confidence: (confidence * 100.0).round() / 100.0,
        is_ambiguous,
        top_category: category,
        second_category: second.map(|(k, _)| {
            categories
                .iter()
                .find(|c| c.name.eq_ignore_ascii_case(k))
                .map(|c| c.name.clone())
                .unwrap_or_else(|| k.clone())
        }),
        margin: (margin * 100.0).round() / 100.0,
        reason: "Laya neural inference (ModernBERT ONNX INT8)".to_string(),
    })
}

/// Interroge le service d'inférence Laya (ModernBERT-large ONNX INT8).
async fn query_laya_onnx(
    categories: &[TriageCategory],
    input: &LayaScoreInput,
) -> Result<LayaScoreResult, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(3500))
        .build()
        .map_err(|e| e.to_string())?;
    let payload = build_laya_payload(categories, input);
    let resp = client
        .post(laya_ask_url())
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Laya unreachable: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Laya HTTP {}", resp.status()));
    }
    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Unreadable Laya response: {}", e))?;
    parse_laya_response(categories, input, &json)
}

/// Arbitrage commun : règles strictes → Laya ONNX → fallback local déterministe.
async fn laya_arbitrate(categories: &[TriageCategory], input: &LayaScoreInput) -> LayaScoreResult {
    if let Some(dec) = evaluate_strict_rules(
        categories,
        &input.sender,
        &input.subject,
        &input.snippet,
        input.body.as_deref(),
    ) {
        return LayaScoreResult {
            message_id: input.message_id.clone(),
            category: dec.category.clone(),
            action: dec.suggested_action,
            confidence: 1.0,
            is_ambiguous: false,
            top_category: dec.category,
            second_category: None,
            margin: 1.0,
            reason: dec.summary,
        };
    }
    // 2. Moteur Laya local ultra-léger pur Rust (instantané, sans dépendance réseau)
    laya_compute_score(categories, input)
}

#[command]
pub async fn laya_score_email(input: LayaScoreInput) -> Result<LayaScoreResult, String> {
    let categories = list_triage_categories().await.unwrap_or_default();
    Ok(laya_arbitrate(&categories, &input).await)
}

#[command]
pub async fn smart_delete_email(input: SmartDeleteInput) -> Result<SmartDeleteDecision, String> {
    // Check if Laya is enabled
    let settings =
        get_ai_settings_from_db().map_err(|e| format!("Failed to read AI settings: {}", e))?;
    if !settings.enabled {
        return Err("Laya must be enabled to use smart delete".to_string());
    }

    // Construct LayaScoreInput from input and call existing local laya_arbitrate/laya_compute_score
    let laya_input = LayaScoreInput {
        message_id: input.message_id,
        sender: input.sender,
        subject: input.subject,
        snippet: input.snippet,
        body: input.body,
    };

    let categories = list_triage_categories().await.unwrap_or_default();
    let scored = laya_arbitrate(&categories, &laya_input).await;

    // Check if should auto delete
    let auto_delete = should_auto_delete(scored.confidence, scored.is_ambiguous, &scored.category);

    if !auto_delete {
        Ok(SmartDeleteDecision {
            thread_id: input.thread_id,
            category: scored.category.clone(),
            confidence: scored.confidence,
            action: scored.action.clone(),
            status: "review".to_string(),
            reason: format!(
                "Confidence: {:.2}, Category: {}, Not auto-deleting: ambiguous={}",
                scored.confidence, scored.category, scored.is_ambiguous
            ),
        })
    } else {
        // Call existing gmail_update_thread to move to trash
        let thread_id_val = input.thread_id.clone();
        match gmail_update_thread(
            input.account_id,
            input.thread_id.clone(),
            "trash".to_string(),
            None,
        )
        .await
        {
            Ok(_) => Ok(SmartDeleteDecision {
                thread_id: thread_id_val,
                category: scored.category,
                confidence: scored.confidence,
                action: scored.action,
                status: "deleted".to_string(),
                reason: "Auto-deleted based on high confidence and safe category".to_string(),
            }),
            Err(e) => {
                // On failure return status review with reason (never deleted on error)
                Err(format!("Failed to move to trash: {}", e))
            }
        }
    }
}

#[command]
pub async fn get_triaged_message_ids(account_id: String) -> Result<Vec<String>, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare("SELECT message_id FROM triaged_email_records WHERE account_id = ?1")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![account_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut ids = Vec::new();
    for id_res in rows {
        ids.push(id_res.map_err(|e| e.to_string())?);
    }
    Ok(ids)
}

#[command]
pub async fn mark_email_triaged(
    account_id: String,
    message_id: String,
    thread_id: Option<String>,
    sender: String,
    subject: Option<String>,
    category: String,
    action: String,
    confidence: Option<f64>,
) -> Result<(), String> {
    let conn = open_db()?;
    let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
    conn.execute(
        r#"
        INSERT OR REPLACE INTO triaged_email_records
        (account_id, message_id, thread_id, sender, subject, category, action, confidence, triaged_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, CURRENT_TIMESTAMP)
        "#,
        params![
            account_id,
            message_id,
            thread_id,
            sender,
            subject.unwrap_or_default(),
            category,
            action,
            confidence.unwrap_or(1.0),
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

static TRIAGE_SEMAPHORE: std::sync::OnceLock<std::sync::Arc<tokio::sync::Semaphore>> =
    std::sync::OnceLock::new();

fn get_triage_semaphore() -> std::sync::Arc<tokio::sync::Semaphore> {
    TRIAGE_SEMAPHORE
        .get_or_init(|| std::sync::Arc::new(tokio::sync::Semaphore::new(1)))
        .clone()
}

/// Strips residual HTML tags and normalizes whitespace into a concise excerpt
/// suitable for `auradecision-v3`.
pub fn clean_email_excerpt(snippet: &str, body: &str) -> String {
    static HTML_TAG_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static WS_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();

    let html_re = HTML_TAG_RE.get_or_init(|| regex::Regex::new(r"<[^>]+>").unwrap());
    let ws_re = WS_RE.get_or_init(|| regex::Regex::new(r"\s+").unwrap());

    let raw = if !body.trim().is_empty() {
        body
    } else {
        snippet
    };
    let no_html = html_re.replace_all(raw, " ");
    let collapsed = ws_re.replace_all(&no_html, " ");
    collapsed.trim().chars().take(1800).collect()
}

/// Builds the exact 5-line single-turn user prompt expected by `auradecision-v3`,
/// bounding the cleaned body excerpt to the first 600 useful characters to keep
/// CPU inference latency under 2 seconds.
pub fn build_auradecision_user_prompt(
    email_date: Option<&str>,
    sender: &str,
    subject: &str,
    snippet: &str,
    body: &str,
) -> String {
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let received = email_date
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .unwrap_or(today.as_str());
    let cleaned = clean_email_excerpt(snippet, body);
    let truncated_content: String = cleaned.chars().take(600).collect();
    format!(
        "Date du jour : {}\nDate de réception : {}\nExpéditeur : {}\nObjet : {}\nContenu : {}",
        today,
        received,
        sender.trim(),
        subject.trim(),
        truncated_content
    )
}

/// Strictly parses an ISO calendar date (`YYYY-MM-DD`, optionally followed by `'T'` or `' '`
/// and a time component), rejecting impossible calendar dates such as `"2026-11-35"` or
/// non-leap `"2026-02-29"` as well as trailing non-ISO suffixes.
pub fn parse_strict_iso_date(raw: &str) -> Option<chrono::NaiveDate> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("null")
        || trimmed.eq_ignore_ascii_case("none")
    {
        return None;
    }
    if trimmed.len() < 10 || !trimmed.is_char_boundary(10) {
        return None;
    }
    if trimmed.len() > 10 && !matches!(trimmed.as_bytes()[10], b'T' | b' ') {
        return None;
    }
    let date_part = &trimmed[..10];
    let bytes = date_part.as_bytes();
    if bytes[4] != b'-'
        || bytes[7] != b'-'
        || !bytes[0..4].iter().all(u8::is_ascii_digit)
        || !bytes[5..7].iter().all(u8::is_ascii_digit)
        || !bytes[8..10].iter().all(u8::is_ascii_digit)
    {
        return None;
    }
    chrono::NaiveDate::parse_from_str(date_part, "%Y-%m-%d").ok()
}

/// Parses an email's reference reception date (`YYYY-MM-DD`, RFC 3339, RFC 2822, SQL datetime,
/// or Unix epoch timestamp in seconds/milliseconds) into a `chrono::NaiveDate`.
pub fn parse_email_reference_date(email_date: Option<&str>) -> Option<chrono::NaiveDate> {
    let trimmed = email_date?.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.date_naive());
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc2822(trimmed) {
        return Some(dt.date_naive());
    }
    if let Some(date) = parse_strict_iso_date(trimmed) {
        return Some(date);
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S") {
        return Some(dt.date());
    }
    if trimmed.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(ts) = trimmed.parse::<i64>() {
            if ts >= 1_000_000_000_000 {
                return chrono::DateTime::from_timestamp_millis(ts).map(|dt| dt.date_naive());
            }
            if ts >= 1_000_000_000 {
                return chrono::DateTime::from_timestamp(ts, 0).map(|dt| dt.date_naive());
            }
        }
    }
    None
}

fn extract_year_from_date_str(date_str: &str) -> Option<i32> {
    use chrono::Datelike;
    static YEAR_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();

    let trimmed = date_str.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(d) = parse_email_reference_date(Some(trimmed)) {
        let year = d.year();
        if (1970..=2100).contains(&year) {
            return Some(year);
        }
    }
    if let Some(prefix) = trimmed.get(0..4) {
        if let Ok(year) = prefix.parse::<i32>() {
            if (1970..=2100).contains(&year) {
                return Some(year);
            }
        }
    }
    let year_re = YEAR_RE.get_or_init(|| regex::Regex::new(r"\b(19\d{2}|20\d{2})\b").unwrap());
    year_re
        .find(trimmed)
        .and_then(|m| m.as_str().parse::<i32>().ok())
        .filter(|y| (1970..=2100).contains(y))
}

fn map_weekday_name(raw: &str) -> Option<chrono::Weekday> {
    match raw.to_lowercase().as_str() {
        "lundi" | "monday" => Some(chrono::Weekday::Mon),
        "mardi" | "tuesday" => Some(chrono::Weekday::Tue),
        "mercredi" | "wednesday" => Some(chrono::Weekday::Wed),
        "jeudi" | "thursday" => Some(chrono::Weekday::Thu),
        "vendredi" | "friday" => Some(chrono::Weekday::Fri),
        "samedi" | "saturday" => Some(chrono::Weekday::Sat),
        "dimanche" | "sunday" => Some(chrono::Weekday::Sun),
        _ => None,
    }
}

fn compute_relative_deadline_in_text(
    ref_date: chrono::NaiveDate,
    text: &str,
) -> Option<chrono::NaiveDate> {
    use chrono::Datelike;

    static NUMERIC_REL_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static AFTER_TOMORROW_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static TOMORROW_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static NEXT_WEEKDAY_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static NEXT_WEEK_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static NEXT_MONTH_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();

    if text.trim().is_empty() {
        return None;
    }

    let numeric_re = NUMERIC_REL_RE.get_or_init(|| {
        regex::Regex::new(
            r"(?i)\b(?:dans|d['’]ici(?:\s+[àa])?|sous|in|within)\s+(?:(\d+)\s*|(un|une)\s+)(jours?|j|semaines?|mois|days?|weeks?|months?)\b",
        )
        .expect("Valid relative offset regex")
    });
    let after_tomorrow_re = AFTER_TOMORROW_RE.get_or_init(|| {
        regex::Regex::new(r"(?i)\bapr[èe]s[\s-]+demain\b").expect("Valid after-tomorrow regex")
    });
    let tomorrow_re = TOMORROW_RE
        .get_or_init(|| regex::Regex::new(r"(?i)\b(?:demain|tomorrow)\b").expect("Valid tomorrow regex"));
    let next_weekday_re = NEXT_WEEKDAY_RE.get_or_init(|| {
        regex::Regex::new(
            r"(?i)\b(?:(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+prochaine?|next\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b",
        )
        .expect("Valid next weekday regex")
    });
    let next_week_re = NEXT_WEEK_RE.get_or_init(|| {
        regex::Regex::new(r"(?i)\b(?:semaine\s+prochaine|next\s+week)\b")
            .expect("Valid next week regex")
    });
    let next_month_re = NEXT_MONTH_RE.get_or_init(|| {
        regex::Regex::new(r"(?i)\b(?:mois\s+prochain|next\s+month)\b")
            .expect("Valid next month regex")
    });

    let mut candidates: Vec<(usize, u8, chrono::NaiveDate)> = Vec::new();

    for cap in numeric_re.captures_iter(text) {
        let Some(whole) = cap.get(0) else {
            continue;
        };
        let n: Option<u64> = if let Some(num) = cap.get(1) {
            num.as_str().parse::<u64>().ok()
        } else if cap.get(2).is_some() {
            Some(1)
        } else {
            None
        };
        let Some(n) = n.filter(|&v| v > 0) else {
            continue;
        };
        let Some(unit_m) = cap.get(3) else {
            continue;
        };
        let computed = match unit_m.as_str().to_lowercase().as_str() {
            "j" | "jour" | "jours" | "day" | "days" if (1..=3650).contains(&n) => {
                ref_date.checked_add_days(chrono::Days::new(n))
            }
            "semaine" | "semaines" | "week" | "weeks" if (1..=520).contains(&n) => n
                .checked_mul(7)
                .and_then(|days| ref_date.checked_add_days(chrono::Days::new(days))),
            "mois" | "month" | "months" if (1..=120).contains(&n) => u32::try_from(n)
                .ok()
                .and_then(|months| ref_date.checked_add_months(chrono::Months::new(months))),
            _ => None,
        };
        if let Some(date) = computed {
            candidates.push((whole.start(), 0, date));
        }
    }

    if let Some(m) = after_tomorrow_re.find(text) {
        if let Some(date) = ref_date.checked_add_days(chrono::Days::new(2)) {
            candidates.push((m.start(), 1, date));
        }
    }

    if let Some(m) = tomorrow_re.find(text) {
        if let Some(date) = ref_date.checked_add_days(chrono::Days::new(1)) {
            candidates.push((m.start(), 2, date));
        }
    }

    for cap in next_weekday_re.captures_iter(text) {
        let Some(whole) = cap.get(0) else {
            continue;
        };
        let weekday_str = cap.get(1).or_else(|| cap.get(2)).map(|m| m.as_str());
        if let Some(target) = weekday_str.and_then(map_weekday_name) {
            let delta = (target.num_days_from_monday() as i64
                - ref_date.weekday().num_days_from_monday() as i64)
                .rem_euclid(7);
            let offset = if delta == 0 { 7 } else { delta } as u64;
            if let Some(date) = ref_date.checked_add_days(chrono::Days::new(offset)) {
                candidates.push((whole.start(), 3, date));
                break;
            }
        }
    }

    if let Some(m) = next_week_re.find(text) {
        if let Some(date) = ref_date.checked_add_days(chrono::Days::new(7)) {
            candidates.push((m.start(), 4, date));
        }
    }

    if let Some(m) = next_month_re.find(text) {
        if let Some(date) = ref_date.checked_add_months(chrono::Months::new(1)) {
            candidates.push((m.start(), 4, date));
        }
    }

    candidates
        .into_iter()
        .min_by_key(|(start, prio, _)| (*start, *prio))
        .map(|(_, _, date)| date)
}

/// Deterministically resolves relative deadline expressions (`dans N jours`, `d'ici N jours`,
/// `dans N semaines`, `dans N mois`, `demain`, `après-demain`, `lundi..dimanche prochain`,
/// `semaine prochaine`, `mois prochain`) against the email's received date using `chrono::NaiveDate`.
pub fn compute_relative_deadline(
    email_date: Option<&str>,
    subject: &str,
    body: &str,
) -> Option<String> {
    let ref_date = parse_email_reference_date(email_date)
        .unwrap_or_else(|| chrono::Local::now().date_naive());
    compute_relative_deadline_in_text(ref_date, subject)
        .or_else(|| compute_relative_deadline_in_text(ref_date, body))
        .map(|d| d.format("%Y-%m-%d").to_string())
}

/// Returns `true` only if the email subject or body contains an explicit temporal cue
/// (day/month digits, month names, weekday names, or relative/deadline keywords).
pub fn email_has_temporal_cue(subject: &str, body: &str) -> bool {
    static TEMPORAL_CUE_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = TEMPORAL_CUE_RE.get_or_init(|| {
        regex::Regex::new(
            r#"(?ix)
            \b20\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])\b
            | \b(?:0?[1-9]|[12]\d|3[01])[/.-](?:0?[1-9]|1[0-2])(?:[/.-](?:20\d{2}|\d{2}))?\b
            | \b(?:le|du|au|jusqu['’]au|avant\s+le|pour\s+le|d['’]ici\s+le)\s+(?:[1-9]|[12]\d|3[01])(?:er)?\b
            | \b(?:dans|d['’]ici(?:\s+[àa])?|sous|in|within)\s+(?:un|une|\d+)\s*(?:jours?|j|semaines?|heures?|h|mois|days?|weeks?|hours?|hrs?|months?)\b
            | \b\d+\s*(?:jours?|semaines?|days?|weeks?)\b
            | \b(?:24|48|72)\s*h(?:eures?)?\b
            | \b(?:avant|d['’]ici|jusqu['’]à|before|by)\s+(?:\d{1,2}\s*h(?:\d{2})?|\d{1,2}:\d{2}|minuit|midi|midnight|noon)\b
            | \bà\s+minuit\b
            | \b(?:janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\b
            | \b(?:[1-9]|[12]\d|3[01])(?:er)?\s*(?:janv?\.?|févr?\.?|fevr?\.?|avr\.?|juil\.?|sept?\.?|oct\.?|nov\.?|déc\.?|dec\.?)\b
            | \b(?:january|february|march|april|june|july|august|september|october|november|december)\b
            | \b(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\.?\b
            | \b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b
            | \b(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b
            | \b(?:aujourd['’]hui|apr[èe]s[\s-]+demain|demain|ce\s+soir|cette\s+semaine|semaine\s+prochaine|mois\s+prochain|fin\s+de\s+semaine|fin\s+du\s+mois|today|tomorrow|tonight|this\s+week|next\s+week|next\s+month|end\s+of\s+(?:day|week|month)|eod|eow|avant\s+le|d['’]ici|jusqu['’]au|jusqu['’]à|pour\s+le|échéance|echeance|date\s+limite|limite|expiration|expire|expirera|expiré|deadline|due\s+date|due\s+by|due\s+on|expires|expiring|valid\s+until|valable\s+jusqu|clôture|cloture|rendez-vous|rdv)\b
            "#,
        )
        .expect("Valid temporal cue regex")
    });
    let combined = format!("{}\n{}", subject, body);
    re.is_match(&combined)
}

/// Deterministic anti-hallucination filter for `auradecision-v3` deadlines:
/// 1. Rejects non-calendar or malformed dates (e.g. `"2026-11-35"`).
/// 2. Rejects deadlines whose year precedes the email's received year.
/// 3. Rejects deadlines when the email subject/body lacks any real temporal cue.
pub fn filter_hallucinated_deadline(
    raw_deadline: Option<&str>,
    email_date: Option<&str>,
    subject: &str,
    body: &str,
) -> Option<String> {
    use chrono::Datelike;

    let trimmed = raw_deadline?.trim();
    let parsed_date = parse_strict_iso_date(trimmed)?;
    let deadline_year = parsed_date.year();
    let normalized_str = parsed_date.format("%Y-%m-%d").to_string();

    let received_year = email_date
        .and_then(extract_year_from_date_str)
        .unwrap_or_else(|| chrono::Local::now().year());

    if deadline_year < received_year {
        return None;
    }
    if !email_has_temporal_cue(subject, body) {
        return None;
    }

    Some(normalized_str)
}

/// Unified `auradecision-v3` deadline resolver:
/// - Forces `None` for non-`urgent` tags.
/// - Recomputes relative deadlines deterministically in Rust via `chrono::NaiveDate`.
/// - Falls back to strict calendar + anti-hallucination validation on the model's date.
pub fn resolve_auradecision_deadline(
    tag: &str,
    raw_deadline: Option<&str>,
    email_date: Option<&str>,
    subject: &str,
    body: &str,
) -> Option<String> {
    if !tag.eq_ignore_ascii_case("urgent") {
        return None;
    }
    if let Some(computed) = compute_relative_deadline(email_date, subject, body) {
        return filter_hallucinated_deadline(Some(&computed), email_date, subject, body);
    }
    filter_hallucinated_deadline(raw_deadline, email_date, subject, body)
}

/// Clears invalid calendar deadlines (e.g. `2026-11-35`) and legacy `2023-*`/`2024-*`
/// deadlines on a given SQLite connection.
pub fn purge_invalid_and_legacy_deadlines_on_conn(
    conn: &rusqlite::Connection,
) -> Result<usize, String> {
    use chrono::Datelike;

    let to_purge: Vec<i64> = {
        let mut stmt = conn
            .prepare("SELECT rowid, deadline FROM triaged_email_records WHERE deadline IS NOT NULL")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        rows.filter_map(Result::ok)
            .filter_map(|(rowid, dl)| {
                let invalid_or_legacy = match parse_strict_iso_date(&dl) {
                    None => true,
                    Some(parsed) => parsed.year() <= 2024,
                };
                invalid_or_legacy.then_some(rowid)
            })
            .collect()
    };

    let mut cleaned = 0_usize;
    for rowid in to_purge {
        cleaned += conn
            .execute(
                "UPDATE triaged_email_records SET deadline = NULL WHERE rowid = ?1",
                params![rowid],
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(cleaned)
}

/// Clears invalid calendar deadlines and legacy `2023-*`/`2024-*` deadlines in the application DB.
pub fn purge_invalid_and_legacy_deadlines() -> Result<usize, String> {
    let conn = open_db()?;
    purge_invalid_and_legacy_deadlines_on_conn(&conn)
}

/// Clears hallucinated/legacy deadlines on a given SQLite connection.
pub fn purge_hallucinated_2023_deadlines_on_conn(
    conn: &rusqlite::Connection,
) -> Result<usize, String> {
    purge_invalid_and_legacy_deadlines_on_conn(conn)
}

/// Clears hallucinated/legacy deadlines in the application SQLite database.
pub fn purge_hallucinated_2023_deadlines() -> Result<usize, String> {
    purge_invalid_and_legacy_deadlines()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LearnedTriageRule {
    pub id: String,
    pub account_id: String,
    pub rule_type: String,
    pub pattern: String,
    pub target_category: String,
    pub source: String,
    pub hit_count: i64,
    pub confirmations: i64,
    pub enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LearnedRuleMatch {
    pub rule_id: String,
    pub rule_type: String,
    pub pattern: String,
    pub target_category: String,
    pub source: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LearnedTriageRulesResponse {
    pub rules: Vec<LearnedTriageRule>,
    pub rules_hits_total: i64,
    pub ollama_calls_saved: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertLearnedRuleInput {
    pub id: Option<String>,
    pub account_id: Option<String>,
    pub rule_type: String,
    pub pattern: String,
    pub target_category: String,
    pub source: Option<String>,
    pub enabled: Option<bool>,
}

/// Normalizes category labels used in `learned_triage_rules` to canonical triage tags.
pub fn normalize_rule_category(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    match lower.as_str() {
        "newsletter" | "newsletters" | "infolettre" => "newsletter".to_string(),
        "perso" | "personnel" | "personal" => "perso".to_string(),
        "urgent" => "urgent".to_string(),
        "phishing" => "phishing".to_string(),
        _ => lower,
    }
}

/// Returns `true` only when the email subject or body contains a strong deadline signal
/// (relative offset such as `dans 8 jours` / `demain` / `lundi prochain`, or explicit
/// deadline keywords like `échéance`, `date limite`, `deadline`, `avant le 25`, `sous 48h`).
/// Generic month or weekday names (e.g. `"Édition de novembre"`) do not trigger this.
pub fn email_has_strong_deadline_cue(subject: &str, body: &str) -> bool {
    static STRONG_DEADLINE_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let probe_date = chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
    if compute_relative_deadline_in_text(probe_date, subject).is_some()
        || compute_relative_deadline_in_text(probe_date, body).is_some()
    {
        return true;
    }
    let re = STRONG_DEADLINE_RE.get_or_init(|| {
        regex::Regex::new(
            r#"(?ix)\b(?:
                échéance
                | echeance
                | date\s+limite
                | deadline
                | due\s+date
                | due\s+by
                | due\s+on
                | avant\s+le\s+(?:[1-9]|[12]\d|3[01])
                | d['’]ici\s+le\s+(?:[1-9]|[12]\d|3[01])
                | jusqu['’]au\s+(?:[1-9]|[12]\d|3[01])
                | pour\s+le\s+(?:[1-9]|[12]\d|3[01])
                | à\s+régler\s+avant
                | a\s+regler\s+avant
                | à\s+rendre\s+(?:avant|le|pour)
                | a\s+rendre\s+(?:avant|le|pour)
                | expire\s+(?:le|dans)
                | expirera\s+(?:le|dans)
                | dernier\s+délai
                | dernier\s+delai
                | (?:sous|dans)\s+(?:24|48|72)\s*h
            )\b"#,
        )
        .expect("Valid strong deadline regex")
    });
    let combined = format!("{}\n{}", subject, body);
    re.is_match(&combined)
}

/// Evaluates enabled local triage rules against an email in priority order:
/// `user` > `auto_learned` > `seed`, and `sender` > `domain` > `keyword`.
pub fn evaluate_learned_rules(
    conn: &rusqlite::Connection,
    account_id: &str,
    sender: &str,
    subject: &str,
    body: &str,
) -> Option<LearnedRuleMatch> {
    let clean_sender = extract_clean_email(sender);
    let sender_domain = extract_domain(&clean_sender);
    let haystack = format!("{}\n{}", subject, body).to_lowercase();

    let mut stmt = conn
        .prepare(
            r#"
            SELECT id, rule_type, pattern, target_category, source
            FROM learned_triage_rules
            WHERE enabled = 1
              AND (account_id = ?1 OR account_id = '')
            ORDER BY
                CASE source WHEN 'user' THEN 0 WHEN 'auto_learned' THEN 1 ELSE 2 END ASC,
                CASE rule_type WHEN 'sender' THEN 0 WHEN 'domain' THEN 1 ELSE 2 END ASC,
                CASE WHEN account_id = ?1 AND account_id != '' THEN 0 ELSE 1 END ASC,
                hit_count DESC,
                updated_at DESC
            "#,
        )
        .ok()?;

    let rows = stmt
        .query_map(params![account_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .ok()?;

    for row in rows.filter_map(Result::ok) {
        let (rule_id, rule_type, raw_pattern, target_category, source) = row;
        let pat = raw_pattern.trim().to_lowercase();
        if pat.is_empty() {
            continue;
        }
        let matched = match rule_type.as_str() {
            "sender" => {
                !clean_sender.is_empty() && (clean_sender == pat || clean_sender.contains(&pat))
            }
            "domain" => {
                let dom_pat = pat.trim_start_matches('@');
                sender_domain
                    .as_deref()
                    .map(|d| d == dom_pat || d.ends_with(&format!(".{dom_pat}")))
                    .unwrap_or(false)
            }
            "keyword" => haystack.contains(&pat),
            _ => false,
        };
        if matched {
            let reason = format!("Local rule ({}) : {}", source, raw_pattern.trim());
            return Some(LearnedRuleMatch {
                rule_id,
                rule_type,
                pattern: raw_pattern,
                target_category: normalize_rule_category(&target_category),
                source,
                reason,
            });
        }
    }

    None
}

/// Increments `hit_count` and touches `updated_at` for a matched local triage rule.
pub fn record_learned_rule_hit_on_conn(
    conn: &rusqlite::Connection,
    rule_id: &str,
) -> Result<(), String> {
    conn.execute(
        "UPDATE learned_triage_rules SET hit_count = hit_count + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?1",
        params![rule_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Stage 1 deterministic triage entry point:
/// 1. Defers to `auradecision-v3` if the email has a strong deadline cue.
/// 2. Evaluates `learned_triage_rules` (`user` > `auto_learned` > `seed`).
/// 3. Increments `hit_count` on match and returns the local classification.
pub fn try_triage_with_local_rules_on_conn(
    conn: &rusqlite::Connection,
    account_id: &str,
    sender: &str,
    subject: &str,
    body: &str,
) -> Option<LearnedRuleMatch> {
    if email_has_strong_deadline_cue(subject, body) {
        return None;
    }
    let matched = evaluate_learned_rules(conn, account_id, sender, subject, body)?;
    let _ = record_learned_rule_hit_on_conn(conn, &matched.rule_id);
    Some(matched)
}

fn upsert_learned_rule_with_confirmations_on_conn(
    conn: &rusqlite::Connection,
    input: &UpsertLearnedRuleInput,
    confirmations: i64,
) -> Result<LearnedTriageRule, String> {
    let rule_type = input.rule_type.trim().to_lowercase();
    if !matches!(rule_type.as_str(), "sender" | "domain" | "keyword") {
        return Err(format!("Invalid rule type: {}", input.rule_type));
    }

    let mut pattern = input.pattern.trim().to_lowercase();
    if rule_type == "domain" {
        pattern = pattern.trim_start_matches('@').to_string();
    } else if rule_type == "sender" && pattern.contains('<') {
        pattern = extract_clean_email(&pattern);
    }
    if pattern.is_empty() {
        return Err("Rule pattern cannot be empty".to_string());
    }

    let target_category = normalize_rule_category(&input.target_category);
    if target_category.is_empty() {
        return Err("Target category cannot be empty".to_string());
    }

    let source = input
        .source
        .as_deref()
        .unwrap_or("user")
        .trim()
        .to_lowercase();
    if !matches!(source.as_str(), "user" | "auto_learned" | "seed") {
        return Err(format!("Invalid rule source: {source}"));
    }

    let account_id = input.account_id.as_deref().unwrap_or("").trim().to_string();
    let enabled = input.enabled.unwrap_or(true);
    let rule_id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| format!("rule-{}", uuid::Uuid::new_v4()));

    if input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some()
    {
        let existing_source: Option<String> = conn
            .query_row(
                "SELECT source FROM learned_triage_rules WHERE id = ?1",
                params![rule_id],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);
        if let Some(src) = existing_source {
            if src == "user" && source != "user" {
                return query_learned_rule_by_id(conn, &rule_id);
            }
            conn.execute(
                r#"
                UPDATE learned_triage_rules
                SET account_id = ?1,
                    rule_type = ?2,
                    pattern = ?3,
                    target_category = ?4,
                    source = ?5,
                    confirmations = MAX(confirmations, ?6),
                    enabled = ?7,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?8
                "#,
                params![
                    account_id,
                    rule_type,
                    pattern,
                    target_category,
                    source,
                    confirmations.max(1),
                    enabled,
                    rule_id,
                ],
            )
            .map_err(|e| e.to_string())?;
            return query_learned_rule_by_id(conn, &rule_id);
        }
    }

    conn.execute(
        r#"
        INSERT INTO learned_triage_rules (
            id, account_id, rule_type, pattern, target_category, source,
            hit_count, confirmations, enabled, created_at, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT(account_id, rule_type, pattern) DO UPDATE SET
            target_category = excluded.target_category,
            source = excluded.source,
            confirmations = MAX(learned_triage_rules.confirmations, excluded.confirmations),
            enabled = excluded.enabled,
            updated_at = CURRENT_TIMESTAMP
        WHERE learned_triage_rules.source != 'user' OR excluded.source = 'user'
        "#,
        params![
            rule_id,
            account_id,
            rule_type,
            pattern,
            target_category,
            source,
            confirmations.max(1),
            enabled,
        ],
    )
    .map_err(|e| e.to_string())?;

    conn.query_row(
        r#"
        SELECT id, account_id, rule_type, pattern, target_category, source,
               hit_count, confirmations, enabled,
               COALESCE(CAST(created_at AS TEXT), ''),
               COALESCE(CAST(updated_at AS TEXT), '')
        FROM learned_triage_rules
        WHERE account_id = ?1 AND rule_type = ?2 AND pattern = ?3
        LIMIT 1
        "#,
        params![account_id, rule_type, pattern],
        row_to_learned_rule,
    )
    .map_err(|e| e.to_string())
}

fn row_to_learned_rule(r: &rusqlite::Row<'_>) -> rusqlite::Result<LearnedTriageRule> {
    Ok(LearnedTriageRule {
        id: r.get(0)?,
        account_id: r.get(1)?,
        rule_type: r.get(2)?,
        pattern: r.get(3)?,
        target_category: r.get(4)?,
        source: r.get(5)?,
        hit_count: r.get(6)?,
        confirmations: r.get(7)?,
        enabled: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
    })
}

fn query_learned_rule_by_id(
    conn: &rusqlite::Connection,
    id: &str,
) -> Result<LearnedTriageRule, String> {
    conn.query_row(
        r#"
        SELECT id, account_id, rule_type, pattern, target_category, source,
               hit_count, confirmations, enabled,
               COALESCE(CAST(created_at AS TEXT), ''),
               COALESCE(CAST(updated_at AS TEXT), '')
        FROM learned_triage_rules
        WHERE id = ?1
        LIMIT 1
        "#,
        params![id],
        row_to_learned_rule,
    )
    .map_err(|e| e.to_string())
}

/// Inserts or updates a rule in `learned_triage_rules`.
/// `auto_learned` rules never overwrite an existing `user` rule.
pub fn upsert_learned_rule_on_conn(
    conn: &rusqlite::Connection,
    input: &UpsertLearnedRuleInput,
) -> Result<LearnedTriageRule, String> {
    upsert_learned_rule_with_confirmations_on_conn(conn, input, 1)
}

fn sync_category_rules_to_learned_on_conn(
    conn: &rusqlite::Connection,
    category_name: &str,
    strict_senders: &str,
    strict_keywords: &str,
) {
    let target_cat = normalize_rule_category(category_name);
    if target_cat.is_empty() {
        return;
    }
    for raw_sender in strict_senders.split(',') {
        let pat = raw_sender.trim().to_lowercase();
        if pat.is_empty() {
            continue;
        }
        let rule_type = if pat.contains('@') { "sender" } else { "domain" };
        let _ = upsert_learned_rule_on_conn(
            conn,
            &UpsertLearnedRuleInput {
                id: None,
                account_id: Some(String::new()),
                rule_type: rule_type.to_string(),
                pattern: pat,
                target_category: target_cat.clone(),
                source: Some("user".to_string()),
                enabled: Some(true),
            },
        );
    }
    for raw_kw in strict_keywords.split(',') {
        let kw = raw_kw.trim().to_lowercase();
        if kw.is_empty() {
            continue;
        }
        let _ = upsert_learned_rule_on_conn(
            conn,
            &UpsertLearnedRuleInput {
                id: None,
                account_id: Some(String::new()),
                rule_type: "keyword".to_string(),
                pattern: kw,
                target_category: target_cat.clone(),
                source: Some("user".to_string()),
                enabled: Some(true),
            },
        );
    }
}

/// Self-distillation: promotes a sender or non-generic domain to an `'auto_learned'` rule
/// once `auradecision-v3` classifies 3 consecutive messages from it into the exact same
/// category without any deadline.
pub fn maybe_auto_learn_rule_from_decision_on_conn(
    conn: &rusqlite::Connection,
    account_id: &str,
    sender: &str,
    tag: &str,
    deadline: Option<&str>,
) -> Result<Option<LearnedTriageRule>, String> {
    if deadline
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .is_some()
    {
        return Ok(None);
    }

    let normalized_tag = normalize_rule_category(tag);
    if normalized_tag.is_empty() {
        return Ok(None);
    }

    let clean_sender = extract_clean_email(sender);
    if !clean_sender.contains('@') {
        return Ok(None);
    }

    let domain_opt = extract_domain(&clean_sender);
    let (rule_type, pattern) = match domain_opt {
        Some(ref domain) if !PUBLIC_WEBMAILS.contains(&domain.as_str()) => {
            ("domain", domain.clone())
        }
        _ => ("sender", clean_sender.clone()),
    };

    let has_user_rule: bool = conn
        .query_row(
            "SELECT 1 FROM learned_triage_rules WHERE (account_id = ?1 OR account_id = '') AND rule_type = ?2 AND pattern = ?3 AND source = 'user' LIMIT 1",
            params![account_id, rule_type, pattern],
            |_| Ok(()),
        )
        .is_ok();
    if has_user_rule {
        return Ok(None);
    }

    let mut stmt = conn
        .prepare(
            "SELECT sender, category, deadline FROM triaged_email_records WHERE account_id = ?1 ORDER BY triaged_at DESC, id DESC LIMIT 100",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![account_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?;

    let matching: Vec<(String, Option<String>)> = rows
        .filter_map(Result::ok)
        .filter(|(row_sender, _, _)| {
            let row_clean = extract_clean_email(row_sender);
            if rule_type == "domain" {
                extract_domain(&row_clean).as_deref() == Some(pattern.as_str())
            } else {
                row_clean == pattern
            }
        })
        .map(|(_, cat, dl)| (cat, dl))
        .take(3)
        .collect();

    if matching.len() < 3 {
        return Ok(None);
    }

    let all_consistent_without_deadline = matching.iter().all(|(cat, dl)| {
        normalize_rule_category(cat) == normalized_tag
            && dl.as_deref().map(str::trim).filter(|d| !d.is_empty()).is_none()
    });
    if !all_consistent_without_deadline {
        return Ok(None);
    }

    let rule = upsert_learned_rule_with_confirmations_on_conn(
        conn,
        &UpsertLearnedRuleInput {
            id: None,
            account_id: Some(account_id.to_string()),
            rule_type: rule_type.to_string(),
            pattern,
            target_category: normalized_tag,
            source: Some("auto_learned".to_string()),
            enabled: Some(true),
        },
        3,
    )?;
    Ok(Some(rule))
}

#[command]
pub async fn get_learned_triage_rules(
    account_id: Option<String>,
) -> Result<LearnedTriageRulesResponse, String> {
    let conn = open_db()?;
    let acc_filter = account_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let rules: Vec<LearnedTriageRule> = if let Some(ref acc) = acc_filter {
        let mut stmt = conn
            .prepare(
                r#"
                SELECT id, account_id, rule_type, pattern, target_category, source,
                       hit_count, confirmations, enabled,
                       COALESCE(CAST(created_at AS TEXT), ''),
                       COALESCE(CAST(updated_at AS TEXT), '')
                FROM learned_triage_rules
                WHERE account_id = ?1 OR account_id = ''
                ORDER BY
                    CASE source WHEN 'user' THEN 0 WHEN 'auto_learned' THEN 1 ELSE 2 END ASC,
                    hit_count DESC,
                    updated_at DESC
                "#,
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![acc], row_to_learned_rule)
            .map_err(|e| e.to_string())?;
        rows.filter_map(Result::ok).collect()
    } else {
        let mut stmt = conn
            .prepare(
                r#"
                SELECT id, account_id, rule_type, pattern, target_category, source,
                       hit_count, confirmations, enabled,
                       COALESCE(CAST(created_at AS TEXT), ''),
                       COALESCE(CAST(updated_at AS TEXT), '')
                FROM learned_triage_rules
                ORDER BY
                    CASE source WHEN 'user' THEN 0 WHEN 'auto_learned' THEN 1 ELSE 2 END ASC,
                    hit_count DESC,
                    updated_at DESC
                "#,
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], row_to_learned_rule)
            .map_err(|e| e.to_string())?;
        rows.filter_map(Result::ok).collect()
    };

    let rules_hits_total: i64 = rules.iter().map(|r| r.hit_count).sum();
    let local_triaged_count: i64 = if let Some(ref acc) = acc_filter {
        conn.query_row(
            "SELECT COUNT(*) FROM triaged_email_records WHERE account_id = ?1 AND (triage_reason LIKE 'Local rule%' OR triage_reason LIKE 'Règle locale%')",
            params![acc],
            |r| r.get(0),
        )
        .unwrap_or(0)
    } else {
        conn.query_row(
            "SELECT COUNT(*) FROM triaged_email_records WHERE (triage_reason LIKE 'Local rule%' OR triage_reason LIKE 'Règle locale%')",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0)
    };

    Ok(LearnedTriageRulesResponse {
        rules,
        rules_hits_total,
        ollama_calls_saved: rules_hits_total.max(local_triaged_count),
    })
}

#[command]
pub async fn upsert_learned_triage_rule(
    input: UpsertLearnedRuleInput,
) -> Result<LearnedTriageRule, String> {
    let conn = open_db()?;
    upsert_learned_rule_on_conn(&conn, &input)
}

#[command]
pub async fn toggle_learned_triage_rule(id: String, enabled: bool) -> Result<(), String> {
    let conn = open_db()?;
    let affected = conn
        .execute(
            "UPDATE learned_triage_rules SET enabled = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2",
            params![enabled, id],
        )
        .map_err(|e| e.to_string())?;
    if affected == 0 {
        return Err("Triage rule not found".to_string());
    }
    Ok(())
}

#[command]
pub async fn delete_learned_triage_rule(id: String) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute("DELETE FROM learned_triage_rules WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Spawns a non-blocking background task to classify newly synced INBOX emails
/// with `auradecision-v3`, capped at 2 concurrent Ollama calls.
pub fn spawn_background_auradecision_triage(
    account_id: String,
    app_handle: Option<tauri::AppHandle>,
) {
    spawn_background_auradecision_triage_with_limit(account_id, app_handle, 100);
}

pub fn spawn_background_auradecision_triage_with_limit(
    account_id: String,
    app_handle: Option<tauri::AppHandle>,
    limit: usize,
) {
    let clamped_limit = limit.clamp(1, 100) as i64;
    tokio::spawn(async move {
        let settings = match get_ai_settings_from_db() {
            Ok(s)
                if s.enabled
                    && matches!(
                        s.provider.as_str(),
                        "embedded" | "ollama" | "auramate" | "rules_only"
                    ) =>
            {
                s
            }
            _ => return,
        };

        let pending: Vec<(String, Option<String>, String, String, String, String, String)> = {
            let conn = match open_db() {
                Ok(c) => c,
                Err(_) => return,
            };
            let mut stmt = match conn.prepare(
                r#"
                SELECT e.message_id, e.thread_id, e.from_address, COALESCE(e.subject, ''), COALESCE(e.snippet, ''), COALESCE(e.body_plain, ''), COALESCE(e.date, '')
                FROM (
                    SELECT message_id, thread_id, from_address, subject, snippet, body_plain, account_id, date
                    FROM emails
                    WHERE account_id = ?1
                      AND lower(folder) IN ('inbox', 'boîte de réception')
                    ORDER BY date DESC
                    LIMIT ?2
                ) e
                LEFT JOIN triaged_email_records t
                  ON e.account_id = t.account_id AND e.message_id = t.message_id
                WHERE t.message_id IS NULL
                ORDER BY e.date DESC
                "#,
            ) {
                Ok(s) => s,
                Err(_) => return,
            };
            let rows = match stmt.query_map(params![account_id, clamped_limit], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                ))
            }) {
                Ok(r) => r,
                Err(_) => return,
            };
            rows.filter_map(Result::ok).collect()
        };

        if pending.is_empty() {
            return;
        }

        let is_ollama_mode = settings.provider == "ollama" || settings.provider == "auramate";
        let mut stage2_items: Vec<(String, Option<String>, String, String, String, String, String)> = Vec::new();
        let sem = get_triage_semaphore();
        for (message_id, thread_id, sender, subject, snippet, body, email_date) in pending {
            let excerpt = clean_email_excerpt(&snippet, &body);

            // Étage 1 : Règles locales déterministes (0 % Ollama)
            if let Ok(conn) = open_db() {
                if let Some(matched) = try_triage_with_local_rules_on_conn(
                    &conn,
                    &account_id,
                    &sender,
                    &subject,
                    &excerpt,
                ) {
                    let deadline = if matched.target_category != "newsletter"
                        && matched.target_category != "phishing"
                    {
                        crate::date_parser::extract_deadline(&subject, &excerpt, Some(&email_date))
                    } else {
                        None
                    };
                    let decision = AuraDecisionResult {
                        tag: matched.target_category.clone(),
                        deadline,
                    };
                    if save_auradecision_record_with_reason(
                        &account_id,
                        &message_id,
                        thread_id.as_deref(),
                        &sender,
                        Some(&subject),
                        &decision,
                        Some(&matched.reason),
                    )
                    .is_ok()
                    {
                        if let Some(ref handle) = app_handle {
                            use tauri::Emitter;
                            let _ = handle.emit(
                                "email-triaged",
                                serde_json::json!({
                                    "accountId": account_id,
                                    "messageId": message_id,
                                    "threadId": thread_id,
                                    "tag": decision.tag,
                                    "deadline": decision.deadline,
                                    "triageReason": matched.reason,
                                }),
                            );
                        }
                    }
                    continue;
                }
            }

            if !is_ollama_mode {
                stage2_items.push((message_id, thread_id, sender, subject, excerpt, body, email_date));
                continue;
            }

            let permit = match sem.clone().acquire_owned().await {
                Ok(p) => p,
                Err(_) => break,
            };
            let endpoint = settings.endpoint_url.clone();
            let model = sanitize_triage_model(&settings.triage_model);

            let content = build_auradecision_user_prompt(
                Some(&email_date),
                &sender,
                &subject,
                &snippet,
                &body,
            );
            let started = std::time::Instant::now();
            let result = call_ollama_decision(&endpoint, &model, &content).await;
            let elapsed_ms = started.elapsed().as_millis();
            drop(permit);

            match result {
                Ok(mut decision) => {
                    decision.deadline = resolve_auradecision_deadline(
                        &decision.tag,
                        decision.deadline.as_deref(),
                        Some(&email_date),
                        &subject,
                        &excerpt,
                    );
                    eprintln!(
                        "[AuraDecision] background msg={} -> tag={} deadline={:?} ({} ms)",
                        message_id, decision.tag, decision.deadline, elapsed_ms
                    );
                    if save_auradecision_record(
                        &account_id,
                        &message_id,
                        thread_id.as_deref(),
                        &sender,
                        Some(&subject),
                        &decision,
                    )
                    .is_ok()
                    {
                        if let Ok(conn) = open_db() {
                            let _ = maybe_auto_learn_rule_from_decision_on_conn(
                                &conn,
                                &account_id,
                                &sender,
                                &decision.tag,
                                decision.deadline.as_deref(),
                            );
                        }
                        if let Some(ref handle) = app_handle {
                            use tauri::Emitter;
                            let _ = handle.emit(
                                "email-triaged",
                                serde_json::json!({
                                    "accountId": account_id,
                                    "messageId": message_id,
                                    "threadId": thread_id,
                                    "tag": decision.tag,
                                    "deadline": decision.deadline,
                                }),
                            );
                        }
                    }
                }
                Err(err) => {
                    eprintln!(
                        "[AuraDecision] background msg={} failed in {} ms: {}",
                        message_id, elapsed_ms, err
                    );
                }
            }

            // Thermal breather between background Ollama inferences
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }

        if !stage2_items.is_empty() && settings.provider == "embedded" {
            let worker_inputs: Vec<(String, String)> = stage2_items
                .iter()
                .map(|(id, _, sender, subject, excerpt, _, _)| {
                    (id.clone(), format!("From: {sender}\nSubject: {subject}\n{excerpt}"))
                })
                .collect();
            if let Ok(results) = crate::onnx_triage::classify_batch_via_worker(&worker_inputs).await {
                let by_id: HashMap<String, crate::onnx_triage::OnnxClassification> =
                    results.into_iter().collect();
                for (message_id, thread_id, sender, subject, excerpt, _, email_date) in stage2_items {
                    if let Some(cls) = by_id.get(&message_id) {
                        let deadline = if cls.tag != "newsletter" && cls.tag != "phishing" {
                            crate::date_parser::extract_deadline(&subject, &excerpt, Some(&email_date))
                        } else {
                            None
                        };
                        let decision = AuraDecisionResult {
                            tag: cls.tag.clone(),
                            deadline,
                        };
                        let reason = format!("ONNX QInt8 ({:.0}%)", cls.confidence * 100.0);
                        if save_auradecision_record_with_reason(
                            &account_id,
                            &message_id,
                            thread_id.as_deref(),
                            &sender,
                            Some(&subject),
                            &decision,
                            Some(&reason),
                        )
                        .is_ok()
                        {
                            if let Some(ref handle) = app_handle {
                                use tauri::Emitter;
                                let _ = handle.emit(
                                    "email-triaged",
                                    serde_json::json!({
                                        "accountId": account_id,
                                        "messageId": message_id,
                                        "threadId": thread_id,
                                        "tag": decision.tag,
                                        "deadline": decision.deadline,
                                        "triageReason": reason,
                                    }),
                                );
                            }
                        }
                    }
                }
            }
        }
    });
}

#[command]
pub async fn triage_unprocessed_inbox(
    app_handle: tauri::AppHandle,
    account_id: Option<String>,
    limit: Option<usize>,
) -> Result<(), String> {
    let max_limit = limit.unwrap_or(100).min(100);
    if let Some(acc) = account_id.filter(|s| !s.trim().is_empty()) {
        spawn_background_auradecision_triage_with_limit(acc, Some(app_handle), max_limit);
        return Ok(());
    }
    let account_ids: Vec<String> = {
        let conn = open_db()?;
        let mut stmt = conn
            .prepare("SELECT DISTINCT account_id FROM emails WHERE lower(folder) IN ('inbox', 'boîte de réception')")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.filter_map(Result::ok).collect()
    };
    for acc in account_ids {
        spawn_background_auradecision_triage_with_limit(acc, Some(app_handle.clone()), max_limit);
    }
    Ok(())
}

#[command]
pub async fn stop_full_mailbox_triage() -> Result<(), String> {
    FULL_SCAN_CANCELLED.store(true, Ordering::Relaxed);
    Ok(())
}

#[command]
pub async fn start_full_mailbox_triage(
    app_handle: tauri::AppHandle,
    account_id: Option<String>,
) -> Result<(), String> {
    use tauri::Emitter;
    FULL_SCAN_CANCELLED.store(false, Ordering::Relaxed);

    let settings = get_ai_settings_from_db().unwrap_or_default();
    let endpoint = if settings.endpoint_url.trim().is_empty() {
        "http://127.0.0.1:11434".to_string()
    } else {
        settings.endpoint_url.clone()
    };
    let model = sanitize_triage_model(&settings.triage_model);

    let target_account = account_id.filter(|s| !s.trim().is_empty());
    let pending: Vec<(String, String, Option<String>, String, String, String, String, String)> = {
        let conn = open_db()?;
        if let Some(ref acc) = target_account {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT e.account_id, e.message_id, e.thread_id, e.from_address, COALESCE(e.subject, ''), COALESCE(e.snippet, ''), COALESCE(e.body_plain, ''), COALESCE(e.date, '')
                    FROM emails e
                    LEFT JOIN triaged_email_records t
                      ON e.account_id = t.account_id AND e.message_id = t.message_id
                    WHERE e.account_id = ?1
                      AND t.message_id IS NULL
                    ORDER BY e.date DESC
                    "#,
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![acc], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, String>(7)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect()
        } else {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT e.account_id, e.message_id, e.thread_id, e.from_address, COALESCE(e.subject, ''), COALESCE(e.snippet, ''), COALESCE(e.body_plain, ''), COALESCE(e.date, '')
                    FROM emails e
                    LEFT JOIN triaged_email_records t
                      ON e.account_id = t.account_id AND e.message_id = t.message_id
                    WHERE t.message_id IS NULL
                    ORDER BY e.date DESC
                    "#,
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, String>(7)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect()
        }
    };

    let total = pending.len();
    if total == 0 {
        let _ = app_handle.emit(
            "full-triage-progress",
            serde_json::json!({
                "processed": 0,
                "total": 0,
                "percentage": 100,
                "status": "completed",
            }),
        );
        return Ok(());
    }

    let _ = app_handle.emit(
        "full-triage-progress",
        serde_json::json!({
            "processed": 0,
            "total": total,
            "percentage": 0,
            "status": "running",
        }),
    );

    tokio::spawn(async move {
        let mut processed: usize = 0;
        for (acc_id, message_id, thread_id, sender, subject, snippet, body, email_date) in pending {
            if FULL_SCAN_CANCELLED.load(Ordering::Relaxed) {
                let pct = (processed * 100) / total;
                let _ = app_handle.emit(
                    "full-triage-progress",
                    serde_json::json!({
                        "processed": processed,
                        "total": total,
                        "percentage": pct,
                        "status": "cancelled",
                    }),
                );
                return;
            }

            let excerpt = clean_email_excerpt(&snippet, &body);

            // Étage 1 : Règles locales déterministes (0 % Ollama)
            if let Ok(conn) = open_db() {
                if let Some(matched) =
                    try_triage_with_local_rules_on_conn(&conn, &acc_id, &sender, &subject, &excerpt)
                {
                    let decision = AuraDecisionResult {
                        tag: matched.target_category.clone(),
                        deadline: None,
                    };
                    if save_auradecision_record_with_reason(
                        &acc_id,
                        &message_id,
                        thread_id.as_deref(),
                        &sender,
                        Some(&subject),
                        &decision,
                        Some(&matched.reason),
                    )
                    .is_ok()
                    {
                        let _ = app_handle.emit(
                            "email-triaged",
                            serde_json::json!({
                                "accountId": acc_id,
                                "messageId": message_id,
                                "threadId": thread_id,
                                "tag": decision.tag,
                                "deadline": decision.deadline,
                                "triageReason": matched.reason,
                            }),
                        );
                    }
                    processed += 1;
                    let pct = (processed * 100) / total;
                    let status = if processed >= total { "completed" } else { "running" };
                    let _ = app_handle.emit(
                        "full-triage-progress",
                        serde_json::json!({
                            "processed": processed,
                            "total": total,
                            "percentage": pct,
                            "status": status,
                        }),
                    );
                    continue;
                }
            }

            if settings.provider == "embedded" || settings.provider == "rules_only" {
                let mut resolved: Option<(String, Option<String>, String)> = None;
                if settings.provider == "embedded" && crate::onnx_triage::onnx_model_installed() {
                    let input = vec![(
                        message_id.clone(),
                        format!("From: {sender}\nSubject: {subject}\n{excerpt}"),
                    )];
                    if let Ok(mut res) = crate::onnx_triage::classify_batch_via_worker(&input).await {
                        if let Some((_, cls)) = res.pop() {
                            let dl = if cls.tag != "newsletter" && cls.tag != "phishing" {
                                crate::date_parser::extract_deadline(&subject, &excerpt, Some(&email_date))
                            } else {
                                None
                            };
                            resolved = Some((
                                cls.tag,
                                dl,
                                format!("ONNX QInt8 ({:.0}%)", cls.confidence * 100.0),
                            ));
                        }
                    }
                }
                if let Some((tag, dl, reason)) = resolved {
                    let decision = AuraDecisionResult { tag, deadline: dl };
                    if save_auradecision_record_with_reason(
                        &acc_id,
                        &message_id,
                        thread_id.as_deref(),
                        &sender,
                        Some(&subject),
                        &decision,
                        Some(&reason),
                    )
                    .is_ok()
                    {
                        let _ = app_handle.emit(
                            "email-triaged",
                            serde_json::json!({
                                "accountId": acc_id,
                                "messageId": message_id,
                                "threadId": thread_id,
                                "tag": decision.tag,
                                "deadline": decision.deadline,
                                "triageReason": reason,
                            }),
                        );
                    }
                }
                processed += 1;
                let pct = (processed * 100) / total;
                let status = if processed >= total { "completed" } else { "running" };
                let _ = app_handle.emit(
                    "full-triage-progress",
                    serde_json::json!({
                        "processed": processed,
                        "total": total,
                        "percentage": pct,
                        "status": status,
                    }),
                );
                continue;
            }

            let content = build_auradecision_user_prompt(
                Some(&email_date),
                &sender,
                &subject,
                &snippet,
                &body,
            );
            let permit = match get_triage_semaphore().acquire_owned().await {
                Ok(p) => p,
                Err(_) => break,
            };
            let started = std::time::Instant::now();
            let result = call_ollama_decision(&endpoint, &model, &content).await;
            let elapsed_ms = started.elapsed().as_millis();
            drop(permit);

            match result {
                Ok(mut decision) => {
                    decision.deadline = resolve_auradecision_deadline(
                        &decision.tag,
                        decision.deadline.as_deref(),
                        Some(&email_date),
                        &subject,
                        &excerpt,
                    );
                    eprintln!(
                        "[AuraDecision] full_scan msg={} -> tag={} deadline={:?} ({} ms)",
                        message_id, decision.tag, decision.deadline, elapsed_ms
                    );
                    if FULL_SCAN_CANCELLED.load(Ordering::Relaxed) {
                        let pct = (processed * 100) / total;
                        let _ = app_handle.emit(
                            "full-triage-progress",
                            serde_json::json!({
                                "processed": processed,
                                "total": total,
                                "percentage": pct,
                                "status": "cancelled",
                            }),
                        );
                        return;
                    }
                    if save_auradecision_record(
                        &acc_id,
                        &message_id,
                        thread_id.as_deref(),
                        &sender,
                        Some(&subject),
                        &decision,
                    )
                    .is_ok()
                    {
                        if let Ok(conn) = open_db() {
                            let _ = maybe_auto_learn_rule_from_decision_on_conn(
                                &conn,
                                &acc_id,
                                &sender,
                                &decision.tag,
                                decision.deadline.as_deref(),
                            );
                        }
                        let _ = app_handle.emit(
                            "email-triaged",
                            serde_json::json!({
                                "accountId": acc_id,
                                "messageId": message_id,
                                "threadId": thread_id,
                                "tag": decision.tag,
                                "deadline": decision.deadline,
                            }),
                        );
                    }
                }
                Err(err) => {
                    eprintln!(
                        "[AuraDecision] full_scan msg={} failed in {} ms: {}",
                        message_id, elapsed_ms, err
                    );
                }
            }

            processed += 1;
            let pct = (processed * 100) / total;
            let status = if processed >= total { "completed" } else { "running" };
            let _ = app_handle.emit(
                "full-triage-progress",
                serde_json::json!({
                    "processed": processed,
                    "total": total,
                    "percentage": pct,
                    "status": status,
                }),
            );

            // Thermal breather between background Ollama inferences
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
    });

    Ok(())
}

/// Persists an `auradecision-v3` or local-rule triage result into `triaged_email_records`.
pub fn save_auradecision_record_with_reason(
    account_id: &str,
    message_id: &str,
    thread_id: Option<&str>,
    sender: &str,
    subject: Option<&str>,
    decision: &AuraDecisionResult,
    triage_reason: Option<&str>,
) -> Result<(), String> {
    let action = match decision.tag.as_str() {
        "urgent" => "pin",
        "phishing" => "quarantine",
        "newsletter" => "archive",
        _ => "inbox",
    };
    let conn = open_db()?;
    let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
    let filtered_deadline = if decision.tag.eq_ignore_ascii_case("urgent") {
        let row: Option<(String, String, String, String)> = conn
            .query_row(
                "SELECT COALESCE(date, ''), COALESCE(subject, ''), COALESCE(body_plain, ''), COALESCE(snippet, '') FROM emails WHERE account_id = ?1 AND message_id = ?2 LIMIT 1",
                params![account_id, message_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .ok();
        match row {
            Some((email_date, db_subject, body_plain, snippet)) => {
                let effective_subject = subject
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(db_subject.as_str());
                let excerpt = clean_email_excerpt(&snippet, &body_plain);
                let email_date_opt = (!email_date.trim().is_empty()).then_some(email_date.as_str());
                resolve_auradecision_deadline(
                    &decision.tag,
                    decision.deadline.as_deref(),
                    email_date_opt,
                    effective_subject,
                    &excerpt,
                )
            }
            None => resolve_auradecision_deadline(
                &decision.tag,
                decision.deadline.as_deref(),
                None,
                subject.unwrap_or_default(),
                "",
            ),
        }
    } else {
        None
    };
    conn.execute(
        r#"
        INSERT OR REPLACE INTO triaged_email_records
        (account_id, message_id, thread_id, sender, subject, category, action, confidence, deadline, triage_reason, triaged_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, CURRENT_TIMESTAMP)
        "#,
        params![
            account_id,
            message_id,
            thread_id,
            sender,
            subject.unwrap_or_default(),
            decision.tag,
            action,
            0.92_f64,
            filtered_deadline,
            triage_reason,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Persists an `auradecision-v3` triage result (tag + optional deadline) into `triaged_email_records`.
pub fn save_auradecision_record(
    account_id: &str,
    message_id: &str,
    thread_id: Option<&str>,
    sender: &str,
    subject: Option<&str>,
    decision: &AuraDecisionResult,
) -> Result<(), String> {
    save_auradecision_record_with_reason(
        account_id,
        message_id,
        thread_id,
        sender,
        subject,
        decision,
        None,
    )
}


#[command]
pub async fn harness_teach_rule(
    category_id: String,
    sender: Option<String>,
    keyword: Option<String>,
) -> Result<(), String> {
    let conn = open_db()?;
    let (mut strict_senders, mut strict_keywords): (String, String) = conn
        .query_row(
            "SELECT strict_senders, strict_keywords FROM custom_categories WHERE id = ?1",
            params![category_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| format!("Category '{}' not found: {}", category_id, e))?;

    if let Some(snd) = sender {
        let clean = snd.trim();
        if !clean.is_empty() {
            let mut existing: Vec<String> = strict_senders
                .split(',')
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty())
                .collect();
            if !existing.contains(&clean.to_lowercase()) {
                existing.push(clean.to_string());
                strict_senders = existing.join(",");
            }
        }
    }

    if let Some(kw) = keyword {
        let clean = kw.trim();
        if !clean.is_empty() {
            let mut existing: Vec<String> = strict_keywords
                .split(',')
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty())
                .collect();
            if !existing.contains(&clean.to_lowercase()) {
                existing.push(clean.to_string());
                strict_keywords = existing.join(",");
            }
        }
    }

    conn.execute(
        "UPDATE custom_categories SET strict_senders = ?1, strict_keywords = ?2 WHERE id = ?3",
        params![strict_senders, strict_keywords, category_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReclassifyInput {
    pub account_id: String,
    pub message_id: String,
    pub thread_id: Option<String>,
    pub sender: String,
    pub email_address: Option<String>,
    pub subject: Option<String>,
    pub snippet: Option<String>,
    pub old_category: Option<String>,
    pub new_category: String,
    pub learn_rule: Option<bool>,
    pub rule_type: Option<String>, // "domain" | "sender" | "keyword"
    pub custom_keyword: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReclassifyResult {
    pub success: bool,
    pub message_id: String,
    pub new_category: String,
    pub learned_rule: Option<String>,
}

fn extract_clean_email(raw: &str) -> String {
    if let Some(start) = raw.find('<') {
        if let Some(end) = raw[start..].find('>') {
            let inside = &raw[start + 1..start + end];
            let trimmed = inside.trim();
            if trimmed.contains('@') {
                return trimmed.to_lowercase();
            }
        }
    }
    raw.trim().to_lowercase()
}

fn extract_domain(email: &str) -> Option<String> {
    if let Some(at) = email.rfind('@') {
        let domain = email[at + 1..].trim().to_lowercase();
        if !domain.is_empty() && domain.contains('.') {
            return Some(domain);
        }
    }
    None
}

const PUBLIC_WEBMAILS: &[&str] = &[
    "gmail.com",
    "googlemail.com",
    "yahoo.com",
    "yahoo.fr",
    "hotmail.com",
    "hotmail.fr",
    "outlook.com",
    "outlook.fr",
    "live.com",
    "live.fr",
    "icloud.com",
    "me.com",
    "orange.fr",
    "wanadoo.fr",
    "free.fr",
    "sfr.fr",
    "laposte.net",
    "proton.me",
    "protonmail.com",
];

#[command]
pub async fn reclassify_email_and_learn(
    input: ReclassifyInput,
) -> Result<ReclassifyResult, String> {
    let conn = open_db()?;

    // Résoudre l'id interne de l'email ainsi que son RFC message_id
    let email_meta: Option<(String, String, String, Option<String>)> = conn
        .query_row(
            "SELECT id, message_id, account_id, thread_id FROM emails WHERE id = ?1 OR message_id = ?1 LIMIT 1",
            params![input.message_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .unwrap_or(None);

    let (db_id, rfc_id, effective_acc_id, effective_thread_id) = match email_meta {
        Some((id, mid, acc, th)) => (
            id,
            mid,
            if input.account_id.is_empty() {
                acc
            } else {
                input.account_id.clone()
            },
            input.thread_id.clone().or(th),
        ),
        None => (
            input.message_id.clone(),
            input.message_id.clone(),
            input.account_id.clone(),
            input.thread_id.clone(),
        ),
    };

    // 1. Enregistrer dans triaged_email_records (pour les deux identifiants si distincts)
    conn.execute(
        r#"
        INSERT OR REPLACE INTO triaged_email_records
        (account_id, message_id, thread_id, sender, subject, category, action, confidence, triaged_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'inbox', 1.0, CURRENT_TIMESTAMP)
        "#,
        params![
            effective_acc_id,
            db_id,
            effective_thread_id,
            input.sender,
            input.subject.as_deref().unwrap_or_default(),
            input.new_category,
        ],
    ).map_err(|e| e.to_string())?;

    if rfc_id != db_id && !rfc_id.is_empty() {
        let _ = conn.execute(
            r#"
            INSERT OR REPLACE INTO triaged_email_records
            (account_id, message_id, thread_id, sender, subject, category, action, confidence, triaged_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'inbox', 1.0, CURRENT_TIMESTAMP)
            "#,
            params![
                effective_acc_id,
                rfc_id,
                effective_thread_id,
                input.sender,
                input.subject.as_deref().unwrap_or_default(),
                input.new_category,
            ],
        );
    }

    // 2. Enregistrer feedback dans ai_triage_feedback
    let fb_id = format!("fb-{}", uuid::Uuid::new_v4());
    let _ = conn.execute(
        r#"
        INSERT INTO ai_triage_feedback
        (id, email_id, sender, subject, snippet, predicted_category, corrected_category, user_action)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'reclassify_tag')
        "#,
        params![
            fb_id,
            db_id,
            input.sender,
            input.subject.as_deref().unwrap_or_default(),
            input.snippet.as_deref().unwrap_or_default(),
            input.old_category.as_deref().unwrap_or_default(),
            input.new_category,
        ],
    );

    // 3. Apprentissage Laya pour les prochaines fois
    let mut learned_rule: Option<String> = None;
    let should_learn = input.learn_rule.unwrap_or(true);

    if should_learn {
        let clean_email = if let Some(ref em) = input.email_address {
            if em.contains('@') {
                em.trim().to_lowercase()
            } else {
                extract_clean_email(&input.sender)
            }
        } else {
            extract_clean_email(&input.sender)
        };

        let domain_opt = extract_domain(&clean_email);
        let rule_type = input.rule_type.as_deref().unwrap_or("domain");

        // Décider du pattern d'expéditeur à apprendre
        let sender_pattern: Option<String> = match rule_type {
            "domain" => {
                if let Some(ref d) = domain_opt {
                    if PUBLIC_WEBMAILS.contains(&d.as_str()) {
                        Some(clean_email.clone())
                    } else {
                        Some(d.clone())
                    }
                } else if !clean_email.is_empty() {
                    Some(clean_email.clone())
                } else {
                    None
                }
            }
            "sender" => {
                if !clean_email.is_empty() {
                    Some(clean_email.clone())
                } else {
                    None
                }
            }
            _ => None,
        };

        let keyword_pattern = input.custom_keyword.filter(|k| !k.trim().is_empty());

        // Trouver la catégorie cible dans custom_categories (ou la créer si absente)
        let target_cat: Option<(String, String, String)> = conn
            .query_row(
                "SELECT id, strict_senders, strict_keywords FROM custom_categories WHERE lower(name) = lower(?1) OR id = ?1",
                params![input.new_category.trim()],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .unwrap_or(None);

        let (cat_id, mut strict_senders, mut strict_keywords) = if let Some(cat) = target_cat {
            cat
        } else {
            let new_id = format!(
                "cat-{}",
                input.new_category.trim().to_lowercase().replace(' ', "-")
            );
            let is_sys = ["urgent", "factures", "newsletters", "dev", "personnel"]
                .contains(&input.new_category.trim().to_lowercase().as_str());
            let _ = conn.execute(
                "INSERT INTO custom_categories (id, name, color, description, strict_senders, strict_keywords, priority, suggested_action, is_system) VALUES (?1, ?2, '#7161df', ?2, '', '', 3, 'inbox', ?3)",
                params![new_id, input.new_category.trim(), is_sys],
            );
            (new_id, String::new(), String::new())
        };

        {
            let mut descriptions = Vec::new();

            // 3a. Ajouter l'expéditeur / domaine
            if let Some(ref pat) = sender_pattern {
                let mut existing: Vec<String> = strict_senders
                    .split(',')
                    .map(|s| s.trim().to_lowercase())
                    .filter(|s| !s.is_empty())
                    .collect();
                if !existing.contains(&pat.to_lowercase()) {
                    existing.push(pat.clone());
                    strict_senders = existing.join(",");
                }
                descriptions.push(format!("sender '{}'", pat));

                // Nettoyer l'ancienne catégorie si elle contenait ce pattern pour éviter les conflits
                if let Some(ref old_cat_name) = input.old_category {
                    if !old_cat_name.eq_ignore_ascii_case(&input.new_category) {
                        let old_cat: Option<(String, String)> = conn
                            .query_row(
                                "SELECT id, strict_senders FROM custom_categories WHERE lower(name) = lower(?1) OR id = ?1",
                                params![old_cat_name.trim()],
                                |r| Ok((r.get(0)?, r.get(1)?)),
                            )
                            .optional()
                            .unwrap_or(None);
                        if let Some((old_id, old_senders)) = old_cat {
                            let cleaned: Vec<String> = old_senders
                                .split(',')
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(pat))
                                .collect();
                            let _ = conn.execute(
                                "UPDATE custom_categories SET strict_senders = ?1 WHERE id = ?2",
                                params![cleaned.join(","), old_id],
                            );
                        }
                    }
                }
            }

            // 3b. Ajouter le mot-clé éventuel
            if let Some(ref kw) = keyword_pattern {
                let clean_kw = kw.trim();
                let mut existing: Vec<String> = strict_keywords
                    .split(',')
                    .map(|s| s.trim().to_lowercase())
                    .filter(|s| !s.is_empty())
                    .collect();
                if !existing.contains(&clean_kw.to_lowercase()) {
                    existing.push(clean_kw.to_string());
                    strict_keywords = existing.join(",");
                }
                descriptions.push(format!("keyword '{}'", clean_kw));
            }

            // Sauvegarder dans custom_categories
            let _ = conn.execute(
                "UPDATE custom_categories SET strict_senders = ?1, strict_keywords = ?2 WHERE id = ?3",
                params![strict_senders, strict_keywords, cat_id],
            );

            // Synchroniser dans learned_triage_rules avec source = 'user' (prioritaire sur l'auto-apprentissage)
            if let Some(ref pat) = sender_pattern {
                let learned_type = if pat.contains('@') { "sender" } else { "domain" };
                if let Some(ref old_cat_name) = input.old_category {
                    let old_norm = normalize_rule_category(old_cat_name);
                    let new_norm = normalize_rule_category(&input.new_category);
                    if !old_norm.is_empty() && old_norm != new_norm {
                        let _ = conn.execute(
                            "DELETE FROM learned_triage_rules WHERE lower(target_category) = lower(?1) AND lower(pattern) IN (lower(?2), lower(?3))",
                            params![old_norm, pat, clean_email],
                        );
                    }
                }
                let _ = upsert_learned_rule_on_conn(
                    &conn,
                    &UpsertLearnedRuleInput {
                        id: None,
                        account_id: Some(effective_acc_id.clone()),
                        rule_type: learned_type.to_string(),
                        pattern: pat.clone(),
                        target_category: input.new_category.clone(),
                        source: Some("user".to_string()),
                        enabled: Some(true),
                    },
                );
                let reason = format!("Local rule ({learned_type} : {pat})");
                let _ = conn.execute(
                    "UPDATE triaged_email_records SET triage_reason = ?1 WHERE message_id = ?2 OR message_id = ?3",
                    params![reason, db_id, rfc_id],
                );
            }
            if let Some(ref kw) = keyword_pattern {
                let clean_kw = kw.trim();
                if !clean_kw.is_empty() {
                    let _ = upsert_learned_rule_on_conn(
                        &conn,
                        &UpsertLearnedRuleInput {
                            id: None,
                            account_id: Some(effective_acc_id.clone()),
                            rule_type: "keyword".to_string(),
                            pattern: clean_kw.to_string(),
                            target_category: input.new_category.clone(),
                            source: Some("user".to_string()),
                            enabled: Some(true),
                        },
                    );
                }
            }

            if !descriptions.is_empty() {
                learned_rule = Some(format!(
                    "Learned rule for Laya AI: {} will automatically categorize as '{}'",
                    descriptions.join(" and "),
                    input.new_category
                ));
            }
        }
    }

    Ok(ReclassifyResult {
        success: true,
        message_id: input.message_id,
        new_category: input.new_category,
        learned_rule,
    })
}

#[command]
pub async fn laya_batch_triage(
    account_id: String,
    emails: Vec<LayaScoreInput>,
) -> Result<Vec<LayaScoreResult>, String> {
    let categories = list_triage_categories().await.unwrap_or_default();
    let mut results = Vec::with_capacity(emails.len());
    for email in emails {
        let scored = laya_arbitrate(&categories, &email).await;
        results.push(scored);
    }
    Ok(results)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderTriageStat {
    pub folder: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepTriageStats {
    pub total_emails: usize,
    pub triaged_count: usize,
    pub remaining_count: usize,
    pub total_emails_in_mailbox: usize,
    pub total_folders: usize,
    pub folders: Vec<FolderTriageStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepTriageEmail {
    pub id: i64,
    pub raw_id: String,
    pub account_id: String,
    pub message_id: String,
    pub thread_id: Option<String>,
    pub folder: String,
    pub sender: String,
    pub email: String,
    pub subject: String,
    pub preview: String,
    pub body: Option<String>,
    pub date: String,
    pub unread: bool,
    pub category: String,
    pub initials: String,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepBatchTriageResult {
    pub triaged_count: usize,
    pub remaining_count: usize,
    pub ambiguous_count: usize,
    pub duration_ms: u128,
    pub categories_breakdown: HashMap<String, usize>,
    pub total_emails: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepClearResult {
    pub cleared_records: usize,
    pub total_emails_in_mailbox: usize,
    pub total_folders: usize,
}

fn hash_thread_id(s: &str) -> i64 {
    let mut hash: i32 = 0;
    for b in s.bytes() {
        hash = hash
            .wrapping_shl(5)
            .wrapping_sub(hash)
            .wrapping_add(b as i32);
    }
    hash.abs() as i64
}

#[command]
pub async fn get_deep_triage_stats(
    account_id: Option<String>,
    include_all_folders: Option<bool>,
) -> Result<DeepTriageStats, String> {
    let conn = open_db()?;
    let acc_id = account_id.unwrap_or_default();
    let all_folders = include_all_folders.unwrap_or(true);

    let folder_filter = if all_folders {
        "AND lower(folder) NOT IN ('trash', 'corbeille', '[gmail]/corbeille', 'spam', '[gmail]/spam')"
    } else {
        "AND lower(folder) IN ('inbox', 'boîte de réception', 'boite de reception')"
    };

    let total_sql = format!(
        "SELECT count(DISTINCT message_id) FROM emails WHERE (?1 = '' OR account_id = ?1) {}",
        folder_filter
    );
    let total_emails: usize = conn
        .query_row(&total_sql, params![acc_id], |r| r.get(0))
        .unwrap_or(0);

    let triaged_sql = if all_folders {
        format!(
            "SELECT count(DISTINCT t.message_id) FROM triaged_email_records t \
             JOIN emails e ON t.message_id = e.message_id \
             WHERE (?1 = '' OR t.account_id = ?1) {}",
            folder_filter
        )
    } else {
        "SELECT count(DISTINCT t.message_id) FROM triaged_email_records t \
         JOIN emails e ON t.message_id = e.message_id \
         WHERE (?1 = '' OR t.account_id = ?1) \
           AND lower(e.folder) IN ('inbox', 'boîte de réception', 'boite de reception')"
            .to_string()
    };
    let triaged_count: usize = conn
        .query_row(&triaged_sql, params![acc_id], |r| r.get(0))
        .unwrap_or(0);

    let remaining_count = total_emails.saturating_sub(triaged_count);

    let folder_sql = "SELECT folder, count(DISTINCT message_id) FROM emails WHERE (?1 = '' OR account_id = ?1) AND lower(folder) NOT IN ('trash', 'corbeille', '[gmail]/corbeille', 'spam', '[gmail]/spam') GROUP BY folder ORDER BY count(*) DESC";
    let mut stmt = conn.prepare(folder_sql).map_err(|e| e.to_string())?;
    let folder_rows = stmt
        .query_map(params![acc_id], |r| {
            Ok(FolderTriageStat {
                folder: r.get(0)?,
                count: r.get(1)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut folders = Vec::new();
    for f in folder_rows {
        if let Ok(item) = f {
            folders.push(item);
        }
    }

    let total_folders = folders.len();

    Ok(DeepTriageStats {
        total_emails,
        triaged_count,
        remaining_count,
        total_emails_in_mailbox: total_emails,
        total_folders,
        folders,
    })
}

#[command]
pub async fn load_deep_unprocessed_emails(
    account_id: Option<String>,
    include_all_folders: Option<bool>,
    limit: Option<usize>,
    offset: Option<usize>,
    only_unprocessed: Option<bool>,
) -> Result<Vec<DeepTriageEmail>, String> {
    let conn = open_db()?;
    let acc_id = account_id.unwrap_or_default();
    let all_folders = include_all_folders.unwrap_or(true);
    let unprocessed_only = only_unprocessed.unwrap_or(true);
    let max_limit = limit.unwrap_or(200).min(5000);
    let off = offset.unwrap_or(0);

    let folder_filter = if all_folders {
        "AND lower(e.folder) NOT IN ('trash', 'corbeille', '[gmail]/corbeille', 'spam', '[gmail]/spam')"
    } else {
        "AND lower(e.folder) IN ('inbox', 'boîte de réception', 'boite de reception')"
    };

    let triage_filter = if unprocessed_only {
        "AND e.message_id NOT IN (
              SELECT message_id FROM triaged_email_records WHERE (?1 = '' OR account_id = ?1)
          )"
    } else {
        ""
    };

    let sql = format!(
        r#"
        SELECT e.id, e.account_id, e.folder, e.message_id, e.thread_id, e.from_name, e.from_address,
               e.subject, e.snippet, e.body_plain, e.date, e.is_read,
               (SELECT t.category FROM triaged_email_records t WHERE t.message_id = e.message_id
                AND (?1 = '' OR t.account_id = ?1) ORDER BY t.triaged_at DESC LIMIT 1) AS triaged_category
        FROM emails e
        WHERE (?1 = '' OR e.account_id = ?1)
          {}
          {}
        GROUP BY e.message_id
        ORDER BY e.date DESC
        LIMIT ?2 OFFSET ?3
        "#,
        folder_filter, triage_filter
    );

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![acc_id, max_limit as i64, off as i64], |r| {
            let raw_id: String = r.get(0)?;
            let account_id: String = r.get(1)?;
            let folder: String = r.get(2)?;
            let message_id: String = r.get(3)?;
            let thread_id: Option<String> = r.get(4)?;
            let from_name: Option<String> = r.get(5)?;
            // A review row may have no triage record; keep a safe fallback.
            let triaged_category: Option<String> = r.get(12)?;
            let triaged_category = triaged_category
                .filter(|category| !category.trim().is_empty())
                .unwrap_or_else(|| "Personnel".to_string());
            let from_address: String = r.get(6)?;
            let subject: Option<String> = r.get(7)?;
            let snippet: Option<String> = r.get(8)?;
            let body_plain: Option<String> = r.get(9)?;
            let date: String = r.get(10)?;
            let is_read: bool = r.get(11)?;

            let sender_name = from_name
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| from_address.clone());

            let clean_thread = thread_id.clone().unwrap_or_else(|| raw_id.clone());
            let num_id = hash_thread_id(&clean_thread);

            let initials = sender_name
                .chars()
                .take(2)
                .collect::<String>()
                .to_uppercase();

            let colors = [
                "#d9d2ed", "#fcd34d", "#fca5a5", "#86efac", "#93c5fd", "#c4b5fd",
            ];
            let color_idx = (num_id.unsigned_abs() as usize) % colors.len();

            Ok(DeepTriageEmail {
                id: num_id,
                raw_id,
                account_id,
                message_id,
                thread_id,
                folder,
                sender: sender_name,
                email: from_address,
                subject: subject.unwrap_or_else(|| "(Sans objet)".to_string()),
                preview: snippet.unwrap_or_default(),
                body: body_plain,
                date,
                unread: !is_read,
                category: triaged_category.clone(),
                initials: if initials.is_empty() {
                    "??".to_string()
                } else {
                    initials
                },
                color: colors[color_idx].to_string(),
            })
        })
        .map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for r in rows {
        if let Ok(email) = r {
            results.push(email);
        }
    }

    Ok(results)
}

#[command]
pub async fn run_deep_laya_batch(
    account_id: Option<String>,
    include_all_folders: Option<bool>,
    batch_size: Option<usize>,
) -> Result<DeepBatchTriageResult, String> {
    let start = std::time::Instant::now();
    let conn = open_db()?;
    let acc_id = account_id.unwrap_or_default();
    let all_folders = include_all_folders.unwrap_or(true);
    let limit = batch_size.unwrap_or(5000);

    let categories = list_triage_categories().await.unwrap_or_default();

    let emails = load_deep_unprocessed_emails(
        Some(acc_id.clone()),
        Some(all_folders),
        Some(limit),
        Some(0),
        Some(true),
    )
    .await?;

    let mut triaged_count = 0;
    let mut ambiguous_count = 0;
    let mut categories_breakdown: HashMap<String, usize> = HashMap::new();

    for email in &emails {
        let input = LayaScoreInput {
            message_id: Some(email.message_id.clone()),
            sender: if !email.sender.is_empty() {
                email.sender.clone()
            } else {
                email.email.clone()
            },
            subject: email.subject.clone(),
            snippet: email.preview.clone(),
            body: email.body.clone(),
        };

        let scored = laya_compute_score(&categories, &input);

        if scored.is_ambiguous {
            ambiguous_count += 1;
        }

        let action = if scored.action.is_empty() {
            "inbox".to_string()
        } else {
            scored.action.clone()
        };

        let insert_res = conn.execute(
            r#"
            INSERT OR REPLACE INTO triaged_email_records
            (account_id, message_id, thread_id, sender, subject, category, action, confidence, triaged_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, CURRENT_TIMESTAMP)
            "#,
            params![
                email.account_id,
                email.message_id,
                email.thread_id,
                email.sender,
                email.subject,
                scored.category,
                action,
                scored.confidence,
            ],
        );

        if insert_res.is_ok() {
            triaged_count += 1;
            *categories_breakdown.entry(scored.category).or_insert(0) += 1;
        }
    }

    let stats = get_deep_triage_stats(Some(acc_id), Some(all_folders)).await?;

    Ok(DeepBatchTriageResult {
        triaged_count,
        remaining_count: stats.remaining_count,
        ambiguous_count,
        duration_ms: start.elapsed().as_millis(),
        categories_breakdown,
        total_emails: stats.total_emails,
    })
}

#[command]
pub async fn deep_clear_all_triage_tags(
    account_id: Option<String>,
) -> Result<DeepClearResult, String> {
    let conn = open_db()?;
    let acc_id = account_id.unwrap_or_default();

    let cleared_records: usize = if acc_id.trim().is_empty() {
        conn.execute("DELETE FROM triaged_email_records", [])
            .map_err(|e| e.to_string())?
    } else {
        conn.execute(
            "DELETE FROM triaged_email_records WHERE account_id = ?1",
            params![acc_id.trim()],
        )
        .map_err(|e| e.to_string())?
    };

    let _ = conn.execute(
        "DELETE FROM email_tag_assignments WHERE email_id IN (SELECT id FROM emails WHERE (?1 = '' OR account_id = ?1))",
        params![acc_id.trim()],
    );

    let _ = conn.execute(
        "DELETE FROM ai_triage WHERE email_id IN (SELECT id FROM emails WHERE (?1 = '' OR account_id = ?1))",
        params![acc_id.trim()],
    );

    let _ = conn.execute(
        "DELETE FROM ai_corrections WHERE email_id IN (SELECT id FROM emails WHERE (?1 = '' OR account_id = ?1))",
        params![acc_id.trim()],
    );

    let _ = conn.execute(
        "DELETE FROM ai_triage_feedback WHERE email_id IN (SELECT id FROM emails WHERE (?1 = '' OR account_id = ?1))",
        params![acc_id.trim()],
    );

    let _ = conn.execute(
        "DELETE FROM ai_triage_pending WHERE email_id IN (SELECT id FROM emails WHERE (?1 = '' OR account_id = ?1))",
        params![acc_id.trim()],
    );

    let total_emails_in_mailbox: usize = conn
        .query_row(
            "SELECT count(*) FROM emails WHERE (?1 = '' OR account_id = ?1)",
            params![acc_id.trim()],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let total_folders: usize = conn
        .query_row(
            "SELECT count(DISTINCT folder) FROM emails WHERE (?1 = '' OR account_id = ?1)",
            params![acc_id.trim()],
            |r| r.get(0),
        )
        .unwrap_or(0);

    Ok(DeepClearResult {
        cleared_records,
        total_emails_in_mailbox,
        total_folders,
    })
}

#[command]
pub async fn clear_all_triage_tags(account_id: Option<String>) -> Result<DeepClearResult, String> {
    deep_clear_all_triage_tags(account_id).await
}

#[command]
pub async fn clear_email_deadline(
    account_id: Option<String>,
    message_id: String,
    thread_id: Option<String>,
) -> Result<(), String> {
    let conn = open_db()?;
    let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
    let acc_hint = account_id.unwrap_or_default();
    let th_hint = thread_id.unwrap_or_default();

    let email_meta: Option<(
        String,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        Option<String>,
    )> = conn
        .query_row(
            "SELECT id, message_id, account_id, thread_id, from_address, subject, snippet FROM emails WHERE id = ?1 OR message_id = ?1 OR (?2 != '' AND thread_id = ?2) LIMIT 1",
            params![message_id, th_hint],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()
        .unwrap_or(None);

    let (db_id, rfc_id, _acc_id, resolved_thread_id, sender, subject, snippet) = match email_meta {
        Some((id, mid, acc, th, snd, subj, snip)) => (
            id,
            mid,
            if acc_hint.is_empty() { acc } else { acc_hint },
            th.or_else(|| {
                if th_hint.is_empty() {
                    None
                } else {
                    Some(th_hint.clone())
                }
            }),
            snd,
            subj.unwrap_or_default(),
            snip.unwrap_or_default(),
        ),
        None => (
            message_id.clone(),
            message_id.clone(),
            acc_hint,
            if th_hint.is_empty() {
                None
            } else {
                Some(th_hint)
            },
            String::new(),
            String::new(),
            String::new(),
        ),
    };

    let th_param = resolved_thread_id.unwrap_or_default();
    conn.execute(
        r#"
        UPDATE triaged_email_records
        SET deadline = NULL
        WHERE message_id = ?1
           OR message_id = ?2
           OR (?3 != '' AND (thread_id = ?3 OR message_id = ?3))
        "#,
        params![db_id, rfc_id, th_param],
    )
    .map_err(|e| e.to_string())?;

    let fb_id = format!("fb-deadline-{}", uuid::Uuid::new_v4());
    let _ = conn.execute(
        "INSERT INTO ai_triage_feedback (id, email_id, sender, subject, snippet, predicted_category, corrected_category, user_action) VALUES (?1, ?2, ?3, ?4, ?5, 'deadline', 'no_deadline', 'dismiss_deadline')",
        params![fb_id, rfc_id, sender, subject, snippet],
    );

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_evaluate_strict_rules_sender() {
        let cat = TriageCategory {
            id: "1".into(),
            name: "Urgent".into(),
            color: "#ff".into(),
            description: "".into(),
            strict_senders: "alice@example.com".into(),
            strict_keywords: "".into(),
            priority: 5,
            suggested_action: "inbox".into(),
            is_system: false,
        };
        let res = evaluate_strict_rules(
            std::slice::from_ref(&cat),
            "alice@example.com",
            "Hello",
            "",
            None,
        )
        .unwrap();
        assert_eq!(res.category, "Urgent");
    }

    #[test]
    fn test_evaluate_strict_rules_keyword_priority() {
        let cat1 = TriageCategory {
            id: "1".into(),
            name: "Low".into(),
            color: "#00".into(),
            description: "".into(),
            strict_senders: "".into(),
            strict_keywords: "spam".into(),
            priority: 1,
            suggested_action: "inbox".into(),
            is_system: false,
        };
        let cat2 = TriageCategory {
            id: "2".into(),
            name: "High".into(),
            color: "#ff".into(),
            description: "".into(),
            strict_senders: "".into(),
            strict_keywords: "spam".into(),
            priority: 10,
            suggested_action: "inbox".into(),
            is_system: false,
        };
        let res = evaluate_strict_rules(&[cat1, cat2], "bob", "This is spam", "", None).unwrap();
        assert_eq!(res.category, "High");
    }

    #[test]
    fn test_build_prompt() {
        let cat = TriageCategory {
            id: "1".into(),
            name: "Test".into(),
            color: "#ff".into(),
            description: "Desc".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 3,
            suggested_action: "inbox".into(),
            is_system: false,
        };
        let prompt = build_auramate_system_prompt(&[cat], "en");
        assert!(prompt.contains("Language: en"));
        assert!(prompt.contains("Test"));
    }

    #[test]
    fn test_heuristic_categorization() {
        assert_eq!(
            category_for_email_heuristic(
                "EDF",
                "service@edf.fr",
                "Votre facture d'électricité",
                "Paiement requis",
                None
            ),
            "Factures"
        );
        assert_eq!(
            category_for_email_heuristic(
                "GitHub",
                "notifications@github.com",
                "[MyRepo] Pull Request #42 merged",
                "Merged into main",
                None
            ),
            "Dev"
        );
        assert_eq!(
            category_for_email_heuristic(
                "Directeur",
                "boss@corp.com",
                "URGENT : Action requise aujourd'hui",
                "À faire ASAP",
                None
            ),
            "Urgent"
        );
        assert_eq!(
            category_for_email_heuristic(
                "Medium",
                "digest@medium.com",
                "Votre newsletter hebdomadaire",
                "Désabonner en bas",
                None
            ),
            "Newsletters"
        );
    }

    #[test]
    fn test_smart_search_query_parsing() {
        let f = parse_smart_query("les factures d'octobre");
        assert_eq!(f.category.as_deref(), Some("Factures"));
        assert!(f.date_after.is_some());
        assert!(f.explanation.contains("octobre"));

        let f2 = parse_smart_query("non lus avec pièce jointe urgent");
        assert_eq!(f2.unread_only, Some(true));
        assert_eq!(f2.has_attachments, Some(true));
        assert_eq!(f2.category.as_deref(), Some("Urgent"));
    }

    #[test]
    fn test_laya_compute_score_strict_rule() {
        let cat_dev = TriageCategory {
            id: "cat-dev".into(),
            name: "Dev".into(),
            color: "#06b6d4".into(),
            description: "Notifications Git".into(),
            strict_senders: "github.com,gitlab.com".into(),
            strict_keywords: "".into(),
            priority: 3,
            suggested_action: "inbox".into(),
            is_system: true,
        };
        let cat_perso = TriageCategory {
            id: "cat-perso".into(),
            name: "Personnel".into(),
            color: "#3b82f6".into(),
            description: "Perso".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 2,
            suggested_action: "inbox".into(),
            is_system: true,
        };

        let input = LayaScoreInput {
            message_id: Some("msg-101".into()),
            sender: "notifications@github.com".into(),
            subject: "Pull request merged".into(),
            snippet: "Your PR #12 has been merged into main".into(),
            body: None,
        };

        let res = laya_compute_score(&[cat_dev, cat_perso], &input);
        assert_eq!(res.category, "Dev");
        assert_eq!(res.top_category, "Dev");
        assert_eq!(res.confidence, 1.0);
        assert_eq!(res.is_ambiguous, false);
        assert_eq!(res.margin, 1.0);
        assert_eq!(res.message_id.as_deref(), Some("msg-101"));
    }

    #[test]
    fn test_laya_compute_score_strict_keyword() {
        let cat_urgent = TriageCategory {
            id: "cat-urgent".into(),
            name: "Urgent".into(),
            color: "#ef4444".into(),
            description: "Urgent".into(),
            strict_senders: "".into(),
            strict_keywords: "immédiat,asap".into(),
            priority: 5,
            suggested_action: "pin".into(),
            is_system: true,
        };

        let input = LayaScoreInput {
            message_id: Some("msg-102".into()),
            sender: "collegue@entreprise.com".into(),
            subject: "Action nécessaire au plus tôt".into(),
            snippet: "Merci de traiter ce dossier immédiat avant ce soir".into(),
            body: None,
        };

        let res = laya_compute_score(&[cat_urgent], &input);
        assert_eq!(res.category, "Urgent");
        assert_eq!(res.confidence, 1.0);
        assert_eq!(res.is_ambiguous, false);
    }

    #[test]
    fn test_laya_compute_score_multi_criteria_invoice() {
        let cat_factures = TriageCategory {
            id: "cat-factures".into(),
            name: "Factures".into(),
            color: "#10b981".into(),
            description: "Factures et reçus".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 4,
            suggested_action: "archive".into(),
            is_system: true,
        };
        let cat_perso = TriageCategory {
            id: "cat-perso".into(),
            name: "Personnel".into(),
            color: "#3b82f6".into(),
            description: "Messages perso".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 2,
            suggested_action: "inbox".into(),
            is_system: true,
        };

        let input = LayaScoreInput {
            message_id: Some("msg-103".into()),
            sender: "service-client@edf.fr".into(),
            subject: "Votre facture mensuelle d'électricité".into(),
            snippet: "Veuillez trouver ci-joint votre quittance et le montant du prélèvement"
                .into(),
            body: None,
        };

        let res = laya_compute_score(&[cat_factures, cat_perso], &input);
        assert_eq!(res.category, "Factures");
        assert!(res.confidence >= 0.70);
        assert!(res.margin >= 0.18);
        assert_eq!(res.is_ambiguous, false);
    }

    #[test]
    fn test_laya_compute_score_personal_autonomous() {
        let cat_urgent = TriageCategory {
            id: "cat-urgent".into(),
            name: "Urgent".into(),
            color: "#ef4444".into(),
            description: "Urgent".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 5,
            suggested_action: "pin".into(),
            is_system: true,
        };
        let cat_perso = TriageCategory {
            id: "cat-perso".into(),
            name: "Personnel".into(),
            color: "#3b82f6".into(),
            description: "Personnel".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 2,
            suggested_action: "inbox".into(),
            is_system: true,
        };

        // Mail neutre d'un contact : doit être classé en Personnel en toute autonomie sans bloquer l'utilisateur
        let input = LayaScoreInput {
            message_id: Some("msg-104".into()),
            sender: "ami@example.com".into(),
            subject: "Salut".into(),
            snippet: "Tu fais quoi ce week-end ?".into(),
            body: None,
        };

        let res = laya_compute_score(&[cat_urgent, cat_perso], &input);
        assert_eq!(res.category, "Personnel");
        assert_eq!(res.is_ambiguous, false);
    }

    #[test]
    fn test_laya_compute_score_ambiguous_real_dilemma() {
        let cat_urgent = TriageCategory {
            id: "cat-urgent".into(),
            name: "Urgent".into(),
            color: "#ef4444".into(),
            description: "Urgent".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 5,
            suggested_action: "pin".into(),
            is_system: true,
        };
        let cat_factures = TriageCategory {
            id: "cat-factures".into(),
            name: "Factures".into(),
            color: "#10b981".into(),
            description: "Factures".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 4,
            suggested_action: "archive".into(),
            is_system: true,
        };

        // Mail avec signaux forts et équivalents pour DEUX catégories (Urgent vs Facture) -> vrai dilemme
        let input = LayaScoreInput {
            message_id: Some("msg-105".into()),
            sender: "contact@service.fr".into(),
            subject: "URGENT : Facture".into(),
            snippet: "Dernier rappel pour votre quittance".into(),
            body: None,
        };

        let res = laya_compute_score(&[cat_urgent, cat_factures], &input);
        // Les deux catégories ont des scores >= 2.5 et très proches -> dilemme Grill-Me légitime
        assert!(res.is_ambiguous);
    }

    #[tokio::test]
    async fn test_harness_teach_rule_and_triaged_records() {
        // Initialiser la base
        let _ = crate::db_core::init_db();

        let test_cat = TriageCategory {
            id: "cat-test-teach".into(),
            name: "Projet Alpha".into(),
            color: "#a855f7".into(),
            description: "Projet interne Alpha".into(),
            strict_senders: "lead@alpha.com".into(),
            strict_keywords: "alpha".into(),
            priority: 4,
            suggested_action: "inbox".into(),
            is_system: false,
        };
        let saved_id = save_triage_category(test_cat).await.unwrap();
        assert_eq!(saved_id, "cat-test-teach");

        // Enseigner une règle (expéditeur + mot-clé)
        harness_teach_rule(
            "cat-test-teach".to_string(),
            Some("contributor@alpha.com".to_string()),
            Some("roadmap".to_string()),
        )
        .await
        .unwrap();

        // Enseigner à nouveau pour vérifier l'absence de doublons
        harness_teach_rule(
            "cat-test-teach".to_string(),
            Some("contributor@alpha.com".to_string()),
            Some("roadmap".to_string()),
        )
        .await
        .unwrap();

        let categories = list_triage_categories().await.unwrap();
        let cat = categories
            .into_iter()
            .find(|c| c.id == "cat-test-teach")
            .expect("Catégorie test trouvée");
        assert!(cat.strict_senders.contains("contributor@alpha.com"));
        assert!(cat.strict_keywords.contains("roadmap"));

        // Vérifier l'absence de doublons
        let senders_list: Vec<&str> = cat.strict_senders.split(',').collect();
        let kw_list: Vec<&str> = cat.strict_keywords.split(',').collect();
        assert_eq!(
            senders_list
                .iter()
                .filter(|&&s| s == "contributor@alpha.com")
                .count(),
            1
        );
        assert_eq!(kw_list.iter().filter(|&&k| k == "roadmap").count(), 1);

        // Tester mark_email_triaged et get_triaged_message_ids
        let test_account = "test_acc_laya";
        let test_msg_id = "msg_triage_999";
        mark_email_triaged(
            test_account.to_string(),
            test_msg_id.to_string(),
            Some("thread_1".to_string()),
            "contributor@alpha.com".to_string(),
            Some("Roadmap update".to_string()),
            "Projet Alpha".to_string(),
            "inbox".to_string(),
            Some(0.95),
        )
        .await
        .unwrap();

        let triaged_ids = get_triaged_message_ids(test_account.to_string())
            .await
            .unwrap();
        assert!(triaged_ids.contains(&test_msg_id.to_string()));

        // Tester laya_batch_triage
        let batch_input = vec![
            LayaScoreInput {
                message_id: Some("batch_msg_1".into()),
                sender: "contributor@alpha.com".into(),
                subject: "Roadmap discussion".into(),
                snippet: "Let's review the roadmap".into(),
                body: None,
            },
            LayaScoreInput {
                message_id: Some("batch_msg_2".into()),
                sender: "friend@example.com".into(),
                subject: "Coffee?".into(),
                snippet: "Are you free?".into(),
                body: None,
            },
        ];
        let batch_results = laya_batch_triage(test_account.to_string(), batch_input)
            .await
            .unwrap();
        assert_eq!(batch_results.len(), 2);
        assert_eq!(batch_results[0].category, "Projet Alpha");

        // Nettoyage de la catégorie test
        let _ = delete_triage_category("cat-test-teach".to_string()).await;
    }

    #[test]
    fn test_parse_laya_response_ok() {
        let input = LayaScoreInput {
            message_id: Some("m1".into()),
            sender: "a@b.c".into(),
            subject: "s".into(),
            snippet: "x".into(),
            body: None,
        };
        let resp = serde_json::json!({
            "ok": true,
            "answers": {"category": {"type": "choice", "choice": "Dev",
                "probabilities": {"Dev": 0.72, "Urgent": 0.10, "Newsletters": 0.06},
                "answer_confidence": 0.72}},
            "model": "english", "latency_ms": 12.5
        });
        let r = parse_laya_response(&[], &input, &resp).unwrap();
        assert_eq!(r.category, "Dev");
        assert_eq!(r.second_category.as_deref(), Some("Urgent"));
        assert!((r.margin - 0.62).abs() < 1e-9);
        assert!(!r.is_ambiguous);
        assert_eq!(r.message_id.as_deref(), Some("m1"));
    }

    #[test]
    fn test_parse_laya_response_ambiguous_and_invalid() {
        let input = LayaScoreInput {
            message_id: None,
            sender: "a".into(),
            subject: "s".into(),
            snippet: "x".into(),
            body: None,
        };
        let resp = serde_json::json!({
            "ok": true,
            "answers": {"category": {"choice": "Dev",
                "probabilities": {"Dev": 0.45, "Urgent": 0.40}, "answer_confidence": 0.45}}
        });
        assert!(
            parse_laya_response(&[], &input, &resp)
                .unwrap()
                .is_ambiguous
        );
        assert!(parse_laya_response(&[], &input, &serde_json::json!({"ok": true})).is_err());
    }

    #[test]
    fn test_build_laya_payload_custom_category() {
        let input = LayaScoreInput {
            message_id: None,
            sender: "me".into(),
            subject: "Hello".into(),
            snippet: "snip".into(),
            body: None,
        };
        let cat = TriageCategory {
            id: "1".into(),
            name: "Sport".into(),
            color: "#fff".into(),
            description: "".into(),
            strict_senders: "".into(),
            strict_keywords: "".into(),
            priority: 1,
            suggested_action: "inbox".into(),
            is_system: false,
        };
        let p = build_laya_payload(&[cat], &input);
        assert_eq!(p["state"], "De: me\nObjet: Hello\nExtrait: snip");
        assert_eq!(
            p["questions"]["category"]["criteria"]["Sport"],
            "user category Sport"
        );
        assert!(p["questions"]["category"]["criteria"]["Dev"].is_string());
    }

    #[tokio::test]
    async fn test_clear_all_triage_tags() {
        let _ = crate::db_core::init_db();
        let conn = open_db().unwrap();
        let _ = conn.execute(
            "INSERT OR REPLACE INTO triaged_email_records (account_id, message_id, sender, category, action) VALUES ('acc-test-clear', 'msg-test-clear-1', 'test@clear.com', 'Factures', 'archive')",
            [],
        );

        let res = clear_all_triage_tags(Some("acc-test-clear".into()))
            .await
            .unwrap();
        assert!(res.cleared_records >= 1);
    }

    #[tokio::test]
    async fn test_deep_triage_pipeline_and_clear() {
        let _ = crate::db_core::init_db();
        let conn = open_db().unwrap();

        // Insérer deux emails de test dans différents dossiers
        let _ = conn.execute(
            r#"
            INSERT OR REPLACE INTO emails 
            (id, account_id, folder, message_id, from_name, from_address, to_addresses, subject, date, snippet, body_plain)
            VALUES ('deep-1', 'acc-deep', 'INBOX', 'msg-deep-1', 'EDF', 'service@edf.fr', 'moi@test.com', 'Facture électricité', '2026-11-01', 'Paiement reçu', 'Votre facture')
            "#,
            [],
        );
        let _ = conn.execute(
            r#"
            INSERT OR REPLACE INTO emails 
            (id, account_id, folder, message_id, from_name, from_address, to_addresses, subject, date, snippet, body_plain)
            VALUES ('deep-2', 'acc-deep', 'Université', 'msg-deep-2', 'Univ', 'scolarite@univ.fr', 'moi@test.com', 'Emploi du temps', '2026-11-02', 'Planning cours', 'Bonjour')
            "#,
            [],
        );

        // 1. Stats initiales
        let stats = get_deep_triage_stats(Some("acc-deep".into()), Some(true))
            .await
            .unwrap();
        assert!(stats.total_emails >= 2);
        assert!(stats.folders.len() >= 2);

        // 2. Charger les emails non triés en profondeur
        let unproc = load_deep_unprocessed_emails(
            Some("acc-deep".into()),
            Some(true),
            Some(10),
            Some(0),
            Some(true),
        )
        .await
        .unwrap();
        assert!(unproc.iter().any(|e| e.message_id == "msg-deep-1"));
        assert!(unproc.iter().any(|e| e.message_id == "msg-deep-2"));

        // 3. Batch triage Laya en profondeur
        let batch_res = run_deep_laya_batch(Some("acc-deep".into()), Some(true), Some(10))
            .await
            .unwrap();
        assert!(batch_res.triaged_count >= 2);

        // 4. Détaguage en profondeur
        let clear_res = deep_clear_all_triage_tags(Some("acc-deep".into()))
            .await
            .unwrap();
        assert!(clear_res.cleared_records >= 2);
        assert!(clear_res.total_emails_in_mailbox >= 2);
        assert!(clear_res.total_folders >= 2);
    }

    #[tokio::test]
    async fn test_reclassify_email_and_learn() {
        let _ = crate::db_core::init_db();

        // 1. Reclasser un courriel de dev en Dev en apprenant le domaine
        let input = ReclassifyInput {
            account_id: "acc-reclass-test".into(),
            message_id: "msg-reclass-1".into(),
            thread_id: Some("th-reclass-1".into()),
            sender: "Forge Team <notifications@mycompany.dev>".into(),
            email_address: Some("notifications@mycompany.dev".into()),
            subject: Some("Nouveau commit sur la branche main".into()),
            snippet: Some("Voir les détails du build".into()),
            old_category: Some("Personnel".into()),
            new_category: "Dev".into(),
            learn_rule: Some(true),
            rule_type: Some("domain".into()),
            custom_keyword: None,
        };

        let res = reclassify_email_and_learn(input).await.unwrap();
        assert!(res.success);
        assert_eq!(res.new_category, "Dev");
        assert!(res.learned_rule.is_some());
        let rule_msg = res.learned_rule.unwrap();
        assert!(rule_msg.contains("mycompany.dev"));

        // 2. Vérifier que la règle est présente dans la catégorie Dev
        let categories = list_triage_categories().await.unwrap();
        let dev_cat = categories
            .iter()
            .find(|c| c.name == "Dev")
            .expect("Dev category found");
        assert!(dev_cat.strict_senders.contains("mycompany.dev"));

        // 3. Tester qu'un nouvel email de ce domaine est désormais classé en Dev immédiatement
        let new_input = LayaScoreInput {
            message_id: Some("msg-future".into()),
            sender: "support@mycompany.dev".into(),
            subject: "Mise à jour système".into(),
            snippet: "Maintenance prévue".into(),
            body: None,
        };
        let score = laya_compute_score(&categories, &new_input);
        assert_eq!(score.category, "Dev");
        assert_eq!(score.confidence, 1.0);
    }

    #[tokio::test]
    async fn test_reclassify_tag_records_feedback_and_overrides_false_positive_phishing() {
        let _ = crate::db_core::init_db();
        let conn = crate::db_core::open_db().unwrap();

        let acc_id = "acc-fp-phishing-test";
        let email_id = "msg-fp-phishing-1";
        let _ = conn.execute(
            "DELETE FROM ai_triage_feedback WHERE email_id = ?1",
            params![email_id],
        );
        let _ = conn.execute(
            "DELETE FROM learned_triage_rules WHERE account_id = ?1",
            params![acc_id],
        );
        let _ = conn.execute(
            "INSERT OR REPLACE INTO emails (id, account_id, thread_id, message_id, sender, subject, snippet, body_plain, body_html, internal_date, unread, folder) VALUES (?1, ?2, 'th-fp-1', ?1, 'Billing <factures@trusted-partner.fr>', 'Votre relevé mensuel', 'Consultez votre relevé', 'Bonjour', '', 1700000000000, 1, 'INBOX')",
            params![email_id, acc_id],
        );
        let _ = conn.execute(
            "INSERT OR REPLACE INTO triaged_email_records (account_id, message_id, thread_id, sender, subject, category, action, confidence) VALUES (?1, ?2, 'th-fp-1', 'Billing <factures@trusted-partner.fr>', 'Votre relevé mensuel', 'phishing', 'trash', 0.9)",
            params![acc_id, email_id],
        );
        drop(conn);

        let res = reclassify_email_and_learn(ReclassifyInput {
            account_id: acc_id.into(),
            message_id: email_id.into(),
            thread_id: Some("th-fp-1".into()),
            sender: "Billing <factures@trusted-partner.fr>".into(),
            email_address: Some("factures@trusted-partner.fr".into()),
            subject: Some("Votre relevé mensuel".into()),
            snippet: Some("Consultez votre relevé".into()),
            old_category: Some("phishing".into()),
            new_category: "Personnel".into(),
            learn_rule: Some(true),
            rule_type: Some("domain".into()),
            custom_keyword: None,
        })
        .await
        .unwrap();
        assert!(res.success);

        let conn = crate::db_core::open_db().unwrap();
        let fb: (String, String, String) = conn
            .query_row(
                "SELECT predicted_category, corrected_category, user_action FROM ai_triage_feedback WHERE email_id = ?1 ORDER BY created_at DESC LIMIT 1",
                params![email_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(fb.0, "phishing");
        assert_eq!(fb.1, "Personnel");
        assert_eq!(fb.2, "reclassify_tag");

        let updated_tag: String = conn
            .query_row(
                "SELECT category FROM triaged_email_records WHERE message_id = ?1",
                params![email_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(updated_tag, "Personnel");

        let matched = evaluate_learned_rules(
            &conn,
            acc_id,
            "factures@trusted-partner.fr",
            "Nouveau relevé",
            "Bonjour",
        )
        .expect("Learned user rule should match future emails from trusted-partner.fr");
        assert_eq!(matched.target_category, "perso");
        assert_eq!(matched.source, "user");
    }

    #[tokio::test]
    async fn test_reclassify_public_webmail_and_keyword() {
        let _ = crate::db_core::init_db();

        // Tester un webmail public (ex: gmail) : doit apprendre l'adresse exacte, pas le domaine entier
        let input = ReclassifyInput {
            account_id: "acc-reclass-webmail".into(),
            message_id: "msg-webmail-1".into(),
            thread_id: None,
            sender: "Mon Ami <ami.particulier@gmail.com>".into(),
            email_address: Some("ami.particulier@gmail.com".into()),
            subject: Some("Photos du week-end".into()),
            snippet: Some("Voici les photos souvenir".into()),
            old_category: Some("Newsletters".into()),
            new_category: "Personnel".into(),
            learn_rule: Some(true),
            rule_type: Some("domain".into()), // même avec domain sélectionné, la protection webmail public force l'adresse
            custom_keyword: Some("photos-vacances".into()),
        };

        let res = reclassify_email_and_learn(input).await.unwrap();
        assert!(res.success);
        let rule_msg = res.learned_rule.unwrap();
        // Ne doit PAS avoir appris "gmail.com" pour ne pas bloquer les autres utilisateurs de Gmail
        assert!(!rule_msg.contains("sender 'gmail.com'"));
        assert!(rule_msg.contains("ami.particulier@gmail.com"));

        let categories = list_triage_categories().await.unwrap();
        let pers_cat = categories
            .iter()
            .find(|c| c.name == "Personnel")
            .expect("Personnel category found");
        assert!(pers_cat
            .strict_senders
            .contains("ami.particulier@gmail.com"));
        assert!(pers_cat.strict_keywords.contains("photos-vacances"));
    }

    #[test]
    fn test_should_auto_delete_newsletter_low_confidence() {
        assert!(!should_auto_delete(0.94, false, "Newsletters"));
    }

    #[test]
    fn test_should_auto_delete_newsletter_exact_threshold() {
        assert!(should_auto_delete(0.95, false, "Newsletters"));
    }

    #[test]
    fn test_should_auto_delete_newsletter_ambiguous() {
        assert!(!should_auto_delete(0.95, true, "Newsletters"));
    }

    #[test]
    fn test_should_auto_delete_unsafe_category_invoices() {
        assert!(!should_auto_delete(0.99, false, "Invoices"));
    }

    #[test]
    fn test_should_auto_delete_unsafe_category_personal() {
        assert!(!should_auto_delete(0.99, false, "Personal"));
    }

    #[test]
    fn test_should_auto_delete_unsafe_category_urgent() {
        assert!(!should_auto_delete(0.99, false, "Urgent"));
    }

    #[test]
    fn test_should_auto_delete_unsafe_category_dev() {
        assert!(!should_auto_delete(0.99, false, "Dev"));
    }

    #[test]
    fn test_build_auradecision_user_prompt_format() {
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let prompt = build_auradecision_user_prompt(
            Some("2026-11-19T08:00:00Z"),
            "alice@example.com",
            "Facture à régler",
            "Aperçu ignoré",
            "<p>Bonjour,</p>\n\n<p>Merci de   régler avant   demain.</p>",
        );
        let lines: Vec<&str> = prompt.lines().collect();
        assert_eq!(lines.len(), 5);
        assert_eq!(lines[0], format!("Date du jour : {}", today));
        assert_eq!(lines[1], "Date de réception : 2026-11-19T08:00:00Z");
        assert_eq!(lines[2], "Expéditeur : alice@example.com");
        assert_eq!(lines[3], "Objet : Facture à régler");
        assert_eq!(
            lines[4],
            "Contenu : Bonjour, Merci de régler avant demain."
        );
    }

    #[test]
    fn test_build_auradecision_user_prompt_truncates_content_to_600_chars() {
        let long_body = format!(
            "<div>{}</div>",
            "alpha   beta   gamma   ".repeat(60)
        );
        let prompt = build_auradecision_user_prompt(
            Some("2026-11-21"),
            "sender@example.com",
            "Sujet test",
            "",
            &long_body,
        );
        let content_line = prompt.lines().nth(4).expect("5th line Contenu");
        let content_text = content_line.strip_prefix("Contenu : ").expect("Contenu prefix");
        assert_eq!(content_text.chars().count(), 600);
        assert!(!content_text.contains("<div>"));
        assert!(!content_text.contains("  "));
    }

    #[test]
    fn test_filter_hallucinated_deadline_rejects_past_year() {
        assert_eq!(
            filter_hallucinated_deadline(
                Some("2023-11-15"),
                Some("2026-11-16T14:13:01+01:00"),
                "Validation avant demain",
                "Merci de répondre avant demain 17h"
            ),
            None
        );
        assert_eq!(
            filter_hallucinated_deadline(
                Some("2024-05-01"),
                Some("2026-11-16T14:13:01+01:00"),
                "Devoir à rendre le 20 novembre",
                "Rendu avant le 20 novembre"
            ),
            None
        );
    }

    #[test]
    fn test_filter_hallucinated_deadline_rejects_missing_temporal_cue() {
        assert_eq!(
            filter_hallucinated_deadline(
                Some("2026-11-15"),
                Some("2026-11-16T14:13:01+01:00"),
                "SSH key was added to your account",
                "A new public key was added to your account. You may remove it immediately."
            ),
            None
        );
        assert_eq!(
            filter_hallucinated_deadline(
                Some("2026-11-15"),
                Some("2026-11-09T10:16:28Z"),
                "Stop parsing broken JSON from model responses",
                "Enforce a JSON Schema on responses with response_format."
            ),
            None
        );
    }

    #[test]
    fn test_filter_hallucinated_deadline_accepts_valid_temporal_cues() {
        let cases = [
            ("Rappel", "Merci de répondre demain matin", "2026-11-21"),
            ("Réunion", "On se voit vendredi pour finaliser", "2026-11-20"),
            (
                "Inscription",
                "Dossier à déposer avant le 25 novembre",
                "2026-11-25",
            ),
            ("Paiement", "Facture payable au 30/11/2026", "2026-11-30"),
            (
                "Devoirs",
                "Vous avez des devoirs à rendre dans 7 jours",
                "2026-11-20",
            ),
            (
                "Contrat",
                "Date d'échéance fixée pour votre dossier",
                "2026-12-01",
            ),
            (
                "Carte bancaire",
                "Expiration imminente de votre justificatif",
                "2026-12-10",
            ),
            ("Invoice", "Please submit your report by May 15", "2026-05-15"),
        ];
        for (subject, body, expected_dl) in cases {
            assert_eq!(
                filter_hallucinated_deadline(
                    Some(expected_dl),
                    Some("2026-01-10T09:00:00Z"),
                    subject,
                    body
                ),
                Some(expected_dl.to_string()),
                "Expected deadline {} to be preserved for subject='{}' body='{}'",
                expected_dl,
                subject,
                body
            );
        }
    }

    #[test]
    fn test_purge_hallucinated_2023_deadlines_on_conn() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE triaged_email_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id TEXT NOT NULL,
                message_id TEXT NOT NULL,
                thread_id TEXT,
                sender TEXT NOT NULL,
                subject TEXT,
                category TEXT NOT NULL,
                action TEXT NOT NULL,
                confidence REAL DEFAULT 1.0,
                deadline TEXT,
                triaged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO triaged_email_records (account_id, message_id, sender, subject, category, action, deadline)
            VALUES
                ('acc1', 'm1', 'a@b.fr', 's1', 'urgent', 'pin', '2023-11-15'),
                ('acc1', 'm2', 'a@b.fr', 's2', 'urgent', 'pin', ' 2023-10-01 '),
                ('acc1', 'm3', 'a@b.fr', 's3', 'urgent', 'pin', '2026-11-20');
            "#,
        )
        .unwrap();

        let cleaned = purge_hallucinated_2023_deadlines_on_conn(&conn).unwrap();
        assert_eq!(cleaned, 2);

        let m1_dl: Option<String> = conn
            .query_row(
                "SELECT deadline FROM triaged_email_records WHERE message_id = 'm1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let m2_dl: Option<String> = conn
            .query_row(
                "SELECT deadline FROM triaged_email_records WHERE message_id = 'm2'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let m3_dl: Option<String> = conn
            .query_row(
                "SELECT deadline FROM triaged_email_records WHERE message_id = 'm3'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(m1_dl, None);
        assert_eq!(m2_dl, None);
        assert_eq!(m3_dl.as_deref(), Some("2026-11-20"));
    }

    #[test]
    fn test_compute_relative_deadline_month_and_year_rollover() {
        assert_eq!(
            compute_relative_deadline(
                Some("2026-11-27T10:00:00+01:00"),
                "Facture",
                "Merci de régler dans 8 jours"
            ),
            Some("2026-12-05".to_string())
        );
        assert_eq!(
            resolve_auradecision_deadline(
                "urgent",
                Some("2026-11-35"),
                Some("2026-11-27"),
                "Facture",
                "Merci de régler dans 8 jours"
            ),
            Some("2026-12-05".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-27"), "Rappel", "Réponse d'ici 8 jours"),
            Some("2026-12-05".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-27"), "Rappel", "Réponse d’ici 8 jours"),
            Some("2026-12-05".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-27"), "Dossier", "À envoyer dans 2 semaines"),
            Some("2026-12-11".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-27"), "Contrat", "Renouvellement dans 2 mois"),
            Some("2027-01-27".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-01-31"), "Abonnement", "Échéance dans 1 mois"),
            Some("2026-02-28".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-30"), "Réunion", "Merci de confirmer demain"),
            Some("2026-12-01".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-29"), "Rendu", "À déposer après-demain"),
            Some("2026-12-01".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-29"), "Note", "Voir le lendemain de la réunion"),
            None
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-27"), "Point", "Rendez-vous lundi prochain"),
            Some("2026-11-30".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-27"), "Point", "Rendez-vous mardi prochain"),
            Some("2026-12-01".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-27"), "Point", "Rendez-vous vendredi prochain"),
            Some("2026-12-04".to_string())
        );
        assert_eq!(
            compute_relative_deadline(Some("2026-11-27"), "Point", "Rendez-vous dimanche prochain"),
            Some("2026-11-29".to_string())
        );
        for non_urgent in ["newsletter", "perso", "phishing"] {
            assert_eq!(
                resolve_auradecision_deadline(
                    non_urgent,
                    Some("2026-12-05"),
                    Some("2026-11-27"),
                    "Offre",
                    "Valable dans 8 jours"
                ),
                None
            );
        }
    }

    #[test]
    fn test_filter_hallucinated_deadline_rejects_invalid_calendar_dates() {
        for invalid in ["2026-11-35", "2026-02-29", "2026-13-01", "2026-11-00", "2026-11-05abc"] {
            assert_eq!(
                filter_hallucinated_deadline(
                    Some(invalid),
                    Some("2026-11-27"),
                    "Facture urgente",
                    "Facture à régler fin novembre"
                ),
                None,
                "Expected invalid date '{invalid}' to be rejected"
            );
        }
        assert_eq!(
            resolve_auradecision_deadline(
                "urgent",
                Some("2026-11-35"),
                Some("2026-11-27"),
                "Facture",
                "Facture à régler fin novembre"
            ),
            None
        );
        assert_eq!(
            filter_hallucinated_deadline(
                Some("2028-02-29"),
                Some("2028-02-01"),
                "Déclaration",
                "Dossier à soumettre avant le 29 février"
            ),
            Some("2028-02-29".to_string())
        );
    }

    #[test]
    fn test_purge_invalid_and_legacy_deadlines_on_conn() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE triaged_email_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id TEXT NOT NULL,
                message_id TEXT NOT NULL,
                thread_id TEXT,
                sender TEXT NOT NULL,
                subject TEXT,
                category TEXT NOT NULL,
                action TEXT NOT NULL,
                confidence REAL DEFAULT 1.0,
                deadline TEXT,
                triaged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO triaged_email_records (account_id, message_id, sender, subject, category, action, deadline)
            VALUES
                ('acc1', 'm1', 'a@b.fr', 's1', 'urgent', 'pin', '2023-11-15'),
                ('acc1', 'm2', 'a@b.fr', 's2', 'urgent', 'pin', ' 2023-10-01 '),
                ('acc1', 'm3', 'a@b.fr', 's3', 'urgent', 'pin', '2024-06-15'),
                ('acc1', 'm4', 'a@b.fr', 's4', 'urgent', 'pin', '2026-11-35'),
                ('acc1', 'm5', 'a@b.fr', 's5', 'urgent', 'pin', '2026-02-29'),
                ('acc1', 'm6', 'a@b.fr', 's6', 'urgent', 'pin', 'invalid-date'),
                ('acc1', 'm7', 'a@b.fr', 's7', 'urgent', 'pin', '2026-11-20'),
                ('acc1', 'm8', 'a@b.fr', 's8', 'urgent', 'pin', '2026-12-05');
            "#,
        )
        .unwrap();

        let cleaned = purge_invalid_and_legacy_deadlines_on_conn(&conn).unwrap();
        assert_eq!(cleaned, 6);

        let rows: Vec<(String, Option<String>)> = {
            let mut stmt = conn
                .prepare("SELECT message_id, deadline FROM triaged_email_records ORDER BY message_id")
                .unwrap();
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect()
        };
        assert_eq!(
            rows,
            vec![
                ("m1".to_string(), None),
                ("m2".to_string(), None),
                ("m3".to_string(), None),
                ("m4".to_string(), None),
                ("m5".to_string(), None),
                ("m6".to_string(), None),
                ("m7".to_string(), Some("2026-11-20".to_string())),
                ("m8".to_string(), Some("2026-12-05".to_string())),
            ]
        );
    }

    fn setup_learned_rules_test_db() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE triaged_email_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id TEXT NOT NULL,
                message_id TEXT NOT NULL,
                thread_id TEXT,
                sender TEXT NOT NULL,
                subject TEXT,
                category TEXT NOT NULL,
                action TEXT NOT NULL,
                confidence REAL DEFAULT 1.0,
                deadline TEXT,
                triage_reason TEXT,
                triaged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(account_id, message_id)
            );
            CREATE TABLE learned_triage_rules (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL DEFAULT '',
                rule_type TEXT NOT NULL CHECK(rule_type IN ('sender', 'domain', 'keyword')),
                pattern TEXT NOT NULL,
                target_category TEXT NOT NULL,
                source TEXT NOT NULL CHECK(source IN ('user', 'auto_learned', 'seed')),
                hit_count INTEGER NOT NULL DEFAULT 0,
                confirmations INTEGER NOT NULL DEFAULT 1,
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE UNIQUE INDEX idx_learned_triage_rules_unique
                ON learned_triage_rules(account_id, rule_type, pattern);
            INSERT INTO learned_triage_rules (id, account_id, rule_type, pattern, target_category, source, hit_count, confirmations, enabled)
            VALUES ('seed-kw-unsubscribe', '', 'keyword', 'unsubscribe', 'newsletter', 'seed', 0, 1, 1);
            "#,
        )
        .unwrap();
        conn
    }

    #[test]
    fn test_local_rule_short_circuits_ollama_and_increments_hits() {
        let conn = setup_learned_rules_test_db();

        let matched = try_triage_with_local_rules_on_conn(
            &conn,
            "acc1",
            "digest@newsletter-media.fr",
            "Édition de novembre",
            "Découvrez les actualités de la semaine. Click here to unsubscribe.",
        )
        .expect("Expected seed unsubscribe rule to match");
        assert_eq!(matched.target_category, "newsletter");
        assert_eq!(matched.source, "seed");
        assert_eq!(matched.reason, "Local rule (seed) : unsubscribe");

        let hits: i64 = conn
            .query_row(
                "SELECT hit_count FROM learned_triage_rules WHERE id = 'seed-kw-unsubscribe'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(hits, 1);

        // Strong deadline cue must bypass Stage 1 so auradecision-v3 handles urgency + deadline
        let deferred = try_triage_with_local_rules_on_conn(
            &conn,
            "acc1",
            "digest@newsletter-media.fr",
            "Facture urgente",
            "Merci de régler dans 8 jours. Unsubscribe.",
        );
        assert_eq!(deferred, None);
    }

    #[test]
    fn test_auto_learn_promotes_sender_after_three_consecutive_decisions() {
        let conn = setup_learned_rules_test_db();

        // 2 consecutive classifications for non-generic domain stripe.com -> not promoted yet
        for i in 1..=2 {
            conn.execute(
                "INSERT INTO triaged_email_records (account_id, message_id, sender, subject, category, action, deadline) VALUES ('acc1', ?1, 'receipts@stripe.com', 'Reçu', 'newsletter', 'archive', NULL)",
                params![format!("stripe-{i}")],
            )
            .unwrap();
            let res = maybe_auto_learn_rule_from_decision_on_conn(
                &conn,
                "acc1",
                "Stripe <receipts@stripe.com>",
                "newsletter",
                None,
            )
            .unwrap();
            assert_eq!(res, None);
        }

        // 3rd consecutive classification -> promoted to domain rule
        conn.execute(
            "INSERT INTO triaged_email_records (account_id, message_id, sender, subject, category, action, deadline) VALUES ('acc1', 'stripe-3', 'receipts@stripe.com', 'Reçu', 'newsletter', 'archive', NULL)",
            [],
        )
        .unwrap();
        let promoted = maybe_auto_learn_rule_from_decision_on_conn(
            &conn,
            "acc1",
            "Stripe <receipts@stripe.com>",
            "newsletter",
            None,
        )
        .unwrap()
        .expect("Expected stripe.com to be auto-learned after 3 hits");
        assert_eq!(promoted.rule_type, "domain");
        assert_eq!(promoted.pattern, "stripe.com");
        assert_eq!(promoted.target_category, "newsletter");
        assert_eq!(promoted.source, "auto_learned");
        assert_eq!(promoted.confirmations, 3);

        // Public webmail gmail.com must promote full sender email, never domain gmail.com
        for i in 1..=3 {
            conn.execute(
                "INSERT INTO triaged_email_records (account_id, message_id, sender, subject, category, action, deadline) VALUES ('acc1', ?1, 'alice@gmail.com', 'Coucou', 'perso', 'inbox', NULL)",
                params![format!("gmail-{i}")],
            )
            .unwrap();
        }
        let gmail_rule = maybe_auto_learn_rule_from_decision_on_conn(
            &conn,
            "acc1",
            "Alice <alice@gmail.com>",
            "perso",
            None,
        )
        .unwrap()
        .expect("Expected alice@gmail.com sender rule");
        assert_eq!(gmail_rule.rule_type, "sender");
        assert_eq!(gmail_rule.pattern, "alice@gmail.com");
        assert_eq!(gmail_rule.target_category, "perso");

        // Deadline presence prevents auto-learning
        for i in 1..=3 {
            conn.execute(
                "INSERT INTO triaged_email_records (account_id, message_id, sender, subject, category, action, deadline) VALUES ('acc1', ?1, 'alerts@acme.io', 'Alerte', 'urgent', 'pin', NULL)",
                params![format!("acme-{i}")],
            )
            .unwrap();
        }
        let with_deadline = maybe_auto_learn_rule_from_decision_on_conn(
            &conn,
            "acc1",
            "alerts@acme.io",
            "urgent",
            Some("2026-12-05"),
        )
        .unwrap();
        assert_eq!(with_deadline, None);
    }

    #[test]
    fn test_user_rule_overrides_auto_learned_rule() {
        let conn = setup_learned_rules_test_db();

        // 1. Auto-learned domain rule
        let auto_rule = upsert_learned_rule_on_conn(
            &conn,
            &UpsertLearnedRuleInput {
                id: None,
                account_id: Some("acc1".to_string()),
                rule_type: "domain".to_string(),
                pattern: "partner.io".to_string(),
                target_category: "newsletter".to_string(),
                source: Some("auto_learned".to_string()),
                enabled: Some(true),
            },
        )
        .unwrap();
        assert_eq!(auto_rule.source, "auto_learned");

        // 2. User keyword rule has higher priority than auto_learned domain rule
        let kw_user = upsert_learned_rule_on_conn(
            &conn,
            &UpsertLearnedRuleInput {
                id: None,
                account_id: Some("acc1".to_string()),
                rule_type: "keyword".to_string(),
                pattern: "partner-vip".to_string(),
                target_category: "urgent".to_string(),
                source: Some("user".to_string()),
                enabled: Some(true),
            },
        )
        .unwrap();
        assert_eq!(kw_user.source, "user");

        let matched = evaluate_learned_rules(
            &conn,
            "acc1",
            "news@partner.io",
            "Message partner-vip",
            "Contenu standard",
        )
        .unwrap();
        assert_eq!(matched.target_category, "urgent");
        assert_eq!(matched.source, "user");

        // 3. User correction on the same domain promotes it to 'user' and prevents auto_learned overwrite
        let user_domain = upsert_learned_rule_on_conn(
            &conn,
            &UpsertLearnedRuleInput {
                id: None,
                account_id: Some("acc1".to_string()),
                rule_type: "domain".to_string(),
                pattern: "partner.io".to_string(),
                target_category: "perso".to_string(),
                source: Some("user".to_string()),
                enabled: Some(true),
            },
        )
        .unwrap();
        assert_eq!(user_domain.source, "user");
        assert_eq!(user_domain.target_category, "perso");

        for i in 1..=3 {
            conn.execute(
                "INSERT INTO triaged_email_records (account_id, message_id, sender, subject, category, action, deadline) VALUES ('acc1', ?1, 'news@partner.io', 'Info', 'newsletter', 'archive', NULL)",
                params![format!("partner-{i}")],
            )
            .unwrap();
        }
        let blocked_auto = maybe_auto_learn_rule_from_decision_on_conn(
            &conn,
            "acc1",
            "news@partner.io",
            "newsletter",
            None,
        )
        .unwrap();
        assert_eq!(blocked_auto, None);

        let final_match = evaluate_learned_rules(
            &conn,
            "acc1",
            "news@partner.io",
            "Infolettre",
            "Bonjour",
        )
        .unwrap();
        assert_eq!(final_match.target_category, "perso");
        assert_eq!(final_match.source, "user");
    }
}
