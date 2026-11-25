#![allow(dead_code, unused_imports, unused_variables)]
use crate::db_core::open_db;
use crate::gmail::types::{EmailDetailPayload, GmailAttachment, GmailMessage, GmailThread};
use rusqlite::params;
use std::collections::HashMap;

fn parse_date_to_millis(date_str: &str) -> String {
    if let Ok(n) = date_str.parse::<u64>() {
        return n.to_string();
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(date_str) {
        return dt.timestamp_millis().to_string();
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(date_str, "%Y-%m-%d %H:%M:%S") {
        return dt.and_utc().timestamp_millis().to_string();
    }
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

pub fn get_threads_from_db(
    account_id_or_email: &str,
    folder: &str,
    query: &str,
) -> Result<Vec<GmailThread>, String> {
    if account_id_or_email.trim().is_empty() {
        return Ok(Vec::new());
    }
    get_threads_page_from_db(account_id_or_email, folder, query, None).map(|(t, _)| t)
}

/// Sanitizes a raw user search query into a safe SQLite FTS5 MATCH expression.
///
/// Features:
/// 1. Tokenizes user input, stripping dangerous FTS5 syntax (*, ", (, ), boolean operators, etc.).
/// 2. Encloses plain keywords into prefix match tokens (`"token"*`).
/// 3. Detects column directives (e.g., `from:`, `de:`, `to:`, `à:`, `subject:`, `sujet:`, `body:`, `corps:`)
///    and routes them to the corresponding FTS5 column (`sender`, `recipients`, `subject`, `body_text`).
/// 4. Handles French elision prefixes (e.g., `d'électricité` -> `électricité`) and treats apostrophes as delimiters.
/// 5. Safely handles unrecognized colon syntax without throwing `no such column` errors.
/// 6. Returns `None` if the input is empty or contains no valid alphanumeric tokens.
pub fn sanitize_fts5_query(raw: &str) -> Option<String> {
    fn strip_french_elision(s: &str) -> &str {
        let lower = s.to_lowercase();
        let prefixes = [
            "d'", "d’", "l'", "l’", "c'", "c’", "qu'", "qu’", "j'", "j’", "m'", "m’", "t'", "t’",
            "s'", "s’", "n'", "n’",
        ];
        for p in prefixes {
            if lower.starts_with(p) {
                return &s[p.len()..];
            }
        }
        s
    }

    let mut tokens = Vec::new();
    let mut pending_col: Option<&'static str> = None;

    for raw_word in raw.split_whitespace() {
        let mut word = raw_word;
        let mut col_prefix: Option<&'static str> = None;

        if let Some(idx) = word.find(':') {
            let pref = word[..idx].trim().to_lowercase();
            let val = &word[idx + 1..];
            let mapped_col = match pref.as_str() {
                "from" | "de" | "sender" | "expediteur" | "expéditeur" => Some("sender"),
                "to" | "a" | "à" | "recipients" | "recipient" | "destinataire"
                | "destinataires" | "cc" => Some("recipients"),
                "subject" | "sujet" | "objet" => Some("subject"),
                "body" | "corps" | "body_text" | "contenu" => Some("body_text"),
                _ => None,
            };

            if let Some(col) = mapped_col {
                col_prefix = Some(col);
                word = val;
                if word.is_empty() {
                    pending_col = Some(col);
                    continue;
                }
            }
        }

        if col_prefix.is_none() && pending_col.is_some() {
            col_prefix = pending_col.take();
        }

        let word = strip_french_elision(word);
        let normalized = word.replace(['\'', '’', ':'], " ");

        for subword in normalized.split_whitespace() {
            let clean: String = subword
                .chars()
                .filter(|c| {
                    c.is_alphanumeric()
                        || *c == '@'
                        || *c == '.'
                        || *c == '-'
                        || *c == '_'
                        || *c == '+'
                })
                .collect();
            let trimmed =
                clean.trim_matches(|c: char| c == '.' || c == '-' || c == '_' || c == '+');
            if !trimmed.is_empty() {
                let escaped = trimmed.replace('"', "\"\"");
                if let Some(col) = col_prefix.take() {
                    tokens.push(format!("{col} : \"{escaped}\"*"));
                } else {
                    tokens.push(format!("\"{escaped}\"*"));
                }
            }
        }
    }

    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" "))
    }
}

/// Appends the folder/search predicates. Every user-supplied value is bound as a
/// SQL parameter; search terms are parsed and executed against SQLite FTS5 index.
fn append_folder_where_clause(
    sql: &mut String,
    parameters: &mut Vec<String>,
    folder: &str,
    query: &str,
) {
    match folder {
        "INBOX" | "Boîte de réception" => {
            sql.push_str(" AND lower(folder) IN ('inbox', 'boîte de réception')");
        }
        "Non lus" => {
            sql.push_str(" AND is_read = 0 AND lower(folder) IN ('inbox', 'boîte de réception')");
        }
        "Favoris" | "STARRED" => {
            sql.push_str(
                " AND is_starred = 1 AND lower(folder) NOT LIKE '%trash%' AND lower(folder) NOT LIKE '%corbeille%' AND lower(folder) NOT LIKE '%deleted%' AND lower(folder) NOT LIKE '%supprimé%' AND lower(folder) NOT LIKE '%spam%' AND lower(folder) NOT LIKE '%junk%'",
            );
        }
        "En attente" | "SNOOZED" => {
            sql.push_str(" AND lower(folder) IN ('snoozed', 'en attente')");
        }
        "Envoyés" | "Messages envoyés" | "SENT" => {
            sql.push_str(" AND (lower(folder) LIKE '%sent%' OR lower(folder) LIKE '%envoyé%')");
        }
        "Corbeille" | "TRASH" => {
            sql.push_str(" AND (lower(folder) LIKE '%trash%' OR lower(folder) LIKE '%corbeille%' OR lower(folder) LIKE '%deleted%' OR lower(folder) LIKE '%supprimé%' OR lower(folder) LIKE '%/bin' OR lower(folder) = 'bin')");
        }
        "Spam" | "Indésirables" | "Courrier indésirable" => {
            sql.push_str(" AND (lower(folder) IN ('spam', 'junk', '[gmail]/spam', 'courrier indésirable', 'indésirables') OR lower(folder) LIKE '%spam%' OR lower(folder) LIKE '%junk%')");
        }
        "Drafts" | "Brouillons" | "DRAFTS" => {
            sql.push_str(" AND (lower(folder) IN ('drafts', 'brouillon', 'draft', 'brouillons') OR lower(folder) LIKE '%draft%' OR lower(folder) LIKE '%brouillon%')");
        }
        "Archivés" | "Archives" | "ARCHIVE" => {
            sql.push_str(
                " AND (lower(folder) IN ('archive', 'archives', '[gmail]/all mail', '[gmail]/tous les messages') OR lower(folder) LIKE '%archive%' OR lower(folder) LIKE '__auramail_archive__:%')",
            );
        }
        "Tout le courrier" | "Tous" => {
            sql.push_str(" AND lower(folder) NOT LIKE '%trash%' AND lower(folder) NOT LIKE '%corbeille%' AND lower(folder) NOT LIKE '%deleted%' AND lower(folder) NOT LIKE '%supprimé%' AND lower(folder) NOT LIKE '%spam%' AND lower(folder) NOT LIKE '%junk%' AND lower(folder) NOT LIKE '%indésirable%' AND lower(folder) NOT LIKE '%draft%' AND lower(folder) NOT LIKE '%brouillon%' AND lower(folder) NOT LIKE '%all mail%' AND lower(folder) NOT LIKE '%allmail%' AND lower(folder) NOT LIKE '%tout le courrier%'");
        }
        _ if folder.contains('/') => {
            let index = parameters.len() + 1;
            sql.push_str(&format!(
                " AND lower(folder) IN (lower(?{index}), lower(replace(?{index}, '/', '.')), lower(replace(?{index}, '.', '/')))"
            ));
            parameters.push(folder.to_string());
        }
        _ => {
            if !folder.is_empty() {
                let index = parameters.len() + 1;
                sql.push_str(&format!(" AND lower(folder) = lower(?{index})"));
                parameters.push(folder.to_string());
            } else {
                sql.push_str(" AND lower(folder) NOT LIKE '%trash%' AND lower(folder) NOT LIKE '%corbeille%' AND lower(folder) NOT LIKE '%deleted%' AND lower(folder) NOT LIKE '%supprimé%' AND lower(folder) NOT LIKE '%spam%' AND lower(folder) NOT LIKE '%junk%' AND lower(folder) NOT LIKE '%indésirable%' AND lower(folder) NOT LIKE '%draft%' AND lower(folder) NOT LIKE '%brouillon%' AND lower(folder) NOT LIKE '%all mail%' AND lower(folder) NOT LIKE '%allmail%' AND lower(folder) NOT LIKE '%tout le courrier%'");
            }
        }
    }

    let q = query.trim();
    if !q.is_empty() {
        if let Some(fts_query) = sanitize_fts5_query(q) {
            let index = parameters.len() + 1;
            sql.push_str(&format!(
                " AND emails.rowid IN (SELECT rowid FROM emails_fts WHERE emails_fts MATCH ?{index})"
            ));
            parameters.push(fts_query);
        } else {
            // User entered a non-empty search that has no searchable alphanumeric terms (e.g. punctuation only)
            sql.push_str(" AND 0");
        }
    }
}

pub fn count_threads_in_db(
    account_id_or_email: &str,
    folder: &str,
    query: &str,
) -> Result<u32, String> {
    let account_id_or_email = account_id_or_email.trim();
    if account_id_or_email.is_empty() {
        return Ok(0);
    }
    let conn = open_db()?;
    let mut sql = String::from(
        "SELECT COUNT(*) FROM emails WHERE (account_id = ?1 OR ?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED' OR account_id IN (SELECT id FROM accounts WHERE email = ?1))",
    );
    let mut parameters = vec![account_id_or_email.to_string()];
    append_folder_where_clause(&mut sql, &mut parameters, folder, query);
    let count: i64 = conn
        .query_row(&sql, rusqlite::params_from_iter(parameters), |row| {
            row.get(0)
        })
        .unwrap_or(0);
    Ok(count.max(0) as u32)
}

pub fn get_threads_page_from_db(
    account_id_or_email: &str,
    folder: &str,
    query: &str,
    page_token: Option<&str>,
) -> Result<(Vec<GmailThread>, Option<String>), String> {
    get_threads_page_from_db_with_options(account_id_or_email, folder, query, page_token, true)
}

pub fn get_threads_page_from_db_with_options(
    account_id_or_email: &str,
    folder: &str,
    query: &str,
    page_token: Option<&str>,
    include_bodies: bool,
) -> Result<(Vec<GmailThread>, Option<String>), String> {
    let account_id_or_email = account_id_or_email.trim();
    if account_id_or_email.is_empty() {
        return Ok((Vec::new(), None));
    }
    let conn = open_db()?;

    let mut sql = if include_bodies {
        String::from(
            "SELECT emails.id, emails.account_id, emails.folder, emails.message_id, emails.thread_id, emails.from_name, emails.from_address, emails.to_addresses, emails.subject, emails.date, emails.body_plain, emails.body_html, emails.snippet, emails.is_read, emails.is_starred, emails.cc_addresses, t.category, t.deadline, 0 AS att_count FROM emails LEFT JOIN triaged_email_records t ON emails.account_id = t.account_id AND emails.message_id = t.message_id WHERE (emails.account_id = ?1 OR ?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED' OR emails.account_id IN (SELECT id FROM accounts WHERE email = ?1))",
        )
    } else {
        String::from(
            "SELECT emails.id, emails.account_id, emails.folder, emails.message_id, emails.thread_id, emails.from_name, emails.from_address, emails.to_addresses, emails.subject, emails.date, NULL AS body_plain, NULL AS body_html, CASE WHEN emails.snippet IS NOT NULL AND emails.snippet != '' THEN emails.snippet ELSE substr(coalesce(emails.body_plain, ''), 1, 240) END AS snippet, emails.is_read, emails.is_starred, emails.cc_addresses, t.category, t.deadline, (SELECT COUNT(*) FROM email_attachments ea WHERE ea.email_id = emails.id AND (ea.is_inline IS NULL OR ea.is_inline = 0)) AS att_count FROM emails LEFT JOIN triaged_email_records t ON emails.account_id = t.account_id AND emails.message_id = t.message_id WHERE (emails.account_id = ?1 OR ?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED' OR emails.account_id IN (SELECT id FROM accounts WHERE email = ?1))",
        )
    };
    let mut parameters = vec![account_id_or_email.to_string()];
    append_folder_where_clause(&mut sql, &mut parameters, folder, query);

    let (offset, limit): (u64, u64) = match page_token.map(str::trim) {
        Some(token) if token.contains(':') => {
            let mut parts = token.splitn(2, ':');
            let off = parts
                .next()
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0);
            let lim = parts
                .next()
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(100)
                .clamp(1, 5000);
            (off, lim)
        }
        Some(token) => (token.parse::<u64>().unwrap_or(0), 100),
        None => (0, 100),
    };
    sql.push_str(&format!(
        " ORDER BY date DESC, CASE WHEN lower(folder) IN ('inbox', 'boîte de réception') THEN 0 ELSE 1 END LIMIT {} OFFSET {}",
        limit + 1,
        offset
    ));

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;

    struct RawEmail {
        id: String,
        account_id: String,
        message_id: String,
        thread_id: Option<String>,
        from_name: Option<String>,
        from_address: String,
        to_addresses: String,
        subject: Option<String>,
        date: String,
        body_plain: Option<String>,
        body_html: Option<String>,
        snippet: Option<String>,
        is_read: bool,
        is_starred: bool,
        folder: String,
        cc_addresses: Option<String>,
        triage_tag: Option<String>,
        deadline: Option<String>,
        att_count: u32,
    }

    let rows = stmt
        .query_map(rusqlite::params_from_iter(parameters), |row| {
            Ok(RawEmail {
                id: row.get(0)?,
                account_id: row.get(1)?,
                message_id: row.get(3)?,
                thread_id: row.get(4)?,
                from_name: row.get(5)?,
                from_address: row.get(6)?,
                to_addresses: row.get(7)?,
                subject: row.get(8)?,
                date: row.get(9)?,
                body_plain: row.get(10)?,
                body_html: row.get(11)?,
                snippet: row.get(12)?,
                is_read: row.get::<_, i64>(13)? != 0,
                is_starred: row.get::<_, i64>(14)? != 0,
                folder: row.get(2)?,
                cc_addresses: row.get(15)?,
                triage_tag: row.get(16)?,
                deadline: row.get(17)?,
                att_count: row.get::<_, i64>(18).unwrap_or(0).max(0) as u32,
            })
        })
        .map_err(|e| e.to_string())?;

    let raw_emails: Vec<RawEmail> = rows.filter_map(Result::ok).collect();

    // Batch load attachments for all emails on this page only when full bodies/details are requested
    let mut attachments_by_email: HashMap<String, Vec<GmailAttachment>> = HashMap::new();
    if include_bodies && !raw_emails.is_empty() {
        let placeholders = vec!["?"; raw_emails.len()].join(",");
        let att_sql = format!(
            "SELECT id, email_id, part_id, filename, mime_type, size FROM email_attachments WHERE email_id IN ({}) AND (is_inline IS NULL OR is_inline = 0) ORDER BY part_id ASC",
            placeholders
        );
        if let Ok(mut att_stmt) = conn.prepare(&att_sql) {
            let att_params = rusqlite::params_from_iter(raw_emails.iter().map(|e| &e.id));
            if let Ok(att_rows) = att_stmt.query_map(att_params, |row| {
                let id: String = row.get(0)?;
                let email_id: String = row.get(1)?;
                let _part_id: String = row.get(2)?;
                let filename: String = row.get(3)?;
                let mime_type: String = row.get(4)?;
                let size: i64 = row.get(5)?;
                Ok((
                    email_id.clone(),
                    GmailAttachment {
                        message_id: email_id,
                        attachment_id: id,
                        filename,
                        mime_type,
                        size: size.max(0) as u64,
                    },
                ))
            }) {
                for att in att_rows.flatten() {
                    attachments_by_email.entry(att.0).or_default().push(att.1);
                }
            }
        }
    }

    let mut threads = Vec::new();
    let mut lookup_ids: Vec<String> = Vec::new();
    for r in &raw_emails {
        if !r.id.is_empty() {
            lookup_ids.push(r.id.clone());
        }
        if !r.message_id.is_empty() {
            lookup_ids.push(r.message_id.clone());
        }
    }
    let mut triaged_categories: HashMap<String, String> = HashMap::new();
    if !lookup_ids.is_empty() {
        let placeholders = lookup_ids.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let triage_sql = format!(
            "SELECT message_id, category FROM triaged_email_records WHERE message_id IN ({})",
            placeholders
        );
        if let Ok(mut tstmt) = conn.prepare(&triage_sql) {
            if let Ok(trows) = tstmt.query_map(rusqlite::params_from_iter(lookup_ids.iter()), |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                for item in trows.flatten() {
                    triaged_categories.insert(item.0, item.1);
                }
            }
        }
    }

    for r in raw_emails {
        let sender = r
            .from_name
            .clone()
            .unwrap_or_else(|| r.from_address.clone());
        let date_millis = parse_date_to_millis(&r.date);
        let thread_id = r.thread_id.clone().unwrap_or_else(|| r.id.clone());
        let subject = r.subject.unwrap_or_else(|| "(Sans objet)".to_string());
        let preview = r.snippet.or(r.body_plain.clone()).unwrap_or_default();
        let plain_body = r.body_plain.clone();
        let html_body = r.body_html.clone();
        let body = html_body.clone().or(plain_body.clone()).unwrap_or_default();

        let mut label_ids = Vec::new();
        if !r.is_read {
            label_ids.push("UNREAD".to_string());
        }
        if r.is_starred {
            label_ids.push("STARRED".to_string());
        }
        let folder_lower = r.folder.to_lowercase();
        let is_trash = folder_lower.contains("trash")
            || folder_lower.contains("corbeille")
            || folder_lower.contains("deleted items")
            || folder_lower.contains("deleted messages");
        let is_sent = folder_lower.contains("sent")
            || folder_lower.contains("envoyé")
            || folder_lower.ends_with("/sent items")
            || folder_lower.ends_with("/sent messages");
        let is_archive = folder_lower.contains("archive");
        let is_spam = folder_lower.contains("spam")
            || folder_lower.contains("junk")
            || folder_lower.contains("indésirable");
        let is_draft = folder_lower.contains("draft") || folder_lower.contains("brouillon");

        if is_trash {
            label_ids.push("TRASH".to_string());
        }
        if is_sent {
            label_ids.push("SENT".to_string());
        }
        if is_archive {
            label_ids.push("ARCHIVED".to_string());
        }
        if is_spam {
            label_ids.push("SPAM".to_string());
        }
        if is_draft {
            label_ids.push("DRAFT".to_string());
        }
        if folder_lower == "inbox" || folder_lower == "boîte de réception" {
            label_ids.push("INBOX".to_string());
        }
        if let Some(cat) = triaged_categories
            .get(&r.id)
            .or_else(|| triaged_categories.get(&r.message_id))
        {
            label_ids.push(format!("CATEGORY:{}", cat));
        }

        let attachments = if include_bodies {
            attachments_by_email.remove(&r.id).unwrap_or_default()
        } else {
            Vec::new()
        };
        let attachment_count = if include_bodies {
            attachments.len() as u32
        } else {
            r.att_count
        };

        let message = GmailMessage {
            id: r.id.clone(),
            thread_id: thread_id.clone(),
            sender: sender.clone(),
            email: r.from_address.clone(),
            to: r.to_addresses.clone(),
            cc: r.cc_addresses.clone(),
            subject: subject.clone(),
            preview: preview.clone(),
            body: if include_bodies {
                r.body_plain.clone().unwrap_or_else(|| body.clone())
            } else {
                String::new()
            },
            body_html: if include_bodies { r.body_html.clone() } else { None },
            internal_date: date_millis.clone(),
            label_ids: label_ids.clone(),
            unread: !r.is_read,
            starred: r.is_starred,
            attachments,
            attachment_count,
            account_id: Some(r.account_id.clone()),
            folder: Some(r.folder.clone()),
            triage_tag: r.triage_tag.clone(),
            deadline: r.deadline.clone(),
        };

        threads.push(GmailThread {
            id: thread_id,
            sender,
            email: r.from_address,
            to: r.to_addresses,
            cc: r.cc_addresses,
            subject,
            preview,
            body: if include_bodies {
                plain_body.unwrap_or_else(|| body.clone())
            } else {
                String::new()
            },
            body_html: if include_bodies { html_body } else { None },
            internal_date: date_millis,
            label_ids,
            unread: !r.is_read,
            starred: r.is_starred,
            conversation: vec![message],
            attachment_count,
            account_id: Some(r.account_id),
            folder: Some(r.folder),
            triage_tag: r.triage_tag,
            deadline: r.deadline,
        });
    }

    let next_page_token = if (threads.len() as u64) > limit {
        threads.truncate(limit as usize);
        if page_token.is_some_and(|t| t.contains(':')) {
            Some(format!("{}:{}", offset + limit, limit))
        } else {
            Some((offset + limit).to_string())
        }
    } else {
        None
    };
    Ok((threads, next_page_token))
}

pub fn get_email_detail_from_db(
    account_id_or_email: &str,
    email_or_thread_id: &str,
) -> Result<Option<EmailDetailPayload>, String> {
    let account_id_or_email = account_id_or_email.trim();
    let target_id = email_or_thread_id.trim();
    if account_id_or_email.is_empty() || target_id.is_empty() {
        return Ok(None);
    }
    let conn = open_db()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, body_plain, body_html
             FROM emails
             WHERE (id = ?1 OR message_id = ?1 OR thread_id = ?1)
               AND (account_id = ?2 OR ?2 = 'ALL_ACCOUNTS' OR ?2 = 'UNIFIED' OR account_id IN (SELECT id FROM accounts WHERE email = ?2))
             ORDER BY date DESC
             LIMIT 1",
        )
        .map_err(|e| e.to_string())?;

    let found = stmt
        .query_row(params![target_id, account_id_or_email], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .ok();

    let Some((id, body_plain, body_html)) = found else {
        return Ok(None);
    };

    let mut attachments = Vec::new();
    if let Ok(mut att_stmt) = conn.prepare(
        "SELECT id, filename, mime_type, size FROM email_attachments WHERE email_id = ?1 AND (is_inline IS NULL OR is_inline = 0) ORDER BY part_id ASC",
    ) {
        if let Ok(att_rows) = att_stmt.query_map(params![&id], |row| {
            Ok(GmailAttachment {
                message_id: id.clone(),
                attachment_id: row.get(0)?,
                filename: row.get(1)?,
                mime_type: row.get(2)?,
                size: row.get::<_, i64>(3)?.max(0) as u64,
            })
        }) {
            for att in att_rows.flatten() {
                attachments.push(att);
            }
        }
    }

    let body = body_plain.or_else(|| body_html.clone()).unwrap_or_default();
    Ok(Some(EmailDetailPayload {
        id,
        body,
        body_html,
        attachments,
    }))
}

pub fn get_imap_email_location(
    account_id: &str,
    thread_or_msg_id: &str,
) -> Result<(String, String, String), String> {
    let conn = open_db()?;
    conn.query_row(
        "SELECT id, folder, message_id FROM emails WHERE (account_id = ?1 OR ?1 = '') AND (id = ?2 OR thread_id = ?2 OR message_id = ?2) LIMIT 1",
        params![account_id, thread_or_msg_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).map_err(|_| "Message introuvable dans le cache local. Rechargez le dossier puis réessayez.".to_string())
}

pub fn update_email_folder(
    account_id: &str,
    thread_or_msg_id: &str,
    folder: &str,
) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute(
        "UPDATE emails SET folder = ?1 WHERE (account_id = ?2 OR ?2 = '') AND (id = ?3 OR thread_id = ?3 OR message_id = ?3)",
        params![folder, account_id, thread_or_msg_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn update_email_imap_location(
    account_id: &str,
    thread_or_msg_id: &str,
    id: &str,
    message_id: &str,
    folder: &str,
) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute(
        "UPDATE emails SET folder = ?1, id = ?2, thread_id = ?2, message_id = ?3 WHERE (account_id = ?4 OR ?4 = '') AND (id = ?5 OR thread_id = ?5 OR message_id = ?5)",
        params![folder, id, message_id, account_id, thread_or_msg_id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_email_from_db(account_id: &str, email_id: &str) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute(
        "DELETE FROM emails WHERE (account_id = ?1 OR ?1 = '') AND (id = ?2 OR thread_id = ?2 OR message_id = ?2)",
        params![account_id, email_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn empty_trash_in_db(account_id: &str) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute(
        "DELETE FROM emails WHERE account_id = ?1 AND (lower(folder) LIKE '%trash%' OR lower(folder) LIKE '%corbeille%' OR lower(folder) LIKE '%deleted%' OR lower(folder) LIKE '%supprimé%')",
        params![account_id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn update_email_status(
    account_id: &str,
    thread_or_msg_id: &str,
    action: &str,
) -> Result<(), String> {
    let conn = open_db()?;
    match action {
        "read" => {
            let _ = conn.execute(
                "UPDATE emails SET is_read = 1 WHERE account_id = ?1 AND (id = ?2 OR thread_id = ?2)",
                params![account_id, thread_or_msg_id],
            );
        }
        "unread" => {
            let _ = conn.execute(
                "UPDATE emails SET is_read = 0 WHERE account_id = ?1 AND (id = ?2 OR thread_id = ?2)",
                params![account_id, thread_or_msg_id],
            );
        }
        "star" => {
            let _ = conn.execute(
                "UPDATE emails SET is_starred = 1 WHERE account_id = ?1 AND (id = ?2 OR thread_id = ?2)",
                params![account_id, thread_or_msg_id],
            );
        }
        "unstar" => {
            let _ = conn.execute(
                "UPDATE emails SET is_starred = 0 WHERE account_id = ?1 AND (id = ?2 OR thread_id = ?2)",
                params![account_id, thread_or_msg_id],
            );
        }
        "trash" | "archive" | "unarchive" | "untrash" => {
            return Err(format!("L’action IMAP « {} » doit être exécutée sur le serveur avant la mise à jour du cache.", action));
        }
        _ => {}
    }
    Ok(())
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactSuggestion {
    pub name: String,
    pub address: String,
    pub count: i64,
}

pub fn get_known_contacts_from_db(
    account_id: Option<&str>,
) -> Result<Vec<ContactSuggestion>, String> {
    let acc_trimmed = account_id.map(str::trim).unwrap_or("");
    if acc_trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let conn = open_db()?;
    let mut sql = String::from("SELECT coalesce(from_name, ''), from_address, count(*) as cnt FROM emails WHERE from_address != '' ");
    let mut params = Vec::new();
    if acc_trimmed != "ALL_ACCOUNTS" && acc_trimmed != "UNIFIED" {
        sql.push_str("AND account_id = ?1 ");
        params.push(acc_trimmed);
    }
    sql.push_str("GROUP BY from_address ORDER BY cnt DESC LIMIT 100");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(params), |row| {
            Ok(ContactSuggestion {
                name: row.get(0)?,
                address: row.get(1)?,
                count: row.get(2)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn get_folder_counts_from_db(
    account_id_or_email: &str,
) -> Result<std::collections::HashMap<String, u32>, String> {
    let account_id_or_email = account_id_or_email.trim();
    if account_id_or_email.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    let conn = open_db()?;
    let mut counts = std::collections::HashMap::new();

    let mut stmt = conn
        .prepare(
            "SELECT folder, COUNT(*), SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), SUM(CASE WHEN is_starred = 1 THEN 1 ELSE 0 END)
             FROM emails
             WHERE (account_id = ?1 OR ?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED' OR account_id IN (SELECT id FROM accounts WHERE email = ?1))
             GROUP BY folder",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![account_id_or_email], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?.max(0) as u32,
                row.get::<_, Option<i64>>(2)?.unwrap_or(0).max(0) as u32,
                row.get::<_, Option<i64>>(3)?.unwrap_or(0).max(0) as u32,
            ))
        })
        .map_err(|e| e.to_string())?;

    let mut inbox_total: u32 = 0;
    let mut inbox_unread: u32 = 0;
    let mut all_mail_total: u32 = 0;
    let mut all_unread: u32 = 0;
    let mut starred_total: u32 = 0;
    let mut sent_total: u32 = 0;
    let mut trash_total: u32 = 0;
    let mut spam_total: u32 = 0;
    let mut archive_total: u32 = 0;
    let mut draft_emails_total: u32 = 0;

    let mut ws_personal: u32 = 0;
    let mut ws_professional: u32 = 0;
    let mut ws_finance: u32 = 0;
    let mut ws_watch: u32 = 0;

    for r in rows.flatten() {
        let (folder_name, total, unread, starred) = r;
        counts.insert(folder_name.clone(), total);
        if folder_name.contains('/') {
            counts.entry(folder_name.replace('/', ".")).or_insert(total);
        } else if folder_name.contains('.') {
            counts.entry(folder_name.replace('.', "/")).or_insert(total);
        }

        let fl = folder_name.to_lowercase();
        let is_inbox = fl == "inbox" || fl == "boîte de réception";
        let is_trash = fl.contains("trash")
            || fl.contains("corbeille")
            || fl.contains("deleted")
            || fl.contains("supprimé")
            || fl == "bin"
            || fl.ends_with("/bin");
        let is_sent = fl.contains("sent") || fl.contains("envoyé");
        let is_spam = fl == "spam"
            || fl == "junk"
            || fl == "[gmail]/spam"
            || fl == "courrier indésirable"
            || fl == "indésirables"
            || fl.contains("spam")
            || fl.contains("junk")
            || fl.contains("indésirable");
        let is_draft = fl.contains("draft") || fl.contains("brouillon");
        let is_archive =
            fl == "archive" || fl == "archives" || fl.starts_with("__auramail_archive__:");
        let is_virtual_all =
            fl.contains("all mail") || fl.contains("allmail") || fl.contains("tout le courrier");

        if is_inbox {
            inbox_total += total;
            inbox_unread += unread;
        }
        if is_trash {
            trash_total += total;
        }
        if is_sent {
            sent_total += total;
        }
        if is_spam {
            spam_total += total;
        }
        if is_draft {
            draft_emails_total += total;
        }
        if is_archive {
            archive_total += total;
        }
        if !is_trash && !is_spam && !is_draft && !is_virtual_all {
            all_mail_total += total;
            all_unread += unread;
            starred_total += starred;

            if fl.contains("facture")
                || fl.contains("finance")
                || fl.contains("banque")
                || fl.contains("bank")
                || fl.contains("carrefour")
                || fl.contains("leboncoin")
                || fl.contains("réservation")
                || fl.contains("reservation")
                || fl.contains("livraison")
            {
                ws_finance += total;
            } else if fl.contains("github")
                || fl.contains("services-tech")
                || fl.contains("tech")
                || fl.contains("veille")
                || fl.contains("newsletter")
            {
                ws_watch += total;
            } else if fl.contains("université")
                || fl.contains("universite")
                || fl.contains("interim")
                || fl.contains("intérim")
                || fl.contains("moodle")
                || fl.contains("parcoursup")
                || fl.contains("cité universitaire")
                || fl.contains("cite universitaire")
                || fl.contains("travail")
                || fl.contains("stage")
            {
                ws_professional += total;
            } else {
                ws_personal += total;
            }
        }
    }

    let drafts_table_count: u32 = conn
        .query_row(
            "SELECT COUNT(*) FROM drafts WHERE (account_id = ?1 OR ?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED' OR account_id IN (SELECT id FROM accounts WHERE email = ?1))",
            params![account_id_or_email],
            |row| Ok(row.get::<_, i64>(0)?.max(0) as u32),
        )
        .unwrap_or(0);

    counts.insert("INBOX".to_string(), inbox_total);
    counts.insert("Boîte de réception".to_string(), inbox_total);
    counts.insert("INBOX_UNREAD".to_string(), inbox_unread);
    counts.insert("ALL_UNREAD".to_string(), all_unread);
    counts.insert("Non lus".to_string(), inbox_unread);
    counts.insert("Tout le courrier".to_string(), all_mail_total);
    counts.insert("Tous".to_string(), all_mail_total);
    counts.insert("Favoris".to_string(), starred_total);
    counts.insert("Envoyés".to_string(), sent_total);
    counts.insert("Messages envoyés".to_string(), sent_total);
    counts.insert("Corbeille".to_string(), trash_total);
    counts.insert("Spam".to_string(), spam_total);
    counts.insert("Archivés".to_string(), archive_total);
    counts.insert("Archives".to_string(), archive_total);
    counts.insert(
        "Brouillons".to_string(),
        draft_emails_total + drafts_table_count,
    );
    counts.insert("WORKSPACE_PERSONAL".to_string(), ws_personal);
    counts.insert("WORKSPACE_PROFESSIONAL".to_string(), ws_professional);
    counts.insert("WORKSPACE_FINANCE".to_string(), ws_finance);
    counts.insert("WORKSPACE_WATCH".to_string(), ws_watch);

    Ok(counts)
}

pub fn get_cached_folders_from_db(
    account_id_or_email: &str,
) -> Result<Vec<(String, String)>, String> {
    let conn = open_db()?;
    let mut stmt = conn
        .prepare(
            "SELECT DISTINCT folder FROM emails
             WHERE folder != '' AND (account_id = ?1 OR ?1 = '' OR ?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED' OR account_id IN (SELECT id FROM accounts WHERE email = ?1))
             ORDER BY folder COLLATE NOCASE ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![account_id_or_email], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;

    let mut result = Vec::new();
    for folder in rows.flatten() {
        let lower = folder.to_lowercase();
        let is_system = lower.starts_with("[gmail]")
            || lower.starts_with("[google mail]")
            || matches!(
                lower.as_str(),
                "inbox"
                    | "boîte de réception"
                    | "sent"
                    | "sent items"
                    | "sent messages"
                    | "messages envoyés"
                    | "éléments envoyés"
                    | "trash"
                    | "corbeille"
                    | "deleted items"
                    | "deleted messages"
                    | "éléments supprimés"
                    | "drafts"
                    | "draft"
                    | "brouillons"
                    | "spam"
                    | "junk"
                    | "courrier indésirable"
                    | "indésirables"
                    | "archive"
                    | "archives"
                    | "all mail"
                    | "tout le courrier"
                    | "starred"
                    | "suivis"
                    | "important"
            )
            || lower.starts_with("__auramail_archive__:");
        result.push((
            folder,
            if is_system {
                "system".to_string()
            } else {
                "user".to_string()
            },
        ));
    }
    Ok(result)
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Contact {
    #[serde(default)]
    pub id: String,
    #[serde(default, alias = "account_id")]
    pub account_id: Option<String>,
    pub name: String,
    pub email: String,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub company: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default, alias = "created_at")]
    pub created_at: String,
    #[serde(default, alias = "updated_at")]
    pub updated_at: String,
}

pub fn get_contacts_from_db(account_id: Option<&str>) -> Result<Vec<Contact>, String> {
    let acc_trimmed = account_id.map(str::trim).unwrap_or("");
    if acc_trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let conn = open_db()?;
    let mut sql = String::from("SELECT id, account_id, name, email, phone, company, notes, created_at, updated_at FROM contacts");
    let mut params = Vec::new();
    if acc_trimmed != "ALL_ACCOUNTS" && acc_trimmed != "UNIFIED" {
        sql.push_str(" WHERE account_id = ?1");
        params.push(acc_trimmed);
    }
    sql.push_str(" ORDER BY name");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(params), |row| {
            Ok(Contact {
                id: row.get(0)?,
                account_id: row.get(1)?,
                name: row.get(2)?,
                email: row.get(3)?,
                phone: row.get(4)?,
                company: row.get(5)?,
                notes: row.get(6)?,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn save_contact_to_db(contact: Contact) -> Result<Contact, String> {
    let conn = open_db()?;
    let now = chrono::Utc::now().to_rfc3339();
    let id = if contact.id.is_empty() {
        format!("contact-{}", uuid::Uuid::new_v4())
    } else {
        contact.id.clone()
    };
    let created_at = if contact.created_at.is_empty() {
        now.clone()
    } else {
        contact.created_at.clone()
    };
    conn.execute(
        r#"
        INSERT OR REPLACE INTO contacts (id, account_id, name, email, phone, company, notes, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        "#,
        params![
            id,
            contact.account_id,
            contact.name,
            contact.email,
            contact.phone,
            contact.company,
            contact.notes,
            created_at,
            now,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(Contact {
        id,
        account_id: contact.account_id,
        name: contact.name,
        email: contact.email,
        phone: contact.phone,
        company: contact.company,
        notes: contact.notes,
        created_at,
        updated_at: now,
    })
}

pub fn delete_contact_from_db(id: &str) -> Result<(), String> {
    let conn = open_db()?;
    conn.execute("DELETE FROM contacts WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_attachment_location_for_download(
    account_id: &str,
    message_id: &str,
    attachment_id: &str,
) -> Result<(String, String, u32, String, String), String> {
    let conn = open_db()?;

    // 1. Try to find by attachment id (primary key) or composite part_id/email_id match
    let query_res = conn.query_row(
        r#"
        SELECT a.account_id, a.email_id, a.part_id, coalesce(a.transfer_encoding, 'base64'), coalesce(e.folder, '')
        FROM email_attachments a
        LEFT JOIN emails e ON e.id = a.email_id
        WHERE a.id = ?1
           OR (a.part_id = ?1 AND (a.email_id = ?2 OR e.message_id = ?2 OR e.thread_id = ?2))
           OR ((a.email_id = ?2 OR e.message_id = ?2 OR e.thread_id = ?2) AND (a.id = ?1 OR a.part_id = ?1))
        LIMIT 1
        "#,
        params![attachment_id, message_id],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        },
    );

    match query_res {
        Ok((rec_acc, email_id, part_id, encoding, folder)) => {
            let eff_acc = if !account_id.is_empty()
                && account_id != "ALL_ACCOUNTS"
                && account_id != "UNIFIED"
            {
                account_id.to_string()
            } else {
                rec_acc
            };
            let eff_folder = if folder.is_empty() {
                conn.query_row(
                    "SELECT folder FROM emails WHERE id = ?1 OR message_id = ?2 LIMIT 1",
                    params![email_id, message_id],
                    |row| row.get::<_, String>(0),
                )
                .unwrap_or_else(|_| "INBOX".to_string())
            } else {
                folder
            };

            let uid_str = email_id
                .rsplit(":msg-")
                .next()
                .filter(|u| !u.is_empty() && u.bytes().all(|b| b.is_ascii_digit()))
                .map(str::to_string)
                .or_else(|| {
                    message_id
                        .rsplit(":msg-")
                        .next()
                        .filter(|u| !u.is_empty() && u.bytes().all(|b| b.is_ascii_digit()))
                        .map(str::to_string)
                })
                .ok_or_else(|| "UID IMAP introuvable pour ce message.".to_string())?;

            let uid: u32 = uid_str
                .parse()
                .map_err(|_| format!("UID IMAP invalide '{}'", uid_str))?;

            Ok((eff_acc, eff_folder, uid, part_id, encoding))
        }
        Err(_) => {
            // Fallback for pre-M2 synced messages or inline references:
            let email_row = conn.query_row(
                "SELECT account_id, id, folder FROM emails WHERE id = ?1 OR message_id = ?1 OR thread_id = ?1 LIMIT 1",
                params![message_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?)),
            );
            if let Ok((acc, eid, fol)) = email_row {
                let eff_acc = if !account_id.is_empty()
                    && account_id != "ALL_ACCOUNTS"
                    && account_id != "UNIFIED"
                {
                    account_id.to_string()
                } else {
                    acc
                };
                if let Some(uid_str) = eid
                    .rsplit(":msg-")
                    .next()
                    .filter(|u| !u.is_empty() && u.bytes().all(|b| b.is_ascii_digit()))
                {
                    if let Ok(uid) = uid_str.parse::<u32>() {
                        return Ok((
                            eff_acc,
                            fol,
                            uid,
                            attachment_id.to_string(),
                            "base64".to_string(),
                        ));
                    }
                }
            }
            Err(format!(
                "Pièce jointe « {} » introuvable pour le message {}.",
                attachment_id, message_id
            ))
        }
    }
}

/// Récupère les `limit` derniers emails envoyés (`SENT`) du compte actif pour calquer le style d'AuraMate.
pub fn get_recent_sent_examples(limit: usize) -> Vec<String> {
    let Ok(conn) = open_db() else {
        return Vec::new();
    };
    let mut stmt = match conn.prepare(
        "SELECT body_plain FROM emails \
         WHERE (lower(folder) = 'sent' OR lower(folder) LIKE '%sent%' OR lower(folder) LIKE '%envoyé%') \
         AND trim(COALESCE(body_plain, '')) != '' \
         ORDER BY date DESC LIMIT ?1",
    ) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    let rows = stmt.query_map(params![limit as i64], |r| r.get::<_, String>(0));
    match rows {
        Ok(iter) => iter
            .filter_map(|res| res.ok())
            .map(|body| body.trim().chars().take(400).collect::<String>())
            .filter(|b| !b.is_empty())
            .collect(),
        Err(_) => Vec::new(),
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStats {
    pub cached_messages_count: u32,
    pub cache_bytes: u64,
    pub db_file_bytes: u64,
    pub attachments_bytes: u64,
    pub quota_used_bytes: Option<u64>,
    pub quota_limit_bytes: Option<u64>,
    pub quota_source: Option<String>,
}

fn dir_size_bytes(path: &std::path::Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            } else if meta.is_dir() {
                total = total.saturating_add(dir_size_bytes(&entry.path()));
            }
        }
    }
    total
}

pub fn get_local_storage_stats(account_id_or_email: &str) -> Result<StorageStats, String> {
    let acc = account_id_or_email.trim();
    let conn = open_db()?;

    let db_path = crate::db_core::get_db_path();
    let db_file_bytes = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0)
        + std::fs::metadata(db_path.with_extension("db-wal"))
            .map(|m| m.len())
            .unwrap_or(0);

    let page_size: u64 = conn
        .query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))
        .unwrap_or(4096)
        .max(0) as u64;
    let page_count: u64 = conn
        .query_row("PRAGMA page_count", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0)
        .max(0) as u64;
    let freelist_count: u64 = conn
        .query_row("PRAGMA freelist_count", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0)
        .max(0) as u64;
    let active_sqlite_bytes = page_count.saturating_sub(freelist_count).saturating_mul(page_size);

    let attachments_dir = crate::db_core::get_data_dir().join("attachments");
    let cached_attachment_files_bytes = dir_size_bytes(&attachments_dir);

    if acc.is_empty() {
        return Ok(StorageStats {
            cached_messages_count: 0,
            cache_bytes: active_sqlite_bytes.saturating_add(cached_attachment_files_bytes),
            db_file_bytes,
            attachments_bytes: cached_attachment_files_bytes,
            quota_used_bytes: None,
            quota_limit_bytes: None,
            quota_source: None,
        });
    }

    let (cached_messages_count, text_bytes): (u32, u64) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(
                length(COALESCE(subject, '')) +
                length(COALESCE(snippet, '')) +
                length(COALESCE(body_plain, '')) +
                length(COALESCE(body_html, '')) +
                length(COALESCE(from_address, '')) +
                length(COALESCE(to_addresses, '')) + 512
             ), 0)
             FROM emails
             WHERE (?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED' OR account_id = ?1 OR account_id IN (SELECT id FROM accounts WHERE email = ?1))",
            params![acc],
            |r| Ok((r.get::<_, i64>(0)?.max(0) as u32, r.get::<_, i64>(1)?.max(0) as u64)),
        )
        .unwrap_or((0, 0));

    let att_meta_bytes: u64 = conn
        .query_row(
            "SELECT COALESCE(SUM(CASE WHEN size > 0 THEN size ELSE 0 END), 0)
             FROM email_attachments
             WHERE (?1 = 'ALL_ACCOUNTS' OR ?1 = 'UNIFIED' OR account_id = ?1 OR account_id IN (SELECT id FROM accounts WHERE email = ?1))",
            params![acc],
            |r| Ok(r.get::<_, i64>(0)?.max(0) as u64),
        )
        .unwrap_or(0);

    // FTS5 index + SQLite B-tree overhead (~1.45x raw text payload)
    let estimated_account_db_bytes = ((text_bytes as f64) * 1.45) as u64;
    let bounded_db_bytes = if acc == "ALL_ACCOUNTS" || acc == "UNIFIED" {
        active_sqlite_bytes.max(estimated_account_db_bytes)
    } else if active_sqlite_bytes > 0 {
        estimated_account_db_bytes.min(active_sqlite_bytes)
    } else {
        estimated_account_db_bytes
    };

    let cache_bytes = bounded_db_bytes.saturating_add(cached_attachment_files_bytes);

    Ok(StorageStats {
        cached_messages_count,
        cache_bytes,
        db_file_bytes,
        attachments_bytes: att_meta_bytes.max(cached_attachment_files_bytes),
        quota_used_bytes: None,
        quota_limit_bytes: None,
        quota_source: None,
    })
}

#[cfg(test)]
mod perf_tests {
    use super::*;

    #[test]
    fn test_open_db_applies_perf_pragmas_and_indexes() {
        let conn = open_db().expect("open_db should succeed");
        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(journal_mode.to_lowercase(), "wal");

        let synchronous: i64 = conn
            .query_row("PRAGMA synchronous", [], |r| r.get(0))
            .unwrap();
        assert_eq!(synchronous, 1, "synchronous=NORMAL corresponds to 1");

        let user_version: i32 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert!(user_version >= 2);

        let idx_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name IN (
                    'idx_emails_account_lower_folder_date',
                    'idx_emails_account_date',
                    'idx_emails_account_unread',
                    'idx_emails_account_starred'
                )",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 4);
    }

    #[test]
    fn test_slim_thread_list_and_on_demand_detail() {
        let conn = open_db().expect("open_db should succeed");
        conn.execute(
            "INSERT OR REPLACE INTO accounts (id, email, name, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type, created_at)
             VALUES ('acc_perf', 'perf@example.com', 'Perf', 'imap', 'imap.example.com', 993, 'smtp.example.com', 465, 'password', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, body_html, snippet, is_read, is_starred)
             VALUES ('em_perf_1', 'acc_perf', 'INBOX', 'msg_perf_1', 'thr_perf_1', 'Alice', 'alice@example.com', 'perf@example.com', 'Hello', '2026-06-01T10:00:00Z', 'Full plain body text here', '<p>Full HTML body</p>', 'Short preview', 0, 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
             VALUES ('att_perf_1', 'em_perf_1', 'acc_perf', '1.2', 'invoice.pdf', 'application/pdf', 2048, 0)",
            [],
        )
        .unwrap();

        let (slim_threads, _) =
            get_threads_page_from_db_with_options("acc_perf", "INBOX", "", None, false).unwrap();
        assert_eq!(slim_threads.len(), 1);
        assert_eq!(slim_threads[0].preview, "Short preview");
        assert!(slim_threads[0].body.is_empty());
        assert!(slim_threads[0].body_html.is_none());
        assert_eq!(slim_threads[0].attachment_count, 1);
        assert!(slim_threads[0].conversation[0].attachments.is_empty());

        let detail = get_email_detail_from_db("acc_perf", "thr_perf_1")
            .unwrap()
            .expect("detail should be found");
        assert_eq!(detail.body, "Full plain body text here");
        assert_eq!(detail.body_html.as_deref(), Some("<p>Full HTML body</p>"));
        assert_eq!(detail.attachments.len(), 1);
        assert_eq!(detail.attachments[0].filename, "invoice.pdf");
    }
}
