#![allow(dead_code, unused_imports, unused_variables)]
use super::types::{GmailLabel, GmailThreadPage};
use crate::db_queries::{get_threads_from_db, update_email_status};
use crate::net_mail::{send_smtp_email, sync_imap_folder};

#[tauri::command]
pub async fn gmail_list_threads(
    account_id: String,
    folder: String,
    query: String,
    _page_token: Option<String>,
    _label_id: Option<String>,
) -> Result<GmailThreadPage, String> {
    let threads = get_threads_from_db(&account_id, &folder, &query)?;

    let acc_clone = account_id.clone();
    let folder_clone = folder.clone();
    tokio::spawn(async move {
        let _ = sync_imap_folder(&acc_clone, &folder_clone, 25).await;
    });

    let total = threads.len() as u32;
    Ok(GmailThreadPage {
        threads,
        next_page_token: None,
        result_size_estimate: total,
    })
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
        return Err("Le nom du libellé ne peut pas être vide.".into());
    }
    Ok(GmailLabel {
        id: name.to_string(),
        name: name.to_string(),
        label_type: "user".into(),
    })
}

#[tauri::command]
pub async fn gmail_update_thread(
    account_id: String,
    thread_id: String,
    action: String,
    _label_id: Option<String>,
) -> Result<(), String> {
    update_email_status(&account_id, &thread_id, &action)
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
    )
    .await?;
    if let Some(id) = draft_id {
        let _ = crate::db_core::delete_draft_db(&id);
    }
    Ok(())
}
