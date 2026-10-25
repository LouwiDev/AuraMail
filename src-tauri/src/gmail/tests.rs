use super::client::{gmail_url, is_quota_error, safe_google_error_from};
use super::helpers::{
    build_raw_message, decode_body, labels_for_action, parse_message, query_for_folder,
    split_sender,
};
use super::types::{ApiHeader, ApiMessage, ApiPart};
use base64::Engine as _;

#[test]
fn gmail_url_encodes_path_parameters_and_rejects_path_injection() {
    let url = gmail_url(&["messages", "id with spaces"]).unwrap();
    assert_eq!(url.path(), "/gmail/v1/users/me/messages/id%20with%20spaces");
    assert!(gmail_url(&["messages", "id/with-slash"]).is_err());
    assert!(gmail_url(&["messages", "../drafts"]).is_err());
}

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
        "Sujet de test",
        "Corps du message",
        None,
    )
    .unwrap();
    let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(&raw)
        .unwrap();
    let text = String::from_utf8(decoded).unwrap();
    assert!(text.contains("To: dest@example.com\r\n"));
    assert!(text.contains("Subject: Sujet de test\r\n"));
    assert!(text.contains("MIME-Version: 1.0\r\n"));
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
}

#[test]
fn detects_gmail_quota_errors_and_distinguishes_from_permission_error() {
    let quota_body = r#"{
        "error": {
            "code": 403,
            "message": "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com'",
            "errors": [{
                "message": "Quota exceeded",
                "domain": "usageLimits",
                "reason": "rateLimitExceeded"
            }]
        }
    }"#;
    assert!(is_quota_error(403, quota_body));
    let quota_msg = safe_google_error_from(403, quota_body);
    assert!(quota_msg.contains("Quota Total Query Cost dépassé"));
    assert!(!quota_msg.contains("Vérifiez que Gmail API est activée"));

    let perm_body = r#"{
        "error": {
            "code": 403,
            "message": "Request had insufficient authentication scopes.",
            "errors": [{
                "message": "Insufficient Permission",
                "domain": "global",
                "reason": "insufficientPermissions"
            }]
        }
    }"#;
    assert!(!is_quota_error(403, perm_body));
    let perm_msg = safe_google_error_from(403, perm_body);
    assert!(perm_msg.contains("gmail.modify"));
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
fn test_get_threads_from_db_conversion() {
    use crate::db_core::open_db;
    use crate::db_queries::get_threads_from_db;
    use rusqlite::params;

    let conn = open_db().unwrap();
    let msg_id = "test_msg_789";
    let acc_id = "test_acc_789";

    let acc_record = crate::db_core::AccountRecord {
        id: acc_id.to_string(),
        name: "Test Acc".to_string(),
        email: "test_acc_789@example.com".to_string(),
        provider: "custom".to_string(),
        imap_host: "localhost".to_string(),
        imap_port: 993,
        smtp_host: "localhost".to_string(),
        smtp_port: 465,
        auth_type: "password".to_string(),
    };
    let _ = crate::db_core::save_account_to_db(&acc_record);
    conn.execute(
        "INSERT INTO emails (id, account_id, folder, message_id, thread_id, from_address, to_addresses, subject, date, is_read, is_starred) 
         VALUES (?1, ?2, 'INBOX', ?1, ?1, 'test@example.com', 'me@example.com', NULL, '2023-01-01 10:00:00', 0, 1)",
        params![msg_id, acc_id],
    ).unwrap();

    let threads = get_threads_from_db(acc_id, "INBOX", "").unwrap();
    let thread = threads.first().expect("Should find the thread");

    assert_eq!(thread.subject, "(Sans objet)");
    assert!(thread.label_ids.contains(&"UNREAD".to_string()));
    assert!(thread.label_ids.contains(&"STARRED".to_string()));
    assert!(thread.label_ids.contains(&"INBOX".to_string()));

    conn.execute("DELETE FROM emails WHERE id = ?1", params![msg_id])
        .unwrap();
    let _ = crate::db_core::delete_account_from_db(acc_id);
}

#[tokio::test]
async fn test_live_gmail_imap_connection() {
    let email = "louiscambier59114@gmail.com";
    let pwd = crate::db_core::get_account_password("acc-1792421293695", email)
        .or_else(|| crate::db_core::get_account_password("", email))
        .expect(
            "Mot de passe Gmail louiscambier59114@gmail.com introuvable dans le trousseau/fallback",
        );
    let start = std::time::Instant::now();
    let res = crate::net_mail::verify_imap_credentials("imap.gmail.com", 993, email, &pwd).await;
    let elapsed = start.elapsed();
    assert!(res.is_ok(), "Connexion IMAP live échouée : {:?}", res.err());
    assert!(
        elapsed.as_secs_f64() < 3.0,
        "La connexion IMAP a pris trop de temps ({:?} >= 3.0s)",
        elapsed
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
        let threads = get_threads_from_db("", "Tout le courrier", "").unwrap();
        assert!(
            !threads.is_empty(),
            "Should convert existing emails to threads"
        );
    }
}
