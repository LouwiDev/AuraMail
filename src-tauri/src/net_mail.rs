#![allow(dead_code, unused_imports, unused_variables)]
use lettre::message::header::ContentType;
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use rusqlite::params;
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

pub async fn send_smtp_email(
    account_id: &str,
    to: &str,
    subject: &str,
    body: &str,
    reply_to: Option<&str>,
) -> Result<String, String> {
    let accounts = load_accounts_from_db().unwrap_or_default();
    let account = accounts
        .iter()
        .find(|a| a.id == account_id || a.email == account_id || account_id.is_empty())
        .cloned();

    let (email_addr, smtp_host, smtp_port) = if let Some(ref a) = account {
        (
            a.email.clone(),
            if a.smtp_host.is_empty() {
                "smtp.gmail.com".to_string()
            } else {
                a.smtp_host.clone()
            },
            if a.smtp_port == 0 { 465 } else { a.smtp_port },
        )
    } else {
        let email = if account_id.contains('@') {
            account_id.to_string()
        } else {
            "louiscambier59114@gmail.com".to_string()
        };
        (email, "smtp.gmail.com".to_string(), 465)
    };

    let password = get_account_password(account_id, &email_addr).ok_or_else(|| {
        "Mot de passe de compte introuvable dans le trousseau ou .secrets_fallback.json".to_string()
    })?;

    let from_mailbox: lettre::message::Mailbox = email_addr
        .parse()
        .map_err(|e| format!("Adresse d'expéditeur invalide: {}", e))?;
    let to_mailbox: lettre::message::Mailbox = to
        .parse()
        .map_err(|e| format!("Destinataire invalide '{}': {}", to, e))?;

    let mut builder = Message::builder()
        .from(from_mailbox)
        .to(to_mailbox)
        .subject(subject);

    if let Some(reply_id) = reply_to {
        builder = builder.in_reply_to(reply_id.to_string());
    }

    let email = builder
        .header(ContentType::TEXT_PLAIN)
        .body(body.to_string())
        .map_err(|e| format!("Erreur construction email: {}", e))?;

    let creds = Credentials::new(email_addr.clone(), password);

    let mailer = if smtp_port == 465 {
        AsyncSmtpTransport::<Tokio1Executor>::relay(&smtp_host)
            .map_err(|e| format!("Erreur configuration relais SMTP: {}", e))?
            .credentials(creds)
            .build()
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&smtp_host)
            .map_err(|e| format!("Erreur configuration STARTTLS SMTP: {}", e))?
            .credentials(creds)
            .port(smtp_port)
            .build()
    };

    mailer
        .send(email)
        .await
        .map_err(|e| format!("Échec envoi SMTP vers {} : {}", smtp_host, e))?;

    let saved_id = save_sent_email_db(account_id, &email_addr, to, subject, body)?;
    Ok(saved_id)
}

pub async fn sync_imap_folder(account_id: &str, folder: &str, limit: u32) -> Result<u32, String> {
    let accounts = load_accounts_from_db().unwrap_or_default();
    let account = accounts
        .iter()
        .find(|a| a.id == account_id || a.email == account_id || account_id.is_empty())
        .cloned();

    let (email_addr, imap_host, imap_port) = if let Some(ref a) = account {
        (
            a.email.clone(),
            if a.imap_host.is_empty() {
                "imap.gmail.com".to_string()
            } else {
                a.imap_host.clone()
            },
            if a.imap_port == 0 { 993 } else { a.imap_port },
        )
    } else {
        let email = if account_id.contains('@') {
            account_id.to_string()
        } else {
            "louiscambier59114@gmail.com".to_string()
        };
        (email, "imap.gmail.com".to_string(), 993)
    };

    let password = match get_account_password(account_id, &email_addr) {
        Some(p) => p,
        None => return Ok(0),
    };

    let tcp_stream = match tokio::time::timeout(
        Duration::from_secs(8),
        connect_tcp_ipv4_first(imap_host.as_str(), imap_port),
    )
    .await
    {
        Ok(Ok(stream)) => stream,
        Ok(Err(e)) => return Err(e),
        Err(_) => return Err("Timeout lors de la résolution ou connexion TCP".into()),
    };

    let tls = TlsConnector::builder().build().map_err(|e| e.to_string())?;
    let tokio_tls = tokio_native_tls::TlsConnector::from(tls);
    let tls_stream = match tokio_tls.connect(&imap_host, tcp_stream).await {
        Ok(s) => s,
        Err(_) => return Ok(0),
    };

    let client = async_imap::Client::new(tls_stream);
    let mut session = match tokio::time::timeout(Duration::from_secs(8), client.login(&email_addr, &password)).await {
        Ok(Ok(s)) => s,
        Ok(Err((e, _))) => return Err(format!("Échec d'authentification IMAP auprès de {} : {}. Vérifiez votre identifiant et votre mot de passe.", imap_host, e)),
        Err(_) => return Err("Timeout lors de la tentative de login IMAP".into()),
    };

    let imap_folder = match folder {
        "Envoyés" => "[Gmail]/Messages envoyés",
        "Corbeille" => "[Gmail]/Corbeille",
        _ => "INBOX",
    };

    let mailbox = match session.select(imap_folder).await {
        Ok(mb) => mb,
        Err(_) => {
            let _ = session.logout().await;
            return Ok(0);
        }
    };

    let total = mailbox.exists;
    if total == 0 {
        let _ = session.logout().await;
        return Ok(0);
    }

    let start_seq = if total > limit { total - limit + 1 } else { 1 };
    let range = format!("{}:{}", start_seq, total);

    use futures_util::StreamExt;
    let mut fetch_stream = match session.fetch(range, "(UID RFC822.SIZE RFC822 FLAGS)").await {
        Ok(s) => s,
        Err(_) => return Ok(0),
    };

    let conn = open_db()?;
    let mut inserted = 0;

    while let Some(msg_result) = fetch_stream.next().await {
        if let Ok(msg) = msg_result {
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
                    let body_plain = parsed.body_text(0).map(|s| s.to_string());
                    let body_html = parsed.body_html(0).map(|s| s.to_string());
                    let snippet = body_plain.as_ref().map(|p| {
                        let clean = p.replace('\n', " ").trim().to_string();
                        if clean.chars().count() > 120 {
                            clean.chars().take(120).collect::<String>() + "..."
                        } else {
                            clean
                        }
                    });
                    let message_id = parsed
                        .message_id()
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("<msg-{}@auramail.local>", uid));
                    let email_id = format!("msg-{}", uid);

                    let _ = conn.execute(
                        r#"
                        INSERT OR IGNORE INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, body_html, snippet, is_read, is_starred)
                        VALUES (?1, ?2, ?3, ?4, ?1, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                        "#,
                        params![
                            email_id,
                            account_id,
                            folder,
                            message_id,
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
                        ],
                    );
                    inserted += 1;
                }
            }
        }
    }

    drop(fetch_stream);
    let _ = session.logout().await;
    Ok(inserted)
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

    let tcp_stream = match tokio::time::timeout(
        Duration::from_secs(8),
        connect_tcp_ipv4_first(host, port),
    )
    .await
    {
        Ok(Ok(stream)) => stream,
        Ok(Err(e)) => {
            return Err(format!(
                "Impossible de se connecter au serveur IMAP {}:{} ({})",
                host, port, e
            ))
        }
        Err(_) => {
            return Err(format!(
                "Délai d'attente dépassé pour joindre le serveur IMAP {}:{}",
                host, port
            ))
        }
    };

    let tls = TlsConnector::builder()
        .build()
        .map_err(|e| format!("Erreur initialisation TLS: {}", e))?;
    let tokio_tls = tokio_native_tls::TlsConnector::from(tls);
    let tls_stream =
        match tokio::time::timeout(Duration::from_secs(8), tokio_tls.connect(host, tcp_stream))
            .await
        {
            Ok(Ok(s)) => s,
            Ok(Err(e)) => {
                return Err(format!(
                    "Échec négociation TLS avec {}:{} ({})",
                    host, port, e
                ))
            }
            Err(_) => return Err(format!("Délai TLS dépassé avec {}:{}", host, port)),
        };

    let client = async_imap::Client::new(tls_stream);
    match client.login(username, &clean_pass).await {
        Ok(mut session) => {
            let _ = session.logout().await;
            Ok(())
        }
        Err((e, _)) => {
            if host.contains("gmail.com") {
                Err("Échec de connexion Google : Pour Gmail, vous devez utiliser un « Mot de passe d'application » (16 lettres sans espace générées dans Google > Sécurité > Validation en deux étapes), et non votre mot de passe habituel.".into())
            } else if host.contains("outlook") || host.contains("office365") {
                Err("Échec de connexion Microsoft : Vérifiez votre mot de passe ou mot de passe d'application Outlook.".into())
            } else {
                Err(format!(
                    "Échec d'authentification IMAP auprès de {} : {}. Vérifiez votre identifiant et votre mot de passe.",
                    host, e
                ))
            }
        }
    }
}
