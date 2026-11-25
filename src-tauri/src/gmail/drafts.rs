#![allow(dead_code, unused_imports, unused_variables)]
use super::helpers::decode_body_to_base64;
use super::types::GmailDraft;
use crate::db_core::{delete_draft_db, list_drafts_db, save_draft_db};

#[tauri::command]
pub async fn gmail_save_draft(
    account_id: String,
    draft_id: Option<String>,
    to: String,
    cc: Option<String>,
    bcc: Option<String>,
    subject: String,
    body: String,
    body_html: Option<String>,
    attachments: Option<String>,
    reply_to_message_id: Option<String>,
    thread_id: Option<String>,
) -> Result<String, String> {
    // 1. Local-first persistence: Write to SQLite drafts table immediately.
    // Guaranteed < 5ms response time, preserving draft state even if offline.
    let saved_id = save_draft_db(
        &account_id,
        draft_id,
        &to,
        cc.as_deref(),
        bcc.as_deref(),
        &subject,
        &body,
        body_html.as_deref(),
        attachments.as_deref(),
        reply_to_message_id,
        thread_id,
    )?;

    // 2. Asynchronous remote IMAP sync:
    // Spawn background task to append draft to remote Drafts folder, discover UID,
    // expunge any previous remote draft, and update SQLite metadata.
    let sync_account_id = account_id.clone();
    let sync_draft_id = saved_id.clone();

    if !sync_account_id.trim().is_empty() && sync_account_id != "DEMO" {
        tokio::spawn(async move {
            if let Err(e) =
                crate::net_mail::sync_draft_to_imap(&sync_account_id, &sync_draft_id).await
            {
                eprintln!(
                    "[IMAP Draft Sync] Avertissement: échec synchronisation brouillon {} ({}) : {}",
                    sync_draft_id, sync_account_id, e
                );
            }
        });
    }

    // 3. Return draft ID to frontend immediately for continuous editing
    Ok(saved_id)
}

#[tauri::command]
pub async fn gmail_list_drafts(account_id: String) -> Result<Vec<GmailDraft>, String> {
    list_drafts_db(&account_id)
}

#[tauri::command]
pub async fn gmail_delete_draft(account_id: String, draft_id: String) -> Result<(), String> {
    // 1. Look up draft in SQLite to retrieve remote sync metadata
    let draft_meta = crate::db_core::get_draft_by_id(&draft_id).ok().flatten();

    // 2. Delete draft locally via delete_draft_db (immediate UI responsiveness)
    crate::db_core::delete_draft_db(&draft_id)?;

    // 3. If remote metadata is present, expunge the draft from IMAP
    if let Some(meta) = &draft_meta {
        let effective_account_id = if !account_id.trim().is_empty() && account_id != "ALL_ACCOUNTS"
        {
            &account_id
        } else {
            meta.account_id.as_deref().unwrap_or(&account_id)
        };

        if let (Some(remote_uid), Some(ref remote_folder)) = (meta.remote_uid, &meta.remote_folder)
        {
            if !effective_account_id.trim().is_empty() && effective_account_id != "DEMO" {
                if let Err(e) = crate::net_mail::expunge_remote_draft(
                    effective_account_id,
                    remote_folder,
                    remote_uid,
                )
                .await
                {
                    eprintln!(
                        "[IMAP Draft Delete] Avertissement: échec suppression IMAP (uid: {}, dossier: {}): {}",
                        remote_uid, remote_folder, e
                    );
                }
            }
        }

        // 4. Purge any ghost entry in `emails` table with matching draft Message-ID or UID
        let _ = crate::db_core::purge_draft_ghost_emails(
            effective_account_id,
            meta.message_id.as_deref(),
            meta.remote_folder.as_deref(),
            meta.remote_uid,
        );
    }

    Ok(())
}
