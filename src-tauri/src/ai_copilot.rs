#![allow(dead_code, unused_imports, unused_variables)]
use crate::ai_config::{call_llm, get_ai_settings_from_db};
use crate::ai_search::search_emails_smart;
use crate::db_core::open_db;
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadSummaryResult {
    pub summary: String,
    #[serde(default, alias = "key_points")]
    pub key_points: Vec<String>,
    #[serde(default, alias = "next_action")]
    pub next_action: Option<String>,
    pub sentiment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftReplyResult {
    pub subject: String,
    pub body: String,
    pub intent: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionItem {
    #[serde(default, alias = "task")]
    pub task: String,
    #[serde(default, alias = "assignee")]
    pub assignee: Option<String>,
    #[serde(default, alias = "priority")]
    pub priority: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedDeadline {
    pub title: String,
    #[serde(default, alias = "date_str")]
    pub date_str: String,
    #[serde(default, alias = "is_approaching")]
    pub is_approaching: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedContact {
    #[serde(default, alias = "name")]
    pub name: String,
    #[serde(default, alias = "email")]
    pub email: Option<String>,
    #[serde(default, alias = "role")]
    pub role: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractionResult {
    #[serde(default, alias = "tasks")]
    pub tasks: Vec<ActionItem>,
    #[serde(default, alias = "deadlines")]
    pub deadlines: Vec<ExtractedDeadline>,
    #[serde(default, alias = "contacts")]
    pub contacts: Vec<ExtractedContact>,
    #[serde(default, alias = "key_figures")]
    pub key_figures: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopilotChatMessage {
    pub role: String, // "user" | "assistant" | "system"
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmailCitation {
    pub email_id: String,
    pub thread_id: String,
    pub subject: String,
    pub sender: String,
    pub date: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopilotChatResponse {
    pub reply: String,
    pub citations: Vec<EmailCitation>,
    pub suggested_actions: Vec<String>,
}

// 1. Thread Summarization
pub async fn summarize_thread_content(
    subject: &str,
    sender: &str,
    content: &str,
) -> Result<ThreadSummaryResult, String> {
    let settings = get_ai_settings_from_db().unwrap_or_default();

    if settings.enabled && settings.provider != "rules_only" {
        let system_prompt =
            "You are Aura Copilot, an elite email assistant. Summarize the provided email in the email's language (default to English if unclear). \
Respond STRICTLY with valid JSON using the following keys:\n\
{\n\
  \"summary\": \"Clear 2-3 sentence summary\",\n\
  \"key_points\": [\"key point 1\", \"key point 2\"],\n\
  \"next_action\": \"Recommended action or follow-up (optional)\",\n\
  \"sentiment\": \"Neutral\" | \"Urgent\" | \"Positive\" | \"Action required\"\n\
}";

        let bounded_content: String = content.chars().take(2000).collect();
        let user_prompt = format!(
            "Subject: {}\nSender: {}\nMessage content:\n{}",
            subject, sender, bounded_content
        );

        if let Ok(response) = call_llm(&settings, system_prompt, &user_prompt, Some(0.3)).await {
            // Find JSON in response
            if let Some(start) = response.find('{') {
                if let Some(end) = response.rfind('}') {
                    let json_str = &response[start..=end];
                    if let Ok(res) = serde_json::from_str::<ThreadSummaryResult>(json_str) {
                        return Ok(res);
                    }
                }
            }
        }
    }

    // Heuristic offline fallback
    let lines: Vec<&str> = content
        .lines()
        .map(|l| l.trim())
        .filter(|l| {
            !l.is_empty()
                && !l.starts_with('>')
                && !l.starts_with("Cordialement")
                && !l.starts_with("Bien à vous")
        })
        .collect();

    let clean_text = lines.join(" ");
    let mut key_points = Vec::new();

    for line in lines.iter().take(6) {
        if line.len() > 20 && !key_points.contains(&line.to_string()) {
            key_points.push(line.to_string());
        }
        if key_points.len() >= 3 {
            break;
        }
    }

    if key_points.is_empty() {
        key_points.push(format!("Message regarding: {}", subject));
    }

    let next_action = if clean_text.to_lowercase().contains("merci de")
        || clean_text.to_lowercase().contains("veuillez")
        || clean_text.to_lowercase().contains("please")
        || clean_text.to_lowercase().contains("urgent")
    {
        Some("A reply or confirmation appears to be required.".to_string())
    } else {
        None
    };

    let sentiment = if subject.to_lowercase().contains("urgent")
        || clean_text.to_lowercase().contains("urgent")
    {
        "Urgent".to_string()
    } else if clean_text.to_lowercase().contains("merci")
        || clean_text.to_lowercase().contains("félicitations")
        || clean_text.to_lowercase().contains("thank")
        || clean_text.to_lowercase().contains("congratulations")
    {
        "Positive".to_string()
    } else {
        "Neutral".to_string()
    };

    let short_summary = if clean_text.len() > 180 {
        format!("{}…", &clean_text[..180])
    } else if !clean_text.is_empty() {
        clean_text
    } else {
        format!("Message from {} regarding \"{}\".", sender, subject)
    };

    Ok(ThreadSummaryResult {
        summary: short_summary,
        key_points,
        next_action,
        sentiment,
    })
}

// 2. Contextual Reply Drafting
pub async fn draft_contextual_reply(
    subject: &str,
    sender: &str,
    content: &str,
    intent: &str,
    custom_instructions: Option<&str>,
    user_name: Option<&str>,
) -> Result<DraftReplyResult, String> {
    let settings = get_ai_settings_from_db().unwrap_or_default();
    let reply_subject = if subject.to_lowercase().starts_with("re:") {
        subject.to_string()
    } else {
        format!("Re: {}", subject)
    };
    let signoff = user_name.unwrap_or("Cordialement");

    if settings.enabled && settings.provider != "rules_only" {
        let sent_examples = crate::db_queries::get_recent_sent_examples(5);
        let style_block = if sent_examples.is_empty() {
            String::new()
        } else {
            format!(
                "\n\nExamples of sent emails (SENT) to match the user's tone, structure, and signature:\n{}",
                sent_examples.join("\n---\n")
            )
        };
        let is_rewrite = matches!(intent, "warm" | "formal" | "concise" | "polish" | "rewrite");
        let (system_prompt, user_prompt) = if is_rewrite {
            let style_desc = match intent {
                "warm" => "Make this message warm, friendly, pleasant, and natural while fixing spelling and grammar.",
                "formal" => "Make this message formal, polished, courteous, and refined, suitable for high-level professional correspondence.",
                "concise" => "Make this message direct, impactful, and concise, removing redundancies while remaining courteous.",
                _ => "Improve the style, clarity, and impact of this message in polished language matching the original message's language (default to English).",
            };
            (
                format!(
                    "You are an elite writing assistant for AuraMail. \
Your task is to rewrite and polish the provided message in the requested style, preserving the original language (or English by default).\n\
Target style: {}\n\
Specific instructions: {}{}\n\
STRICT RULE: Respond ONLY with the final rewritten text, ready to send. Do not include any commentary, preamble, or quotation marks.",
                    style_desc,
                    custom_instructions.unwrap_or("Preserve the original intent and meaning"),
                    style_block
                ),
                format!("Message to rewrite:\n{}", content)
            )
        } else {
            let intent_desc = match intent {
                "agree" => "Confirm agreement / accept the request or proposal warmly.",
                "decline" => "Politely and courteously decline with regret.",
                "request_info" => "Ask for clarification or follow-up details needed.",
                _ => "Reply appropriately and professionally.",
            };

            (
                format!(
                    "You are an elite email drafting assistant. Write a professional, warm, and concise email reply in the language of the received email (default to English if unclear).\n\
Intent: {}\n\
Additional instructions: {}\n\
Signature: {}{}\n\
Respond ONLY with the email body ready to send (no preamble or meta-commentary).",
                    intent_desc,
                    custom_instructions.unwrap_or("None"),
                    signoff,
                    style_block
                ),
                format!(
                    "Email received from: {}\nSubject: {}\nContent:\n{}",
                    sender, subject, content
                )
            )
        };

        if let Ok(body) = call_llm(&settings, &system_prompt, &user_prompt, Some(0.4)).await {
            let trimmed = body.trim();
            if !trimmed.is_empty() {
                return Ok(DraftReplyResult {
                    subject: reply_subject,
                    body: trimmed.to_string(),
                    intent: intent.to_string(),
                });
            }
        }
    }

    // Heuristic offline templates
    let sender_first_name = sender.split_whitespace().next().unwrap_or(sender);
    let greeting = format!("Hello {},", sender_first_name);

    let draft_body = match intent {
        "warm" => {
            if content.trim().is_empty() {
                format!("Hello {},\n\nI hope you are doing very well.\n\nWarm regards,\n{}", sender_first_name, signoff)
            } else {
                format!("{}\n\nWarm regards,\n{}", content.trim(), signoff)
            }
        }
        "formal" => {
            if content.trim().is_empty() {
                format!("Dear Sir or Madam,\n\nYours faithfully,\n\n{}", signoff)
            } else {
                format!("Dear Sir or Madam,\n\n{}\n\nPlease let me know if you need anything further.\n\nBest regards,\n{}", content.trim(), signoff)
            }
        }
        "concise" => content.trim().to_string(),
        "agree" => {
            format!(
                "{}\n\nThank you for your message.\n\nI confirm my agreement regarding {}.\n\nPlease let me know if you need anything else.\n\nBest regards,\n{}",
                greeting, subject, signoff
            )
        }
        "decline" => {
            format!(
                "{}\n\nThank you for your message and interest.\n\nAfter careful consideration, I am unfortunately unable to move forward with this request at the moment.\n\nWishing you all the best,\n\nBest regards,\n{}",
                greeting, signoff
            )
        }
        "request_info" => {
            format!(
                "{}\n\nThank you for your message regarding \"{}\".\n\nCould you please clarify the following details so I can proceed:\n- \n- \n\nThank you in advance,\n\nBest regards,\n{}",
                greeting, subject, signoff
            )
        }
        _ => {
            format!(
                "{}\n\nThank you for your message regarding \"{}\".\n\nI will get back to you shortly.\n\nBest regards,\n{}",
                greeting, subject, signoff
            )
        }
    };

    Ok(DraftReplyResult {
        subject: reply_subject,
        body: draft_body,
        intent: intent.to_string(),
    })
}

// Helper to safely slice text on valid UTF-8 character boundaries
fn safe_char_slice(text: &str, byte_start: usize, char_count: usize) -> &str {
    if text.is_empty() {
        return "";
    }
    let actual_start = text
        .char_indices()
        .map(|(idx, _)| idx)
        .find(|&idx| idx >= byte_start)
        .unwrap_or(text.len());

    if actual_start >= text.len() {
        return "";
    }

    let remainder = &text[actual_start..];
    let end_offset = remainder
        .char_indices()
        .take(char_count)
        .last()
        .map(|(idx, c)| idx + c.len_utf8())
        .unwrap_or(remainder.len());

    &remainder[..end_offset]
}

// 3. Action items & Deadlines Extraction
pub async fn extract_action_items_from_text(
    subject: &str,
    content: &str,
) -> Result<ExtractionResult, String> {
    let settings = get_ai_settings_from_db().unwrap_or_default();

    if settings.enabled && settings.provider != "rules_only" {
        let system_prompt = "You are an entity and action extractor for an email client. \
Analyze the message and return STRICTLY valid JSON (using the email's language for descriptions, defaulting to English) with:\n\
{\n\
  \"tasks\": [{\"task\": \"action description\", \"assignee\": \"person or null\", \"priority\": \"high\"|\"normal\"|\"low\"}],\n\
  \"deadlines\": [{\"title\": \"deadline reason\", \"dateStr\": \"date or timeframe\", \"isApproaching\": true|false}],\n\
  \"contacts\": [{\"name\": \"Name\", \"email\": \"email or null\", \"role\": \"role or null\"}],\n\
  \"keyFigures\": [\"amount, case number, or tracking number\"]\n\
}";

        let user_prompt = format!("Subject: {}\nText:\n{}", subject, content);

        if let Ok(response) = call_llm(&settings, system_prompt, &user_prompt, Some(0.2)).await {
            if let Some(start) = response.find('{') {
                if let Some(end) = response.rfind('}') {
                    let json_str = &response[start..=end];
                    if let Ok(res) = serde_json::from_str::<ExtractionResult>(json_str) {
                        return Ok(res);
                    }
                }
            }
        }
    }

    // Offline rule-based extraction
    let mut tasks = Vec::new();
    let mut deadlines = Vec::new();
    let mut contacts = Vec::new();
    let mut key_figures = Vec::new();

    let full_text = format!("{}\n\n{}", subject, content);
    let lower_full = full_text.to_lowercase();

    // Deadlines / dates keywords
    let date_indicators = [
        "avant le",
        "d'ici le",
        "pour le",
        "échéance le",
        "date limite",
        "deadline",
        "au plus tard le",
        "le 1",
        "le 2",
        "le 3",
    ];
    for ind in &date_indicators {
        if let Some(pos) = lower_full.find(ind) {
            let slice = safe_char_slice(&full_text, pos, 50);
            let first_line = slice.lines().next().unwrap_or(slice).trim();
            if !first_line.is_empty() {
                deadlines.push(ExtractedDeadline {
                    title: format!("Deadline mentioned: {}", first_line),
                    date_str: first_line
                        .split_whitespace()
                        .take(4)
                        .collect::<Vec<&str>>()
                        .join(" "),
                    is_approaching: true,
                });
                break;
            }
        }
    }

    // Action phrases
    let action_indicators = [
        "merci de",
        "veuillez",
        "prière de",
        "action requise",
        "à faire",
        "rappel :",
        "n'oubliez pas",
        "veuillez trouver",
    ];
    for ind in &action_indicators {
        if let Some(pos) = lower_full.find(ind) {
            let slice = safe_char_slice(&full_text, pos, 80);
            let first_line = slice.lines().next().unwrap_or(slice).trim();
            if !first_line.is_empty() {
                tasks.push(ActionItem {
                    task: first_line.to_string(),
                    assignee: None,
                    priority: if lower_full.contains("urgent") || lower_full.contains("asap") {
                        "haute".to_string()
                    } else {
                        "normale".to_string()
                    },
                });
                if tasks.len() >= 4 {
                    break;
                }
            }
        }
    }

    // Figures / Montants (€, $, EUR) and Reference numbers
    if let Ok(re_amount) = regex::Regex::new(r"(\d+(?:[.,]\d+)?\s*(?:€|\$|EUR|USD|euros?))") {
        for cap in re_amount.captures_iter(&full_text) {
            if let Some(m) = cap.get(1) {
                let s = m.as_str().trim().to_string();
                if !key_figures.contains(&s) {
                    key_figures.push(s);
                }
            }
        }
    }

    if let Ok(re_ref) = regex::Regex::new(r"\b([A-Z0-9]{2,}-[A-Z0-9-]{2,})\b") {
        for cap in re_ref.captures_iter(&full_text) {
            if let Some(m) = cap.get(1) {
                let s = m.as_str().trim().to_string();
                if !key_figures.contains(&s) {
                    key_figures.push(s);
                }
            }
        }
    }

    // Contacts extraction in offline mode
    if let Ok(re_email) = regex::Regex::new(r"([a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+)") {
        for cap in re_email.captures_iter(&full_text) {
            if let Some(m) = cap.get(1) {
                let em = m.as_str().to_string();
                if !contacts
                    .iter()
                    .any(|c: &ExtractedContact| c.email.as_deref() == Some(&em))
                {
                    let display_name = em
                        .split('@')
                        .next()
                        .unwrap_or(&em)
                        .replace(['.', '_', '-'], " ");
                    contacts.push(ExtractedContact {
                        name: display_name,
                        email: Some(em),
                        role: None,
                    });
                    if contacts.len() >= 5 {
                        break;
                    }
                }
            }
        }
    }

    Ok(ExtractionResult {
        tasks,
        deadlines,
        contacts,
        key_figures,
    })
}

// 4. Copilot Chat Assistant
pub async fn copilot_chat_turn(
    messages: Vec<CopilotChatMessage>,
    account_id: Option<String>,
) -> Result<CopilotChatResponse, String> {
    let settings = get_ai_settings_from_db().unwrap_or_default();
    let last_user_msg = messages
        .iter()
        .rev()
        .find(|m| m.role == "user")
        .map(|m| m.content.trim())
        .unwrap_or("Bonjour");

    let lower_msg = last_user_msg.to_lowercase();
    let is_greeting = lower_msg == "bonjour"
        || lower_msg == "salut"
        || lower_msg == "hello"
        || lower_msg == "bonsoir"
        || lower_msg == "coucou"
        || lower_msg == "merci"
        || lower_msg == "merci beaucoup"
        || lower_msg == "qui es-tu"
        || lower_msg == "qui es tu"
        || lower_msg == "qui es tu ?"
        || lower_msg == "que peux-tu faire"
        || lower_msg == "que sais-tu faire"
        || lower_msg == "aide"
        || lower_msg == "help";

    if is_greeting {
        return Ok(CopilotChatResponse {
            reply: "Hello! I'm Aura Copilot, your private intelligent email assistant.\n\nI can help you:\n• **Search and find** emails in natural language (e.g. \"invoices from October\", \"emails from my professor\", \"train tickets\")\n• **Summarize** long threads into key points\n• **Draft** tailored professional replies (accept, polite decline, request details)\n• **Extract** tasks, deadlines, amounts, and key contacts from your messages\n\nWhat would you like to do?".to_string(),
            citations: vec![],
            suggested_actions: vec![
                "Search my recent invoices".to_string(),
                "Show unread priority messages".to_string(),
                "Extract tasks from my latest email".to_string(),
            ],
        });
    }

    let acc = account_id.unwrap_or_default();
    let thread_context: String = messages
        .iter()
        .filter(|m| m.role == "system" && !m.content.trim().is_empty())
        .map(|m| m.content.trim())
        .collect::<Vec<_>>()
        .join("\n\n");

    // Search local SQLite database (subjects, bodies, senders, attachments)
    let mut search_results = search_emails_smart(&acc, last_user_msg, 6).unwrap_or_default();

    // If user asks about urgencies / deadlines, also pull real tagged urgent/deadline emails from SQLite
    let asks_urgency = lower_msg.contains("urgent")
        || lower_msg.contains("urgence")
        || lower_msg.contains("échéance")
        || lower_msg.contains("echeance")
        || lower_msg.contains("deadline")
        || lower_msg.contains("priorit");
    if asks_urgency {
        if let Ok(conn) = open_db() {
            let mut urgent_sql = String::from(
                "SELECT e.id, COALESCE(e.thread_id, e.id), COALESCE(NULLIF(e.from_name, ''), e.from_address), e.from_address, COALESCE(e.subject, '(Sans objet)'), COALESCE(e.snippet, ''), e.date, e.is_read, e.has_attachments, e.folder, t.category, t.deadline
                 FROM emails e
                 INNER JOIN triaged_email_records t ON e.account_id = t.account_id AND e.message_id = t.message_id
                 WHERE (lower(t.category) = 'urgent' OR (t.deadline IS NOT NULL AND trim(t.deadline) != ''))
                   AND lower(e.folder) NOT LIKE '%trash%' AND lower(e.folder) NOT LIKE '%corbeille%' AND lower(e.folder) NOT LIKE '%spam%' "
            );
            let mut u_params: Vec<String> = Vec::new();
            if !acc.is_empty() && acc != "ALL_ACCOUNTS" && acc != "UNIFIED" {
                urgent_sql.push_str(
                    "AND (e.account_id = ?1 OR e.account_id IN (SELECT id FROM accounts WHERE email = ?1)) ",
                );
                u_params.push(acc.clone());
            }
            urgent_sql.push_str("ORDER BY CASE WHEN t.deadline IS NOT NULL AND trim(t.deadline) != '' THEN 0 ELSE 1 END, e.date DESC LIMIT 6");
            if let Ok(mut stmt) = conn.prepare(&urgent_sql) {
                if let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(u_params.iter()), |r| {
                    Ok(crate::ai_search::SmartSearchResult {
                        id: r.get(0)?,
                        thread_id: r.get(1)?,
                        sender: r.get(2)?,
                        from_address: r.get(3)?,
                        subject: r.get(4)?,
                        snippet: r.get(5)?,
                        date: r.get(6)?,
                        is_read: r.get::<_, i64>(7)? != 0,
                        has_attachments: r.get::<_, i64>(8)? != 0,
                        folder: r.get(9)?,
                        category: r.get::<_, String>(10)?,
                        relevance_score: 25.0,
                        matched_reasons: r
                            .get::<_, Option<String>>(11)?
                            .map(|d| vec![format!("Deadline: {d}")])
                            .unwrap_or_else(|| vec!["Tagged urgent".to_string()]),
                    })
                }) {
                    for item in rows.flatten() {
                        if !search_results.iter().any(|existing| existing.id == item.id) {
                            search_results.push(item);
                        }
                    }
                    search_results.truncate(6);
                }
            }
        }
    }

    let mut citations = Vec::new();
    let mut context_text = String::new();

    for res in &search_results {
        if res.relevance_score > 0.0 {
            citations.push(EmailCitation {
                email_id: res.id.clone(),
                thread_id: res.thread_id.clone(),
                subject: res.subject.clone(),
                sender: res.sender.clone(),
                date: res.date.clone(),
                snippet: res.snippet.clone(),
            });

            let extra = if res.matched_reasons.is_empty() {
                String::new()
            } else {
                format!(" [{}]", res.matched_reasons.join(", "))
            };
            context_text.push_str(&format!(
                "- [Ref #{}] From: {} <{}> | Subject: {} | Date: {}{}\nPreview: {}\n\n",
                res.id, res.sender, res.from_address, res.subject, res.date, extra, res.snippet
            ));
        }
    }

    if settings.enabled && settings.provider != "rules_only" {
        let mut system_prompt = String::from(
            "You are Aura Copilot (powered by AuraMate), AuraMail's intelligent email assistant. \
You are accurate, warm, concise, and factual. Always respond in the same language as the user's message (default to English if unclear). \
Never invent emails, names, or commands that are not in the provided context.\n",
        );
        if !thread_context.is_empty() {
            system_prompt.push_str("\nCurrently open thread context:\n");
            system_prompt.push_str(&thread_context);
            system_prompt.push('\n');
        }
        system_prompt.push_str("\nEmails found in the user's local SQLite database:\n");
        if context_text.is_empty() {
            system_prompt.push_str("(No specific email found for this query)\n");
        } else {
            system_prompt.push_str(&context_text);
        }
        system_prompt.push_str(
            "\nInstruction: If one or more emails in the context answer the request, clearly summarize the key details (subject, sender, date, reference/status). Otherwise, honestly state that no matching email was found locally and suggest how to refine the search.",
        );

        let chat_history = messages
            .iter()
            .filter(|m| m.role != "system")
            .map(|m| format!("{}: {}", m.role, m.content))
            .collect::<Vec<String>>()
            .join("\n");

        if let Ok(reply) = call_llm(&settings, &system_prompt, &chat_history, Some(0.3)).await {
            let trimmed = reply.trim();
            if !trimmed.is_empty() {
                let suggested_actions = vec![
                    "Summarize recent messages".to_string(),
                    "Show pending invoices".to_string(),
                    "Draft a reply".to_string(),
                ];
                return Ok(CopilotChatResponse {
                    reply: trimmed.to_string(),
                    citations,
                    suggested_actions,
                });
            }
        }
    }

    // Offline assistant response
    let offline_reply = if citations.is_empty() {
        format!(
            "I'm Aura Copilot. I couldn't find any emails directly matching \"{}\".\n\nTry rephrasing with different keywords, a sender (e.g., \"from sophie\"), or a date (e.g., \"october invoices\").",
            last_user_msg
        )
    } else {
        let mut msg = format!(
            "I found {} message(s) matching your search:\n",
            citations.len()
        );
        for cit in &citations {
            msg.push_str(&format!(
                "\n• **{}** (From: {})\n  _{}_\n",
                cit.subject, cit.sender, cit.snippet
            ));
        }
        msg.push_str("\nYou can click a citation below to open the email directly.");
        msg
    };

    Ok(CopilotChatResponse {
        reply: offline_reply,
        citations,
        suggested_actions: vec![
            "Open inbox".to_string(),
            "Search invoices".to_string(),
            "Urgent messages".to_string(),
        ],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_summarize_thread_offline() {
        let res = summarize_thread_content(
            "Réunion projet Alpha",
            "Sophie Martin",
            "Bonjour,\nMerci de noter que la réunion du projet Alpha aura lieu demain à 14h.\nVeuillez confirmer votre présence avant ce soir.\nCordialement,\nSophie",
        )
        .await
        .unwrap();

        assert!(!res.summary.is_empty());
        assert!(!res.key_points.is_empty());
        assert!(res.next_action.is_some());
    }

    #[tokio::test]
    async fn test_draft_contextual_reply_agree() {
        let res = draft_contextual_reply(
            "Invitation conférence IA",
            "Pierre Durand",
            "Seriez-vous disponible pour intervenir le 20 novembre ?",
            "agree",
            None,
            Some("Alexandre"),
        )
        .await
        .unwrap();

        assert_eq!(res.subject, "Re: Invitation conférence IA");
        assert!(res.body.contains("Pierre"));
        assert!(res.body.contains("agree") || res.body.contains("confirm"));
        assert!(res.body.contains("Alexandre"));
    }

    #[tokio::test]
    async fn test_draft_contextual_reply_decline() {
        let res = draft_contextual_reply(
            "Proposition commerciale",
            "Commercial",
            "Découvrez notre nouvelle offre",
            "decline",
            None,
            Some("Alexandre"),
        )
        .await
        .unwrap();

        assert_eq!(res.subject, "Re: Proposition commerciale");
        assert!(res.body.contains("unfortunately") || res.body.contains("unable"));
    }

    #[tokio::test]
    async fn test_extract_action_items_and_deadlines() {
        let res = extract_action_items_from_text(
            "Facture 2026-X99",
            "Bonjour,\nVeuillez trouver ci-joint votre facture d'un montant de 149.99 €.\nMerci de régler avant le 15 novembre 2026.\nAction requise : valider le paiement.\nContact : comptabilite@service.fr",
        )
        .await
        .unwrap();

        assert!(!res.deadlines.is_empty());
        assert!(res.key_figures.iter().any(|f| f.contains("149.99")));
        assert!(!res.tasks.is_empty());
        assert!(!res.contacts.is_empty());
        assert_eq!(
            res.contacts[0].email.as_deref(),
            Some("comptabilite@service.fr")
        );
    }

    #[tokio::test]
    async fn test_extract_action_items_long_subject_utf8_no_panic() {
        // This scenario previously caused a fatal panic when subject length exceeded content length
        let long_subject = "Sujet très très long avec des accents français éàêïô pour tester l'absence de panique lors du slicing de texte";
        let short_content = "Merci de régler avant le 30.";
        let res = extract_action_items_from_text(long_subject, short_content).await;
        assert!(res.is_ok());
        let val = res.unwrap();
        assert!(!val.deadlines.is_empty());
    }

    #[test]
    fn test_deserialize_snake_case_llm_json() {
        let summary_json = r#"{
            "summary": "Résumé de l'email",
            "key_points": ["Point 1", "Point 2"],
            "next_action": "Valider le contrat",
            "sentiment": "Positif"
        }"#;
        let parsed_summary: Result<ThreadSummaryResult, _> = serde_json::from_str(summary_json);
        assert!(parsed_summary.is_ok());
        let s = parsed_summary.unwrap();
        assert_eq!(s.key_points.len(), 2);
        assert_eq!(s.next_action.as_deref(), Some("Valider le contrat"));

        let extraction_json = r#"{
            "tasks": [{"task": "Faire la révision", "priority": "haute"}],
            "deadlines": [{"title": "Livrable final", "date_str": "demain", "is_approaching": true}],
            "contacts": [{"name": "Jean Dupont", "email": "jean@dupont.fr"}],
            "key_figures": ["12 500 €"]
        }"#;
        let parsed_ext: Result<ExtractionResult, _> = serde_json::from_str(extraction_json);
        assert!(parsed_ext.is_ok());
        let e = parsed_ext.unwrap();
        assert_eq!(e.tasks.len(), 1);
        assert_eq!(e.deadlines[0].date_str, "demain");
        assert_eq!(e.key_figures[0], "12 500 €");
    }

    #[tokio::test]
    async fn test_copilot_chat_greeting_no_citations() {
        let resp = copilot_chat_turn(
            vec![CopilotChatMessage {
                role: "user".to_string(),
                content: "Bonjour".to_string(),
            }],
            None,
        )
        .await
        .unwrap();

        assert!(resp.citations.is_empty());
        assert!(resp.reply.contains("Aura Copilot"));
        assert!(!resp.suggested_actions.is_empty());
    }
}
