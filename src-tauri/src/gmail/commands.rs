#![allow(dead_code, unused_imports, unused_variables)]
use super::types::{GmailLabel, GmailThreadPage, ImapFolder};
use crate::db_queries::{
    get_imap_email_location, get_threads_from_db, update_email_imap_location, update_email_status,
};
use crate::net_mail::{
    list_imap_folders, move_imap_message, move_imap_message_to_archive, move_imap_message_to_trash,
    restore_imap_message, send_smtp_email, sync_imap_folder, update_imap_flags,
};

#[tauri::command]
pub async fn gmail_list_threads(
    account_id: String,
    folder: String,
    query: String,
    page_token: Option<String>,
    label_id: Option<String>,
    include_bodies: Option<bool>,
) -> Result<GmailThreadPage, String> {
    // `label_id` is a presentation/API label, not an IMAP mailbox name for system folders.
    // Resolve synchronization from the requested folder's semantic name instead.
    let imap_folder = label_id.as_deref().unwrap_or(&folder);
    let folder_query = match folder.as_str() {
        "Tout le courrier" | "Tous" => "Tout le courrier",
        "INBOX"
        | "Boîte de réception"
        | "Non lus"
        | "Favoris"
        | "STARRED"
        | "En attente"
        | "SNOOZED"
        | "Corbeille"
        | "TRASH"
        | "Envoyés"
        | "Messages envoyés"
        | "SENT"
        | "Archivés"
        | "Archives"
        | "ARCHIVE"
        | "Spam"
        | "Brouillons"
        | "DRAFTS" => folder.as_str(),
        _ => imap_folder,
    };
    let (threads, next_page_token) = crate::db_queries::get_threads_page_from_db_with_options(
        &account_id,
        folder_query,
        &query,
        page_token.as_deref(),
        include_bodies.unwrap_or(true),
    )?;
    let page_len = threads.len() as u32;
    let total = crate::db_queries::count_threads_in_db(&account_id, folder_query, &query)
        .unwrap_or(page_len)
        .max(page_len);
    Ok(GmailThreadPage {
        threads,
        next_page_token,
        result_size_estimate: total,
        sync_warning: None,
    })
}

#[tauri::command]
pub async fn gmail_get_message_detail(
    account_id: String,
    email_id: String,
) -> Result<Option<super::types::EmailDetailPayload>, String> {
    crate::db_queries::get_email_detail_from_db(&account_id, &email_id)
}

#[tauri::command]
pub async fn gmail_folder_counts(
    account_id: String,
) -> Result<std::collections::HashMap<String, u32>, String> {
    crate::db_queries::get_folder_counts_from_db(&account_id)
}

#[tauri::command]
pub async fn gmail_sync_folder(account_id: String, folder: String) -> Result<u32, String> {
    if account_id == "ALL_ACCOUNTS" || account_id == "UNIFIED" {
        let accounts = crate::db_core::load_accounts_from_db().unwrap_or_default();
        let mut total = 0;
        for acc in accounts {
            if let Ok(count) = sync_imap_folder(&acc.id, &folder, 100).await {
                total += count;
            }
        }
        Ok(total)
    } else {
        sync_imap_folder(&account_id, &folder, 150).await
    }
}

#[tauri::command]
pub async fn sync_older_messages(
    account_id: String,
    folder: String,
    current_count: Option<u32>,
) -> Result<u32, String> {
    let curr = current_count.unwrap_or(0);
    if account_id == "ALL_ACCOUNTS" || account_id == "UNIFIED" {
        let accounts = crate::db_core::load_accounts_from_db().unwrap_or_default();
        let mut total = 0;
        for acc in accounts {
            if let Ok(count) =
                crate::net_mail::sync_older_imap_messages(&acc.id, &folder, curr, 100).await
            {
                total += count;
            }
        }
        Ok(total)
    } else {
        crate::net_mail::sync_older_imap_messages(&account_id, &folder, curr, 100).await
    }
}

#[tauri::command]
pub async fn get_storage_stats(
    account_id: String,
    include_quota: Option<bool>,
) -> Result<crate::db_queries::StorageStats, String> {
    let mut stats = crate::db_queries::get_local_storage_stats(&account_id)?;
    if include_quota.unwrap_or(false)
        && !account_id.trim().is_empty()
        && account_id != "ALL_ACCOUNTS"
        && account_id != "UNIFIED"
    {
        if let Some((used, limit, source)) =
            crate::net_mail::fetch_account_storage_quota(&account_id).await
        {
            stats.quota_used_bytes = Some(used);
            stats.quota_limit_bytes = Some(limit);
            stats.quota_source = Some(source);
        }
    }
    Ok(stats)
}

#[tauri::command]
pub async fn gmail_list_folders(account_id: String) -> Result<Vec<ImapFolder>, String> {
    let cached = crate::db_queries::get_cached_folders_from_db(&account_id).unwrap_or_default();
    let live = if account_id == "ALL_ACCOUNTS" || account_id == "UNIFIED" {
        Vec::new()
    } else {
        list_imap_folders(&account_id).await.unwrap_or_default()
    };

    let mut seen = std::collections::HashSet::new();
    let mut merged = Vec::new();
    for (name, label_type) in live.into_iter().chain(cached) {
        let key = name.to_lowercase();
        if seen.insert(key.clone()) {
            let final_type = if key.starts_with("[gmail]") || key.starts_with("[google mail]") {
                "system".to_string()
            } else {
                label_type
            };
            merged.push(ImapFolder {
                id: name.clone(),
                name,
                label_type: final_type,
            });
        }
    }
    Ok(merged)
}

#[tauri::command]
pub async fn gmail_list_labels(_account_id: String) -> Result<Vec<GmailLabel>, String> {
    Ok(vec![
        GmailLabel {
            id: "INBOX".into(),
            name: "Boîte de réception".into(),
            label_type: "system".into(),
        },
        GmailLabel {
            id: "SENT".into(),
            name: "Messages envoyés".into(),
            label_type: "system".into(),
        },
        GmailLabel {
            id: "STARRED".into(),
            name: "Favoris".into(),
            label_type: "system".into(),
        },
        GmailLabel {
            id: "TRASH".into(),
            name: "Corbeille".into(),
            label_type: "system".into(),
        },
        GmailLabel {
            id: "UNREAD".into(),
            name: "Non lus".into(),
            label_type: "system".into(),
        },
        GmailLabel {
            id: "ARCHIVE".into(),
            name: "Archivés".into(),
            label_type: "system".into(),
        },
    ])
}

#[tauri::command]
pub async fn gmail_create_label(_account_id: String, name: String) -> Result<GmailLabel, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Label name cannot be empty.".into());
    }
    Ok(GmailLabel {
        id: name.to_string(),
        name: name.to_string(),
        label_type: "user".into(),
    })
}

pub(crate) fn imap_uid(message_id: &str) -> Result<&str, String> {
    let uid = message_id
        .rsplit(":msg-")
        .next()
        .filter(|uid| !uid.is_empty() && uid.bytes().all(|byte| byte.is_ascii_digit()))
        .ok_or_else(|| "IMAP UID not found.".to_string())?;
    Ok(uid)
}

fn mailbox_from_imap_id(account_id: &str, id: &str) -> Option<String> {
    use crate::net_mail::decode_imap_id_component;
    let account_prefix = format!("{account_id}:");
    let mailbox = id.strip_prefix(&account_prefix)?.rsplit_once(":msg-")?.0;
    decode_imap_id_component(mailbox).filter(|mailbox| !mailbox.is_empty())
}

#[tauri::command]
pub async fn gmail_update_thread(
    account_id: String,
    thread_id: String,
    action: String,
    _label_id: Option<String>,
) -> Result<(), String> {
    if action == "empty_trash" {
        return crate::db_queries::empty_trash_in_db(&account_id);
    }
    let (message_id, stored_folder, original_message_id) =
        get_imap_email_location(&account_id, &thread_id)?;
    let source_folder = if stored_folder.eq_ignore_ascii_case("Archive") {
        mailbox_from_imap_id(&account_id, &message_id).unwrap_or_else(|| "INBOX".to_owned())
    } else {
        stored_folder
    };
    match action.as_str() {
        "spam" | "unspam" => {
            let uid = imap_uid(&message_id)?;
            if action == "spam" {
                let destination = crate::net_mail::special_mailbox(
                    &account_id,
                    "junk",
                    &["spam", "junk", "courrier indésirable", "indésirables"],
                    "Spam",
                )
                .await
                .unwrap_or_else(|_| "Spam".to_string());
                let destination_uid = move_imap_message(
                    &account_id,
                    uid,
                    &original_message_id,
                    &source_folder,
                    &destination,
                )
                .await?;
                let new_id = format!(
                    "{}:{}:msg-{}",
                    account_id,
                    crate::net_mail::encode_imap_id_component(&destination),
                    destination_uid
                );
                update_email_imap_location(
                    &account_id,
                    &thread_id,
                    &new_id,
                    &original_message_id,
                    &destination,
                )
            } else {
                let (destination, destination_uid) =
                    restore_imap_message(&account_id, uid, &original_message_id, &source_folder)
                        .await?;
                let new_id = format!(
                    "{}:{}:msg-{}",
                    account_id,
                    crate::net_mail::encode_imap_id_component(&destination),
                    destination_uid
                );
                update_email_imap_location(
                    &account_id,
                    &thread_id,
                    &new_id,
                    &original_message_id,
                    "INBOX",
                )
            }
        }
        "trash" | "restore" | "untrash" => {
            if action == "trash"
                && (source_folder.to_lowercase().contains("trash")
                    || source_folder.to_lowercase().contains("corbeille")
                    || source_folder.to_lowercase().contains("deleted items")
                    || source_folder.to_lowercase().contains("deleted messages"))
            {
                return Ok(());
            }
            if action == "restore" || action == "untrash" {
                if let Ok(uid) = imap_uid(&message_id) {
                    if let Ok((destination, destination_uid)) =
                        restore_imap_message(&account_id, uid, &original_message_id, &source_folder)
                            .await
                    {
                        let new_id = format!(
                            "{}:{}:msg-{}",
                            account_id,
                            crate::net_mail::encode_imap_id_component(&destination),
                            destination_uid
                        );
                        return update_email_imap_location(
                            &account_id,
                            &thread_id,
                            &new_id,
                            &original_message_id,
                            &destination,
                        );
                    }
                }
                crate::db_queries::update_email_folder(&account_id, &thread_id, "INBOX")
            } else {
                if let Ok(uid) = imap_uid(&message_id) {
                    if let Ok((destination, destination_uid)) = move_imap_message_to_trash(
                        &account_id,
                        uid,
                        &original_message_id,
                        &source_folder,
                    )
                    .await
                    {
                        let new_id = format!(
                            "{}:{}:msg-{}",
                            account_id,
                            crate::net_mail::encode_imap_id_component(&destination),
                            destination_uid
                        );
                        return update_email_imap_location(
                            &account_id,
                            &thread_id,
                            &new_id,
                            &original_message_id,
                            &destination,
                        );
                    }
                }
                crate::db_queries::update_email_folder(&account_id, &thread_id, "Trash")
            }
        }
        "archive" | "unarchive" => {
            if action == "archive"
                && (source_folder.to_lowercase().contains("trash")
                    || source_folder.to_lowercase().contains("corbeille")
                    || source_folder.to_lowercase().contains("deleted items")
                    || source_folder.to_lowercase().contains("deleted messages"))
            {
                return Err(
                    "A message in Trash must be restored before archiving."
                        .into(),
                );
            }
            if action == "archive" {
                if let Ok(uid) = imap_uid(&message_id) {
                    if let Ok((destination, destination_uid)) = move_imap_message_to_archive(
                        &account_id,
                        uid,
                        &original_message_id,
                        &source_folder,
                    )
                    .await
                    {
                        let new_id = format!(
                            "{}:{}:msg-{}",
                            account_id,
                            crate::net_mail::encode_imap_id_component(&destination),
                            destination_uid
                        );
                        return update_email_imap_location(
                            &account_id,
                            &thread_id,
                            &new_id,
                            &original_message_id,
                            "Archive",
                        );
                    }
                }
                crate::db_queries::update_email_folder(&account_id, &thread_id, "Archive")
            } else {
                if source_folder.eq_ignore_ascii_case("INBOX") {
                    return Ok(());
                }
                if let Ok(uid) = imap_uid(&message_id) {
                    if let Ok((destination, destination_uid)) =
                        restore_imap_message(&account_id, uid, &original_message_id, &source_folder)
                            .await
                    {
                        let new_id = format!(
                            "{}:{}:msg-{}",
                            account_id,
                            crate::net_mail::encode_imap_id_component(&destination),
                            destination_uid
                        );
                        return update_email_imap_location(
                            &account_id,
                            &thread_id,
                            &new_id,
                            &original_message_id,
                            &destination,
                        );
                    }
                }
                crate::db_queries::update_email_folder(&account_id, &thread_id, "INBOX")
            }
        }
        "snooze" => crate::db_queries::update_email_folder(&account_id, &thread_id, "En attente"),
        "read" | "unread" | "star" | "unstar" => {
            if let Ok(uid) = imap_uid(&message_id) {
                let _ = update_imap_flags(&account_id, uid, &source_folder, &action).await;
            }
            update_email_status(&account_id, &thread_id, &action)
        }
        "move" => {
            let uid = imap_uid(&message_id)?;
            let raw_dest =
                _label_id.ok_or_else(|| "Missing destination folder.".to_string())?;
            let destination = if raw_dest.eq_ignore_ascii_case("boîte de réception") {
                "INBOX".to_string()
            } else {
                raw_dest
            };
            if source_folder == destination {
                return Ok(());
            }
            let destination_uid = move_imap_message(
                &account_id,
                uid,
                &original_message_id,
                &source_folder,
                &destination,
            )
            .await?;
            let new_id = format!(
                "{}:{}:msg-{}",
                account_id,
                crate::net_mail::encode_imap_id_component(&destination),
                destination_uid
            );
            update_email_imap_location(
                &account_id,
                &thread_id,
                &new_id,
                &original_message_id,
                &destination,
            )
        }
        "permanent_delete" | "delete_forever" => {
            if let Ok(uid) = imap_uid(&message_id) {
                let _ = crate::net_mail::delete_imap_message_permanently(
                    &account_id,
                    uid,
                    &source_folder,
                )
                .await;
            }

            crate::db_queries::delete_email_from_db(&account_id, &thread_id)
        }

        "empty_trash" => crate::db_queries::empty_trash_in_db(&account_id),

        _ => update_email_status(&account_id, &thread_id, &action),
    }
}

#[tauri::command]
pub async fn gmail_send_message(
    account_id: String,
    to: String,
    subject: String,
    body: String,
    reply_to_message_id: Option<String>,
    _thread_id: Option<String>,
    draft_id: Option<String>,
    cc: Option<String>,
    bcc: Option<String>,
    attachments: Option<Vec<crate::net_mail::OutgoingAttachment>>,
    body_html: Option<String>,
) -> Result<(), String> {
    if to.trim().is_empty() {
        return Err("Indiquez un destinataire avant l’envoi.".into());
    }
    send_smtp_email(
        &account_id,
        &to,
        &subject,
        &body,
        reply_to_message_id.as_deref(),
        cc.as_deref(),
        bcc.as_deref(),
        attachments.as_deref(),
        body_html.as_deref(),
    )
    .await?;
    // 2. Atomic Draft Cleanup (only executed after confirmed SMTP success)
    if let Some(ref did) = draft_id {
        // A. Retrieve draft metadata from SQLite prior to local deletion
        let draft_meta = crate::db_core::get_draft_by_id(did).ok().flatten();

        // B. Delete from local SQLite drafts table
        let _ = crate::db_core::delete_draft_db(did);

        // C. Expunge remote draft from IMAP if synchronized
        if let Some(meta) = &draft_meta {
            let effective_account_id =
                if !account_id.trim().is_empty() && account_id != "ALL_ACCOUNTS" {
                    &account_id
                } else {
                    meta.account_id.as_deref().unwrap_or(&account_id)
                };

            if let (Some(remote_uid), Some(ref remote_folder)) =
                (meta.remote_uid, &meta.remote_folder)
            {
                if !effective_account_id.trim().is_empty() && effective_account_id != "DEMO" {
                    // Protected IMAP expunge: network failures are logged as warnings and NEVER
                    // fail the overall command, preserving confirmed SMTP transmission.
                    if let Err(e) = crate::net_mail::expunge_remote_draft(
                        effective_account_id,
                        remote_folder,
                        remote_uid,
                    )
                    .await
                    {
                        eprintln!(
                            "[IMAP Draft Cleanup] Warning: failed to expunge IMAP draft (uid: {}, folder: {}): {}",
                            remote_uid, remote_folder, e
                        );
                    }
                }
            }

            // D. Purge any ghost entry in `emails` table with matching draft Message-ID or UID
            let _ = crate::db_core::purge_draft_ghost_emails(
                effective_account_id,
                meta.message_id.as_deref(),
                meta.remote_folder.as_deref(),
                meta.remote_uid,
            );
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn gmail_create_folder(account_id: String, name: String) -> Result<(), String> {
    crate::net_mail::create_imap_folder(&account_id, &name).await
}

#[tauri::command]
pub async fn gmail_rename_folder(
    account_id: String,
    old_name: String,
    new_name: String,
) -> Result<(), String> {
    crate::net_mail::rename_imap_folder(&account_id, &old_name, &new_name).await
}

#[tauri::command]
pub async fn gmail_delete_folder(account_id: String, name: String) -> Result<(), String> {
    crate::net_mail::delete_imap_folder(&account_id, &name).await
}

#[tauri::command]
pub async fn get_known_contacts(
    account_id: Option<String>,
) -> Result<Vec<crate::db_queries::ContactSuggestion>, String> {
    crate::db_queries::get_known_contacts_from_db(account_id.as_deref())
}

#[tauri::command]
pub async fn gmail_get_contacts(
    account_id: Option<String>,
) -> Result<Vec<crate::db_queries::Contact>, String> {
    crate::db_queries::get_contacts_from_db(account_id.as_deref())
}

#[tauri::command]
pub async fn gmail_save_contact(
    contact: crate::db_queries::Contact,
) -> Result<crate::db_queries::Contact, String> {
    crate::db_queries::save_contact_to_db(contact)
}

#[tauri::command]
pub async fn gmail_delete_contact(id: String) -> Result<(), String> {
    crate::db_queries::delete_contact_from_db(&id)
}

#[tauri::command]
pub async fn gmail_download_attachment(
    account_id: String,
    message_id: String,
    attachment_id: String,
) -> Result<String, String> {
    if let Some(inline_data) = attachment_id.strip_prefix("inline:") {
        return super::helpers::decode_body_to_base64(inline_data);
    }

    let (real_account_id, folder, uid, part_id, encoding) =
        crate::db_queries::get_attachment_location_for_download(
            &account_id,
            &message_id,
            &attachment_id,
        )?;

    let source_folder = if folder.eq_ignore_ascii_case("Archive") {
        mailbox_from_imap_id(&real_account_id, &message_id).unwrap_or_else(|| "INBOX".to_owned())
    } else {
        folder
    };

    crate::net_mail::fetch_attachment_bytes(
        &real_account_id,
        &source_folder,
        uid,
        &part_id,
        &encoding,
    )
    .await
}

fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn normalize_attachment_path(raw: &str) -> std::path::PathBuf {
    let trimmed = raw.trim();
    if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("file://") {
        if let Ok(parsed) = url::Url::parse(trimmed) {
            if let Ok(file_path) = parsed.to_file_path() {
                return file_path;
            }
        }
        let after_scheme = &trimmed[7..];
        let without_host = after_scheme
            .strip_prefix("localhost/")
            .map(|rest| format!("/{rest}"))
            .unwrap_or_else(|| after_scheme.to_string());
        let decoded = percent_decode_utf8(&without_host);
        #[cfg(windows)]
        {
            let b = decoded.as_bytes();
            if b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' {
                return std::path::PathBuf::from(&decoded[1..]);
            }
        }
        return std::path::PathBuf::from(decoded);
    }
    std::path::PathBuf::from(trimmed)
}

#[tauri::command]
pub async fn read_attachment_from_path(
    path: String,
) -> Result<crate::net_mail::OutgoingAttachment, String> {
    use base64::Engine as _;
    const MAX_ATTACHMENT_BYTES: u64 = 25 * 1024 * 1024;
    let p = normalize_attachment_path(&path);
    let metadata = std::fs::metadata(&p).map_err(|_| format!("Fichier introuvable : {}", path))?;
    if !metadata.is_file() {
        return Err(format!("Le chemin indiqué n’est pas un fichier : {}", path));
    }
    if metadata.len() > MAX_ATTACHMENT_BYTES {
        return Err(format!(
            "Attachment exceeds the 25 MB limit: {}",
            path
        ));
    }

    let filename = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "document".to_string());

    let bytes = std::fs::read(&p).map_err(|e| format!("Unable to read file: {}", e))?;
    let data_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);

    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime_type = match ext.as_str() {
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "txt" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "xml" => "application/xml",
        "html" | "htm" => "text/html",
        "json" => "application/json",
        "eml" => "message/rfc822",
        "zip" => "application/zip",
        "tar" | "gz" => "application/gzip",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "odt" => "application/vnd.oasis.opendocument.text",
        "ods" => "application/vnd.oasis.opendocument.spreadsheet",
        "odp" => "application/vnd.oasis.opendocument.presentation",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        _ => "application/octet-stream",
    }
    .to_string();

    Ok(crate::net_mail::OutgoingAttachment {
        filename,
        mime_type,
        data_base64,
    })
}

#[tauri::command]
pub async fn save_attachment_to_downloads(
    filename: String,
    data_base64: String,
) -> Result<String, String> {
    use base64::Engine as _;

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.trim())
        .map_err(|e| format!("Invalid base64 content: {e}"))?;

    let raw_name = std::path::Path::new(&filename)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let sanitized: String = raw_name
        .chars()
        .filter(|c| !c.is_control() && *c != '/' && *c != '\\')
        .collect();
    let safe_name = sanitized
        .trim()
        .trim_start_matches('.')
        .replace("..", "");
    let final_name = if safe_name.is_empty() {
        "piece-jointe".to_string()
    } else {
        safe_name
    };

    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let fr_downloads = home.join("Téléchargements");
    let en_downloads = home.join("Downloads");
    let target_dir = if fr_downloads.is_dir() {
        fr_downloads
    } else if en_downloads.is_dir() || std::fs::create_dir_all(&en_downloads).is_ok() {
        en_downloads
    } else {
        home
    };

    let candidate_path = target_dir.join(&final_name);
    let dest_path = if !candidate_path.exists() {
        candidate_path
    } else {
        let path_obj = std::path::Path::new(&final_name);
        let stem = path_obj
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("piece-jointe");
        let ext = path_obj
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        let mut chosen = candidate_path;
        for idx in 1..=999 {
            let numbered = if ext.is_empty() {
                format!("{stem} ({idx})")
            } else {
                format!("{stem} ({idx}).{ext}")
            };
            let next_path = target_dir.join(numbered);
            if !next_path.exists() {
                chosen = next_path;
                break;
            }
        }
        chosen
    };

    std::fs::write(&dest_path, &bytes)
        .map_err(|e| format!("Unable to save attachment: {e}"))?;

    Ok(dest_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn gmail_export_vcard(account_id: Option<String>) -> Result<String, String> {
    let contacts = crate::db_queries::get_contacts_from_db(account_id.as_deref())?;
    let mut vcard = String::new();
    for contact in contacts {
        vcard.push_str(&format!(
            "BEGIN:VCARD\nVERSION:3.0\nFN:{}\nN:{};;;;\n",
            contact.name, contact.name
        ));
        if !contact.email.is_empty() {
            vcard.push_str(&format!("EMAIL;TYPE=INTERNET:{}\n", contact.email));
        }
        if let Some(phone) = contact.phone {
            if !phone.is_empty() {
                vcard.push_str(&format!("TEL;TYPE=CELL:{}\n", phone));
            }
        }
        if let Some(company) = contact.company {
            if !company.is_empty() {
                vcard.push_str(&format!("ORG:{}\n", company));
            }
        }
        if let Some(notes) = contact.notes {
            if !notes.is_empty() {
                vcard.push_str(&format!("NOTE:{}\n", notes));
            }
        }
        vcard.push_str("END:VCARD\n");
    }
    Ok(vcard)
}

#[tauri::command]
pub async fn gmail_import_vcard(
    account_id: Option<String>,
    content: String,
) -> Result<usize, String> {
    let mut count = 0;
    let acc_id = account_id.unwrap_or_default();

    if content.contains("BEGIN:VCARD") {
        for block in content.split("BEGIN:VCARD").skip(1) {
            let block = block.trim();
            if block.is_empty() {
                continue;
            }
            let mut name = String::new();
            let mut email = String::new();
            let mut phone = None;
            let mut company = None;
            let mut notes = None;

            for line in block.lines() {
                let line = line.trim();
                if let Some(stripped) = line.strip_prefix("FN:") {
                    name = stripped.to_string();
                } else if line.starts_with("EMAIL") {
                    if let Some(val) = line.split(':').nth(1) {
                        email = val.trim().to_string();
                    }
                } else if line.starts_with("TEL") {
                    if let Some(val) = line.split(':').nth(1) {
                        phone = Some(val.trim().to_string());
                    }
                } else if let Some(stripped) = line.strip_prefix("ORG:") {
                    company = Some(stripped.to_string());
                } else if let Some(stripped) = line.strip_prefix("NOTE:") {
                    notes = Some(stripped.to_string());
                }
            }
            if !name.is_empty() && !email.is_empty() {
                let contact = crate::db_queries::Contact {
                    id: String::new(),
                    account_id: if acc_id.is_empty() {
                        None
                    } else {
                        Some(acc_id.clone())
                    },
                    name,
                    email,
                    phone,
                    company,
                    notes,
                    created_at: String::new(),
                    updated_at: String::new(),
                };
                let _ = crate::db_queries::save_contact_to_db(contact);
                count += 1;
            }
        }
    } else {
        // Simple CSV parser (Nom, Email, Tel, Societe)
        for line in content.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') || line.to_lowercase().starts_with("nom,") {
                continue;
            }
            let parts: Vec<&str> = line
                .split([',', ';'])
                .map(|s| s.trim().trim_matches('"'))
                .collect();
            if parts.len() >= 2 {
                let name = parts[0].to_string();
                let email = parts[1].to_string();
                if !name.is_empty() && email.contains('@') {
                    let phone = if parts.len() > 2 && !parts[2].is_empty() {
                        Some(parts[2].to_string())
                    } else {
                        None
                    };
                    let company = if parts.len() > 3 && !parts[3].is_empty() {
                        Some(parts[3].to_string())
                    } else {
                        None
                    };
                    let contact = crate::db_queries::Contact {
                        id: String::new(),
                        account_id: if acc_id.is_empty() {
                            None
                        } else {
                            Some(acc_id.clone())
                        },
                        name,
                        email,
                        phone,
                        company,
                        notes: None,
                        created_at: String::new(),
                        updated_at: String::new(),
                    };
                    let _ = crate::db_queries::save_contact_to_db(contact);
                    count += 1;
                }
            }
        }
    }
    Ok(count)
}

#[tauri::command]
pub async fn gmail_export_folder_mbox(
    account_id: String,
    folder: String,
) -> Result<String, String> {
    let conn = crate::db_core::open_db()?;
    let mut sql = String::from("SELECT from_name, from_address, to_addresses, cc_addresses, subject, date, body_plain, body_html, message_id FROM emails WHERE 1=1 ");
    let mut params = Vec::new();
    if !account_id.is_empty() && account_id != "ALL_ACCOUNTS" && account_id != "UNIFIED" {
        sql.push_str(
            "AND (account_id = ?1 OR account_id IN (SELECT id FROM accounts WHERE email = ?1)) ",
        );
        params.push(account_id.as_str());
    }
    if !folder.is_empty() && folder != "Tout le courrier" {
        sql.push_str("AND lower(folder) = lower(?2) ");
        params.push(folder.as_str());
    }
    sql.push_str("ORDER BY date DESC LIMIT 2000");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(params), |row| {
            Ok((
                row.get::<_, Option<String>>(0)?.unwrap_or_default(),
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                row.get::<_, Option<String>>(4)?.unwrap_or_default(),
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?.unwrap_or_default(),
                row.get::<_, Option<String>>(7)?.unwrap_or_default(),
                row.get::<_, String>(8)?,
            ))
        })
        .map_err(|e| e.to_string())?;

    // Header values come from untrusted messages: never let a CR/LF escape into the mbox.
    fn header_value(value: &str) -> String {
        value.replace(['\r', '\n'], " ").trim().to_string()
    }

    let mut mbox = String::new();
    for row in rows.flatten() {
        let (from_name, from_addr, to_addr, cc_addr, subject, date, body_plain, body_html, msg_id) =
            row;
        let from_name = header_value(&from_name);
        let from_addr = header_value(&from_addr);
        let to_addr = header_value(&to_addr);
        let cc_addr = header_value(&cc_addr);
        let subject = header_value(&subject);
        let date = header_value(&date);
        let date_header = if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&date) {
            dt.to_rfc2822()
        } else {
            date.clone()
        };
        mbox.push_str(&format!(
            "From {} {}\n",
            if from_addr.is_empty() {
                "MAILER-DAEMON"
            } else {
                &from_addr
            },
            date
        ));
        mbox.push_str(&format!(
            "Message-ID: <{}>\n",
            msg_id.replace(['<', '>'], "")
        ));
        mbox.push_str(&format!("Date: {}\n", date_header));
        if !from_name.is_empty() {
            mbox.push_str(&format!(
                "From: \"{}\" <{}>\n",
                from_name.replace('"', ""),
                from_addr
            ));
        } else {
            mbox.push_str(&format!("From: <{}>\n", from_addr));
        }
        mbox.push_str(&format!("To: {}\n", to_addr));
        if !cc_addr.is_empty() {
            mbox.push_str(&format!("Cc: {}\n", cc_addr));
        }
        mbox.push_str(&format!("Subject: {}\n", subject));
        mbox.push_str("MIME-Version: 1.0\n");
        if !body_html.is_empty() {
            mbox.push_str("Content-Type: text/html; charset=UTF-8\n\n");
            mbox.push_str(&body_html);
        } else {
            mbox.push_str("Content-Type: text/plain; charset=UTF-8\n\n");
            mbox.push_str(&body_plain);
        }
        mbox.push_str("\n\n");
    }
    Ok(mbox)
}

#[tauri::command]
pub async fn gmail_parse_calendar_invite(
    content: String,
) -> Result<Option<crate::calendar::CalendarInvite>, String> {
    Ok(crate::calendar::parse_ics_content(&content))
}

#[tauri::command]
pub async fn gmail_create_calendar_rsvp(
    invite: crate::calendar::CalendarInvite,
    attendee_email: String,
    attendee_name: Option<String>,
    partstat: String,
) -> Result<String, String> {
    Ok(crate::calendar::generate_ics_rsvp(
        &invite,
        &attendee_email,
        attendee_name.as_deref(),
        &partstat,
    ))
}

#[tauri::command]
pub async fn gmail_inspect_pgp(body: String) -> Result<crate::pgp::PgpInspectionResult, String> {
    Ok(crate::pgp::inspect_pgp_content(&body))
}

#[tauri::command]
pub async fn gmail_start_idle(app: tauri::AppHandle, account_id: String) -> Result<(), String> {
    use tauri::Emitter;
    tokio::spawn(async move {
        let acc = account_id.clone();
        let acc_for_event = acc.clone();
        let app_clone = app.clone();
        let _ = crate::net_mail::start_imap_idle_listener(&acc, "INBOX", move || {
            let _ = app_clone.emit(
                "imap-new-mail",
                serde_json::json!({
                    "accountId": acc_for_event,
                    "folder": "INBOX"
                }),
            );
        })
        .await;
    });
    Ok(())
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthAccountResult {
    pub email: String,
    pub name: Option<String>,
    pub provider: String,
    pub access_token: String,
    pub refresh_token: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthConfigStatus {
    pub google_configured: bool,
    pub google_client_id: Option<String>,
    pub google_source_path: Option<String>,
    pub google_custom_configured: bool,
    pub google_has_secret: bool,
    pub google_source: crate::oauth::OAuthClientSource,
    pub microsoft_client_id: String,
    pub microsoft_custom_configured: bool,
}

#[tauri::command]
pub async fn get_oauth_config_status() -> Result<OAuthConfigStatus, String> {
    let google_resolved = crate::oauth::resolve_google_client(None, None);
    let google_file = crate::oauth::find_google_client_secret();
    let (ms_id, ms_custom) = crate::oauth::find_microsoft_client_id();
    Ok(OAuthConfigStatus {
        google_configured: true,
        google_client_id: Some(google_resolved.client_id),
        google_source_path: google_file
            .as_ref()
            .map(|(path, _, _)| path.to_string_lossy().to_string()),
        google_custom_configured: google_resolved.source != crate::oauth::OAuthClientSource::Embedded,
        google_has_secret: google_resolved.client_secret.is_some(),
        google_source: google_resolved.source,
        microsoft_client_id: ms_id,
        microsoft_custom_configured: ms_custom,
    })
}

#[tauri::command]
pub async fn save_google_oauth_config(
    client_id: Option<String>,
    client_secret: Option<String>,
    raw_json: Option<String>,
) -> Result<OAuthConfigStatus, String> {
    if let Some(raw) = raw_json.filter(|s| !s.trim().is_empty()) {
        crate::oauth::save_google_client_secret_raw_json(&raw)?;
    } else {
        let cid = client_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Client ID Google requis.".to_string())?;
        let csec = client_secret
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Client Secret Google requis.".to_string())?;
        crate::oauth::save_google_client_secret_file(&cid, &csec)?;
    }
    get_oauth_config_status().await
}

#[tauri::command]
pub async fn save_microsoft_oauth_config(client_id: String) -> Result<OAuthConfigStatus, String> {
    crate::oauth::save_microsoft_client_id_file(&client_id)?;
    get_oauth_config_status().await
}

#[tauri::command]
pub async fn cancel_oauth_flow() -> Result<bool, String> {
    Ok(crate::oauth::cancel_active_oauth_flow())
}

#[tauri::command]
pub async fn gmail_start_oauth_flow(
    app: tauri::AppHandle,
    provider_name: String,
    client_id: Option<String>,
    client_secret: Option<String>,
) -> Result<OAuthAccountResult, crate::oauth::OAuthErrorPayload> {
    use crate::oauth::{
        build_authorization_url, exchange_oauth_code, extract_profile_from_id_token,
        fetch_user_profile, generate_pkce_pair, generate_state, OAuthErrorPayload,
        OAuthFlowError, OAuthLoopbackServer, OAuthProvider, OAUTH_LOGIN_TIMEOUT_SECS,
    };
    use tauri_plugin_opener::OpenerExt;

    let provider = match provider_name.to_lowercase().as_str() {
        "google" | "gmail" => OAuthProvider::Google,
        "microsoft" | "outlook" | "office365" => OAuthProvider::Microsoft,
        _ => {
            return Err(OAuthErrorPayload {
                kind: "unsupported_provider".to_string(),
                message: "Unsupported OAuth provider (choose Google or Microsoft)."
                    .to_string(),
                hint: None,
            })
        }
    };

    // Résolution centralisée : override explicite > variables d'environnement >
    // configuration utilisateur > client par défaut embarqué d'AuraMail.
    let explicit_id = client_id.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let explicit_secret = client_secret
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    let resolved = match provider {
        OAuthProvider::Google => {
            crate::oauth::resolve_google_client(explicit_id.as_deref(), explicit_secret.as_deref())
        }
        OAuthProvider::Microsoft => crate::oauth::resolve_microsoft_client(explicit_id.as_deref()),
    };
    let (cid, csecret) = (resolved.client_id, resolved.client_secret);

    let (flow_id, cancel_rx) = crate::oauth::begin_oauth_flow();
    let result = async {
        // 1. Démarrer le serveur loopback sur un port dynamique
        let server = OAuthLoopbackServer::bind()
            .await
            .map_err(OAuthFlowError::Loopback)?;
        let redirect_uri = format!("http://127.0.0.1:{}", server.port);

        // 2. Construire l'URL d'autorisation OAuth2 avec protection CSRF et PKCE
        let state = generate_state();
        let (code_verifier, code_challenge) = generate_pkce_pair();
        let auth_url =
            build_authorization_url(provider, &cid, &redirect_uri, &state, &code_challenge)
                .map_err(|e| OAuthFlowError::Provider {
                    code: "invalid_request".to_string(),
                    description: Some(e),
                })?;

        println!("[OAuth] Opening browser at URL: {}", auth_url);

        // 3. Ouvrir immédiatement le navigateur par défaut
        if let Err(e) = app.opener().open_url(&auth_url, None::<&str>) {
            eprintln!(
                "[OAuth] Opener plugin error: {}. Attempting direct system open...",
                e
            );
            #[cfg(target_os = "linux")]
            let _ = std::process::Command::new("xdg-open")
                .arg(&auth_url)
                .spawn();
            #[cfg(target_os = "windows")]
            let _ = std::process::Command::new("cmd")
                .args(["/C", "start", "", &auth_url])
                .spawn();
            #[cfg(target_os = "macos")]
            let _ = std::process::Command::new("open").arg(&auth_url).spawn();
        }

        // 4. Attendre le retour de l'utilisateur avec le code d'autorisation (5 minutes max, annulable)
        let code = server
            .wait_for_code_cancellable(OAUTH_LOGIN_TIMEOUT_SECS, &state, cancel_rx)
            .await?;
        println!("[OAuth] Code received, exchanging token...");

        // 5. Échanger le code contre les jetons
        let tokens = exchange_oauth_code(
            provider,
            &code,
            &cid,
            csecret.as_deref(),
            &redirect_uri,
            &code_verifier,
        )
        .await
        .map_err(|err| {
            if provider == OAuthProvider::Google && csecret.is_none() {
                let mentions_secret = match &err {
                    OAuthFlowError::InvalidClient(d) => {
                        d.to_ascii_lowercase().contains("client_secret")
                    }
                    OAuthFlowError::Provider { description, .. } => description
                        .as_deref()
                        .is_some_and(|d| d.to_ascii_lowercase().contains("client_secret")),
                    OAuthFlowError::Token { detail, .. } => {
                        detail.to_ascii_lowercase().contains("client_secret")
                    }
                    _ => false,
                };
                if mentions_secret {
                    return OAuthFlowError::MissingClientSecret;
                }
            }
            err
        })?;
        println!("[OAuth] Token exchanged successfully, resolving profile...");

        // 6. Récupérer l'adresse email et le nom du profil (id_token OpenID en priorité, sinon UserInfo/Graph)
        let profile = if let Some(id_profile) = tokens
            .id_token
            .as_deref()
            .and_then(extract_profile_from_id_token)
        {
            id_profile
        } else {
            fetch_user_profile(provider, &tokens.access_token)
                .await
                .map_err(OAuthFlowError::Profile)?
        };

        if let Some(ref refresh_token) = tokens.refresh_token {
            let _ = crate::db_core::save_oauth_refresh_token("", &profile.email, refresh_token);
        }

        Ok::<OAuthAccountResult, OAuthFlowError>(OAuthAccountResult {
            email: profile.email,
            name: profile.name,
            provider: provider_name,
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token,
        })
    }
    .await;

    crate::oauth::finish_oauth_flow(flow_id);
    result.map_err(|e| e.to_payload(provider))
}
