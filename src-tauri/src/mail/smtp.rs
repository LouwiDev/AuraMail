use lettre::message::header::ContentType;
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmtpConfig {
    pub server: String,
    pub port: u16,
    pub username: String,
    pub password_or_token: String,
    pub use_tls: bool,
    pub is_oauth2: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OutgoingEmail {
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub bcc: Vec<String>,
    pub subject: String,
    pub body_plain: String,
    pub body_html: Option<String>,
    pub reply_to_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SentEmailReceipt {
    pub message_id: String,
    pub copy_error: Option<String>,
}

pub struct SmtpEngine;

impl SmtpEngine {
    /// Envoie un email réel via le serveur SMTP avec authentification
    pub async fn send_email(config: &SmtpConfig, email: &OutgoingEmail) -> Result<(String, Vec<u8>), String> {
        if config.server.is_empty() || email.to.is_empty() {
            return Err("Serveur SMTP ou destinataire manquant".to_string());
        }

        let from_mailbox: lettre::message::Mailbox = if config.username.contains('@') {
            config
                .username
                .parse()
                .map_err(|e| format!("Adresse d'expéditeur invalide: {}", e))?
        } else {
            let domain = config
                .server
                .trim_start_matches("smtp.")
                .trim_start_matches("mail.");
            format!("{}@{}", config.username, domain)
                .parse()
                .map_err(|e| format!("Adresse d'expéditeur invalide: {}", e))?
        };

        let message_id = format!("<{}@auramail.local>", uuid::Uuid::new_v4());
        let mut email_builder = Message::builder()
            .from(from_mailbox)
            .message_id(Some(message_id.clone()))
            .subject(&email.subject);

        for recipient in &email.to {
            let to_box: lettre::message::Mailbox = recipient
                .parse()
                .map_err(|e| format!("Destinataire invalide '{}': {}", recipient, e))?;
            email_builder = email_builder.to(to_box);
        }

        for cc_recip in &email.cc {
            if let Ok(cc_box) = cc_recip.parse() {
                email_builder = email_builder.cc(cc_box);
            }
        }

        for bcc_recip in &email.bcc {
            if let Ok(bcc_box) = bcc_recip.parse() {
                email_builder = email_builder.bcc(bcc_box);
            }
        }

        if let Some(ref reply_id) = email.reply_to_id {
            email_builder = email_builder.in_reply_to(reply_id.clone());
        }

        let message = if let Some(ref html_body) = email.body_html {
            email_builder
                .header(ContentType::TEXT_HTML)
                .body(html_body.clone())
                .map_err(|e| format!("Erreur construction email: {}", e))?
        } else {
            email_builder
                .header(ContentType::TEXT_PLAIN)
                .body(email.body_plain.clone())
                .map_err(|e| format!("Erreur construction email: {}", e))?
        };

        let creds = Credentials::new(config.username.clone(), config.password_or_token.clone());

        let mailer = if config.port == 465 || config.use_tls {
            AsyncSmtpTransport::<Tokio1Executor>::relay(&config.server)
                .map_err(|e| format!("Erreur relais SMTP: {}", e))?
                .port(config.port)
                .credentials(creds)
                .build()
        } else {
            AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&config.server)
                .map_err(|e| format!("Erreur STARTTLS SMTP: {}", e))?
                .port(config.port)
                .credentials(creds)
                .build()
        };

        let formatted = message.formatted();
        mailer
            .send(message)
            .await
            .map_err(|e| format!("Échec d'envoi SMTP : {}", e))?;

        Ok((message_id, formatted))
    }
}
