#![allow(dead_code, unused_imports, unused_variables)]
use super::client::{gmail_url, request_json};
use super::types::{
    ApiDraft, ApiMessage, ApiPart, ApiThread, GmailAttachment, GmailDraft, GmailMessage,
    GmailThread,
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine as _,
};
use reqwest::{Client, Method};
use std::collections::HashSet;

pub fn query_for_folder(
    folder: &str,
) -> Result<(Option<&'static str>, Option<&'static str>), String> {
    match folder {
        "Tout le courrier" => Ok((None, Some("-in:trash -in:spam"))),
        "INBOX" => Ok((Some("INBOX"), None)),
        "Non lus" => Ok((Some("INBOX"), Some("is:unread"))),
        "Favoris" => Ok((Some("INBOX"), Some("is:starred"))),
        "Archivés" => Ok((None, Some("-in:inbox -in:trash -in:spam"))),
        "Envoyés" => Ok((Some("SENT"), None)),
        "Corbeille" => Ok((Some("TRASH"), None)),
        "Tous" => Ok((None, None)),
        _ => Err("Dossier Gmail inconnu.".into()),
    }
}

pub fn valid_label_id(label_id: Option<&str>) -> Result<String, String> {
    let label_id = label_id.ok_or_else(|| "Libellé Gmail manquant.".to_string())?;
    if label_id.is_empty()
        || label_id.len() > 225
        || label_id.contains(['/', '\\', '?', '#'])
        || label_id.eq_ignore_ascii_case("INBOX")
        || label_id.eq_ignore_ascii_case("TRASH")
        || label_id.eq_ignore_ascii_case("SPAM")
        || label_id.eq_ignore_ascii_case("SENT")
        || label_id.eq_ignore_ascii_case("STARRED")
        || label_id.eq_ignore_ascii_case("UNREAD")
        || label_id.eq_ignore_ascii_case("IMPORTANT")
    {
        return Err("Identifiant de libellé Gmail invalide.".into());
    }
    Ok(label_id.to_owned())
}

pub fn labels_for_action(
    action: &str,
    label_id: Option<&str>,
) -> Result<(Vec<String>, Vec<String>), String> {
    let label = || valid_label_id(label_id);
    Ok(match action {
        "label_add" => (vec![label()?], vec![]),
        "label_remove" => (vec![], vec![label()?]),
        "label_move" => (vec![label()?], vec!["INBOX".to_owned()]),
        "untrash" => (vec![], vec!["TRASH".to_owned()]),
        "archive" => (vec![], vec!["INBOX".to_owned()]),
        "unarchive" => (vec!["INBOX".to_owned()], vec![]),
        "read" => (vec![], vec!["UNREAD".to_owned()]),
        "unread" => (vec!["UNREAD".to_owned()], vec![]),
        "star" => (vec!["STARRED".to_owned()], vec![]),
        "unstar" => (vec![], vec!["STARRED".to_owned()]),
        _ => return Err("Action de message inconnue.".into()),
    })
}

pub fn header(part: &ApiPart, name: &str) -> String {
    part.headers
        .iter()
        .find(|header| header.name.eq_ignore_ascii_case(name))
        .map(|header| header.value.trim().to_owned())
        .unwrap_or_default()
}

pub fn split_sender(value: &str) -> (String, String) {
    let value = value.trim();
    if let Some(open) = value.rfind('<') {
        if let Some(close) = value[open + 1..].find('>') {
            let email = value[open + 1..open + 1 + close].trim().to_owned();
            let name = value[..open].trim().trim_matches('"').to_owned();
            return (if name.is_empty() { email.clone() } else { name }, email);
        }
    }
    (value.to_owned(), value.to_owned())
}

pub fn decode_body_to_base64(data: &str) -> Result<String, String> {
    let bytes = URL_SAFE_NO_PAD
        .decode(data)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(data))
        .map_err(|_| "Pièce jointe inline invalide.".to_string())?;
    Ok(STANDARD.encode(bytes))
}

pub fn decode_body(data: &str) -> String {
    URL_SAFE_NO_PAD
        .decode(data)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(data))
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .unwrap_or_default()
}

pub fn strip_html(html: &str) -> String {
    let mut output = String::with_capacity(html.len());
    let mut in_tag = false;
    for character in html.chars() {
        match character {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => output.push(character),
            _ => {}
        }
    }
    output
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

pub fn collect_content(
    part: &ApiPart,
    message_id: &str,
    plain: &mut Option<String>,
    html: &mut Option<String>,
    attachments: &mut Vec<GmailAttachment>,
) {
    let mime = part.mime_type.as_deref().unwrap_or_default();
    let filename = part.filename.as_deref().unwrap_or_default().trim();
    if !filename.is_empty() {
        if let Some(body) = part.body.as_ref() {
            if let Some(attachment_id) = body.attachment_id.as_ref() {
                attachments.push(GmailAttachment {
                    message_id: message_id.to_owned(),
                    attachment_id: attachment_id.clone(),
                    filename: filename.to_owned(),
                    mime_type: mime.to_owned(),
                    size: body.size.unwrap_or_default(),
                });
            } else if let Some(data) = body.data.as_ref() {
                attachments.push(GmailAttachment {
                    message_id: message_id.to_owned(),
                    attachment_id: format!("inline:{data}"),
                    filename: filename.to_owned(),
                    mime_type: mime.to_owned(),
                    size: body.size.unwrap_or_default(),
                });
            }
        }
    } else if let Some(body) = part.body.as_ref().and_then(|body| body.data.as_deref()) {
        if mime.eq_ignore_ascii_case("text/plain") && plain.is_none() {
            *plain = Some(decode_body(body));
        } else if mime.eq_ignore_ascii_case("text/html") && html.is_none() {
            *html = Some(strip_html(&decode_body(body)));
        }
    }
    for child in &part.parts {
        collect_content(child, message_id, plain, html, attachments);
    }
}

pub fn parse_message(message: ApiMessage) -> GmailMessage {
    let payload = message.payload.unwrap_or_default();
    let (sender, email) = split_sender(&header(&payload, "From"));
    let mut plain = None;
    let mut html = None;
    let mut attachments = Vec::new();
    collect_content(
        &payload,
        &message.id,
        &mut plain,
        &mut html,
        &mut attachments,
    );
    GmailMessage {
        id: message.id,
        thread_id: message.thread_id,
        sender,
        email,
        to: header(&payload, "To"),
        subject: header(&payload, "Subject"),
        preview: message.snippet.unwrap_or_default(),
        body: plain.or(html).unwrap_or_default(),
        internal_date: message.internal_date.unwrap_or_default(),
        unread: message.label_ids.iter().any(|label| label == "UNREAD"),
        starred: message.label_ids.iter().any(|label| label == "STARRED"),
        label_ids: message.label_ids,
        attachments,
    }
}

pub fn parse_thread(thread: ApiThread) -> Option<GmailThread> {
    let mut messages = thread
        .messages
        .into_iter()
        .map(parse_message)
        .collect::<Vec<_>>();
    messages.sort_by(|a, b| {
        a.internal_date
            .parse::<u64>()
            .unwrap_or_default()
            .cmp(&b.internal_date.parse::<u64>().unwrap_or_default())
    });
    let latest = messages.last()?.clone();
    let mut labels = HashSet::new();
    for message in &messages {
        labels.extend(message.label_ids.iter().cloned());
    }
    Some(GmailThread {
        id: thread.id,
        sender: latest.sender.clone(),
        email: latest.email.clone(),
        to: latest.to.clone(),
        subject: latest.subject.clone(),
        preview: latest.preview.clone(),
        body: latest.body.clone(),
        internal_date: latest.internal_date.clone(),
        unread: labels.contains("UNREAD"),
        starred: labels.contains("STARRED"),
        label_ids: labels.into_iter().collect(),
        conversation: messages,
    })
}

pub fn encode_subject(subject: &str) -> String {
    if subject.is_ascii() && !subject.contains(['\r', '\n']) {
        subject.to_owned()
    } else {
        format!("=?UTF-8?B?{}?=", STANDARD.encode(subject.as_bytes()))
    }
}

pub fn build_raw_message(
    to: &str,
    subject: &str,
    body: &str,
    reply_headers: Option<(&str, &str)>,
) -> Result<String, String> {
    if to.len() > 8192 || to.contains(['\r', '\n']) {
        return Err("Adresse du destinataire invalide.".into());
    }
    if subject.len() > 998 || subject.contains(['\r', '\n']) {
        return Err("L’objet ne peut pas contenir de saut de ligne.".into());
    }
    let mut raw = String::new();
    if !to.trim().is_empty() {
        raw.push_str(&format!("To: {}\r\n", to.trim()));
    }
    raw.push_str(&format!(
        "Subject: {}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n",
        encode_subject(subject.trim())
    ));
    if let Some((message_id, references)) = reply_headers {
        if message_id.len() <= 998
            && references.len() <= 8192
            && !message_id.contains(['\r', '\n'])
            && !references.contains(['\r', '\n'])
        {
            raw.push_str(&format!(
                "In-Reply-To: {message_id}\r\nReferences: {}\r\n",
                if references.is_empty() {
                    message_id.to_owned()
                } else {
                    format!("{references} {message_id}")
                }
            ));
        }
    }
    raw.push_str("\r\n");
    let encoded = STANDARD.encode(body.as_bytes());
    for chunk in encoded.as_bytes().chunks(76) {
        raw.push_str(std::str::from_utf8(chunk).unwrap_or_default());
        raw.push_str("\r\n");
    }
    Ok(URL_SAFE_NO_PAD.encode(raw.as_bytes()))
}

pub async fn raw_for_compose(
    client: &Client,
    token: &str,
    to: &str,
    subject: &str,
    body: &str,
    reply_to_message_id: Option<&str>,
) -> Result<(String, Option<String>), String> {
    let reply_headers = if let Some(message_id) = reply_to_message_id {
        let url = gmail_url(&["messages", message_id])?;
        let message = request_json(client, Method::GET, url, token, None).await?;
        let api: ApiMessage = serde_json::from_value(message)
            .map_err(|_| "Impossible de lire le message auquel vous répondez.".to_string())?;
        let payload = api.payload.unwrap_or_default();
        let original_id = header(&payload, "Message-ID");
        if original_id.is_empty() {
            return Err("Google n’a pas fourni l’identifiant RFC du message d’origine; le brouillon est conservé.".into());
        }
        Some((original_id, header(&payload, "References")))
    } else {
        None
    };
    let reply_header_refs = reply_headers
        .as_ref()
        .map(|(message_id, references)| (message_id.as_str(), references.as_str()));
    Ok((
        build_raw_message(to, subject, body, reply_header_refs)?,
        reply_to_message_id.map(str::to_owned),
    ))
}

pub fn draft_from_api(draft: ApiDraft) -> GmailDraft {
    let id = draft.id;
    let message = draft.message.map(parse_message);
    GmailDraft {
        id,
        to: message
            .as_ref()
            .map(|message| message.to.clone())
            .unwrap_or_default(),
        subject: message
            .as_ref()
            .map(|message| message.subject.clone())
            .unwrap_or_default(),
        body: message
            .as_ref()
            .map(|message| message.body.clone())
            .unwrap_or_default(),
        updated_at: draft.updated,
    }
}
