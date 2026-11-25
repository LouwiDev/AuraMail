#![allow(dead_code, unused_imports, unused_variables)]
use base64::{engine::general_purpose::STANDARD, Engine as _};
use futures_util::{StreamExt, TryStreamExt};
use lettre::message::header::ContentType;
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use mail_parser::{MimeHeaders, PartType};
use rusqlite::params;
use rusqlite::OptionalExtension;
use std::collections::HashSet;
use std::time::Duration;
use tokio::net::{lookup_host, TcpStream};
use tokio_native_tls::native_tls::TlsConnector;

// Connect to a host via TCP, preferring IPv4 addresses.
async fn connect_tcp_ipv4_first(host: &str, port: u16) -> Result<TcpStream, String> {
    let lookup_res = tokio::time::timeout(Duration::from_secs(5), lookup_host((host, port))).await;
    let addrs = match lookup_res {
        Ok(Ok(iter)) => iter.collect::<Vec<_>>(),
        Ok(Err(e)) => {
            return Err(format!(
                "Erreur résolution DNS pour {}:{} ({})",
                host, port, e
            ))
        }
        Err(_) => {
            return Err(format!(
                "Délai dépassé résolution DNS pour {}:{}",
                host, port
            ))
        }
    };
    if addrs.is_empty() {
        return Err(format!("Aucune adresse IP pour {}:{}", host, port));
    }
    let mut sorted_addrs = addrs;
    sorted_addrs.sort_by_key(|a| if a.is_ipv4() { 0 } else { 1 });
    let mut last_err = None;
    for addr in sorted_addrs {
        match tokio::time::timeout(Duration::from_secs(3), TcpStream::connect(addr)).await {
            Ok(Ok(stream)) => return Ok(stream),
            Ok(Err(e)) => last_err = Some(format!("Erreur connexion vers {} ({})", addr, e)),
            Err(_) => last_err = Some(format!("Délai dépassé (3s) vers {}", addr)),
        }
    }
    Err(last_err.unwrap_or_else(|| format!("Impossible de joindre {}:{}", host, port)))
}

use crate::db_core::{get_account_password, load_accounts_from_db, open_db, save_sent_email_db};

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutgoingAttachment {
    pub filename: String,
    #[serde(alias = "mime_type")]
    pub mime_type: String,
    #[serde(alias = "data_base64")]
    pub data_base64: String,
}

/// Métadonnées d'une pièce jointe extraite de l'arbre MIME.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedAttachment {
    pub part_id: String,
    pub filename: String,
    pub mime_type: String,
    pub size: usize,
    pub content_id: Option<String>,
    pub transfer_encoding: String,
    pub is_inline: bool,
}

/// Extrait récursivement toutes les pièces jointes d'un message analysé par `mail-parser`
/// en calculant les part-IDs conformes à la RFC 3501 Section 6.4.5.
pub fn extract_attachments_from_message(parsed: &mail_parser::Message) -> Vec<ExtractedAttachment> {
    let mut attachments = Vec::new();
    let root = parsed.root_part();
    traverse_mime_part(parsed, root, "", &mut attachments);
    attachments
}

fn traverse_mime_part(
    parsed: &mail_parser::Message,
    part: &mail_parser::MessagePart,
    prefix: &str,
    out: &mut Vec<ExtractedAttachment>,
) {
    match &part.body {
        PartType::Multipart(children) => {
            for (idx, &child_id) in children.iter().enumerate() {
                let part_id = if prefix.is_empty() {
                    format!("{}", idx + 1)
                } else {
                    format!("{}.{}", prefix, idx + 1)
                };
                if let Some(child_part) = parsed.part(child_id) {
                    traverse_mime_part(parsed, child_part, &part_id, out);
                }
            }
        }
        PartType::Message(nested) => {
            let part_id = if prefix.is_empty() {
                "1".to_string()
            } else {
                prefix.to_string()
            };
            let subject = nested.subject().unwrap_or("message");
            let safe_subject = subject.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
            let filename = format!(
                "{}.eml",
                if safe_subject.is_empty() {
                    "message"
                } else {
                    &safe_subject
                }
            );
            let size = nested.raw_message().len();

            out.push(ExtractedAttachment {
                part_id: part_id.clone(),
                filename,
                mime_type: "message/rfc822".to_string(),
                size,
                content_id: None,
                transfer_encoding: "binary".to_string(),
                is_inline: false,
            });

            let nested_root = nested.root_part();
            traverse_mime_part(nested, nested_root, &part_id, out);
        }
        PartType::Binary(_) | PartType::InlineBinary(_) | PartType::Text(_) | PartType::Html(_) => {
            let part_id = if prefix.is_empty() {
                "1".to_string()
            } else {
                prefix.to_string()
            };

            let disposition = part.content_disposition();
            let is_explicit_attachment = disposition.is_some_and(|d| d.is_attachment());
            let is_explicit_inline = disposition.is_some_and(|d| d.is_inline());
            let attachment_name = part.attachment_name();
            let is_inline_binary = matches!(part.body, PartType::InlineBinary(_));

            let content_id = part.content_id().map(|cid| cid.trim().to_string());
            let has_content_id = content_id.is_some();

            // Si c'est du texte brut ou HTML sans disposition d'attachement, sans nom de fichier et sans CID,
            // il s'agit du corps du message : ignorer.
            let is_text_type = matches!(part.body, PartType::Text(_) | PartType::Html(_));
            if is_text_type
                && !is_explicit_attachment
                && attachment_name.is_none()
                && !has_content_id
            {
                return;
            }

            // Déduction du type MIME
            let mime_type = part.content_type().map_or_else(
                || "application/octet-stream".to_string(),
                |ct| {
                    if let Some(subtype) = ct.subtype() {
                        format!("{}/{}", ct.ctype(), subtype).to_ascii_lowercase()
                    } else {
                        ct.ctype().to_ascii_lowercase()
                    }
                },
            );

            let is_image = mime_type.starts_with("image/");

            // Règle de distinction : Image purement inline vs vraie pièce jointe
            let is_inline = !is_explicit_attachment
                && is_image
                && (is_explicit_inline || is_inline_binary || has_content_id);

            // Détermination du nom de fichier
            let filename = if let Some(name) = attachment_name {
                name.to_string()
            } else if let Some(ref cid) = content_id {
                let clean_cid = cid.trim_matches(['<', '>', ' ']);
                let ext = mime_type.split('/').nth(1).unwrap_or("bin");
                format!("{}.{}", clean_cid, ext)
            } else {
                let ext = match mime_type.as_str() {
                    "image/jpeg" => "jpg",
                    "image/png" => "png",
                    "image/gif" => "gif",
                    "image/webp" => "webp",
                    "application/pdf" => "pdf",
                    "application/zip" => "zip",
                    _ => "bin",
                };
                format!("piece_jointe_{}.{}", part_id.replace('.', "_"), ext)
            };

            // Taille du contenu
            let size = if !part.is_empty() {
                part.len()
            } else {
                part.offset_end.saturating_sub(part.offset_body) as usize
            };

            // Encodage de transfert
            let transfer_encoding = match part.encoding {
                mail_parser::Encoding::Base64 => "base64".to_string(),
                mail_parser::Encoding::QuotedPrintable => "quoted-printable".to_string(),
                _ => part
                    .content_transfer_encoding()
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_else(|| "binary".to_string()),
            };

            out.push(ExtractedAttachment {
                part_id,
                filename,
                mime_type,
                size,
                content_id,
                transfer_encoding,
                is_inline,
            });
        }
    }
}

pub fn decode_transfer_encoded_payload(
    raw_bytes: &[u8],
    transfer_encoding: &str,
) -> Result<Vec<u8>, String> {
    use base64::Engine as _;
    let encoding = transfer_encoding.trim().to_ascii_lowercase();

    if encoding.contains("base64") {
        let clean: Vec<u8> = raw_bytes
            .iter()
            .copied()
            .filter(|b| !b.is_ascii_whitespace())
            .collect();
        base64::engine::general_purpose::STANDARD
            .decode(&clean)
            .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(&clean))
            .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(&clean))
            .or_else(|_| {
                mail_parser::decoders::base64::base64_decode(&clean)
                    .ok_or(base64::DecodeError::InvalidLength(0))
            })
            .map_err(|e| format!("Décodage Base64 échoué pour la pièce jointe : {}", e))
    } else if encoding.contains("quoted-printable") {
        mail_parser::decoders::quoted_printable::quoted_printable_decode(raw_bytes)
            .map(|cow| cow.to_vec())
            .ok_or_else(|| "Décodage Quoted-Printable échoué pour la pièce jointe.".to_string())
    } else {
        // Encodages 7bit, 8bit, binary ou brut
        Ok(raw_bytes.to_vec())
    }
}

pub async fn fetch_attachment_bytes(
    account_id: &str,
    folder: &str,
    uid: u32,
    part_id: &str,
    transfer_encoding: &str,
) -> Result<String, String> {
    use async_imap::imap_proto::SectionPath;
    use base64::Engine as _;

    let mut session = connect_authenticated_imap(account_id).await?;

    let encoded_mailbox = encode_imap_mailbox(folder);
    session
        .select(&encoded_mailbox)
        .await
        .map_err(|e| format!("Impossible d'ouvrir le dossier IMAP « {} » : {}", folder, e))?;

    let query = if part_id.is_empty() {
        "(UID BODY.PEEK[])".to_string()
    } else {
        format!("(UID BODY.PEEK[{}])", part_id)
    };

    let fetch_result: Result<Vec<u8>, String> = async {
        let mut stream = session
            .uid_fetch(uid.to_string(), query)
            .await
            .map_err(|e| format!("Échec de la commande IMAP UID FETCH pour la partie '{}' : {}", part_id, e))?;

        let message = stream
            .try_next()
            .await
            .map_err(|e| format!("Erreur lors de la lecture du flux IMAP : {}", e))?
            .ok_or_else(|| format!("Message IMAP UID {} introuvable sur le serveur.", uid))?;

        if part_id.is_empty() {
            Ok(message.body().unwrap_or_default().to_vec())
        } else {
            let part_nums: Result<Vec<u32>, _> = part_id
                .split('.')
                .filter(|s| !s.is_empty())
                .map(|s| s.parse::<u32>())
                .collect();
            let part_nums = part_nums.map_err(|_| format!("Identifiant de partie IMAP invalide : '{}'", part_id))?;
            let section_path = SectionPath::Part(part_nums, None);

            if let Some(bytes) = message.section(&section_path) {
                Ok(bytes.to_vec())
            } else if let Some(body) = message.body() {
                Ok(body.to_vec())
            } else if let Some(text) = message.text() {
                Ok(text.to_vec())
            } else {
                Err(format!(
                    "La partie MIME '{}' n'a pas été retournée par le serveur pour le message UID {}.",
                    part_id, uid
                ))
            }
        }
    }.await;

    let _ = session.logout().await;

    let raw_bytes = fetch_result?;

    // Décodage du transfert
    let decoded_bytes = decode_transfer_encoded_payload(&raw_bytes, transfer_encoding)?;

    // Conversion en Base64 standard sans retours à la ligne pour Tauri IPC
    Ok(base64::engine::general_purpose::STANDARD.encode(&decoded_bytes))
}

pub fn parse_mailboxes(input: &str) -> Vec<lettre::message::Mailbox> {
    input
        .split([';', ','])
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .filter_map(|addr| addr.parse::<lettre::message::Mailbox>().ok())
        .collect()
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub enum AuthStrategy {
    XOAuth2 { access_token: String },
    PlainPassword { password: String },
}

pub fn decide_auth_strategy(secret: &str) -> AuthStrategy {
    let clean = secret.trim();
    if let Some(token) = clean.strip_prefix("xoauth2:") {
        AuthStrategy::XOAuth2 {
            access_token: token.trim().to_string(),
        }
    } else {
        AuthStrategy::PlainPassword {
            password: clean.to_string(),
        }
    }
}

pub async fn send_smtp_email(
    account_id: &str,
    to: &str,
    subject: &str,
    body: &str,
    reply_to: Option<&str>,
    cc: Option<&str>,
    bcc: Option<&str>,
    attachments: Option<&[OutgoingAttachment]>,
    body_html: Option<&str>,
) -> Result<String, String> {
    let accounts = load_accounts_from_db()?;
    let account = find_account(&accounts, account_id)
        .ok_or_else(|| "Compte de messagerie introuvable pour l’envoi.".to_string())?;
    let email_addr = account.email.clone();
    let smtp_host = if account.smtp_host.is_empty() {
        "smtp.gmail.com".to_string()
    } else {
        account.smtp_host.clone()
    };
    let smtp_port = if account.smtp_port == 0 {
        465
    } else {
        account.smtp_port
    };

    let password = get_account_password(&account.id, &email_addr).ok_or_else(|| {
        "Mot de passe de compte introuvable dans le trousseau ou .secrets_fallback.json".to_string()
    })?;

    let email = build_smtp_message(
        &email_addr,
        to,
        subject,
        body,
        reply_to,
        cc,
        bcc,
        attachments,
        body_html,
    )?;

    if let Err(first_err) =
        send_via_smtp(&smtp_host, smtp_port, &email_addr, &password, email).await
    {
        if password.trim_start().starts_with("xoauth2:") {
            if let Some(next_secret) = refresh_or_fallback_secret(account).await {
                let retry_email = build_smtp_message(
                    &email_addr,
                    to,
                    subject,
                    body,
                    reply_to,
                    cc,
                    bcc,
                    attachments,
                    body_html,
                )?;
                send_via_smtp(&smtp_host, smtp_port, &email_addr, &next_secret, retry_email)
                    .await?;
                if !next_secret.starts_with("xoauth2:") {
                    let _ = crate::db_core::save_account_password(
                        &account.id,
                        &account.email,
                        &next_secret,
                    );
                }
            } else {
                return Err(first_err);
            }
        } else {
            return Err(first_err);
        }
    }

    let has_att = attachments.map(|a| !a.is_empty()).unwrap_or(false);
    let saved_id = save_sent_email_db(
        &account.id,
        &email_addr,
        to,
        subject,
        body,
        cc,
        has_att,
        body_html,
    )?;
    Ok(saved_id)
}

async fn send_via_smtp(
    smtp_host: &str,
    smtp_port: u16,
    email_addr: &str,
    secret: &str,
    email: Message,
) -> Result<(), String> {
    let (user_smtp, pass_smtp, is_xoauth2) = match decide_auth_strategy(secret) {
        AuthStrategy::XOAuth2 { access_token } => (email_addr.to_string(), access_token, true),
        AuthStrategy::PlainPassword { password } => (email_addr.to_string(), password, false),
    };

    let creds = Credentials::new(user_smtp, pass_smtp);

    let mailer = if smtp_port == 465 {
        let mut builder = AsyncSmtpTransport::<Tokio1Executor>::relay(smtp_host)
            .map_err(|e| format!("Erreur configuration relais SMTP: {}", e))?;
        if is_xoauth2 {
            builder = builder.authentication(vec![
                lettre::transport::smtp::authentication::Mechanism::Xoauth2,
            ]);
        }
        builder.credentials(creds).build()
    } else {
        let mut builder = AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(smtp_host)
            .map_err(|e| format!("Erreur configuration STARTTLS SMTP: {}", e))?;
        if is_xoauth2 {
            builder = builder.authentication(vec![
                lettre::transport::smtp::authentication::Mechanism::Xoauth2,
            ]);
        }
        builder.credentials(creds).port(smtp_port).build()
    };

    mailer
        .send(email)
        .await
        .map(|_| ())
        .map_err(|e| format!("Échec envoi SMTP vers {} : {}", smtp_host, e))
}

pub fn build_smtp_message(
    from: &str,
    to: &str,
    subject: &str,
    body: &str,
    reply_to: Option<&str>,
    cc: Option<&str>,
    bcc: Option<&str>,
    attachments: Option<&[OutgoingAttachment]>,
    body_html: Option<&str>,
) -> Result<Message, String> {
    // Parse mandatory fields
    let from_mailbox: lettre::message::Mailbox = from
        .parse()
        .map_err(|e| format!("Adresse d'expéditeur invalide: {}", e))?;
    // Parse recipient list using helper
    let to_mailboxes = parse_mailboxes(to);
    if to_mailboxes.is_empty() {
        return Err(format!(
            "Destinataire invalide '{}': aucun adresse valide",
            to
        ));
    }
    // Start builder with from and subject
    let mut builder = Message::builder().from(from_mailbox).subject(subject);
    // Add each "To" address
    for mb in to_mailboxes {
        builder = builder.to(mb);
    }
    // Optional reply-to
    if let Some(reply_id) = reply_to {
        builder = builder.in_reply_to(reply_id.to_string());
    }
    // Optional CC
    if let Some(cc_str) = cc {
        for mb in parse_mailboxes(cc_str) {
            builder = builder.cc(mb);
        }
    }
    // Optional BCC
    if let Some(bcc_str) = bcc {
        for mb in parse_mailboxes(bcc_str) {
            builder = builder.bcc(mb);
        }
    }
    let has_attachments = attachments.map(|a| !a.is_empty()).unwrap_or(false);
    if let Some(html) = body_html.filter(|h| !h.trim().is_empty()) {
        let alternative =
            lettre::message::MultiPart::alternative_plain_html(body.to_owned(), html.to_owned());
        if has_attachments {
            let mut multipart = lettre::message::MultiPart::mixed().multipart(alternative);
            if let Some(atts) = attachments {
                for att in atts {
                    let bytes = STANDARD.decode(&att.data_base64).map_err(|e| {
                        format!(
                            "Erreur décodage base64 de la pièce jointe {}: {}",
                            att.filename, e
                        )
                    })?;
                    let ct = ContentType::parse(&att.mime_type).map_err(|e| {
                        format!(
                            "Type MIME invalide pour la pièce jointe {}: {}",
                            att.filename, e
                        )
                    })?;
                    let part =
                        lettre::message::Attachment::new(att.filename.clone()).body(bytes, ct);
                    multipart = multipart.singlepart(part);
                }
            }
            builder
                .multipart(multipart)
                .map_err(|e| format!("Erreur construction email multipart: {}", e))
        } else {
            builder
                .multipart(alternative)
                .map_err(|e| format!("Erreur construction email alternative: {}", e))
        }
    } else if has_attachments {
        let mut multipart = lettre::message::MultiPart::mixed()
            .singlepart(lettre::message::SinglePart::plain(body.to_owned()));
        if let Some(atts) = attachments {
            for att in atts {
                let bytes = STANDARD.decode(&att.data_base64).map_err(|e| {
                    format!(
                        "Erreur décodage base64 de la pièce jointe {}: {}",
                        att.filename, e
                    )
                })?;
                let ct = ContentType::parse(&att.mime_type).map_err(|e| {
                    format!(
                        "Type MIME invalide pour la pièce jointe {}: {}",
                        att.filename, e
                    )
                })?;
                let part = lettre::message::Attachment::new(att.filename.clone()).body(bytes, ct);
                multipart = multipart.singlepart(part);
            }
        }
        builder
            .multipart(multipart)
            .map_err(|e| format!("Erreur construction email multipart: {}", e))
    } else {
        builder
            .header(
                ContentType::parse("text/plain; charset=utf-8")
                    .map_err(|e| format!("Type de contenu invalide : {}", e))?,
            )
            .body(body.to_owned())
            .map_err(|e| format!("Erreur construction email: {}", e))
    }
}

pub fn build_draft_mime_message(
    from: &str,
    to: Option<&str>,
    subject: &str,
    body: &str,
    reply_to: Option<&str>,
    cc: Option<&str>,
    bcc: Option<&str>,
    attachments: Option<&[OutgoingAttachment]>,
    body_html: Option<&str>,
    custom_message_id: Option<&str>,
) -> Result<(Vec<u8>, String), String> {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine as _;
    use lettre::message::header::ContentType;
    use lettre::message::{Mailbox, Message, MultiPart, SinglePart};

    let from_mailbox: Mailbox = from
        .parse()
        .map_err(|e| format!("Adresse d'expéditeur invalide : {e}"))?;

    let to_mailboxes = to.map(parse_mailboxes).unwrap_or_default();
    let cc_mailboxes = cc.map(parse_mailboxes).unwrap_or_default();
    let bcc_mailboxes = bcc.map(parse_mailboxes).unwrap_or_default();

    let draft_msg_id = custom_message_id
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("<draft-{}@auramail.local>", uuid::Uuid::new_v4()));

    let mut builder = Message::builder()
        .from(from_mailbox.clone())
        .subject(subject)
        .keep_bcc()
        .message_id(Some(draft_msg_id.clone()));

    for mb in to_mailboxes.iter().cloned() {
        builder = builder.to(mb);
    }
    if let Some(reply_id) = reply_to {
        builder = builder.in_reply_to(reply_id.to_string());
    }
    for mb in cc_mailboxes.iter().cloned() {
        builder = builder.cc(mb);
    }
    for mb in bcc_mailboxes.iter().cloned() {
        builder = builder.bcc(mb);
    }

    // Allow empty recipients by supplying an explicit envelope so lettre does not fail
    if to_mailboxes.is_empty() && cc_mailboxes.is_empty() && bcc_mailboxes.is_empty() {
        let dummy_env = lettre::address::Envelope::new(
            Some(from_mailbox.email.clone()),
            vec![from_mailbox.email.clone()],
        )
        .map_err(|e| format!("Erreur construction envelope de brouillon : {e}"))?;
        builder = builder.envelope(dummy_env);
    }

    let has_attachments = attachments.map(|a| !a.is_empty()).unwrap_or(false);

    let message = if let Some(html) = body_html.filter(|h| !h.trim().is_empty()) {
        let alternative = MultiPart::alternative_plain_html(body.to_owned(), html.to_owned());
        if has_attachments {
            let mut multipart = MultiPart::mixed().multipart(alternative);
            if let Some(atts) = attachments {
                for att in atts {
                    let bytes = STANDARD.decode(&att.data_base64).map_err(|e| {
                        format!("Erreur décodage pièce jointe {} : {e}", att.filename)
                    })?;
                    let ct = ContentType::parse(&att.mime_type)
                        .map_err(|e| format!("Type MIME invalide {} : {e}", att.filename))?;
                    let part =
                        lettre::message::Attachment::new(att.filename.clone()).body(bytes, ct);
                    multipart = multipart.singlepart(part);
                }
            }
            builder
                .multipart(multipart)
                .map_err(|e| format!("Erreur multipart : {e}"))?
        } else {
            builder
                .multipart(alternative)
                .map_err(|e| format!("Erreur alternative : {e}"))?
        }
    } else if has_attachments {
        let mut multipart = MultiPart::mixed().singlepart(SinglePart::plain(body.to_owned()));
        if let Some(atts) = attachments {
            for att in atts {
                let bytes = STANDARD
                    .decode(&att.data_base64)
                    .map_err(|e| format!("Erreur décodage pièce jointe {} : {e}", att.filename))?;
                let ct = ContentType::parse(&att.mime_type)
                    .map_err(|e| format!("Type MIME invalide {} : {e}", att.filename))?;
                let part = lettre::message::Attachment::new(att.filename.clone()).body(bytes, ct);
                multipart = multipart.singlepart(part);
            }
        }
        builder
            .multipart(multipart)
            .map_err(|e| format!("Erreur multipart : {e}"))?
    } else {
        builder
            .header(ContentType::parse("text/plain; charset=utf-8").map_err(|e| e.to_string())?)
            .body(body.to_owned())
            .map_err(|e| format!("Erreur construction message : {e}"))?
    };

    Ok((message.formatted(), draft_msg_id))
}

pub async fn sync_draft_to_imap(account_id: &str, draft_id: &str) -> Result<(u32, String), String> {
    let accounts = load_accounts_from_db()?;
    let account = find_account(&accounts, account_id)
        .ok_or_else(|| "Compte de messagerie introuvable pour synchronisation IMAP.".to_string())?;
    let email_addr = account.email.clone();

    // 1. Fetch draft record from SQLite
    let draft = match crate::db_core::get_draft_by_id(draft_id)? {
        Some(d) => d,
        None => return Ok((0, "Drafts".to_string())),
    };

    // 2. Build draft MIME payload
    let msg_id = draft
        .message_id
        .clone()
        .unwrap_or_else(|| format!("<draft-{}@auramail.local>", uuid::Uuid::new_v4()));

    let (mime_bytes, final_msg_id) = build_draft_mime_message(
        &email_addr,
        Some(&draft.to),
        &draft.subject,
        &draft.body,
        None,
        draft.cc.as_deref(),
        draft.bcc.as_deref(),
        draft.attachments.as_deref(),
        draft.body_html.as_deref(),
        Some(&msg_id),
    )?;

    // 3. Connect to IMAP
    let mut session = connect_authenticated_imap(account_id).await?;

    // 4. Resolve remote Drafts mailbox
    let remote_folder = if let Some(folder) = draft.remote_folder.filter(|f| !f.trim().is_empty()) {
        folder
    } else {
        resolve_remote_drafts_mailbox(&mut session).await?
    };
    let encoded_folder = encode_imap_mailbox(&remote_folder);

    // 5. APPEND draft with (\Draft \Seen) flags
    session
        .append(&encoded_folder, Some("(\\Draft \\Seen)"), None, &mime_bytes)
        .await
        .map_err(|e| format!("Erreur APPEND brouillon sur « {} » : {e}", remote_folder))?;

    // 6. SELECT Drafts folder and discover assigned UID via Message-ID search
    session
        .select(&encoded_folder)
        .await
        .map_err(|e| format!("Erreur sélection du dossier brouillons : {e}"))?;

    let search_query = format!("HEADER Message-ID \"{}\"", final_msg_id);
    let uids = session
        .uid_search(&search_query)
        .await
        .map_err(|e| format!("Erreur recherche UID pour le brouillon : {e}"))?;
    let new_uid = uids.into_iter().max().unwrap_or(0);

    // 7. Replace prior revision (mark \Deleted and expunge)
    if let Some(prev_uid) = draft.remote_uid {
        if prev_uid > 0 && prev_uid != new_uid {
            if let Ok(updates) = session
                .uid_store(prev_uid.to_string(), "+FLAGS.SILENT (\\Deleted)")
                .await
            {
                let _ = updates.try_collect::<Vec<_>>().await;
            }
            let mut expunged = false;
            if let Ok(stream) = session.uid_expunge(prev_uid.to_string()).await {
                let _ = stream.try_collect::<Vec<_>>().await;
                expunged = true;
            }
            if !expunged {
                if let Ok(expunges) = session.expunge().await {
                    let _ = expunges.try_collect::<Vec<_>>().await;
                }
            }
        }
    }

    let _ = session.logout().await;

    // 8. Update SQLite row with new remote sync metadata
    let updated = crate::db_core::update_draft_remote_sync_db(
        draft_id,
        if new_uid > 0 { Some(new_uid) } else { None },
        Some(&remote_folder),
        Some(&final_msg_id),
    )?;

    // If draft was deleted by user or send while sync was in flight, clean up remote draft
    if !updated && new_uid > 0 {
        let _ = expunge_remote_draft(account_id, &remote_folder, new_uid).await;
    }

    Ok((new_uid, remote_folder))
}

pub async fn expunge_remote_draft(
    account_id: &str,
    remote_folder: &str,
    remote_uid: u32,
) -> Result<(), String> {
    if remote_uid == 0 {
        return Ok(());
    }
    let mut session = connect_authenticated_imap(account_id).await?;
    let encoded_folder = encode_imap_mailbox(remote_folder);
    session.select(&encoded_folder).await.map_err(|e| {
        format!(
            "Impossible d'ouvrir le dossier « {} » : {}",
            remote_folder, e
        )
    })?;

    let uid_str = remote_uid.to_string();

    let updates = session
        .uid_store(&uid_str, "+FLAGS.SILENT (\\Deleted)")
        .await
        .map_err(|e| {
            format!(
                "Marquage \\Deleted impossible sur UID {} : {}",
                remote_uid, e
            )
        })?;
    let _ = updates.try_collect::<Vec<_>>().await;

    let mut expunged = false;
    if let Ok(stream) = session.uid_expunge(&uid_str).await {
        let _ = stream.try_collect::<Vec<_>>().await;
        expunged = true;
    }
    if !expunged {
        let expunges = session
            .expunge()
            .await
            .map_err(|e| format!("Expunge IMAP impossible : {}", e))?;
        let _ = expunges.try_collect::<Vec<_>>().await;
    }

    let _ = session.logout().await;
    Ok(())
}

fn find_account<'a>(
    accounts: &'a [crate::db_core::AccountRecord],
    account_id: &str,
) -> Option<&'a crate::db_core::AccountRecord> {
    accounts
        .iter()
        .find(|account| account.id == account_id || account.email.eq_ignore_ascii_case(account_id))
}

fn oauth_provider_for_account(
    account: &crate::db_core::AccountRecord,
) -> Option<crate::oauth::OAuthProvider> {
    let prov = account.provider.to_ascii_lowercase();
    let host = account.imap_host.to_ascii_lowercase();
    let email = account.email.to_ascii_lowercase();
    if prov == "google"
        || prov == "gmail"
        || host.contains("gmail.com")
        || host.contains("googlemail.com")
        || email.ends_with("@gmail.com")
        || email.ends_with("@googlemail.com")
    {
        Some(crate::oauth::OAuthProvider::Google)
    } else if prov == "microsoft"
        || prov == "outlook"
        || prov == "office365"
        || host.contains("office365")
        || host.contains("outlook")
    {
        Some(crate::oauth::OAuthProvider::Microsoft)
    } else {
        None
    }
}

async fn refresh_or_fallback_secret(account: &crate::db_core::AccountRecord) -> Option<String> {
    if let Some(refresh_token) =
        crate::db_core::get_oauth_refresh_token(&account.id, &account.email)
    {
        if let Some(provider) = oauth_provider_for_account(account) {
            let (cid, csec) = match provider {
                crate::oauth::OAuthProvider::Google => {
                    let resolved = crate::oauth::resolve_google_client(None, None);
                    (resolved.client_id, resolved.client_secret)
                }
                crate::oauth::OAuthProvider::Microsoft => {
                    (crate::oauth::resolve_microsoft_client(None).client_id, None)
                }
            };
            match crate::oauth::refresh_oauth_token(provider, &refresh_token, &cid, csec.as_deref())
                .await
            {
                Ok(tokens) => {
                    let new_secret = format!("xoauth2:{}", tokens.access_token);
                    let _ = crate::db_core::save_account_password(
                        &account.id,
                        &account.email,
                        &new_secret,
                    );
                    if let Some(ref new_rt) = tokens.refresh_token {
                        let _ = crate::db_core::save_oauth_refresh_token(
                            &account.id,
                            &account.email,
                            new_rt,
                        );
                    }
                    return Some(new_secret);
                }
                Err(crate::oauth::OAuthFlowError::InvalidGrant) => {
                    eprintln!(
                        "[OAuth] Accès révoqué ou expiré pour {} : reconnectez le compte dans AuraMail.",
                        account.email
                    );
                }
                Err(e) => {
                    eprintln!(
                        "[OAuth] Rafraîchissement du jeton impossible pour {} : {}",
                        account.email, e
                    );
                }
            }
        }
    }
    crate::db_core::get_fallback_plain_password(&account.id, &account.email)
}

async fn read_imap_greeting<T>(
    client: &mut async_imap::Client<T>,
    host: &str,
    port: u16,
) -> Result<(), String>
where
    T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + std::fmt::Debug + Send,
{
    match tokio::time::timeout(Duration::from_secs(8), client.read_response()).await {
        Ok(Ok(Some(_greeting))) => Ok(()),
        Ok(Ok(None)) => Err(format!(
            "Connexion fermée par {}:{} avant la bannière IMAP.",
            host, port
        )),
        Ok(Err(error)) => Err(format!(
            "Lecture de la bannière IMAP de {}:{} impossible : {}",
            host, port, error
        )),
        Err(_) => Err(format!(
            "Délai dépassé en attendant la bannière IMAP de {}:{}",
            host, port
        )),
    }
}

async fn connect_imap_once(
    username: &str,
    host: &str,
    port: u16,
    secret: &str,
) -> Result<async_imap::Session<tokio_native_tls::TlsStream<TcpStream>>, String> {
    let tcp_stream =
        tokio::time::timeout(Duration::from_secs(8), connect_tcp_ipv4_first(host, port))
            .await
            .map_err(|_| {
                format!(
                    "Délai dépassé pour joindre le serveur IMAP {}:{}",
                    host, port
                )
            })??;
    let tls = TlsConnector::builder()
        .build()
        .map_err(|e| format!("Erreur initialisation TLS: {}", e))?;
    let tls_stream = tokio::time::timeout(
        Duration::from_secs(8),
        tokio_native_tls::TlsConnector::from(tls).connect(host, tcp_stream),
    )
    .await
    .map_err(|_| format!("Délai TLS dépassé avec {}:{}", host, port))?
    .map_err(|e| format!("Échec négociation TLS avec {}:{} ({})", host, port, e))?;

    let mut client = async_imap::Client::new(tls_stream);
    // Consommer la bannière initiale `* OK` avant `AUTHENTICATE XOAUTH2`,
    // sinon `async_imap::do_auth_handshake` traite la bannière à la place du `+ `.
    read_imap_greeting(&mut client, host, port).await?;

    match decide_auth_strategy(secret) {
        AuthStrategy::XOAuth2 { access_token } => {
            let auth = crate::oauth::XOAuth2Authenticator {
                user: username.to_string(),
                access_token,
            };
            match tokio::time::timeout(
                Duration::from_secs(8),
                client.authenticate("XOAUTH2", auth),
            )
            .await
            {
                Ok(Ok(session)) => Ok(session),
                Ok(Err((error, _))) => Err(imap_authentication_error(host, &error.to_string())),
                Err(_) => Err(format!(
                    "Délai dépassé lors de l'authentification XOAUTH2 IMAP sur {}",
                    host
                )),
            }
        }
        AuthStrategy::PlainPassword { password } => {
            match tokio::time::timeout(Duration::from_secs(8), client.login(username, &password))
                .await
            {
                Ok(Ok(session)) => Ok(session),
                Ok(Err((error, _))) => Err(imap_authentication_error(host, &error.to_string())),
                Err(_) => Err(format!(
                    "Délai dépassé lors de l'authentification IMAP sur {}",
                    host
                )),
            }
        }
    }
}

async fn connect_authenticated_imap(
    account_id: &str,
) -> Result<async_imap::Session<tokio_native_tls::TlsStream<TcpStream>>, String> {
    let accounts = load_accounts_from_db()?;
    let account = find_account(&accounts, account_id)
        .ok_or_else(|| "Compte de messagerie introuvable.".to_string())?;
    let email_addr = account.email.clone();
    let host = if account.imap_host.trim().is_empty() {
        "imap.gmail.com"
    } else {
        account.imap_host.trim()
    }
    .to_string();
    let port = if account.imap_port == 0 {
        993
    } else {
        account.imap_port
    };
    let password = get_account_password(&account.id, &email_addr)
        .ok_or_else(|| "Mot de passe introuvable dans le trousseau sécurisé.".to_string())?;

    match connect_imap_once(&email_addr, &host, port, &password).await {
        Ok(session) => Ok(session),
        Err(first_err) if password.trim_start().starts_with("xoauth2:") => {
            if let Some(next_secret) = refresh_or_fallback_secret(account).await {
                let session = connect_imap_once(&email_addr, &host, port, &next_secret).await?;
                if !next_secret.starts_with("xoauth2:") {
                    let _ = crate::db_core::save_account_password(
                        &account.id,
                        &account.email,
                        &next_secret,
                    );
                }
                Ok(session)
            } else {
                Err(first_err)
            }
        }
        Err(err) => Err(err),
    }
}

fn encode_modified_utf7_run(value: &str, output: &mut String) {
    if value.is_empty() {
        return;
    }
    let bytes: Vec<u8> = value.encode_utf16().flat_map(u16::to_be_bytes).collect();
    output.push('&');
    output.push_str(
        STANDARD
            .encode(bytes)
            .replace('/', ",")
            .trim_end_matches('='),
    );
    output.push('-');
}

pub(crate) fn encode_imap_id_component(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn next_uid_cursor(
    ordered_uids: &[u32],
    fetched_uids: &HashSet<u32>,
    server_next_uid: u32,
    has_more_uids: bool,
    previous_next_uid: u32,
) -> u32 {
    let contiguous_last_uid = ordered_uids
        .iter()
        .take_while(|uid| fetched_uids.contains(uid))
        .last()
        .copied();
    if ordered_uids.iter().all(|uid| fetched_uids.contains(uid)) && !has_more_uids {
        return contiguous_last_uid
            .map(|uid| server_next_uid.max(uid.saturating_add(1)))
            .unwrap_or(previous_next_uid);
    }
    contiguous_last_uid
        .map(|uid| uid.saturating_add(1))
        .unwrap_or(previous_next_uid)
}

fn partition_cached_imap_ids(
    cached_ids: Vec<String>,
    account_id: &str,
    mailbox_name: &str,
    present_uids: &HashSet<u32>,
    uid_validity_matches: bool,
) -> (Vec<String>, Vec<(String, u32)>) {
    if !uid_validity_matches {
        return (Vec::new(), Vec::new());
    }
    let encoded_prefix = format!(
        "{}:{}:msg-",
        account_id,
        encode_imap_id_component(mailbox_name)
    );
    let legacy_prefix = format!("{}:{}:msg-", account_id, mailbox_name);
    let mut deleted_ids = Vec::new();
    let mut cached_uids = Vec::new();
    for email_id in cached_ids {
        let suffix = email_id
            .strip_prefix(&encoded_prefix)
            .or_else(|| email_id.strip_prefix(&legacy_prefix));
        let Some(uid) = suffix.and_then(|suffix| suffix.parse::<u32>().ok()) else {
            continue;
        };
        if present_uids.contains(&uid) {
            cached_uids.push((email_id, uid));
        } else {
            deleted_ids.push(email_id);
        }
    }
    (deleted_ids, cached_uids)
}

pub(crate) fn decode_imap_id_component(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let high = *bytes.get(index + 1)?;
            let low = *bytes.get(index + 2)?;
            let digit = |byte: u8| match byte {
                b'0'..=b'9' => Some(byte - b'0'),
                b'A'..=b'F' => Some(byte - b'A' + 10),
                b'a'..=b'f' => Some(byte - b'a' + 10),
                _ => None,
            };
            decoded.push((digit(high)? << 4) | digit(low)?);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).ok()
}

pub(crate) fn encode_imap_mailbox(mailbox: &str) -> String {
    let mut output = String::with_capacity(mailbox.len());
    let mut encoded_run = String::new();
    for character in mailbox.chars() {
        if (' '..='~').contains(&character) {
            encode_modified_utf7_run(&encoded_run, &mut output);
            encoded_run.clear();
            if character == '&' {
                output.push_str("&-");
            } else {
                output.push(character);
            }
        } else {
            encoded_run.push(character);
        }
    }
    encode_modified_utf7_run(&encoded_run, &mut output);
    output
}

pub(crate) fn decode_imap_mailbox(mailbox: &str) -> String {
    let mut output = String::with_capacity(mailbox.len());
    let mut cursor = 0;
    while cursor < mailbox.len() {
        let Some(relative_start) = mailbox[cursor..].find('&') else {
            output.push_str(&mailbox[cursor..]);
            break;
        };
        let start = cursor + relative_start;
        output.push_str(&mailbox[cursor..start]);
        let Some(relative_end) = mailbox[start + 1..].find('-') else {
            output.push_str(&mailbox[start..]);
            break;
        };
        let end = start + 1 + relative_end;
        let encoded = &mailbox[start + 1..end];
        if encoded.is_empty() {
            output.push('&');
        } else {
            let mut base64 = encoded.replace(',', "/");
            while !base64.len().is_multiple_of(4) {
                base64.push('=');
            }
            match STANDARD.decode(base64) {
                Ok(bytes) if bytes.len() % 2 == 0 => {
                    let units = bytes
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .map(|chunk| u16::from_be_bytes(*chunk));
                    output.extend(
                        char::decode_utf16(units)
                            .map(|character| character.unwrap_or(char::REPLACEMENT_CHARACTER)),
                    );
                }
                _ => output.push_str(&mailbox[start..=end]),
            }
        }
        cursor = end + 1;
    }
    output
}

fn fold_mailbox_name(name: &str) -> String {
    name.trim()
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'à' | 'â' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' => 'i',
            'ô' | 'ö' => 'o',
            'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            other => other,
        })
        .collect()
}

fn select_special_mailbox(
    names: &[async_imap::types::Name],
    special: &str,
    fallbacks: &[&str],
) -> Option<String> {
    names
        .iter()
        .find(|name| {
            name.attributes().iter().any(|attribute| match (special, attribute) {
                ("all", async_imap::types::NameAttribute::All) => true,
                ("trash", async_imap::types::NameAttribute::Trash) => true,
                ("sent", async_imap::types::NameAttribute::Sent) => true,
                ("archive", async_imap::types::NameAttribute::Archive) => true,
                ("junk", async_imap::types::NameAttribute::Junk) => true,
                ("drafts", async_imap::types::NameAttribute::Drafts) => true,
                (_, async_imap::types::NameAttribute::Extension(custom)) => {
                    let c = custom.trim().to_ascii_lowercase();
                    match special {
                        "all" => c == "\\all" || c == "\\allmail",
                        "trash" => c == "\\trash",
                        "sent" => c == "\\sent",
                        "archive" => c == "\\archive",
                        "junk" => c == "\\junk" || c == "\\spam",
                        "drafts" => c == "\\drafts",
                        _ => false,
                    }
                }
                _ => false,
            })
        })
        .or_else(|| {
            names.iter().find(|name| {
                let decoded = decode_imap_mailbox(name.name());
                let lower = decoded.to_lowercase();
                let folded = fold_mailbox_name(&decoded);
                fallbacks.iter().any(|fallback| {
                    let fb = fallback.to_lowercase();
                    let fb_folded = fold_mailbox_name(fallback);
                    lower == fb
                        || lower.ends_with(&format!("/{}", fb))
                        || lower.ends_with(&format!(".{}", fb))
                        || folded == fb_folded
                        || folded.ends_with(&format!("/{}", fb_folded))
                        || folded.ends_with(&format!(".{}", fb_folded))
                })
            })
        })
        .map(|name| decode_imap_mailbox(name.name()))
}

pub async fn resolve_remote_drafts_mailbox<
    T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + std::fmt::Debug + Send,
>(
    session: &mut async_imap::Session<T>,
) -> Result<String, String> {
    let mut stream = session
        .list(None, Some("*"))
        .await
        .map_err(|e| format!("Impossible de lister les dossiers IMAP : {e}"))?;
    let mut names = Vec::new();
    while let Some(name) = stream.try_next().await.map_err(|e| e.to_string())? {
        names.push(name);
    }
    let drafts_folder = select_special_mailbox(
        &names,
        "drafts",
        &[
            "drafts",
            "brouillons",
            "draft",
            "brouillon",
            "inbox.drafts",
            "inbox.brouillons",
            "[gmail]/drafts",
            "[gmail]/brouillons",
        ],
    )
    .unwrap_or_else(|| "Drafts".to_string());
    Ok(drafts_folder)
}

fn select_sent_mailbox(names: &[async_imap::types::Name]) -> Option<String> {
    select_special_mailbox(
        names,
        "sent",
        &[
            "[gmail]/messages envoyés",
            "[gmail]/sent mail",
            "[google mail]/messages envoyés",
            "[google mail]/sent mail",
            "messages envoyés",
            "envoyés",
            "sent mail",
            "sent items",
            "sent messages",
            "sent",
            "éléments envoyés",
        ],
    )
}

fn select_trash_mailbox(names: &[async_imap::types::Name]) -> Option<String> {
    select_special_mailbox(
        names,
        "trash",
        &[
            "[gmail]/corbeille",
            "[gmail]/trash",
            "[gmail]/bin",
            "[google mail]/corbeille",
            "[google mail]/trash",
            "corbeille",
            "trash",
            "deleted items",
            "deleted messages",
            "éléments supprimés",
            "bin",
        ],
    )
}

fn is_excluded_from_all_mail(mailbox: &str) -> bool {
    let normalized = mailbox.trim_end_matches('/').to_lowercase();
    let leaf = normalized.rsplit(['/', '.']).next().unwrap_or(&normalized);
    matches!(
        leaf,
        "all mail"
            | "allmail"
            | "tout le courrier"
            | "tous les messages"
            | "trash"
            | "corbeille"
            | "deleted items"
            | "deleted messages"
            | "spam"
            | "junk"
            | "indésirable"
            | "indésirables"
            | "drafts"
            | "draft"
            | "brouillons"
            | "brouillon"
    )
}

pub async fn list_imap_folders(account_id: &str) -> Result<Vec<(String, String)>, String> {
    let mut session = connect_authenticated_imap(account_id).await?;
    let mut stream = session
        .list(None, Some("*"))
        .await
        .map_err(|e| e.to_string())?;
    let mut folders = Vec::new();
    while let Some(name) = stream.try_next().await.map_err(|e| e.to_string())? {
        if name
            .attributes()
            .iter()
            .any(|attribute| matches!(attribute, async_imap::types::NameAttribute::NoSelect))
        {
            continue;
        }
        let special = name.attributes().iter().any(|attribute| {
            matches!(
                attribute,
                async_imap::types::NameAttribute::All
                    | async_imap::types::NameAttribute::Archive
                    | async_imap::types::NameAttribute::Drafts
                    | async_imap::types::NameAttribute::Flagged
                    | async_imap::types::NameAttribute::Junk
                    | async_imap::types::NameAttribute::Sent
                    | async_imap::types::NameAttribute::Trash
            )
        });
        folders.push((
            decode_imap_mailbox(name.name()),
            if special {
                "system".to_owned()
            } else {
                "user".to_owned()
            },
        ));
    }
    drop(stream);
    session.logout().await.map_err(|e| {
        format!(
            "Déconnexion IMAP après lecture des dossiers impossible : {}",
            e
        )
    })?;
    folders.sort_by_key(|a| a.0.to_lowercase());
    folders.dedup_by(|a, b| a.0.eq_ignore_ascii_case(&b.0));
    Ok(folders)
}

pub async fn move_imap_message(
    account_id: &str,
    uid: &str,
    message_id: &str,
    source_folder: &str,
    destination_folder: &str,
) -> Result<String, String> {
    if uid.is_empty() || !uid.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("Identifiant IMAP du message invalide.".into());
    }
    let mut session = connect_authenticated_imap(account_id).await?;
    let eff_source = if source_folder.eq_ignore_ascii_case("boîte de réception") {
        "INBOX"
    } else {
        source_folder
    };
    let eff_dest = if destination_folder.eq_ignore_ascii_case("boîte de réception") {
        "INBOX"
    } else {
        destination_folder
    };
    let encoded_source_folder = encode_imap_mailbox(eff_source);
    let encoded_destination_folder = encode_imap_mailbox(eff_dest);
    if let Err(error) = session.select(&encoded_source_folder).await {
        let _ = session.logout().await;
        return Err(format!(
            "Impossible d'ouvrir le dossier source « {} » : {}",
            source_folder, error
        ));
    }
    let capabilities = match session.capabilities().await {
        Ok(capabilities) => capabilities,
        Err(error) => {
            let _ = session.logout().await;
            return Err(format!(
                "Lecture des capacités du serveur IMAP impossible : {}",
                error
            ));
        }
    };
    if destination_folder == source_folder {
        let _ = session.logout().await;
        return Ok(uid.to_owned());
    }
    if capabilities.has_str("MOVE") {
        if let Err(error) = session.uid_mv(uid, &encoded_destination_folder).await {
            let _ = session.logout().await;
            return Err(format!(
                "Déplacement vers « {} » impossible : {}",
                destination_folder, error
            ));
        }
    } else {
        if !capabilities.has_str("UIDPLUS") {
            let _ = session.logout().await;
            return Err("Ce serveur IMAP ne prend pas en charge MOVE ni UIDPLUS; déplacement annulé pour éviter de laisser une copie en double.".into());
        }
        if let Err(error) = session.uid_copy(uid, &encoded_destination_folder).await {
            let _ = session.logout().await;
            return Err(format!(
                "Copie vers « {} » impossible : {}",
                destination_folder, error
            ));
        }
        let updates = session.uid_store(uid, "+FLAGS.SILENT (\\Deleted)").await.map_err(|e| format!("Message copié mais suppression de la source impossible : {}. Vérifiez les dossiers avant de réessayer.", e))?;
        updates.try_collect::<Vec<_>>().await.map_err(|e| format!("Message copié mais confirmation de suppression de la source impossible : {}. Vérifiez les dossiers avant de réessayer.", e))?;
        let expunges = session.uid_expunge(uid).await.map_err(|e| format!("Message copié mais suppression de la source non confirmée : {}. Vérifiez les dossiers avant de réessayer.", e))?;
        expunges.try_collect::<Vec<_>>().await.map_err(|e| format!("Message copié mais suppression de la source non confirmée : {}. Vérifiez les dossiers avant de réessayer.", e))?;
    }
    if message_id.is_empty() || message_id.len() > 998 || message_id.contains(['\r', '\n']) {
        let _ = session.logout().await;
        return Err("Le déplacement IMAP a réussi, mais le serveur ne permet pas de retrouver le nouveau UID (Message-ID invalide). Actualisez le dossier.".into());
    }
    let search_value = message_id.replace('\\', "\\\\").replace('"', "\\\"");
    if let Err(error) = session.select(&encoded_destination_folder).await {
        let _ = session.logout().await;
        return Err(format!(
            "Message déplacé, mais impossible de relire « {} » : {}",
            destination_folder, error
        ));
    }
    let matches = match session
        .uid_search(format!("HEADER Message-ID \"{}\"", search_value))
        .await
    {
        Ok(matches) => matches,
        Err(_error) => {
            // Fallback: use original UID if search fails
            let _ = session.logout().await;
            return Ok(uid.to_string());
        }
    };
    let destination_uid = match matches.into_iter().max() {
        Some(uid_val) => uid_val.to_string(),
        None => {
            // Fallback: use original UID if Message-ID not found
            let _ = session.logout().await;
            return Ok(uid.to_string());
        }
    };
    let _ = session.logout().await;
    Ok(destination_uid)
}

pub(crate) async fn special_mailbox(
    account_id: &str,
    special: &str,
    fallback: &[&str],
    missing_error: &str,
) -> Result<String, String> {
    let mut session = connect_authenticated_imap(account_id).await?;
    let mut stream = session
        .list(None, Some("*"))
        .await
        .map_err(|e| e.to_string())?;
    let mut names = Vec::new();
    while let Some(name) = stream.try_next().await.map_err(|e| e.to_string())? {
        names.push(name);
    }
    let selected = if special.is_empty() {
        names
            .iter()
            .find(|name| name.name().eq_ignore_ascii_case("INBOX"))
            .map(|name| decode_imap_mailbox(name.name()))
            .ok_or_else(|| missing_error.to_owned())
    } else {
        select_special_mailbox(&names, special, fallback).ok_or_else(|| missing_error.to_owned())
    };
    drop(stream);
    session.logout().await.map_err(|e| {
        format!(
            "Déconnexion IMAP après recherche du dossier impossible : {}",
            e
        )
    })?;
    selected
}

pub async fn move_imap_message_to_trash(
    account_id: &str,
    uid: &str,
    message_id: &str,
    source_folder: &str,
) -> Result<(String, String), String> {
    let trash = special_mailbox(
        account_id,
        "trash",
        &["trash", "corbeille", "deleted items", "deleted messages"],
        "Aucun dossier Corbeille n'a été trouvé sur ce compte IMAP.",
    )
    .await?;
    let destination_uid =
        move_imap_message(account_id, uid, message_id, source_folder, &trash).await?;
    Ok((trash, destination_uid))
}

pub async fn move_imap_message_to_archive(
    account_id: &str,
    uid: &str,
    message_id: &str,
    source_folder: &str,
) -> Result<(String, String), String> {
    let archive = special_mailbox(
        account_id,
        "archive",
        &["archive", "archives"],
        "Aucun dossier Archives n'a été trouvé sur ce compte IMAP.",
    )
    .await?;
    let destination_uid =
        move_imap_message(account_id, uid, message_id, source_folder, &archive).await?;
    Ok((archive, destination_uid))
}

pub async fn restore_imap_message(
    account_id: &str,
    uid: &str,
    message_id: &str,
    source_folder: &str,
) -> Result<(String, String), String> {
    let inbox = special_mailbox(
        account_id,
        "",
        &["inbox"],
        "La boîte de réception est introuvable sur ce compte IMAP.",
    )
    .await?;
    let destination_uid =
        move_imap_message(account_id, uid, message_id, source_folder, &inbox).await?;
    Ok((inbox, destination_uid))
}

pub async fn update_imap_flags(
    account_id: &str,
    uid: &str,
    source_folder: &str,
    action: &str,
) -> Result<(), String> {
    if uid.is_empty() || !uid.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("Identifiant IMAP du message invalide.".into());
    }
    let flags = match action {
        "read" => "+FLAGS.SILENT (\\Seen)",
        "unread" => "-FLAGS.SILENT (\\Seen)",
        "star" => "+FLAGS.SILENT (\\Flagged)",
        "unstar" => "-FLAGS.SILENT (\\Flagged)",
        _ => return Err("Action IMAP inconnue.".into()),
    };
    let mut session = connect_authenticated_imap(account_id).await?;
    session
        .select(&encode_imap_mailbox(source_folder))
        .await
        .map_err(|e| format!("Impossible d'ouvrir « {} » : {}", source_folder, e))?;
    let updates = session
        .uid_store(uid, flags)
        .await
        .map_err(|e| format!("Mise à jour des indicateurs IMAP impossible : {}", e))?;
    updates
        .try_collect::<Vec<_>>()
        .await
        .map_err(|e| format!("Confirmation de mise à jour IMAP impossible : {}", e))?;
    let _ = session.logout().await;
    Ok(())
}

pub async fn delete_imap_message_permanently(
    account_id: &str,
    uid: &str,
    folder: &str,
) -> Result<(), String> {
    if uid.is_empty() || !uid.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("Identifiant IMAP du message invalide.".into());
    }
    let mut session = connect_authenticated_imap(account_id).await?;
    let encoded_folder = encode_imap_mailbox(folder);
    session
        .select(&encoded_folder)
        .await
        .map_err(|e| format!("Impossible d'ouvrir le dossier « {} » : {}", folder, e))?;
    let updates = session
        .uid_store(uid, "+FLAGS (\\Deleted)")
        .await
        .map_err(|e| format!("Marquage de suppression définitive impossible : {}", e))?;
    updates
        .try_collect::<Vec<_>>()
        .await
        .map_err(|e| format!("Confirmation de marquage de suppression impossible : {}", e))?;
    let expunges = session
        .expunge()
        .await
        .map_err(|e| format!("Purge IMAP (expunge) impossible : {}", e))?;
    expunges
        .try_collect::<Vec<_>>()
        .await
        .map_err(|e| format!("Confirmation de purge IMAP impossible : {}", e))?;
    let _ = session.logout().await;
    Ok(())
}

fn resolve_imap_mailbox_for_sync(
    folder: &str,
    mailbox_names: &[async_imap::types::Name],
) -> (String, String, bool, Vec<String>) {
    let imap_folder = match folder {
        "Envoyés" | "Messages envoyés" | "SENT" | "Sent" => {
            select_sent_mailbox(mailbox_names).unwrap_or_else(|| "Sent".to_owned())
        }
        "Corbeille" | "TRASH" | "Trash" => {
            select_trash_mailbox(mailbox_names).unwrap_or_else(|| "Trash".to_owned())
        }
        "Archivés" | "Archives" | "ARCHIVE" => select_special_mailbox(
            mailbox_names,
            "archive",
            &[
                "archive",
                "archives",
                "[gmail]/all mail",
                "[gmail]/tous les messages",
            ],
        )
        .map(|archive| format!("__AURAMAIL_ARCHIVE__:{archive}"))
        .unwrap_or_else(|| "INBOX".to_owned()),
        "Tout le courrier" | "Tous" => "__AURAMAIL_ALL__".to_owned(),
        "Boîte de réception" | "Non lus" | "Favoris" | "" => "INBOX".to_owned(),
        "Spam" | "Indésirables" => select_special_mailbox(
            mailbox_names,
            "junk",
            &[
                "[gmail]/spam",
                "spam",
                "junk",
                "courrier indésirable",
                "indésirables",
            ],
        )
        .unwrap_or_default(),
        "Brouillons" | "Drafts" | "DRAFTS" => select_special_mailbox(
            mailbox_names,
            "drafts",
            &[
                "drafts",
                "brouillons",
                "draft",
                "brouillon",
                "inbox.drafts",
                "inbox.brouillons",
                "[gmail]/drafts",
                "[gmail]/brouillons",
            ],
        )
        .unwrap_or_default(),
        other
            if other.eq_ignore_ascii_case("INBOX")
                || other.eq_ignore_ascii_case("boîte de réception") =>
        {
            "INBOX".to_owned()
        }
        other => mailbox_names
            .iter()
            .find(|name| decode_imap_mailbox(name.name()).eq_ignore_ascii_case(other))
            .map(|name| decode_imap_mailbox(name.name()))
            .unwrap_or_else(|| other.to_owned()),
    };

    let is_all_mail = matches!(folder, "Tout le courrier" | "Tous");
    let (stored_folder, imap_mailbox) =
        if let Some(archive) = imap_folder.strip_prefix("__AURAMAIL_ARCHIVE__:") {
            ("Archive".to_owned(), archive.to_owned())
        } else if imap_folder == "__AURAMAIL_ALL__" {
            ("Tout le courrier".to_owned(), String::new())
        } else {
            (imap_folder.clone(), imap_folder.clone())
        };
    let stored_folder = stored_folder.replace('\'', "''");

    let mut mailboxes_to_sync = if is_all_mail && imap_mailbox.is_empty() {
        mailbox_names
            .iter()
            .filter_map(|name| {
                if name.attributes().iter().any(|attribute| {
                    matches!(
                        attribute,
                        async_imap::types::NameAttribute::NoSelect
                            | async_imap::types::NameAttribute::Junk
                            | async_imap::types::NameAttribute::Trash
                            | async_imap::types::NameAttribute::Drafts
                            | async_imap::types::NameAttribute::All
                    )
                }) {
                    return None;
                }
                let mailbox_name = decode_imap_mailbox(name.name());
                (!is_excluded_from_all_mail(&mailbox_name)).then_some(mailbox_name)
            })
            .collect::<Vec<_>>()
    } else if imap_mailbox.is_empty() {
        Vec::new()
    } else {
        vec![imap_mailbox]
    };

    mailboxes_to_sync.sort_by_key(|mailbox| {
        if mailbox.eq_ignore_ascii_case("INBOX") {
            0
        } else {
            1
        }
    });

    (stored_folder, imap_folder, is_all_mail, mailboxes_to_sync)
}

fn persist_fetched_imap_messages(
    tx: &rusqlite::Transaction<'_>,
    account_id: &str,
    mailbox_name: &str,
    stored_folder_base: &str,
    is_all_mail: bool,
    messages: Vec<async_imap::types::Fetch>,
    seen_message_ids: &mut HashSet<String>,
) -> Result<u32, String> {
    let mut inserted = 0u32;
    for msg in messages {
        let uid = msg.uid.unwrap_or(0);
        let is_read = msg
            .flags()
            .any(|f| matches!(f, async_imap::types::Flag::Seen));
        let is_starred = msg
            .flags()
            .any(|f| matches!(f, async_imap::types::Flag::Flagged));

        if let Some(body) = msg.body() {
            if let Some(parsed) = mail_parser::MessageParser::default().parse(body) {
                let from_name = parsed
                    .from()
                    .and_then(|f| f.first())
                    .and_then(|a| a.name().map(str::to_string));
                let from_address = parsed
                    .from()
                    .and_then(|f| f.first())
                    .and_then(|a| a.address())
                    .map(str::to_string)
                    .unwrap_or_else(|| "inconnu@serveur.com".to_string());
                let to_addresses = parsed
                    .to()
                    .map(|t| {
                        t.iter()
                            .filter_map(|a| a.address().map(str::to_string))
                            .collect::<Vec<_>>()
                            .join(", ")
                    })
                    .unwrap_or_default();
                let subject = parsed.subject().map(str::to_string);
                let date = parsed
                    .date()
                    .map(|d| d.to_rfc3339())
                    .unwrap_or_else(|| chrono::Utc::now().to_rfc3339());
                let body_plain = if parsed.text_body_count() > 0 {
                    let mut parts = Vec::new();
                    for i in 0..parsed.text_body_count() {
                        if let Some(t) = parsed.body_text(i) {
                            let s = t.trim();
                            if !s.is_empty() {
                                parts.push(s.to_string());
                            }
                        }
                    }
                    if parts.is_empty() {
                        parsed.body_text(0).map(|s| s.to_string())
                    } else {
                        Some(parts.join("\n\n"))
                    }
                } else {
                    parsed.body_text(0).map(|s| s.to_string())
                };

                let raw_html = if parsed.html_body_count() > 0 {
                    let mut parts = Vec::new();
                    for i in 0..parsed.html_body_count() {
                        if let Some(h) = parsed.body_html(i) {
                            let s = h.trim();
                            if !s.is_empty() {
                                parts.push(s.to_string());
                            }
                        }
                    }
                    if parts.is_empty() {
                        parsed.body_html(0).map(|s| s.to_string())
                    } else {
                        Some(parts.join("<br/><br/>"))
                    }
                } else {
                    parsed.body_html(0).map(|s| s.to_string())
                };

                let body_html = match raw_html {
                    Some(h) if !h.trim().is_empty() => Some(h),
                    _ => {
                        if let Some(ref p) = body_plain {
                            let p_trimmed = p.trim_start();
                            if p_trimmed.starts_with("<!DOCTYPE")
                                || p_trimmed.starts_with("<html")
                                || p_trimmed.starts_with("<body")
                                || p_trimmed.contains("<div")
                                || p_trimmed.contains("<p>")
                                || p_trimmed.contains("<table")
                            {
                                Some(p.clone())
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    }
                };

                let snippet = body_plain
                    .as_ref()
                    .map(|p| {
                        let clean = p.replace('\n', " ").trim().to_string();
                        if clean.chars().count() > 120 {
                            clean.chars().take(120).collect::<String>() + "..."
                        } else {
                            clean
                        }
                    })
                    .or_else(|| {
                        body_html.as_ref().map(|h| {
                            let mut in_tag = false;
                            let mut clean = String::new();
                            for c in h.chars() {
                                if c == '<' {
                                    in_tag = true;
                                } else if c == '>' {
                                    in_tag = false;
                                    clean.push(' ');
                                } else if !in_tag {
                                    clean.push(c);
                                }
                            }
                            let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
                            if clean.chars().count() > 120 {
                                clean.chars().take(120).collect::<String>() + "..."
                            } else {
                                clean
                            }
                        })
                    });
                let message_id = parsed
                    .message_id()
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("<msg-{}@auramail.local>", uid));
                let email_id = format!(
                    "{}:{}:msg-{}",
                    account_id,
                    encode_imap_id_component(mailbox_name),
                    uid
                );
                let unique_message_key = if message_id.starts_with("<msg-")
                    && message_id.ends_with("@auramail.local>")
                {
                    email_id.clone()
                } else {
                    message_id.clone()
                };
                if is_all_mail && !seen_message_ids.insert(unique_message_key) {
                    continue;
                }
                let stored_folder = if is_all_mail {
                    mailbox_name.replace('\'', "''")
                } else {
                    stored_folder_base.to_string()
                };
                let stable_message_id = message_id.clone();
                let legacy_email_id = format!("{}:{}:msg-{}", account_id, mailbox_name, uid);
                if legacy_email_id != email_id {
                    tx.execute(
                        "DELETE FROM emails WHERE id = ?1 AND account_id = ?2",
                        params![legacy_email_id, account_id],
                    )
                    .map_err(|error| {
                        format!("Migration du cache d’un message IMAP impossible : {error}")
                    })?;
                }

                let extracted_attachments = extract_attachments_from_message(&parsed);
                let has_regular_attachments = extracted_attachments.iter().any(|a| !a.is_inline);
                let has_attachments = has_regular_attachments || parsed.attachment_count() > 0;

                tx.execute(
                    r#"
                    INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, body_html, snippet, is_read, is_starred, has_attachments)
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
                    ON CONFLICT(id) DO UPDATE SET account_id=excluded.account_id, folder=excluded.folder, message_id=excluded.message_id, thread_id=excluded.thread_id, from_name=excluded.from_name, from_address=excluded.from_address, to_addresses=excluded.to_addresses, subject=excluded.subject, date=excluded.date, body_plain=excluded.body_plain, body_html=excluded.body_html, snippet=excluded.snippet, is_read=excluded.is_read, is_starred=excluded.is_starred, has_attachments=excluded.has_attachments
                    "#,
                    params![
                        email_id,
                        account_id,
                        stored_folder,
                        stable_message_id,
                        email_id,
                        from_name,
                        from_address,
                        to_addresses,
                        subject,
                        date,
                        body_plain,
                        body_html,
                        snippet,
                        if is_read { 1 } else { 0 },
                        if is_starred { 1 } else { 0 },
                        if has_attachments { 1 } else { 0 },
                    ],
                )
                .map_err(|error| format!("Enregistrement d’un message IMAP impossible : {error}"))?;

                tx.execute(
                    "DELETE FROM email_attachments WHERE email_id = ?1",
                    params![email_id],
                )
                .map_err(|error| {
                    format!("Nettoyage des pièces jointes obsolètes impossible : {error}")
                })?;

                for att in &extracted_attachments {
                    let att_id = format!("{}:{}", email_id, att.part_id);
                    tx.execute(
                        r#"
                        INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, content_id, transfer_encoding, is_inline)
                        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                        ON CONFLICT(id) DO UPDATE SET
                            filename=excluded.filename,
                            mime_type=excluded.mime_type,
                            size=excluded.size,
                            content_id=excluded.content_id,
                            transfer_encoding=excluded.transfer_encoding,
                            is_inline=excluded.is_inline
                        "#,
                        params![
                            att_id,
                            email_id,
                            account_id,
                            att.part_id,
                            att.filename,
                            att.mime_type,
                            att.size as i64,
                            att.content_id,
                            att.transfer_encoding,
                            if att.is_inline { 1 } else { 0 },
                        ],
                    )
                    .map_err(|error| {
                        format!("Enregistrement de la pièce jointe impossible : {error}")
                    })?;
                }
                inserted += 1;
            }
        }
    }
    Ok(inserted)
}

pub async fn sync_imap_folder(account_id: &str, folder: &str, limit: u32) -> Result<u32, String> {
    let mut session = connect_authenticated_imap(account_id).await?;

    let mailbox_names = {
        let mut stream = session
            .list(None, Some("*"))
            .await
            .map_err(|e| format!("Lecture des dossiers IMAP impossible : {}", e))?;
        let mut names = Vec::new();
        while let Some(name) = stream
            .try_next()
            .await
            .map_err(|e| format!("Lecture des dossiers IMAP impossible : {}", e))?
        {
            names.push(name);
        }
        names
    };
    let (stored_folder, imap_folder, is_all_mail, mailboxes_to_sync) =
        resolve_imap_mailbox_for_sync(folder, &mailbox_names);
    let has_virtual_all_mail = is_all_mail && imap_folder == "__AURAMAIL_ALL__";
    if mailboxes_to_sync.is_empty() {
        let _ = session.logout().await;
        return Ok(0);
    }

    let mut messages_to_fetch = Vec::new();
    let mut mailbox_failures = Vec::new();
    let mut mailbox_notices = Vec::new();
    let mut synced_states = Vec::new();
    let mut deleted_cached_ids = Vec::new();
    let mut cached_flag_updates = Vec::new();
    for mailbox_name in mailboxes_to_sync {
        let mailbox = match session.select(&encode_imap_mailbox(&mailbox_name)).await {
            Ok(mailbox) => mailbox,
            Err(error) if has_virtual_all_mail => {
                mailbox_failures.push(format!("{mailbox_name} : {error}"));
                continue;
            }
            Err(error) => {
                let _ = session.logout().await;
                return Err(format!(
                    "Impossible d’ouvrir le dossier IMAP « {} » : {}",
                    mailbox_name, error
                ));
            }
        };
        let Some(uid_validity) = mailbox.uid_validity else {
            mailbox_failures.push(format!("{mailbox_name} : le serveur ne fournit pas UIDVALIDITY; synchronisation incrémentale sûre impossible"));
            continue;
        };
        let next_uid = mailbox.uid_next.unwrap_or(1);
        let conn = match open_db() {
            Ok(conn) => conn,
            Err(error) => {
                let _ = session.logout().await;
                return Err(error);
            }
        };
        let previous_state = conn.query_row(
            "SELECT uid_validity, next_uid FROM imap_sync_state WHERE account_id = ?1 AND folder = ?2",
            params![account_id, mailbox_name],
            |row| Ok((row.get::<_, u32>(0)?, row.get::<_, u32>(1)?)),
        ).optional().map_err(|error| format!("Lecture de l’état IMAP de « {mailbox_name} » impossible : {error}"))?;
        drop(conn);
        let uid_validity_changed =
            previous_state.is_some_and(|(previous_validity, _)| previous_validity != uid_validity);
        let previous_next_uid = previous_state.map(|(_, next)| next).unwrap_or(1);
        let lower_uid = if uid_validity_changed {
            1
        } else {
            previous_next_uid
        };
        if uid_validity_changed {
            mailbox_notices.push(format!("{mailbox_name} : UIDVALIDITY a changé; le dossier est resynchronisé depuis son début"));
        }
        let present_uids = if mailbox.exists == 0 {
            HashSet::new()
        } else {
            match session.uid_search("ALL").await {
                Ok(uids) => uids,
                Err(error) => {
                    let _ = session.logout().await;
                    return Err(format!(
                        "Recherche des UID dans « {} » impossible : {}",
                        mailbox_name, error
                    ));
                }
            }
        };
        let cache_folder = if is_all_mail {
            mailbox_name.as_str()
        } else {
            stored_folder.as_str()
        };
        let cached_emails = {
            let conn = open_db()?;
            let mut statement = conn
                .prepare("SELECT id FROM emails WHERE account_id = ?1 AND folder = ?2")
                .map_err(|error| {
                    format!("Lecture du cache IMAP de « {mailbox_name} » impossible : {error}")
                })?;
            let rows = statement
                .query_map(params![account_id, cache_folder], |row| {
                    row.get::<_, String>(0)
                })
                .map_err(|error| {
                    format!("Lecture du cache IMAP de « {mailbox_name} » impossible : {error}")
                })?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|error| {
                format!("Lecture du cache IMAP de « {mailbox_name} » impossible : {error}")
            })?
        };
        let uid_validity_matches =
            previous_state.is_some_and(|(previous_validity, _)| previous_validity == uid_validity);
        let (deleted_ids, mut cached_uids) = partition_cached_imap_ids(
            cached_emails,
            account_id,
            &mailbox_name,
            &present_uids,
            uid_validity_matches,
        );
        deleted_cached_ids.extend(deleted_ids);
        cached_uids.sort_unstable_by_key(|(_, uid)| *uid);
        let cached_uid_set: HashSet<u32> = cached_uids.iter().map(|(_, uid)| *uid).collect();

        for chunk in cached_uids.chunks(500) {
            let uid_set = chunk
                .iter()
                .map(|(_, uid)| uid.to_string())
                .collect::<Vec<_>>()
                .join(",");
            let flag_result = match session.uid_fetch(uid_set, "(UID FLAGS)").await {
                Ok(stream) => stream
                    .try_collect::<Vec<_>>()
                    .await
                    .map_err(|error| error.to_string()),
                Err(error) => Err(error.to_string()),
            };
            match flag_result {
                Ok(messages) => {
                    let flags_by_uid = messages
                        .iter()
                        .filter_map(|message| {
                            message.uid.map(|uid| {
                                let is_read = message
                                    .flags()
                                    .any(|flag| matches!(flag, async_imap::types::Flag::Seen));
                                let is_starred = message
                                    .flags()
                                    .any(|flag| matches!(flag, async_imap::types::Flag::Flagged));
                                (uid, (is_read, is_starred))
                            })
                        })
                        .collect::<std::collections::HashMap<u32, (bool, bool)>>();
                    for (email_id, uid) in chunk {
                        if let Some((is_read, is_starred)) = flags_by_uid.get(uid) {
                            cached_flag_updates.push((email_id.clone(), *is_read, *is_starred));
                        }
                    }
                }
                Err(error) => mailbox_failures.push(format!(
                    "{mailbox_name} : lecture des indicateurs IMAP impossible : {error}"
                )),
            }
        }
        let mut forward_uids: Vec<u32> = present_uids
            .iter()
            .copied()
            .filter(|uid| *uid >= lower_uid)
            .collect();
        forward_uids.sort_unstable();
        let is_initial_sync = previous_state.is_none() || uid_validity_changed;
        let has_more_uids_after_batch =
            !is_initial_sync && limit > 0 && forward_uids.len() > limit as usize;
        if limit > 0 && forward_uids.len() > limit as usize {
            if is_initial_sync {
                let skip = forward_uids.len() - limit as usize;
                forward_uids.drain(0..skip);
            } else {
                forward_uids.truncate(limit as usize);
            }
        }

        // Backfill missing messages if local cache has fewer than `limit` and server has older uncached UIDs
        let mut backfill_uids: Vec<u32> = Vec::new();
        let effective_cached_count = if uid_validity_changed {
            0
        } else {
            cached_uid_set.len()
        };
        if !is_initial_sync
            && !has_more_uids_after_batch
            && limit > 0
            && effective_cached_count + forward_uids.len() < limit as usize
        {
            let needed = limit as usize - (effective_cached_count + forward_uids.len());
            let mut missing: Vec<u32> = present_uids
                .iter()
                .copied()
                .filter(|uid| *uid < lower_uid && !cached_uid_set.contains(uid))
                .collect();
            missing.sort_unstable_by(|a, b| b.cmp(a));
            missing.truncate(needed);
            backfill_uids = missing;
        }

        let mut fetch_uids = forward_uids.clone();
        fetch_uids.extend(backfill_uids.iter().copied());
        fetch_uids.sort_unstable();

        if fetch_uids.is_empty() {
            let reset_folder = if uid_validity_changed {
                if is_all_mail {
                    mailbox_name.clone()
                } else {
                    stored_folder.clone()
                }
            } else {
                String::new()
            };
            let cursor = if uid_validity_changed {
                next_uid
            } else {
                previous_next_uid
            };
            synced_states.push((mailbox_name.clone(), uid_validity, cursor, reset_folder));
            continue;
        }

        let mut all_fetched = Vec::new();
        let mut fetch_err: Option<String> = None;
        for uid_chunk in fetch_uids.chunks(50) {
            let uid_set = uid_chunk
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(",");
            match session
                .uid_fetch(uid_set, "(UID RFC822.SIZE BODY.PEEK[] FLAGS)")
                .await
            {
                Ok(stream) => match stream.try_collect::<Vec<_>>().await {
                    Ok(batch) => all_fetched.extend(batch),
                    Err(error) => {
                        fetch_err = Some(error.to_string());
                        break;
                    }
                },
                Err(error) => {
                    fetch_err = Some(error.to_string());
                    break;
                }
            }
        }

        match fetch_err {
            None => {
                let fetched_uids = all_fetched
                    .iter()
                    .filter_map(|message| message.uid)
                    .collect::<HashSet<_>>();
                let cursor = if forward_uids.is_empty() {
                    previous_next_uid
                } else {
                    next_uid_cursor(
                        &forward_uids,
                        &fetched_uids,
                        next_uid,
                        has_more_uids_after_batch,
                        previous_next_uid,
                    )
                };
                let reset_folder = if uid_validity_changed {
                    if is_all_mail {
                        mailbox_name.clone()
                    } else {
                        stored_folder.clone()
                    }
                } else {
                    String::new()
                };
                messages_to_fetch.push((mailbox_name.clone(), all_fetched));
                synced_states.push((mailbox_name, uid_validity, cursor, reset_folder));
            }
            Some(error) if has_virtual_all_mail => {
                mailbox_failures.push(format!("{mailbox_name} : {error}"));
            }
            Some(error) => {
                let _ = session.logout().await;
                return Err(format!(
                    "Lecture des messages du dossier « {} » impossible : {}",
                    mailbox_name, error
                ));
            }
        }
    }
    if messages_to_fetch.is_empty() && !mailbox_failures.is_empty() {
        let _ = session.logout().await;
        return Err(format!(
            "Impossible d’ouvrir les dossiers de courrier : {}",
            mailbox_failures.join("; ")
        ));
    }
    let inserted = {
        let conn = open_db()?;
        let tx = conn.unchecked_transaction().map_err(|e| {
            format!("Démarrage de la transaction de synchronisation impossible : {e}")
        })?;
        for (_, _, _, reset_folder) in &synced_states {
            if !reset_folder.is_empty() {
                tx.execute(
                    "DELETE FROM emails WHERE account_id = ?1 AND folder = ?2",
                    params![account_id, reset_folder],
                )
                .map_err(|error| {
                    format!(
                        "Nettoyage du cache obsolète de « {reset_folder} » impossible : {error}"
                    )
                })?;
            }
        }
        for email_id in &deleted_cached_ids {
            tx.execute(
                "DELETE FROM emails WHERE account_id = ?1 AND id = ?2",
                params![account_id, email_id],
            )
            .map_err(|error| {
                format!("Suppression d’un message absent du dossier IMAP impossible : {error}")
            })?;
        }
        for (email_id, is_read, is_starred) in &cached_flag_updates {
            tx.execute(
                "UPDATE emails SET is_read = ?1, is_starred = ?2 WHERE account_id = ?3 AND id = ?4",
                params![
                    if *is_read { 1 } else { 0 },
                    if *is_starred { 1 } else { 0 },
                    account_id,
                    email_id
                ],
            )
            .map_err(|error| {
                format!("Mise à jour des indicateurs IMAP en cache impossible : {error}")
            })?;
        }
        let mut inserted = 0;
        let mut seen_message_ids = HashSet::new();
        for (mailbox_name, messages) in messages_to_fetch {
            inserted += persist_fetched_imap_messages(
                &tx,
                account_id,
                &mailbox_name,
                &stored_folder,
                is_all_mail,
                messages,
                &mut seen_message_ids,
            )?;
        }
        for (mailbox_name, uid_validity, next_uid, _) in &synced_states {
            tx.execute(
                "INSERT INTO imap_sync_state (account_id, folder, uid_validity, next_uid, synced_at) VALUES (?1, ?2, ?3, ?4, CURRENT_TIMESTAMP) ON CONFLICT(account_id, folder) DO UPDATE SET uid_validity = excluded.uid_validity, next_uid = excluded.next_uid, synced_at = excluded.synced_at",
                params![account_id, mailbox_name, uid_validity, next_uid],
            ).map_err(|error| format!("Enregistrement de l’état IMAP de « {mailbox_name} » impossible : {error}"))?;
        }
        tx.commit().map_err(|error| {
            format!("Validation de la synchronisation IMAP impossible : {error}")
        })?;
        if inserted > 0 {
            crate::ai_triage::spawn_background_auradecision_triage(account_id.to_string(), None);
        }
        inserted
    };
    let _ = session.logout().await;
    if !mailbox_failures.is_empty() {
        return Err(format!(
            "Synchronisation partielle : {}",
            mailbox_failures.join("; ")
        ));
    }
    if !mailbox_notices.is_empty() {
        return Err(mailbox_notices.join("; "));
    }
    Ok(inserted)
}

pub async fn sync_older_imap_messages(
    account_id: &str,
    folder: &str,
    _current_count: u32,
    batch_size: u32,
) -> Result<u32, String> {
    let mut session = connect_authenticated_imap(account_id).await?;
    let mailbox_names = {
        let mut stream = session
            .list(None, Some("*"))
            .await
            .map_err(|e| format!("Lecture des dossiers IMAP impossible : {}", e))?;
        let mut names = Vec::new();
        while let Some(name) = stream
            .try_next()
            .await
            .map_err(|e| format!("Lecture des dossiers IMAP impossible : {}", e))?
        {
            names.push(name);
        }
        names
    };
    let (stored_folder, imap_folder, is_all_mail, mailboxes_to_sync) =
        resolve_imap_mailbox_for_sync(folder, &mailbox_names);
    let has_virtual_all_mail = is_all_mail && imap_folder == "__AURAMAIL_ALL__";
    if mailboxes_to_sync.is_empty() {
        let _ = session.logout().await;
        return Ok(0);
    }

    let target_batch = batch_size.clamp(1, 200) as usize;
    let mut remaining = target_batch;
    let mut messages_to_fetch = Vec::new();

    for mailbox_name in mailboxes_to_sync {
        if remaining == 0 {
            break;
        }
        let mailbox = match session.select(&encode_imap_mailbox(&mailbox_name)).await {
            Ok(mailbox) => mailbox,
            Err(_) if has_virtual_all_mail => continue,
            Err(error) => {
                let _ = session.logout().await;
                return Err(format!(
                    "Impossible d’ouvrir le dossier IMAP « {} » : {}",
                    mailbox_name, error
                ));
            }
        };
        if mailbox.exists == 0 {
            continue;
        }
        let present_uids = match session.uid_search("ALL").await {
            Ok(uids) => uids,
            Err(error) => {
                let _ = session.logout().await;
                return Err(format!(
                    "Recherche des UID dans « {} » impossible : {}",
                    mailbox_name, error
                ));
            }
        };

        let cache_folder = if is_all_mail {
            mailbox_name.as_str()
        } else {
            stored_folder.as_str()
        };
        let cached_emails = {
            let conn = open_db()?;
            let mut stmt = conn
                .prepare("SELECT id FROM emails WHERE account_id = ?1 AND folder = ?2")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![account_id, cache_folder], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        let encoded_prefix = format!(
            "{}:{}:msg-",
            account_id,
            encode_imap_id_component(&mailbox_name)
        );
        let legacy_prefix = format!("{}:{}:msg-", account_id, mailbox_name);
        let cached_uid_set: HashSet<u32> = cached_emails
            .iter()
            .filter_map(|id| {
                id.strip_prefix(&encoded_prefix)
                    .or_else(|| id.strip_prefix(&legacy_prefix))
                    .or_else(|| id.rsplit(":msg-").next())
                    .and_then(|s| s.parse::<u32>().ok())
            })
            .collect();

        let mut missing_uids: Vec<u32> = present_uids
            .into_iter()
            .filter(|uid| !cached_uid_set.contains(uid))
            .collect();
        missing_uids.sort_unstable_by(|a, b| b.cmp(a));
        missing_uids.truncate(remaining);
        if missing_uids.is_empty() {
            continue;
        }
        remaining = remaining.saturating_sub(missing_uids.len());
        missing_uids.sort_unstable();

        let mut all_fetched = Vec::new();
        for uid_chunk in missing_uids.chunks(50) {
            let uid_set = uid_chunk
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(",");
            let batch = session
                .uid_fetch(uid_set, "(UID RFC822.SIZE BODY.PEEK[] FLAGS)")
                .await
                .map_err(|e| format!("Lecture des anciens messages impossible : {}", e))?
                .try_collect::<Vec<_>>()
                .await
                .map_err(|e| format!("Lecture des anciens messages impossible : {}", e))?;
            all_fetched.extend(batch);
        }
        messages_to_fetch.push((mailbox_name, all_fetched));
    }

    let _ = session.logout().await;

    let inserted = {
        let conn = open_db()?;
        let tx = conn.unchecked_transaction().map_err(|e| {
            format!("Démarrage de la transaction historique impossible : {e}")
        })?;
        let mut inserted = 0u32;
        let mut seen_message_ids = HashSet::new();
        for (mailbox_name, messages) in messages_to_fetch {
            inserted += persist_fetched_imap_messages(
                &tx,
                account_id,
                &mailbox_name,
                &stored_folder,
                is_all_mail,
                messages,
                &mut seen_message_ids,
            )?;
        }
        tx.commit()
            .map_err(|e| format!("Validation de l’historique impossible : {e}"))?;
        if inserted > 0 {
            crate::ai_triage::spawn_background_auradecision_triage(account_id.to_string(), None);
        }
        inserted
    };
    Ok(inserted)
}

fn parse_imap_quota_response(raw: &str) -> Option<(u64, u64)> {
    for line in raw.lines() {
        let upper = line.to_ascii_uppercase();
        if let Some(pos) = upper.find("STORAGE ") {
            let rest = &line[pos + 8..];
            let nums: Vec<u64> = rest
                .split(|c: char| !c.is_ascii_digit())
                .filter(|s| !s.is_empty())
                .filter_map(|s| s.parse::<u64>().ok())
                .take(2)
                .collect();
            if nums.len() == 2 && nums[1] > 0 {
                return Some((nums[0].saturating_mul(1024), nums[1].saturating_mul(1024)));
            }
        }
    }
    None
}

pub async fn fetch_account_storage_quota(account_id: &str) -> Option<(u64, u64, String)> {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use std::time::Instant;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    static QUOTA_CACHE: OnceLock<Mutex<HashMap<String, (u64, u64, String, Instant)>>> =
        OnceLock::new();
    let cache = QUOTA_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some((used, limit, src, ts)) = guard.get(account_id) {
            if ts.elapsed() < Duration::from_secs(300) {
                return Some((*used, *limit, src.clone()));
            }
        }
    }

    let accounts = load_accounts_from_db().ok()?;
    let account = find_account(&accounts, account_id)?;
    let secret = get_account_password(&account.id, &account.email)?;

    // 1. If Google OAuth token is present, try Drive StorageQuota API first (fast, non-fatal fallback)
    if let AuthStrategy::XOAuth2 { ref access_token } = decide_auth_strategy(&secret) {
        if account.provider == "google" {
            if let Ok(client) = reqwest::Client::builder()
                .timeout(Duration::from_secs(4))
                .build()
            {
                if let Ok(resp) = client
                    .get("https://www.googleapis.com/drive/v3/about?fields=storageQuota")
                    .bearer_auth(access_token)
                    .send()
                    .await
                {
                    if resp.status().is_success() {
                        if let Ok(json) = resp.json::<serde_json::Value>().await {
                            let used = json["storageQuota"]["usage"]
                                .as_str()
                                .and_then(|s| s.parse::<u64>().ok());
                            let limit = json["storageQuota"]["limit"]
                                .as_str()
                                .and_then(|s| s.parse::<u64>().ok());
                            if let (Some(u), Some(l)) = (used, limit) {
                                if l > 0 {
                                    let res = (u, l, "Google".to_string());
                                    if let Ok(mut guard) = cache.lock() {
                                        guard.insert(
                                            account_id.to_string(),
                                            (res.0, res.1, res.2.clone(), Instant::now()),
                                        );
                                    }
                                    return Some(res);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Fallback: raw IMAP GETQUOTAROOT INBOX over TLS
    let host = if account.imap_host.trim().is_empty() {
        "imap.gmail.com"
    } else {
        account.imap_host.trim()
    };
    let port = if account.imap_port == 0 {
        993
    } else {
        account.imap_port
    };
    let tcp = tokio::time::timeout(Duration::from_secs(5), connect_tcp_ipv4_first(host, port))
        .await
        .ok()?
        .ok()?;
    let tls = TlsConnector::builder().build().ok()?;
    let tls_stream = tokio::time::timeout(
        Duration::from_secs(5),
        tokio_native_tls::TlsConnector::from(tls).connect(host, tcp),
    )
    .await
    .ok()?
    .ok()?;

    let (read_half, mut write_half) = tokio::io::split(tls_stream);
    let mut reader = BufReader::new(read_half);
    let mut line = String::new();
    let _ = tokio::time::timeout(Duration::from_secs(4), reader.read_line(&mut line))
        .await
        .ok()?
        .ok()?;

    let auth_cmd = match decide_auth_strategy(&secret) {
        AuthStrategy::XOAuth2 { access_token } => {
            let xoauth_raw = format!("user={}\x01auth=Bearer {}\x01\x01", account.email, access_token);
            let encoded = STANDARD.encode(xoauth_raw.as_bytes());
            format!("a1 AUTHENTICATE XOAUTH2 {encoded}\r\n")
        }
        AuthStrategy::PlainPassword { password } => {
            let esc_user = account.email.replace('\\', "\\\\").replace('"', "\\\"");
            let esc_pass = password.replace('\\', "\\\\").replace('"', "\\\"");
            format!("a1 LOGIN \"{esc_user}\" \"{esc_pass}\"\r\n")
        }
    };
    write_half.write_all(auth_cmd.as_bytes()).await.ok()?;
    write_half.flush().await.ok()?;

    let mut auth_ok = false;
    loop {
        line.clear();
        if tokio::time::timeout(Duration::from_secs(5), reader.read_line(&mut line))
            .await
            .ok()?
            .ok()?
            == 0
        {
            break;
        }
        if line.starts_with("a1 ") {
            auth_ok = line.to_ascii_uppercase().starts_with("A1 OK");
            break;
        }
    }
    if !auth_ok {
        return None;
    }

    write_half
        .write_all(b"a2 GETQUOTAROOT \"INBOX\"\r\n")
        .await
        .ok()?;
    write_half.flush().await.ok()?;

    let mut quota_buf = String::new();
    loop {
        line.clear();
        if tokio::time::timeout(Duration::from_secs(5), reader.read_line(&mut line))
            .await
            .ok()?
            .ok()?
            == 0
        {
            break;
        }
        quota_buf.push_str(&line);
        if line.starts_with("a2 ") {
            break;
        }
    }
    let _ = write_half.write_all(b"a3 LOGOUT\r\n").await;
    let _ = write_half.flush().await;

    let (used, limit) = parse_imap_quota_response(&quota_buf)?;
    let src = if account.provider == "google" {
        "Google"
    } else {
        "IMAP"
    }
    .to_string();
    if let Ok(mut guard) = cache.lock() {
        guard.insert(
            account_id.to_string(),
            (used, limit, src.clone(), Instant::now()),
        );
    }
    Some((used, limit, src))
}

pub(crate) fn imap_authentication_error(host: &str, server_error: &str) -> String {
    let normalized_host = host.to_ascii_lowercase();
    if normalized_host.contains("gmail.com") || normalized_host.contains("googlemail.com") {
        format!(
            "Échec d'authentification Gmail sur {} : {}. Vérifiez que l'accès IMAP est disponible, que l'identifiant est l'adresse Gmail complète et que le mot de passe d'application est toujours actif.",
            host, server_error
        )
    } else if normalized_host.contains("outlook") || normalized_host.contains("office365") {
        format!(
            "Échec d'authentification Microsoft sur {} : {}. Vérifiez l'identifiant et la méthode d'authentification autorisée par votre compte.",
            host, server_error
        )
    } else {
        format!(
            "Échec d'authentification IMAP auprès de {} : {}. Vérifiez votre identifiant et votre mot de passe.",
            host, server_error
        )
    }
}

pub async fn verify_imap_credentials(
    imap_host: &str,
    imap_port: u16,
    username: &str,
    password: &str,
) -> Result<(), String> {
    let host = if imap_host.trim().is_empty() {
        "imap.gmail.com"
    } else {
        imap_host.trim()
    };
    let port = if imap_port == 0 { 993 } else { imap_port };
    let clean_pass = crate::db_core::normalize_password(password);

    if clean_pass.is_empty() {
        return Err(
            "Le mot de passe (ou mot de passe d'application) ne peut pas être vide.".into(),
        );
    }

    let mut session = connect_imap_once(username, host, port, &clean_pass).await?;
    let _ = tokio::time::timeout(Duration::from_secs(2), session.logout()).await;
    Ok(())
}

pub async fn create_imap_folder(account_id: &str, folder_name: &str) -> Result<(), String> {
    let mut session = connect_authenticated_imap(account_id).await?;
    let encoded = encode_imap_mailbox(folder_name);
    session
        .create(&encoded)
        .await
        .map_err(|e| format!("Erreur création dossier IMAP {}: {}", folder_name, e))?;
    let _ = session.logout().await;
    Ok(())
}

pub async fn rename_imap_folder(
    account_id: &str,
    old_name: &str,
    new_name: &str,
) -> Result<(), String> {
    let mut session = connect_authenticated_imap(account_id).await?;
    let encoded_old = encode_imap_mailbox(old_name);
    let encoded_new = encode_imap_mailbox(new_name);
    session
        .rename(&encoded_old, &encoded_new)
        .await
        .map_err(|e| {
            format!(
                "Erreur renommage dossier IMAP de {} vers {}: {}",
                old_name, new_name, e
            )
        })?;
    let _ = session.logout().await;
    let conn = open_db()?;
    let _ = conn.execute(
        "UPDATE emails SET folder = ?1 WHERE account_id = ?2 AND folder = ?3",
        rusqlite::params![new_name, account_id, old_name],
    );
    Ok(())
}

pub async fn delete_imap_folder(account_id: &str, folder_name: &str) -> Result<(), String> {
    let mut session = connect_authenticated_imap(account_id).await?;
    let encoded = encode_imap_mailbox(folder_name);
    session
        .delete(&encoded)
        .await
        .map_err(|e| format!("Erreur suppression dossier IMAP {}: {}", folder_name, e))?;
    let _ = session.logout().await;
    let conn = open_db()?;
    let _ = conn.execute(
        "DELETE FROM emails WHERE account_id = ?1 AND folder = ?2",
        rusqlite::params![account_id, folder_name],
    );
    Ok(())
}

pub async fn start_imap_idle_listener<F>(
    account_id: &str,
    folder: &str,
    mut on_event: F,
) -> Result<(), String>
where
    F: FnMut() + Send + 'static,
{
    let mut session = connect_authenticated_imap(account_id).await?;
    let encoded = encode_imap_mailbox(folder);
    session.select(&encoded).await.map_err(|e| {
        format!(
            "Impossible de sélectionner le dossier {} pour IDLE : {}",
            folder, e
        )
    })?;

    let capabilities = session.capabilities().await.map_err(|e| e.to_string())?;
    if !capabilities.has_str("IDLE") {
        let _ = session.logout().await;
        return Err("Le serveur IMAP ne supporte pas l'extension IDLE.".to_string());
    }

    loop {
        let mut idle = session.idle();
        idle.init()
            .await
            .map_err(|e| format!("Échec init IDLE: {}", e))?;
        let (wait_fut, _interrupt) = idle.wait_with_timeout(Duration::from_secs(25 * 60));
        let idle_result = wait_fut.await;
        let next_session = idle
            .done()
            .await
            .map_err(|e| format!("Échec sortie IDLE: {}", e))?;
        session = next_session;

        match idle_result {
            Ok(async_imap::extensions::idle::IdleResponse::ManualInterrupt) => {
                break;
            }
            Ok(async_imap::extensions::idle::IdleResponse::Timeout) => {
                continue;
            }
            Ok(async_imap::extensions::idle::IdleResponse::NewData(_)) => {
                on_event();
            }
            Err(e) => {
                eprintln!("[IMAP IDLE] Erreur session: {}", e);
                break;
            }
        }
    }

    let _ = session.logout().await;
    Ok(())
}

#[cfg(test)]
mod imap_mailbox_tests {
    use super::{
        build_smtp_message, decide_auth_strategy, decode_imap_mailbox, encode_imap_mailbox,
        find_account, is_excluded_from_all_mail, next_uid_cursor, partition_cached_imap_ids,
        AuthStrategy,
    };
    use std::collections::HashSet;

    #[test]
    fn test_decide_auth_strategy_xoauth2() {
        assert_eq!(
            decide_auth_strategy("xoauth2:ya29.v-secret-token"),
            AuthStrategy::XOAuth2 {
                access_token: "ya29.v-secret-token".to_string()
            }
        );
        assert_eq!(
            decide_auth_strategy("  xoauth2:tok123  "),
            AuthStrategy::XOAuth2 {
                access_token: "tok123".to_string()
            }
        );
    }

    #[test]
    fn test_decide_auth_strategy_plain_password() {
        assert_eq!(
            decide_auth_strategy("my-secret-app-pwd"),
            AuthStrategy::PlainPassword {
                password: "my-secret-app-pwd".to_string()
            }
        );
        assert_eq!(
            decide_auth_strategy("  pwd_with_spaces  "),
            AuthStrategy::PlainPassword {
                password: "pwd_with_spaces".to_string()
            }
        );
    }

    #[test]
    fn account_lookup_never_falls_back_to_another_or_default_account() {
        let accounts = vec![crate::db_core::AccountRecord {
            id: "account-1".to_owned(),
            name: "First".to_owned(),
            email: "First@example.org".to_owned(),
            provider: "custom".to_owned(),
            imap_host: "imap.example.org".to_owned(),
            imap_port: 993,
            smtp_host: "smtp.example.org".to_owned(),
            smtp_port: 465,
            auth_type: "password".to_owned(),
            signature: String::new(),
        }];
        assert_eq!(
            find_account(&accounts, "account-1").map(|a| a.id.as_str()),
            Some("account-1")
        );
        assert_eq!(
            find_account(&accounts, "FIRST@example.org").map(|a| a.id.as_str()),
            Some("account-1")
        );
        assert!(find_account(&accounts, "missing-account").is_none());
        assert!(find_account(&accounts, "").is_none());
    }

    #[test]
    fn imap_message_parser_decodes_rfc2047_and_charset_encoded_accents() {
        let raw = b"From: Expediteur <sender@example.org>\r\nTo: me@example.org\r\nSubject: =?UTF-8?B?U3VqZXQgOiBkw6lqw6AgcmXDp3Ug4oCTIMOpdMOp?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n=C3=89l=C3=A9ments re=C3=A7us : caf=C3=A9, =C3=A9t=C3=A9.\r\n";
        let parsed = mail_parser::MessageParser::default()
            .parse(raw)
            .expect("Le message MIME accentué doit être décodé");
        assert_eq!(parsed.subject(), Some("Sujet : déjà reçu – été"));
        assert_eq!(
            parsed.body_text(0).as_deref().map(str::trim_end),
            Some("Éléments reçus : café, été.")
        );
    }

    #[test]
    fn smtp_message_round_trips_accents_in_subject_and_body() {
        let message = build_smtp_message(
            "expediteur@example.com",
            "destinataire@example.com",
            "Sujet : déjà reçu – été",
            "Éléments reçus : café, été, cœur.",
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        let formatted = message.formatted();
        assert!(formatted.is_ascii());
        let parsed = mail_parser::MessageParser::default()
            .parse(&formatted)
            .expect("Le message SMTP doit rester un message MIME valide");
        assert_eq!(parsed.subject(), Some("Sujet : déjà reçu – été"));
        assert_eq!(
            parsed.body_text(0).as_deref(),
            Some("Éléments reçus : café, été, cœur.")
        );
    }

    #[test]
    fn imap_cursor_never_skips_a_requested_uid_that_failed_to_fetch() {
        let requested = [10, 11, 15, 20];
        let fetched: HashSet<u32> = [10, 15, 20].into_iter().collect();
        assert_eq!(next_uid_cursor(&requested, &fetched, 21, false, 10), 11);

        let fetched: HashSet<u32> = [10, 11, 15, 20].into_iter().collect();
        assert_eq!(next_uid_cursor(&requested, &fetched, 21, false, 10), 21);
        assert_eq!(next_uid_cursor(&requested, &fetched, 21, true, 10), 21);

        let fetched: HashSet<u32> = HashSet::new();
        assert_eq!(next_uid_cursor(&requested, &fetched, 21, false, 10), 10);
    }

    #[test]
    fn cached_imap_ids_reconcile_deletions_only_with_matching_uid_validity() {
        let present: HashSet<u32> = [10, 12].into_iter().collect();
        let cached = vec![
            "account:Bo%C3%AEte%20de%20r%C3%A9ception:msg-10".to_owned(),
            "account:Bo%C3%AEte%20de%20r%C3%A9ception:msg-11".to_owned(),
            "account:Boîte de réception:msg-13".to_owned(),
            "account:another-folder:msg-14".to_owned(),
        ];

        let (deleted, active) = partition_cached_imap_ids(
            cached.clone(),
            "account",
            "Boîte de réception",
            &present,
            true,
        );
        assert_eq!(deleted, vec![cached[1].clone(), cached[2].clone()]);
        assert_eq!(active, vec![(cached[0].clone(), 10)]);

        let (deleted, active) =
            partition_cached_imap_ids(cached, "account", "Boîte de réception", &present, false);
        assert!(deleted.is_empty());
        assert!(active.is_empty());
    }

    #[test]
    fn modified_utf7_mailbox_names_round_trip_unicode_and_ampersands() {
        for name in [
            "INBOX",
            "Éléments envoyés",
            "Boîte & archives",
            "日本語/重要",
        ] {
            let encoded = encode_imap_mailbox(name);
            assert!(encoded.is_ascii());
            assert_eq!(decode_imap_mailbox(&encoded), name);
        }
        assert_eq!(
            encode_imap_mailbox("Boîte de réception"),
            "Bo&AO4-te de r&AOk-ception"
        );
        assert_eq!(
            decode_imap_mailbox("Bo&AO4-te de r&AOk-ception"),
            "Boîte de réception"
        );
        assert_eq!(decode_imap_mailbox("&ZeVnLIqe-"), "日本語");
    }

    #[test]
    fn modified_utf7_decode_preserves_plain_ascii_and_decodes_ampersand_escape() {
        assert_eq!(decode_imap_mailbox("INBOX/Sent&-Items"), "INBOX/Sent&Items");
    }

    #[test]
    fn all_mail_excludes_special_virtual_and_non_mail_folders_by_leaf_name() {
        for excluded in [
            "[Gmail]/All Mail",
            "INBOX.Trash",
            "Courrier/Indésirables",
            "Drafts",
            "Brouillons",
        ] {
            assert!(
                is_excluded_from_all_mail(excluded),
                "{excluded} must not appear in Tout le courrier"
            );
        }
        for included in ["INBOX", "Archive", "Éléments envoyés", "Projets/2026"] {
            assert!(
                !is_excluded_from_all_mail(included),
                "{included} is a real mail folder"
            );
        }
    }

    #[derive(Clone)]
    struct SimulatedMessage {
        uid: u32,
        flags: &'static str,
        raw: &'static str,
    }

    async fn serve_simulated_imap(
        stream: tokio::io::DuplexStream,
        snapshots: Vec<Vec<SimulatedMessage>>,
        command_log: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
    ) {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

        let (reader, mut writer) = tokio::io::split(stream);
        let mut reader = BufReader::new(reader);
        writer
            .write_all(b"* OK AuraMail deterministic test server ready\r\n")
            .await
            .unwrap();
        let mut selected = None;
        let mut line = String::new();
        while reader.read_line(&mut line).await.unwrap_or(0) > 0 {
            let request = line.trim_end_matches(['\r', '\n']).to_owned();
            line.clear();
            let Some((tag, command)) = request.split_once(' ') else {
                continue;
            };
            command_log.lock().unwrap().push(command.to_owned());
            let upper = command.to_ascii_uppercase();
            let mut response = String::new();
            if upper.starts_with("LOGIN ") {
                response.push_str(&format!("{tag} OK authenticated\r\n"));
            } else if upper.starts_with("SELECT ") {
                let index = selected.map_or(0, |previous: usize| previous + 1);
                selected = Some(index);
                let messages = &snapshots[index.min(snapshots.len() - 1)];
                let next_uid = messages
                    .iter()
                    .map(|message| message.uid)
                    .max()
                    .unwrap_or(0)
                    + 1;
                response.push_str(&format!(
                    "* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n* {} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 777] UIDs valid\r\n* OK [UIDNEXT {next_uid}] Predicted next UID\r\n{tag} OK [READ-WRITE] SELECT completed\r\n",
                    messages.len()
                ));
            } else if upper.starts_with("UID SEARCH ") {
                let messages = &snapshots[selected.unwrap()];
                let uids = messages
                    .iter()
                    .map(|message| message.uid.to_string())
                    .collect::<Vec<_>>()
                    .join(" ");
                response.push_str(&format!("* SEARCH {uids}\r\n{tag} OK SEARCH completed\r\n"));
            } else if upper.starts_with("UID FETCH ") {
                let messages = &snapshots[selected.unwrap()];
                let is_flags_only = upper.contains("(UID FLAGS)");
                let requested = command
                    .strip_prefix("UID FETCH ")
                    .unwrap()
                    .split_once(' ')
                    .unwrap()
                    .0
                    .split(',')
                    .filter_map(|uid| uid.parse::<u32>().ok())
                    .collect::<HashSet<_>>();
                for (sequence, message) in messages
                    .iter()
                    .filter(|message| requested.contains(&message.uid))
                    .enumerate()
                {
                    if is_flags_only {
                        response.push_str(&format!(
                            "* {} FETCH (UID {} FLAGS {})\r\n",
                            sequence + 1,
                            message.uid,
                            message.flags
                        ));
                    } else {
                        response.push_str(&format!(
                            "* {} FETCH (UID {} RFC822.SIZE {} BODY[] {{{}}}\r\n{} FLAGS {})\r\n",
                            sequence + 1,
                            message.uid,
                            message.raw.len(),
                            message.raw.len(),
                            message.raw,
                            message.flags
                        ));
                    }
                }
                response.push_str(&format!("{tag} OK FETCH completed\r\n"));
            } else if upper == "LOGOUT" {
                response.push_str(&format!(
                    "* BYE logging out\r\n{tag} OK LOGOUT completed\r\n"
                ));
                writer.write_all(response.as_bytes()).await.unwrap();
                let _ = writer.flush().await;
                break;
            } else {
                response.push_str(&format!("{tag} BAD unsupported simulated command\r\n"));
            }
            writer.write_all(response.as_bytes()).await.unwrap();
            writer.flush().await.unwrap();
        }
    }

    #[tokio::test]
    async fn simulated_imap_sync_reconciles_two_runs_flags_deletions_and_account_isolation() {
        use futures_util::TryStreamExt;
        use rusqlite::{params, Connection};
        use std::sync::{Arc, Mutex};

        let first_raw = "From: Alice <alice@example.org>\r\nTo: me@example.org\r\nSubject: Premier message\r\nMessage-ID: <first@example.org>\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nBonjour\r\n";
        let second_raw = "From: Bob <bob@example.org>\r\nTo: me@example.org\r\nSubject: Message à retirer\r\nMessage-ID: <second@example.org>\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nÀ supprimer\r\n";
        let new_raw = "From: Carol <carol@example.org>\r\nTo: me@example.org\r\nSubject: Nouveau message\r\nMessage-ID: <new@example.org>\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nArrivé hors ligne\r\n";
        let snapshots = vec![
            vec![
                SimulatedMessage {
                    uid: 10,
                    flags: "(\\Seen \\Flagged)",
                    raw: first_raw,
                },
                SimulatedMessage {
                    uid: 12,
                    flags: "()",
                    raw: second_raw,
                },
            ],
            vec![
                SimulatedMessage {
                    uid: 10,
                    flags: "()",
                    raw: first_raw,
                },
                SimulatedMessage {
                    uid: 14,
                    flags: "(\\Seen \\Flagged)",
                    raw: new_raw,
                },
            ],
        ];
        let command_log = Arc::new(Mutex::new(Vec::new()));
        let (client_stream, server_stream) = tokio::io::duplex(32 * 1024);
        let server_log = Arc::clone(&command_log);
        let server = tokio::spawn(serve_simulated_imap(
            server_stream,
            snapshots.clone(),
            server_log,
        ));
        let client = async_imap::Client::new(client_stream);
        let mut session = client
            .login("simulator@example.org", "not-a-real-secret")
            .await
            .unwrap();
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE cached (account_id TEXT NOT NULL, mailbox TEXT NOT NULL, uid_validity INTEGER NOT NULL, uid INTEGER NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, is_read INTEGER NOT NULL, is_starred INTEGER NOT NULL, PRIMARY KEY(account_id, mailbox, uid_validity, uid)); CREATE TABLE sync_state (account_id TEXT NOT NULL, mailbox TEXT NOT NULL, uid_validity INTEGER NOT NULL, next_uid INTEGER NOT NULL, PRIMARY KEY(account_id, mailbox));").unwrap();
        conn.execute("INSERT INTO cached VALUES ('other-account', 'INBOX', 777, 10, 'isolated', 'private', 1, 0)", []).unwrap();
        let account_id = "sim-account";
        let mailbox_name = "INBOX";
        let mut previous_next_uid = 1;
        for snapshot in &snapshots {
            let selected = session.select(mailbox_name).await.unwrap();
            let uid_validity = selected.uid_validity.unwrap();
            let server_next_uid = selected.uid_next.unwrap();
            let present_uids = session.uid_search("ALL").await.unwrap();
            let cached_ids = {
                let mut statement = conn.prepare("SELECT printf('%s:%s:msg-%d', account_id, mailbox, uid) FROM cached WHERE account_id=?1 AND mailbox=?2").unwrap();
                statement
                    .query_map(params![account_id, mailbox_name], |row| {
                        row.get::<_, String>(0)
                    })
                    .unwrap()
                    .collect::<Result<Vec<_>, _>>()
                    .unwrap()
            };
            let (deleted, cached_uids) = partition_cached_imap_ids(
                cached_ids,
                account_id,
                mailbox_name,
                &present_uids,
                true,
            );
            for id in deleted {
                let uid = id.rsplit_once(":msg-").unwrap().1.parse::<u32>().unwrap();
                conn.execute("DELETE FROM cached WHERE account_id=?1 AND mailbox=?2 AND uid_validity=?3 AND uid=?4", params![account_id, mailbox_name, uid_validity, uid]).unwrap();
            }
            let cached_uid_list = cached_uids
                .iter()
                .map(|(_, uid)| uid.to_string())
                .collect::<Vec<_>>()
                .join(",");
            if !cached_uid_list.is_empty() {
                let updates = session
                    .uid_fetch(&cached_uid_list, "(UID FLAGS)")
                    .await
                    .unwrap()
                    .try_collect::<Vec<_>>()
                    .await
                    .unwrap();
                for fetched in updates {
                    let uid = fetched.uid.unwrap();
                    let is_read = fetched
                        .flags()
                        .any(|flag| matches!(flag, async_imap::types::Flag::Seen));
                    let is_starred = fetched
                        .flags()
                        .any(|flag| matches!(flag, async_imap::types::Flag::Flagged));
                    conn.execute("UPDATE cached SET is_read=?1,is_starred=?2 WHERE account_id=?3 AND mailbox=?4 AND uid_validity=?5 AND uid=?6", params![is_read as i32, is_starred as i32, account_id, mailbox_name, uid_validity, uid]).unwrap();
                }
            }
            let lower_uid = previous_next_uid;
            let mut ordered_uids = present_uids
                .iter()
                .copied()
                .filter(|uid| *uid >= lower_uid)
                .collect::<Vec<_>>();
            ordered_uids.sort_unstable();
            let uid_set = ordered_uids
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(",");
            let fetched = if uid_set.is_empty() {
                Vec::new()
            } else {
                session
                    .uid_fetch(&uid_set, "(UID RFC822.SIZE BODY.PEEK[] FLAGS)")
                    .await
                    .unwrap()
                    .try_collect::<Vec<_>>()
                    .await
                    .unwrap()
            };
            let fetched_uids = fetched
                .iter()
                .filter_map(|message| message.uid)
                .collect::<HashSet<_>>();
            let next_uid = next_uid_cursor(
                &ordered_uids,
                &fetched_uids,
                server_next_uid,
                false,
                previous_next_uid,
            );
            for message in fetched {
                let uid = message.uid.unwrap();
                let parsed = mail_parser::MessageParser::default()
                    .parse(message.body().unwrap())
                    .unwrap();
                let is_read = message
                    .flags()
                    .any(|flag| matches!(flag, async_imap::types::Flag::Seen));
                let is_starred = message
                    .flags()
                    .any(|flag| matches!(flag, async_imap::types::Flag::Flagged));
                conn.execute("INSERT INTO cached VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(account_id,mailbox,uid_validity,uid) DO UPDATE SET subject=excluded.subject,body=excluded.body,is_read=excluded.is_read,is_starred=excluded.is_starred", params![account_id, mailbox_name, uid_validity, uid, parsed.subject().unwrap_or_default(), parsed.body_text(0).unwrap_or_default(), is_read as i32, is_starred as i32]).unwrap();
            }
            conn.execute("INSERT INTO sync_state VALUES (?1,?2,?3,?4) ON CONFLICT(account_id,mailbox) DO UPDATE SET uid_validity=excluded.uid_validity,next_uid=excluded.next_uid", params![account_id, mailbox_name, uid_validity, next_uid]).unwrap();
            previous_next_uid = next_uid;
        }
        session.logout().await.unwrap();
        server.await.unwrap();

        let first: (String, String, i32, i32) = conn.query_row("SELECT subject,body,is_read,is_starred FROM cached WHERE account_id=?1 AND mailbox='INBOX' AND uid_validity=777 AND uid=10", params![account_id], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?))).unwrap();
        assert_eq!(
            first,
            ("Premier message".into(), "Bonjour\r\n".into(), 0, 0),
            "existing cached body is retained while remote flags are refreshed"
        );
        let removed: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cached WHERE account_id=?1 AND uid=12",
                params![account_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            removed, 0,
            "a message deleted remotely is removed from this account/folder cache"
        );
        let new_subject: String = conn
            .query_row(
                "SELECT subject FROM cached WHERE account_id=?1 AND uid=14",
                params![account_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            new_subject, "Nouveau message",
            "new mail delivered since the first sync is fetched and parsed"
        );
        let cursor: u32 = conn
            .query_row(
                "SELECT next_uid FROM sync_state WHERE account_id=?1 AND mailbox=?2",
                params![account_id, mailbox_name],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(cursor, 15);
        let other_account: (String, String) = conn
            .query_row(
                "SELECT subject,body FROM cached WHERE account_id='other-account' AND uid=10",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(
            other_account,
            ("isolated".into(), "private".into()),
            "the same UID in another account is not touched"
        );
        let commands = command_log.lock().unwrap().clone();
        assert_eq!(
            commands
                .iter()
                .filter(|command| command.starts_with("SELECT "))
                .count(),
            2
        );
        assert!(commands
            .iter()
            .any(|command| command.contains("UID SEARCH ALL")));
        assert!(
            commands
                .iter()
                .filter(|command| command.contains("UID FETCH "))
                .count()
                >= 3
        );
    }
}
