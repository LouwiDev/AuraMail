#![allow(dead_code, unused_imports, unused_variables)]
use crate::ai_config::{call_llm, get_ai_settings_from_db};
use crate::ai_triage::category_for_email_heuristic;
use crate::db_core::open_db;
use crate::db_queries::sanitize_fts5_query;
use chrono::{Datelike, Local, NaiveDate, TimeZone, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmartSearchFilter {
    pub raw_query: String,
    pub explanation: String,
    pub keywords: Vec<String>,
    pub category: Option<String>,
    pub sender: Option<String>,
    pub unread_only: Option<bool>,
    pub has_attachments: Option<bool>,
    pub date_after: Option<String>,
    pub date_before: Option<String>,
    pub folder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmartSearchResult {
    pub id: String,
    pub thread_id: String,
    pub sender: String,
    pub from_address: String,
    pub subject: String,
    pub snippet: String,
    pub date: String,
    pub is_read: bool,
    pub has_attachments: bool,
    pub folder: String,
    pub category: String,
    pub relevance_score: f64,
    pub matched_reasons: Vec<String>,
}

fn strip_french_elision(token: &str) -> &str {
    let lower = token.to_lowercase();
    let prefixes = [
        "d'", "d’", "l'", "l’", "c'", "c’", "qu'", "qu’", "j'", "j’", "m'", "m’", "t'", "t’", "s'",
        "s’", "n'", "n’",
    ];
    for p in prefixes {
        if lower.starts_with(p) {
            return &token[p.len()..];
        }
    }
    token
}

pub fn parse_smart_query(query: &str) -> SmartSearchFilter {
    let lower = query.to_lowercase();
    let mut explanations = Vec::new();
    let mut keywords = Vec::new();

    // 1. Unread flag
    let unread_only =
        if lower.contains("non lu") || lower.contains("non lus") || lower.contains("unread") {
            explanations.push("Non lus uniquement".to_string());
            Some(true)
        } else if lower.contains("déjà lu")
            || lower.contains("deja lu")
            || lower.contains("mails lus")
            || lower.contains("messages lus")
        {
            explanations.push("Déjà lus uniquement".to_string());
            Some(false)
        } else {
            None
        };

    // 2. Attachments flag
    let has_attachments = if lower.contains("pièce jointe")
        || lower.contains("pièces jointes")
        || lower.contains("avec pj")
        || lower.contains("avec pièce")
        || lower.contains("attachment")
        || lower.contains("fichiers")
    {
        explanations.push("Avec pièce(s) jointe(s)".to_string());
        Some(true)
    } else {
        None
    };

    // 3. Category detection
    let category = if lower.contains("facture")
        || lower.contains("factures")
        || lower.contains("quittance")
        || lower.contains("reçu")
        || lower.contains("invoice")
    {
        explanations.push("Catégorie Factures & Finances".to_string());
        Some("Factures".to_string())
    } else if lower.contains("urgent")
        || lower.contains("urgents")
        || lower.contains("asap")
        || lower.contains("prioritaire")
    {
        explanations.push("Catégorie Urgent".to_string());
        Some("Urgent".to_string())
    } else if lower.contains("newsletter")
        || lower.contains("newsletters")
        || lower.contains("infolettre")
        || lower.contains("digest")
    {
        explanations.push("Catégorie Newsletters".to_string());
        Some("Newsletters".to_string())
    } else if lower.contains("github")
        || lower.contains("gitlab")
        || lower.contains("pull request")
        || lower.contains("commit")
        || lower.contains("ci/cd")
        || lower.contains("code")
    {
        explanations.push("Catégorie Dev & Code".to_string());
        Some("Dev".to_string())
    } else if lower.contains("personnel") || lower.contains("famille") || lower.contains("proche") {
        explanations.push("Catégorie Personnel".to_string());
        Some("Personnel".to_string())
    } else {
        None
    };

    // 4. Sender extraction
    let mut sender = None;
    if let Some(pos) = lower.find("from:") {
        let remainder = &query[pos + 5..];
        let token = remainder.split_whitespace().next().unwrap_or("").trim();
        if !token.is_empty() {
            sender = Some(token.to_string());
            explanations.push(format!("De: {}", token));
        }
    } else if let Some(pos) = lower.find("de:") {
        let remainder = &query[pos + 3..];
        let token = remainder.split_whitespace().next().unwrap_or("").trim();
        if !token.is_empty() {
            sender = Some(token.to_string());
            explanations.push(format!("De: {}", token));
        }
    } else if let Some(pos) = lower.find("par ") {
        let remainder = &query[pos + 4..];
        let token = remainder
            .split_whitespace()
            .take(2)
            .collect::<Vec<&str>>()
            .join(" ");
        if !token.is_empty() && !token.starts_with("email") && !token.starts_with("mail") {
            sender = Some(token.clone());
            explanations.push(format!("Envoyé par: {}", token));
        }
    } else if let Some(pos) = lower.find("de ") {
        let remainder = &query[pos + 3..];
        let token = remainder
            .split_whitespace()
            .take(2)
            .collect::<Vec<&str>>()
            .join(" ");

        let common_nouns = [
            "commande",
            "commandes",
            "facture",
            "factures",
            "paiement",
            "paiements",
            "service",
            "services",
            "train",
            "trains",
            "bus",
            "vol",
            "vols",
            "connexion",
            "banque",
            "livraison",
            "sécurité",
            "securite",
            "rappel",
            "réunion",
            "reunion",
            "projet",
            "bienvenue",
            "confirmation",
            "réservation",
            "reservation",
            "cours",
            "vacances",
            "compte",
            "stage",
            "devoir",
            "note",
            "contrat",
            "quittance",
            "retard",
            "passage",
            "virement",
            "debit",
            "débit",
            "frais",
            "référence",
            "références",
            "reference",
            "references",
            "inscription",
            "inscriptions",
            "dossier",
            "dossiers",
            "mon prof",
            "ma prof",
        ];

        let is_common = common_nouns
            .iter()
            .any(|noun| token.to_lowercase().starts_with(noun));
        if !token.is_empty() && !is_common {
            sender = Some(token.clone());
            explanations.push(format!("De: {}", token));
        }
    }

    // Special case: "mails de mon prof" / university query
    if lower.contains("prof") || lower.contains("professeur") || lower.contains("enseignant") {
        explanations.push("Mails pédagogiques / prof".to_string());
        keywords.push("prof".to_string());
    }

    // 5. Date extraction: Year and Month
    let mut date_after = None;
    let mut date_before = None;
    let now = Local::now();
    let current_year = now.year();

    // Check for explicit 4-digit year in query (1990..2040)
    let explicit_year = query
        .split_whitespace()
        .filter_map(|w| {
            let clean = w.trim_matches(|c: char| !c.is_numeric());
            if clean.len() == 4 {
                clean
                    .parse::<i32>()
                    .ok()
                    .filter(|&y| (1990..=2040).contains(&y))
            } else {
                None
            }
        })
        .next();

    let target_year = explicit_year.unwrap_or(current_year);

    let months = [
        ("janvier", 1),
        ("février", 2),
        ("fevrier", 2),
        ("mars", 3),
        ("avril", 4),
        ("mai", 5),
        ("juin", 6),
        ("juillet", 7),
        ("août", 8),
        ("aout", 8),
        ("septembre", 9),
        ("octobre", 10),
        ("novembre", 11),
        ("décembre", 12),
        ("decembre", 12),
        ("january", 1),
        ("february", 2),
        ("march", 3),
        ("april", 4),
        ("may", 5),
        ("june", 6),
        ("july", 7),
        ("august", 8),
        ("september", 9),
        ("october", 10),
        ("november", 11),
        ("december", 12),
    ];

    let mut month_matched = false;
    for (m_name, m_num) in months {
        if lower.contains(m_name) {
            let start = format!("{}-{:02}-01", target_year, m_num);
            let next_m = if m_num == 12 { 1 } else { m_num + 1 };
            let next_y = if m_num == 12 {
                target_year + 1
            } else {
                target_year
            };
            let end = format!("{}-{:02}-01", next_y, next_m);
            date_after = Some(start);
            date_before = Some(end);
            explanations.push(format!("Période: {} {}", m_name, target_year));
            month_matched = true;
            break;
        }
    }

    // Year-only filter if no specific month matched
    if !month_matched && explicit_year.is_some() {
        date_after = Some(format!("{}-01-01", target_year));
        date_before = Some(format!("{}-01-01", target_year + 1));
        explanations.push(format!("Année {}", target_year));
    }

    // Relative dates
    if lower.contains("hier") {
        let yesterday = now - chrono::Duration::days(1);
        date_after = Some(yesterday.format("%Y-%m-%d").to_string());
        date_before = Some(now.format("%Y-%m-%d").to_string());
        explanations.push("Hier".to_string());
    } else if lower.contains("aujourd'hui") || lower.contains("aujourd hui") {
        let today = now.format("%Y-%m-%d").to_string();
        let tomorrow = (now + chrono::Duration::days(1))
            .format("%Y-%m-%d")
            .to_string();
        date_after = Some(today);
        date_before = Some(tomorrow);
        explanations.push("Aujourd'hui".to_string());
    } else if lower.contains("le mois dernier") || lower.contains("mois dernier") {
        let last_m = if now.month() == 1 {
            12
        } else {
            now.month() - 1
        };
        let last_y = if now.month() == 1 {
            current_year - 1
        } else {
            current_year
        };
        date_after = Some(format!("{}-{:02}-01", last_y, last_m));
        date_before = Some(format!("{}-{:02}-01", current_year, now.month()));
        explanations.push("Le mois dernier".to_string());
    } else if lower.contains("cette semaine") {
        let week_ago = now - chrono::Duration::days(7);
        date_after = Some(week_ago.format("%Y-%m-%d").to_string());
        explanations.push("Derniers 7 jours".to_string());
    } else if lower.contains("ce mois") {
        let month_start = format!("{}-{:02}-01", current_year, now.month());
        let next_m = if now.month() == 12 {
            1
        } else {
            now.month() + 1
        };
        let next_y = if now.month() == 12 {
            current_year + 1
        } else {
            current_year
        };
        date_after = Some(month_start);
        date_before = Some(format!("{}-{:02}-01", next_y, next_m));
        explanations.push("Ce mois-ci".to_string());
    } else if lower.contains("cette année") || lower.contains("cette annee") {
        date_after = Some(format!("{}-01-01", current_year));
        date_before = Some(format!("{}-01-01", current_year + 1));
        explanations.push(format!("Année {}", current_year));
    }

    // 6. Keywords cleaning with French elision stripping
    let stop_words = [
        "les",
        "des",
        "du",
        "de",
        "la",
        "le",
        "un",
        "une",
        "mon",
        "ma",
        "mes",
        "pour",
        "avec",
        "dans",
        "sur",
        "par",
        "et",
        "ou",
        "en",
        "qui",
        "que",
        "mails",
        "mail",
        "emails",
        "email",
        "messages",
        "message",
        "courriels",
        "trouve",
        "trouver",
        "chercher",
        "recherche",
        "affiche",
        "donne-moi",
        "urgent",
        "urgents",
        "facture",
        "factures",
        "newsletter",
        "newsletters",
        "non",
        "lu",
        "lus",
        "pièce",
        "pièces",
        "jointe",
        "jointes",
        "pj",
        "cette",
        "semaine",
        "mois",
        "octobre",
        "novembre",
        "décembre",
        "janvier",
        "février",
        "fevrier",
        "mars",
        "avril",
        "mai",
        "juin",
        "juillet",
        "août",
        "aout",
        "septembre",
        "bonjour",
        "salut",
        "merci",
        "svp",
        "hier",
        "aujourd'hui",
        "dernier",
        "derniers",
        "tous",
        "toutes",
        "peux",
        "peut",
        "pouvez",
        "tu",
        "me",
        "moi",
        "nous",
        "vous",
        "donne",
        "donner",
        "donnez",
        "faisant",
        "fait",
        "faire",
        "référence",
        "références",
        "reference",
        "references",
        "concernant",
        "relatif",
        "relatifs",
        "relative",
        "relatives",
        "plait",
        "plaît",
        "sujet",
        "objet",
        "quels",
        "quelles",
        "quel",
        "quelle",
        "sont",
        "est",
        "avoir",
        "ai",
        "as",
        "ont",
        "aimerais",
        "voudrais",
        "voir",
        "montre",
        "montrer",
        "liste",
        "lister",
        "courriel",
        "aux",
        "ton",
        "ta",
        "tes",
        "son",
        "sa",
        "ses",
        "cet",
        "ces",
    ];

    for word in query.split_whitespace() {
        let stripped = strip_french_elision(word);
        let clean = stripped
            .trim_matches(|c: char| !c.is_alphanumeric())
            .to_lowercase();
        if clean.len() >= 2 && !stop_words.contains(&clean.as_str()) && !keywords.contains(&clean) {
            keywords.push(clean);
        }
    }

    let explanation = if explanations.is_empty() {
        format!("Recherche pour : {}", query)
    } else {
        explanations.join(" · ")
    };

    SmartSearchFilter {
        raw_query: query.to_string(),
        explanation,
        keywords,
        category,
        sender,
        unread_only,
        has_attachments,
        date_after,
        date_before,
        folder: None,
    }
}

fn fold_basic_accents(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| match c {
            'à' | 'â' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' => 'i',
            'ô' | 'ö' => 'o',
            'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            other => other,
        })
        .collect()
}

pub fn search_emails_smart(
    account_id: &str,
    query: &str,
    limit: usize,
) -> Result<Vec<SmartSearchResult>, String> {
    let filter = parse_smart_query(query);
    let conn = open_db()?;

    struct RawRow {
        id: String,
        thread_id: Option<String>,
        from_name: Option<String>,
        from_address: String,
        subject: Option<String>,
        snippet: Option<String>,
        body_plain: Option<String>,
        date: String,
        is_read: bool,
        has_attachments: bool,
        folder: String,
        attachment_names: String,
    }

    let run_query = |use_and_for_fts: bool| -> Result<Vec<RawRow>, String> {
        let mut sql = String::from(
            "SELECT emails.id, emails.thread_id, emails.from_name, emails.from_address, emails.subject, emails.snippet, emails.body_plain, emails.date, emails.is_read, emails.has_attachments, emails.folder, \
             COALESCE((SELECT GROUP_CONCAT(ea.filename, ' ') FROM email_attachments ea WHERE ea.email_id = emails.id), '') \
             FROM emails WHERE 1=1 ",
        );
        let mut params_vec: Vec<String> = Vec::new();

        if !account_id.is_empty() && account_id != "ALL_ACCOUNTS" && account_id != "UNIFIED" {
            sql.push_str(
                "AND (emails.account_id = ? OR emails.account_id IN (SELECT id FROM accounts WHERE email = ?)) ",
            );
            params_vec.push(account_id.to_string());
            params_vec.push(account_id.to_string());
        }

        if let Some(true) = filter.unread_only {
            sql.push_str("AND emails.is_read = 0 ");
        } else if let Some(false) = filter.unread_only {
            sql.push_str("AND emails.is_read = 1 ");
        }

        if let Some(true) = filter.has_attachments {
            sql.push_str("AND emails.has_attachments = 1 ");
        }

        if let Some(ref start) = filter.date_after {
            sql.push_str("AND emails.date >= ? ");
            params_vec.push(start.clone());
        }

        if let Some(ref end) = filter.date_before {
            sql.push_str("AND emails.date < ? ");
            params_vec.push(end.clone());
        }

        // Keyword SQL filtering across subject, snippet, body_plain, sender (FTS5) AND attachment filenames
        if !filter.keywords.is_empty() {
            let mut fts_tokens = Vec::new();
            for kw in &filter.keywords {
                if let Some(clean_kw) = sanitize_fts5_query(kw) {
                    fts_tokens.push(clean_kw);
                }
            }
            if !fts_tokens.is_empty() {
                let fts_expr = if use_and_for_fts && fts_tokens.len() > 1 {
                    fts_tokens.join(" ")
                } else {
                    fts_tokens.join(" OR ")
                };
                sql.push_str(
                    "AND (emails.rowid IN (SELECT rowid FROM emails_fts WHERE emails_fts MATCH ?) ",
                );
                params_vec.push(fts_expr);

                if use_and_for_fts && filter.keywords.len() > 1 {
                    sql.push_str("OR (");
                    for (idx, kw) in filter.keywords.iter().enumerate() {
                        if idx > 0 {
                            sql.push_str(" AND ");
                        }
                        sql.push_str("(lower(COALESCE(emails.subject, '')) LIKE ? OR lower(COALESCE(emails.body_plain, '')) LIKE ? OR lower(COALESCE(emails.from_name, '')) LIKE ? OR lower(emails.from_address) LIKE ? OR EXISTS (SELECT 1 FROM email_attachments ea WHERE ea.email_id = emails.id AND lower(ea.filename) LIKE ?))");
                        let pat = format!("%{}%", kw.to_lowercase());
                        for _ in 0..5 {
                            params_vec.push(pat.clone());
                        }
                    }
                    sql.push_str(")) ");
                } else {
                    sql.push_str("OR EXISTS (SELECT 1 FROM email_attachments ea WHERE ea.email_id = emails.id AND (");
                    for (idx, kw) in filter.keywords.iter().enumerate() {
                        if idx > 0 {
                            sql.push_str(" OR ");
                        }
                        sql.push_str("lower(ea.filename) LIKE ?");
                        params_vec.push(format!("%{}%", kw.to_lowercase()));
                    }
                    sql.push_str("))) ");
                }
            }
        }

        // Exclude trash and spam by default unless specifically asked
        sql.push_str("AND lower(emails.folder) NOT LIKE '%trash%' AND lower(emails.folder) NOT LIKE '%corbeille%' AND lower(emails.folder) NOT LIKE '%spam%' ");
        sql.push_str("ORDER BY emails.date DESC LIMIT 500");

        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rusqlite_params = rusqlite::params_from_iter(params_vec.iter());
        let rows = stmt
            .query_map(rusqlite_params, |r| {
                Ok(RawRow {
                    id: r.get(0)?,
                    thread_id: r.get(1)?,
                    from_name: r.get(2)?,
                    from_address: r.get(3)?,
                    subject: r.get(4)?,
                    snippet: r.get(5)?,
                    body_plain: r.get(6)?,
                    date: r.get(7)?,
                    is_read: r.get::<_, i64>(8)? != 0,
                    has_attachments: r.get::<_, i64>(9)? != 0,
                    folder: r.get(10)?,
                    attachment_names: r.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    };

    let mut raw_rows = if filter.keywords.len() > 1 {
        run_query(true)?
    } else {
        Vec::new()
    };
    if raw_rows.len() < limit {
        let mut seen_ids: std::collections::HashSet<String> =
            raw_rows.iter().map(|r| r.id.clone()).collect();
        for row in run_query(false)? {
            if seen_ids.insert(row.id.clone()) {
                raw_rows.push(row);
            }
        }
    }

    let mut results = Vec::new();
    let lower_query = fold_basic_accents(query);

    for r in raw_rows {
        let sender = r
            .from_name
            .clone()
            .unwrap_or_else(|| r.from_address.clone());
        let subject = r.subject.unwrap_or_else(|| "(Sans objet)".to_string());
        let snippet = r.snippet.unwrap_or_default();
        let body = r.body_plain.unwrap_or_default();
        let attachments_str = r.attachment_names;

        let mut score = 0.0;
        let mut matched_reasons = Vec::new();

        let folded_sender = fold_basic_accents(&format!("{} {}", sender, r.from_address));
        let folded_subject = fold_basic_accents(&subject);
        let folded_attachments = fold_basic_accents(&attachments_str);
        let folded_body = fold_basic_accents(&format!("{} {}", snippet, body));
        let haystack = format!(
            "{} {} {} {}",
            folded_sender, folded_subject, folded_attachments, folded_body
        );

        // 1. Direct query matching
        if haystack.contains(&lower_query) {
            score += 18.0;
            matched_reasons.push("Correspondance exacte de requête".to_string());
        }

        // 2. Keywords matching across subject, sender, attachments, and body
        let mut matched_kw_count = 0usize;
        for kw in &filter.keywords {
            let fkw = fold_basic_accents(kw);
            if folded_subject.contains(&fkw) {
                score += 12.0;
                matched_kw_count += 1;
                matched_reasons.push(format!("Mot-clé sujet: '{}'", kw));
            } else if folded_sender.contains(&fkw) {
                score += 11.0;
                matched_kw_count += 1;
                matched_reasons.push(format!("Mot-clé expéditeur: '{}'", kw));
            } else if folded_attachments.contains(&fkw) {
                score += 10.0;
                matched_kw_count += 1;
                matched_reasons.push(format!("Pièce jointe: '{}'", kw));
            } else if folded_body.contains(&fkw) {
                score += 6.0;
                matched_kw_count += 1;
                matched_reasons.push(format!("Mot-clé contenu: '{}'", kw));
            }
        }
        if filter.keywords.len() > 1 && matched_kw_count == filter.keywords.len() {
            score += 20.0;
        }

        // 3. Category matching
        let cat =
            category_for_email_heuristic(&sender, &r.from_address, &subject, &snippet, Some(&body));
        if let Some(ref target_cat) = filter.category {
            if cat.to_lowercase() == target_cat.to_lowercase() {
                score += 8.0;
                matched_reasons.push(format!("Classé en '{}'", target_cat));
            }
        }

        // 4. Sender match
        if let Some(ref snd) = filter.sender {
            let fsnd = fold_basic_accents(snd);
            if folded_sender.contains(&fsnd) {
                score += 12.0;
                matched_reasons.push(format!("Expéditeur correspond à '{}'", snd));
            }
        }

        // If query has no specific keywords or filter matched
        if filter.keywords.is_empty() && filter.category.is_some() {
            score += 5.0;
        }

        let display_snippet = if !snippet.is_empty() {
            snippet
        } else {
            body.chars().take(140).collect()
        };

        // Only include if score > 0 or if we're filtering purely by date/unread/attachments
        if score > 0.0
            || (filter.keywords.is_empty()
                && (filter.unread_only.is_some()
                    || filter.date_after.is_some()
                    || filter.has_attachments.is_some()))
        {
            results.push(SmartSearchResult {
                id: r.id.clone(),
                thread_id: r.thread_id.unwrap_or(r.id),
                sender,
                from_address: r.from_address,
                subject,
                snippet: display_snippet,
                date: r.date,
                is_read: r.is_read,
                has_attachments: r.has_attachments,
                folder: r.folder,
                category: cat,
                relevance_score: score,
                matched_reasons,
            });
        }
    }

    // Sort by relevance score descending
    results.sort_by(|a, b| {
        b.relevance_score
            .partial_cmp(&a.relevance_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    results.truncate(limit);

    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_smart_query_invoices_and_date() {
        let q = parse_smart_query("les factures d'octobre");
        assert_eq!(q.category.as_deref(), Some("Factures"));
        assert!(q.date_after.is_some());
        assert!(q.date_before.is_some());
        assert!(q.explanation.contains("octobre"));
    }

    #[test]
    fn test_parse_smart_query_unread_and_attachments() {
        let q = parse_smart_query("messages non lus avec pièces jointes");
        assert_eq!(q.unread_only, Some(true));
        assert_eq!(q.has_attachments, Some(true));
        assert!(q.explanation.contains("Non lus"));
        assert!(q.explanation.contains("pièce"));
    }

    #[test]
    fn test_parse_smart_query_sender_extraction() {
        let q = parse_smart_query("de: jean.dupont@test.com urgent");
        assert_eq!(q.sender.as_deref(), Some("jean.dupont@test.com"));
        assert_eq!(q.category.as_deref(), Some("Urgent"));
    }

    #[test]
    fn test_parse_smart_query_keywords() {
        let q = parse_smart_query("billets de train sncf");
        assert!(q.keywords.contains(&"billets".to_string()));
        assert!(q.keywords.contains(&"train".to_string()));
        assert!(q.keywords.contains(&"sncf".to_string()));
    }

    #[test]
    fn test_parse_smart_query_explicit_year() {
        let q = parse_smart_query("factures de 2024");
        assert_eq!(q.category.as_deref(), Some("Factures"));
        assert_eq!(q.date_after.as_deref(), Some("2024-01-01"));
        assert_eq!(q.date_before.as_deref(), Some("2025-01-01"));

        let q2 = parse_smart_query("reçu d'octobre 2023");
        assert_eq!(q2.date_after.as_deref(), Some("2023-10-01"));
        assert_eq!(q2.date_before.as_deref(), Some("2023-11-01"));
    }

    #[test]
    fn test_parse_smart_query_relative_dates_and_read_status() {
        let q = parse_smart_query("mails lus d'hier");
        assert_eq!(q.unread_only, Some(false));
        assert!(q.date_after.is_some());
        assert!(q.explanation.contains("Hier"));

        let q2 = parse_smart_query("factures du mois dernier");
        assert_eq!(q2.category.as_deref(), Some("Factures"));
        assert!(q2.date_after.is_some());
        assert!(q2.explanation.contains("mois dernier"));
    }

    #[test]
    fn test_parse_smart_query_teacher_query() {
        let q = parse_smart_query("les mails de mon prof");
        assert!(q.keywords.contains(&"prof".to_string()));
        assert!(q.explanation.contains("prof"));
        // "mon prof" should not be falsely captured as a literal person name sender
        assert_ne!(q.sender.as_deref(), Some("mon prof"));
    }

    #[test]
    fn test_parse_smart_query_french_elision() {
        let q = parse_smart_query("contrat d'assurance et facture d'électricité");
        assert!(q.keywords.contains(&"assurance".to_string()));
        assert!(q.keywords.contains(&"électricité".to_string()));
        assert!(!q.keywords.contains(&"d'assurance".to_string()));
    }
}
