#![allow(dead_code, unused_imports, unused_variables)]
use crate::db_core::open_db;
use crate::gmail::types::{GmailMessage, GmailThread};
use rusqlite::params;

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
    let conn = open_db()?;

    let mut sql = String::from(
        "SELECT id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, body_html, snippet, is_read, is_starred FROM emails WHERE (account_id = ?1 OR ?1 = '' OR account_id IN (SELECT id FROM accounts WHERE email = ?1))",
    );

    match folder {
        "INBOX" | "Boîte de réception" => {
            sql.push_str(" AND (folder LIKE '%inbox%' OR folder = 'Boîte de réception' OR folder = 'Tout le courrier' OR folder = 'Tous') AND (folder NOT LIKE '%trash%' AND folder NOT LIKE '%corbeille%' AND folder NOT LIKE '%archive%' AND folder NOT LIKE '%sent%' AND folder NOT LIKE '%envoyé%')");
        }
        "Non lus" => {
            sql.push_str(" AND is_read = 0");
        }
        "Favoris" => {
            sql.push_str(" AND is_starred = 1");
        }
        "Envoyés" => {
            sql.push_str(" AND (folder LIKE '%sent%' OR folder LIKE '%envoyé%')");
        }
        "Corbeille" => {
            sql.push_str(" AND (folder LIKE '%trash%' OR folder LIKE '%corbeille%')");
        }
        "Archivés" => {
            sql.push_str(" AND (folder LIKE '%archive%')");
        }
        "Tout le courrier" | "Tous" => {
            sql.push_str(" AND (folder NOT LIKE '%trash%' AND folder NOT LIKE '%corbeille%')");
        }
        _ => {
            if !folder.is_empty() {
                sql.push_str(&format!(
                    " AND (folder = '{f}' OR folder LIKE '%{f}%')",
                    f = folder.replace('\'', "''")
                ));
            } else {
                sql.push_str(" AND (folder NOT LIKE '%trash%' AND folder NOT LIKE '%corbeille%')");
            }
        }
    }

    let q = query.trim();
    if !q.is_empty() {
        let safe_q = q.replace('\'', "''");
        sql.push_str(&format!(
            " AND (subject LIKE '%{s}%' OR from_address LIKE '%{s}%' OR from_name LIKE '%{s}%' OR snippet LIKE '%{s}%' OR body_plain LIKE '%{s}%')",
            s = safe_q
        ));
    }

    sql.push_str(" ORDER BY date DESC LIMIT 200");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;

    struct RawEmail {
        id: String,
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
    }

    let rows = stmt
        .query_map(params![account_id_or_email], |row| {
            Ok(RawEmail {
                id: row.get(0)?,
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
            })
        })
        .map_err(|e| e.to_string())?;

    let mut threads = Vec::new();
    for r in rows.flatten() {
        let sender = r
            .from_name
            .clone()
            .unwrap_or_else(|| r.from_address.clone());
        let date_millis = parse_date_to_millis(&r.date);
        let thread_id = r.thread_id.clone().unwrap_or_else(|| r.id.clone());
        let subject = r.subject.unwrap_or_else(|| "(Sans objet)".to_string());
        let preview = r.snippet.or(r.body_plain.clone()).unwrap_or_default();
        let body = r.body_html.or(r.body_plain).unwrap_or_default();

        let mut label_ids = Vec::new();
        if !r.is_read {
            label_ids.push("UNREAD".to_string());
        }
        if r.is_starred {
            label_ids.push("STARRED".to_string());
        }
        let folder_lower = r.folder.to_lowercase();
        let is_trash = folder_lower.contains("trash") || folder_lower.contains("corbeille");
        let is_sent = folder_lower.contains("sent") || folder_lower.contains("envoyé");
        let is_archive = folder_lower.contains("archive");

        if is_trash {
            label_ids.push("TRASH".to_string());
        }
        if is_sent {
            label_ids.push("SENT".to_string());
        }
        if !is_trash && !is_sent && !is_archive {
            label_ids.push("INBOX".to_string());
        }

        let message = GmailMessage {
            id: r.id.clone(),
            thread_id: thread_id.clone(),
            sender: sender.clone(),
            email: r.from_address.clone(),
            to: r.to_addresses.clone(),
            subject: subject.clone(),
            preview: preview.clone(),
            body: body.clone(),
            internal_date: date_millis.clone(),
            label_ids: label_ids.clone(),
            unread: !r.is_read,
            starred: r.is_starred,
            attachments: vec![],
        };

        threads.push(GmailThread {
            id: thread_id,
            sender,
            email: r.from_address,
            to: r.to_addresses,
            subject,
            preview,
            body,
            internal_date: date_millis,
            label_ids,
            unread: !r.is_read,
            starred: r.is_starred,
            conversation: vec![message],
        });
    }

    Ok(threads)
}

pub fn update_email_status(
    _account_id: &str,
    thread_or_msg_id: &str,
    action: &str,
) -> Result<(), String> {
    let conn = open_db()?;
    match action {
        "read" => {
            let _ = conn.execute(
                "UPDATE emails SET is_read = 1 WHERE (id = ?1 OR thread_id = ?1)",
                params![thread_or_msg_id],
            );
        }
        "unread" => {
            let _ = conn.execute(
                "UPDATE emails SET is_read = 0 WHERE (id = ?1 OR thread_id = ?1)",
                params![thread_or_msg_id],
            );
        }
        "star" => {
            let _ = conn.execute(
                "UPDATE emails SET is_starred = 1 WHERE (id = ?1 OR thread_id = ?1)",
                params![thread_or_msg_id],
            );
        }
        "unstar" => {
            let _ = conn.execute(
                "UPDATE emails SET is_starred = 0 WHERE (id = ?1 OR thread_id = ?1)",
                params![thread_or_msg_id],
            );
        }
        "trash" => {
            let _ = conn.execute(
                "UPDATE emails SET folder = 'Trash' WHERE (id = ?1 OR thread_id = ?1)",
                params![thread_or_msg_id],
            );
        }
        "archive" => {
            let _ = conn.execute(
                "UPDATE emails SET folder = 'Archive' WHERE (id = ?1 OR thread_id = ?1)",
                params![thread_or_msg_id],
            );
        }
        "unarchive" | "untrash" => {
            let _ = conn.execute(
                "UPDATE emails SET folder = 'INBOX' WHERE (id = ?1 OR thread_id = ?1)",
                params![thread_or_msg_id],
            );
        }
        _ => {}
    }
    Ok(())
}
