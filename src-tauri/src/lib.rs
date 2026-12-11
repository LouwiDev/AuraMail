#![allow(dead_code, unused_imports, unused_variables)]
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

pub mod ai_config;
pub mod ai_copilot;
pub mod ai_engine;
pub mod ai_search;
pub mod ai_triage;
pub mod calendar;
pub mod cli_handler;
mod custom_accounts;
pub mod date_parser;
pub mod db_core;
pub mod db_queries;
mod gmail;
#[cfg(target_os = "linux")]
mod linux_dnd;
pub mod net_mail;
pub mod oauth;
pub mod onnx_triage;
pub mod pgp;
pub use custom_accounts::*;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(ai_engine::global_supervisor())
        .setup(|app| {
            match ai_triage::purge_invalid_and_legacy_deadlines() {
                Ok(cleaned) if cleaned > 0 => {
                    eprintln!(
                        "[AuraMail] Purged {cleaned} invalid or legacy (2023-*/2024-*) deadline(s)"
                    );
                }
                Err(err) => {
                    eprintln!("[AuraMail] Deadline cleanup warning: {err}");
                }
                _ => {}
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
                #[cfg(target_os = "linux")]
                linux_dnd::install_linux_drag_drop(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_custom_mailbox,
            get_custom_mailboxes,
            remove_custom_mailbox,
            update_account_signature,
            gmail::gmail_create_folder,
            gmail::gmail_rename_folder,
            gmail::gmail_delete_folder,
            gmail::get_known_contacts,
            gmail::gmail_list_threads,
            gmail::gmail_get_message_detail,
            gmail::gmail_folder_counts,
            gmail::gmail_sync_folder,
            gmail::sync_older_messages,
            gmail::get_storage_stats,
            gmail::gmail_list_labels,
            gmail::gmail_list_folders,
            gmail::gmail_create_label,
            gmail::gmail_update_thread,
            gmail::gmail_send_message,
            gmail::gmail_save_draft,
            gmail::gmail_list_drafts,
            gmail::gmail_delete_draft,
            gmail::gmail_download_attachment,
            gmail::gmail_get_contacts,
            gmail::gmail_save_contact,
            gmail::gmail_delete_contact,
            gmail::gmail_export_vcard,
            gmail::gmail_import_vcard,
            gmail::read_attachment_from_path,
            gmail::save_attachment_to_downloads,
            gmail::gmail_export_folder_mbox,
            gmail::gmail_parse_calendar_invite,
            gmail::gmail_create_calendar_rsvp,
            gmail::gmail_inspect_pgp,
            gmail::gmail_start_idle,
            gmail::gmail_start_oauth_flow,
            gmail::cancel_oauth_flow,
            gmail::get_oauth_config_status,
            gmail::save_google_oauth_config,
            gmail::save_microsoft_oauth_config,
            ai_triage::get_ai_settings,
            ai_triage::save_ai_settings,
            ai_config::check_auramate_status,
            ai_config::install_auramate_model,
            ai_config::cancel_auramate_install,
            ai_config::remove_auramate_model,
            ai_engine::get_ai_engine_status,
            ai_engine::install_ai_engine,
            ai_engine::restart_ai_engine,
            ai_engine::stop_ai_engine,
            ai_engine::set_hardware_profile,
            ai_engine::cleanup_legacy_auradecision,
            onnx_triage::install_onnx_triage_model,
            ai_triage::ai_test_connection,
            ai_triage::list_triage_categories,
            ai_triage::save_triage_category,
            ai_triage::delete_triage_category,
            ai_triage::triage_email,
            ai_triage::batch_triage_emails,
            ai_triage::record_triage_feedback,
            ai_triage::export_harness_dataset,
            ai_triage::ai_smart_search,
            ai_triage::ai_parse_search_query,
            ai_triage::ai_summarize_thread,
            ai_triage::ai_draft_reply,
            ai_triage::ai_extract_action_items,
            ai_triage::ai_copilot_chat,
            ai_triage::laya_score_email,
            ai_triage::get_triaged_message_ids,
            ai_triage::smart_delete_email,
            ai_triage::harness_teach_rule,
            ai_triage::laya_batch_triage,
            ai_triage::clear_all_triage_tags,
            ai_triage::get_deep_triage_stats,
            ai_triage::load_deep_unprocessed_emails,
            ai_triage::run_deep_laya_batch,
            ai_triage::deep_clear_all_triage_tags,
            ai_triage::reclassify_email_and_learn,
            ai_triage::clear_email_deadline,
            ai_triage::get_learned_triage_rules,
            ai_triage::upsert_learned_triage_rule,
            ai_triage::toggle_learned_triage_rule,
            ai_triage::delete_learned_triage_rule,
            ai_triage::triage_unprocessed_inbox,
            ai_triage::start_full_mailbox_triage,
            ai_triage::stop_full_mailbox_triage,
            calendar::calendar_fetch_ics_url,
            calendar::calendar_parse_ics_feed,
        ])
        .build(tauri::generate_context!())
        .expect("AuraMail desktop runtime failed")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                ai_engine::shutdown_sync();
            }
        });
}
