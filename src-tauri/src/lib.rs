#![allow(dead_code, unused_imports, unused_variables)]
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

mod custom_accounts;
pub mod db_core;
pub mod db_queries;
mod gmail;
pub mod net_mail;
pub use custom_accounts::*;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            save_custom_mailbox,
            get_custom_mailboxes,
            remove_custom_mailbox,
            gmail::gmail_list_threads,
            gmail::gmail_list_labels,
            gmail::gmail_create_label,
            gmail::gmail_update_thread,
            gmail::gmail_send_message,
            gmail::gmail_save_draft,
            gmail::gmail_list_drafts,
            gmail::gmail_delete_draft,
            gmail::gmail_download_attachment
        ])
        .run(tauri::generate_context!())
        .expect("AuraMail desktop runtime failed");
}
