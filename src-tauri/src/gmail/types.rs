#![allow(dead_code, unused_imports, unused_variables)]
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GmailAttachment {
    pub message_id: String,
    pub attachment_id: String,
    pub filename: String,
    pub mime_type: String,
    pub size: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GmailMessage {
    pub id: String,
    pub thread_id: String,
    pub sender: String,
    pub email: String,
    pub to: String,
    pub subject: String,
    pub preview: String,
    pub body: String,
    pub internal_date: String,
    pub label_ids: Vec<String>,
    pub unread: bool,
    pub starred: bool,
    pub attachments: Vec<GmailAttachment>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GmailThread {
    pub id: String,
    pub sender: String,
    pub email: String,
    pub to: String,
    pub subject: String,
    pub preview: String,
    pub body: String,
    pub internal_date: String,
    pub label_ids: Vec<String>,
    pub unread: bool,
    pub starred: bool,
    pub conversation: Vec<GmailMessage>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GmailThreadPage {
    pub threads: Vec<GmailThread>,
    pub next_page_token: Option<String>,
    pub result_size_estimate: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GmailDraft {
    pub id: String,
    pub to: String,
    pub subject: String,
    pub body: String,
    pub updated_at: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GmailLabel {
    pub id: String,
    pub name: String,
    pub label_type: String,
}

#[derive(Deserialize)]
pub(crate) struct ApiLabels {
    #[serde(default)]
    pub labels: Vec<ApiLabel>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiLabel {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub r#type: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiThread {
    pub id: String,
    #[serde(default)]
    pub messages: Vec<ApiMessage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiMessage {
    pub id: String,
    pub thread_id: String,
    pub snippet: Option<String>,
    pub internal_date: Option<String>,
    #[serde(default)]
    pub label_ids: Vec<String>,
    pub payload: Option<ApiPart>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiPart {
    pub mime_type: Option<String>,
    pub filename: Option<String>,
    #[serde(default)]
    pub headers: Vec<ApiHeader>,
    pub body: Option<ApiBody>,
    #[serde(default)]
    pub parts: Vec<ApiPart>,
}

#[derive(Deserialize)]
pub(crate) struct ApiHeader {
    pub name: String,
    pub value: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiBody {
    pub data: Option<String>,
    pub attachment_id: Option<String>,
    pub size: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiDraft {
    pub id: String,
    pub message: Option<ApiMessage>,
    #[serde(default)]
    pub updated: String,
}
