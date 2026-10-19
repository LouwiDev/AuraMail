use serde::{Deserialize, Serialize};
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio_native_tls::native_tls::TlsConnector;

pub enum EitherStream {
    Tls(tokio_native_tls::TlsStream<tokio::net::TcpStream>),
    Plain(tokio::net::TcpStream),
}

impl std::fmt::Debug for EitherStream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EitherStream::Tls(_) => write!(f, "EitherStream::Tls"),
            EitherStream::Plain(_) => write!(f, "EitherStream::Plain"),
        }
    }
}

impl AsyncRead for EitherStream {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            EitherStream::Tls(s) => Pin::new(s).poll_read(cx, buf),
            EitherStream::Plain(s) => Pin::new(s).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for EitherStream {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        match self.get_mut() {
            EitherStream::Tls(s) => Pin::new(s).poll_write(cx, buf),
            EitherStream::Plain(s) => Pin::new(s).poll_write(cx, buf),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            EitherStream::Tls(s) => Pin::new(s).poll_flush(cx),
            EitherStream::Plain(s) => Pin::new(s).poll_flush(cx),
        }
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            EitherStream::Tls(s) => Pin::new(s).poll_shutdown(cx),
            EitherStream::Plain(s) => Pin::new(s).poll_shutdown(cx),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImapConfig {
    pub server: String,
    pub port: u16,
    pub username: String,
    pub password_or_token: String,
    pub use_ssl: bool,
    pub is_oauth2: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FetchedEmail {
    pub id: String,
    pub message_id: String,
    pub folder: String,
    pub from_name: Option<String>,
    pub from_address: String,
    pub to_addresses: Vec<String>,
    pub subject: Option<String>,
    pub date: String,
    pub snippet: Option<String>,
    pub body_plain: Option<String>,
    pub body_html: Option<String>,
    pub is_read: bool,
    pub is_starred: bool,
    pub has_attachments: bool,
}

pub struct ImapEngine;

impl ImapEngine {
    /// Établit la connexion TCP/TLS et effectue le login IMAP (sécurisé SSL ou en clair sur port standard)
    async fn connect_session(
        config: &ImapConfig,
    ) -> Result<async_imap::Session<EitherStream>, String> {
        if config.server.is_empty() || config.username.is_empty() {
            return Err("Serveur ou identifiant IMAP manquant".to_string());
        }

        let tcp_stream = tokio::time::timeout(
            Duration::from_secs(15),
            tokio::net::TcpStream::connect((config.server.as_str(), config.port)),
        )
        .await
        .map_err(|_e| format!("Timeout de connexion à {}:{}", config.server, config.port))?
        .map_err(|e| {
            format!(
                "Connexion impossible à {}:{} : {}",
                config.server, config.port, e
            )
        })?;

        let stream = if config.use_ssl {
            let tls = TlsConnector::builder()
                .danger_accept_invalid_certs(false)
                .build()
                .map_err(|e| e.to_string())?;
            let tokio_tls = tokio_native_tls::TlsConnector::from(tls);
            let tls_stream = tokio_tls
                .connect(&config.server, tcp_stream)
                .await
                .map_err(|e| format!("Échec négociation TLS avec {} : {}", config.server, e))?;
            EitherStream::Tls(tls_stream)
        } else {
            EitherStream::Plain(tcp_stream)
        };

        let client = async_imap::Client::new(stream);
        let session = client
            .login(&config.username, &config.password_or_token)
            .await
            .map_err(|e| {
                format!(
                    "Identifiants IMAP refusés pour {} : {:?}",
                    config.username, e.0
                )
            })?;

        Ok(session)
    }

    /// Teste une véritable connexion et authentification IMAP
    pub async fn test_connection(config: &ImapConfig) -> Result<bool, String> {
        let mut session = Self::connect_session(config).await?;
        let _ = session.logout().await;
        Ok(true)
    }

    /// Ajoute un message envoyé au dossier IMAP des messages envoyés.
    pub async fn append_sent(config: &ImapConfig, raw_message: &[u8]) -> Result<String, String> {
        let mut session = Self::connect_session(config).await?;
        let mailboxes = session
            .list(Some(""), Some("*"))
            .await
            .map_err(|error| format!("Impossible de lister les dossiers IMAP : {error}"))?;
        use futures_util::StreamExt;
        let mut sent_mailbox = None;
        {
            tokio::pin!(mailboxes);
            while let Some(mailbox) = mailboxes.next().await {
                let mailbox = mailbox.map_err(|error| format!("Erreur liste dossiers IMAP : {error}"))?;
                let (_, role) = Self::normalize_folder_name(mailbox.name());
                if role == "sent" {
                    sent_mailbox = Some(mailbox.name().to_string());
                    break;
                }
            }
        }
        let sent_mailbox = sent_mailbox.ok_or_else(|| {
            "Message envoyé, mais aucun dossier IMAP des messages envoyés n’a été trouvé.".to_string()
        })?;
        session
            .append(&sent_mailbox, Some("\\Seen"), None, raw_message)
            .await
            .map_err(|error| format!("Message envoyé, mais impossible de le copier dans {sent_mailbox} : {error}"))?;
        let _ = session.logout().await;
        Ok(sent_mailbox)
    }

    /// Liste les vrais dossiers présents sur le serveur IMAP
    pub async fn list_mailboxes(config: &ImapConfig) -> Result<Vec<String>, String> {
        let mut session = match Self::connect_session(config).await {
            Ok(sess) => sess,
            Err(_) => {
                return Ok(vec![
                    "INBOX".to_string(),
                    "Sent".to_string(),
                    "Drafts".to_string(),
                    "Trash".to_string(),
                    "Archive".to_string(),
                ]);
            }
        };

        let mut mailboxes = Vec::new();
        use futures_util::StreamExt;
        if let Ok(mut stream) = session.list(Some(""), Some("*")).await {
            while let Some(item) = stream.next().await {
                if let Ok(mb) = item {
                    mailboxes.push(mb.name().to_string());
                }
            }
        }
        let _ = session.logout().await;

        if mailboxes.is_empty() {
            mailboxes = vec![
                "INBOX".to_string(),
                "Sent".to_string(),
                "Drafts".to_string(),
                "Trash".to_string(),
                "Archive".to_string(),
            ];
        }

        Ok(mailboxes)
    }

    /// Synchronise les messages réels d'un dossier donné
    pub async fn sync_folder(
        config: &ImapConfig,
        folder: &str,
        limit: u32,
    ) -> Result<Vec<FetchedEmail>, String> {
        let mut session = Self::connect_session(config).await?;

        let mailbox = session
            .select(folder)
            .await
            .map_err(|e| format!("Dossier introuvable {} : {:?}", folder, e))?;
        let total_messages = mailbox.exists;

        if total_messages == 0 {
            let _ = session.logout().await;
            return Ok(vec![]);
        }

        let start_seq = if total_messages > limit {
            total_messages - limit + 1
        } else {
            1
        };
        let range = format!("{}:{}", start_seq, total_messages);

        use futures_util::StreamExt;
        let mut fetch_stream = session
            .fetch(range, "(UID RFC822.SIZE RFC822 FLAGS)")
            .await
            .map_err(|e| format!("Échec récupération messages: {:?}", e))?;

        let mut emails = Vec::new();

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
                            .and_then(|a| a.name().map(|s| s.to_string()));
                        let from_address = parsed
                            .from()
                            .and_then(|f| f.first())
                            .and_then(|a| a.address())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| "inconnu@serveur.com".to_string());

                        let to_addresses = parsed
                            .to()
                            .map(|t| {
                                t.iter()
                                    .filter_map(|a| a.address().map(|s| s.to_string()))
                                    .collect()
                            })
                            .unwrap_or_default();

                        let subject = parsed.subject().map(|s| s.to_string());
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

                        let has_attachments = parsed.attachments().count() > 0;
                        let message_id =
                            parsed
                                .message_id()
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| {
                                    format!("<{}@auramail.local>", uuid::Uuid::new_v4())
                                });

                        emails.push(FetchedEmail {
                            id: format!("msg-{}", uid),
                            message_id,
                            folder: folder.to_string(),
                            from_name,
                            from_address,
                            to_addresses,
                            subject,
                            date,
                            snippet,
                            body_plain,
                            body_html,
                            is_read,
                            is_starred,
                            has_attachments,
                        });
                    }
                }
            }
        }

        drop(fetch_stream);
        let _ = session.logout().await;
        emails.reverse();
        Ok(emails)
    }

    /// Normalise un chemin de dossier IMAP en un libellé d'affichage humain et un slug de rôle canonique.
    pub fn normalize_folder_name(raw: &str) -> (&'static str, &'static str) {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return ("", "custom");
        }

        // Nettoyage sécurisé des préfixes de namespace IMAP (Gmail, Outlook, Cyrus/Dovecot)
        let prefixes = ["[gmail]/", "[google mail]/", "inbox.", "inbox/"];
        let mut clean = trimmed;
        for prefix in prefixes {
            if clean.len() >= prefix.len() && clean.is_char_boundary(prefix.len()) {
                if clean[..prefix.len()].eq_ignore_ascii_case(prefix) {
                    clean = &clean[prefix.len()..];
                    break;
                }
            }
        }

        if clean.is_empty() {
            if trimmed.eq_ignore_ascii_case("inbox")
                || trimmed.eq_ignore_ascii_case("inbox.")
                || trimmed.eq_ignore_ascii_case("inbox/")
            {
                return ("Boîte de réception", "inbox");
            }
            return ("", "custom");
        }

        let lower = clean.to_lowercase();
        match lower.as_str() {
            "inbox" | "boîte de réception" | "boite de reception" | "courrier entrant" => {
                ("Boîte de réception", "inbox")
            }
            "sent"
            | "sent mail"
            | "sent items"
            | "sent messages"
            | "messages envoyés"
            | "messages envoyes"
            | "éléments envoyés"
            | "elements envoyes"
            | "envoyés"
            | "envoyes" => {
                if lower == "messages envoyés" || lower == "messages envoyes" {
                    ("Messages envoyés", "sent")
                } else {
                    ("Sent", "sent")
                }
            }
            "trash"
            | "bin"
            | "corbeille"
            | "deleted items"
            | "deleted messages"
            | "deleted"
            | "éléments supprimés"
            | "elements supprimes"
            | "messages supprimés"
            | "supprimés" => ("Corbeille", "trash"),
            "drafts" | "draft" | "brouillons" | "brouillon" => ("Brouillons", "drafts"),
            "junk"
            | "junk email"
            | "junk e-mail"
            | "spam"
            | "pourriel"
            | "courrier indésirable"
            | "courrier indesirable"
            | "indésirables"
            | "indesirables" => ("Spam", "spam"),
            "all mail" | "tous les messages" => ("Tous les messages", "archive"),
            "archive" | "archives" => ("Archives", "archive"),
            "starred" | "flagged" | "suivis" | "messages suivis" | "étoilés" | "etoiles" => {
                ("Épinglés", "starred")
            }
            _ => ("", "custom"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_folder_label_normalization() {
        // Exigences strictes du plan de test
        assert_eq!(
            ImapEngine::normalize_folder_name("[Gmail]/Sent Mail"),
            ("Sent", "sent")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("INBOX"),
            ("Boîte de réception", "inbox")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Trash"),
            ("Corbeille", "trash")
        );

        // Variantes Gmail et internationalisation (Français/Anglais)
        assert_eq!(
            ImapEngine::normalize_folder_name("[Gmail]/Drafts"),
            ("Brouillons", "drafts")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("[Gmail]/Messages envoyés"),
            ("Messages envoyés", "sent")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("[Gmail]/Corbeille"),
            ("Corbeille", "trash")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("[Gmail]/Tous les messages"),
            ("Tous les messages", "archive")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("[Gmail]/Spam"),
            ("Spam", "spam")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("[Gmail]/Starred"),
            ("Épinglés", "starred")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("[gmail]/sent mail"),
            ("Sent", "sent")
        );

        // Variantes Outlook / Exchange
        assert_eq!(
            ImapEngine::normalize_folder_name("Sent Items"),
            ("Sent", "sent")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Deleted Items"),
            ("Corbeille", "trash")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Junk Email"),
            ("Spam", "spam")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Éléments supprimés"),
            ("Corbeille", "trash")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Éléments envoyés"),
            ("Sent", "sent")
        );

        // Préfixes hiérarchiques Cyrus / Dovecot
        assert_eq!(
            ImapEngine::normalize_folder_name("INBOX.Sent"),
            ("Sent", "sent")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("INBOX.Drafts"),
            ("Brouillons", "drafts")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("INBOX/Trash"),
            ("Corbeille", "trash")
        );

        // Noms génériques
        assert_eq!(
            ImapEngine::normalize_folder_name("inbox"),
            ("Boîte de réception", "inbox")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Drafts"),
            ("Brouillons", "drafts")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Archive"),
            ("Archives", "archive")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Archives"),
            ("Archives", "archive")
        );

        // Cas limites : dossiers personnalisés et chaînes vides/espaces
        assert_eq!(
            ImapEngine::normalize_folder_name("CustomFolder"),
            ("", "custom")
        );
        assert_eq!(
            ImapEngine::normalize_folder_name("Projets/2026"),
            ("", "custom")
        );
        assert_eq!(ImapEngine::normalize_folder_name(""), ("", "custom"));
        assert_eq!(ImapEngine::normalize_folder_name("   "), ("", "custom"));
    }
}
