#![allow(dead_code, unused_imports, unused_variables)]
use super::helpers::decode_body_to_base64;
use super::types::GmailDraft;
use crate::db_core::{delete_draft_db, list_drafts_db, save_draft_db};

#[tauri::command]
pub async fn gmail_save_draft(
    account_id: String,
    draft_id: Option<String>,
    to: String,
    subject: String,
    body: String,
    reply_to_message_id: Option<String>,
    thread_id: Option<String>,
) -> Result<String, String> {
    save_draft_db(
        &account_id,
        draft_id,
        &to,
        &subject,
        &body,
        reply_to_message_id,
        thread_id,
    )
}

#[tauri::command]
pub async fn gmail_list_drafts(account_id: String) -> Result<Vec<GmailDraft>, String> {
    list_drafts_db(&account_id)
}

#[tauri::command]
pub async fn gmail_delete_draft(_account_id: String, draft_id: String) -> Result<(), String> {
    delete_draft_db(&draft_id)
}

#[tauri::command]
pub async fn gmail_download_attachment(
    _account_id: String,
    _message_id: String,
    attachment_id: String,
) -> Result<String, String> {
    if let Some(inline_data) = attachment_id.strip_prefix("inline:") {
        return decode_body_to_base64(inline_data);
    }
    decode_body_to_base64(&attachment_id)
}
