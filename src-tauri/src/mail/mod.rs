pub mod autoconfig;
pub mod idle;
pub mod imap;
pub mod smtp;

pub use idle::NewMailPayload;

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AccountItem {
    pub id: String,
    pub name: String,
    pub email: String,
    pub provider: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub auth_type: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FolderItem {
    pub id: String,
    pub account_id: String,
    pub name: String,
    pub path: String,
    pub unread_count: u32,
    pub total_count: u32,
    pub role: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct EmailItem {
    pub id: String,
    pub account_id: String,
    pub folder: String,
    pub from_name: Option<String>,
    pub from_address: String,
    pub subject: Option<String>,
    pub date: String,
    pub snippet: Option<String>,
    pub body_plain: Option<String>,
    pub body_html: Option<String>,
    pub is_read: bool,
    pub is_starred: bool,
    pub has_attachments: bool,
    pub workspace_id: Option<String>,
    #[serde(default)]
    pub tags: Vec<crate::db::EmailTagItem>,
    // Triage IA associé (s'il existe)
    pub ai_category: Option<String>,
    pub ai_priority: Option<u8>,
    pub ai_summary: Option<String>,
    pub ai_reasoning: Option<String>,
    pub ai_quick_replies: Option<Vec<String>>,
    pub ai_category_confidence: Option<String>,
    pub ai_priority_confidence: Option<String>,
    pub ai_evidence: Option<Vec<String>>,
    pub ai_workspace_confidence: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct WorkspaceItem {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub unread_count: u32,
}
