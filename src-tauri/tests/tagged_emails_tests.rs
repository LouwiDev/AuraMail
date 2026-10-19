use auramail_lib::db::init_db;
use sqlx::Row;

#[tokio::test]
async fn tag_queries_return_assigned_messages_scoped_to_account() {
    let temp_dir = std::env::temp_dir().join(format!("auramail_tag_query_{}", uuid::Uuid::new_v4()));
    let pool = init_db(temp_dir.clone()).await.expect("database initializes");

    for (id, address) in [("account-a", "a@example.test"), ("account-b", "b@example.test")] {
        sqlx::query("INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, smtp_host, smtp_port, auth_type) VALUES (?, ?, ?, 'imap', 'imap.example.test', 993, 'smtp.example.test', 465, 'password')")
            .bind(id).bind(id).bind(address).execute(&pool).await.unwrap();
    }
    for (email_id, account_id, subject) in [
        ("mail-a-tagged", "account-a", "Tagged A"),
        ("mail-a-untagged", "account-a", "Untagged A"),
        ("mail-b-tagged", "account-b", "Tagged B"),
    ] {
        sqlx::query("INSERT INTO emails (id, account_id, folder, message_id, from_address, to_addresses, subject, date) VALUES (?, ?, 'INBOX', ?, 'sender@example.test', 'receiver@example.test', ?, '2026-10-18T10:00:00Z')")
            .bind(email_id).bind(account_id).bind(format!("<{email_id}@example.test>")).bind(subject).execute(&pool).await.unwrap();
    }
    let tag_id: i64 = sqlx::query_scalar("INSERT INTO email_tags(name) VALUES ('Review') RETURNING id").fetch_one(&pool).await.unwrap();
    sqlx::query("INSERT INTO email_tag_assignments(email_id, tag_id) VALUES ('mail-a-tagged', ?), ('mail-b-tagged', ?)")
        .bind(tag_id).bind(tag_id).execute(&pool).await.unwrap();

    let scoped = sqlx::query("SELECT e.id FROM emails e JOIN email_tag_assignments a ON e.id = a.email_id WHERE a.tag_id = ? AND e.account_id = ? ORDER BY e.date DESC")
        .bind(tag_id).bind("account-a").fetch_all(&pool).await.unwrap();
    assert_eq!(scoped.len(), 1);
    assert_eq!(scoped[0].get::<String, _>("id"), "mail-a-tagged");

    let all = sqlx::query("SELECT e.id FROM emails e JOIN email_tag_assignments a ON e.id = a.email_id WHERE a.tag_id = ? ORDER BY e.date DESC")
        .bind(tag_id).fetch_all(&pool).await.unwrap();
    assert_eq!(all.len(), 2);

    pool.close().await;
    tokio::fs::remove_dir_all(temp_dir).await.unwrap();
}
