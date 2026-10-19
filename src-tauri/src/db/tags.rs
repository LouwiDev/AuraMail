use super::{DbPool, EmailTagItem};
use sqlx::Row;

pub async fn list(pool: &DbPool) -> Result<Vec<EmailTagItem>, String> {
    let rows = sqlx::query("SELECT id, name FROM email_tags ORDER BY name COLLATE NOCASE")
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(rows
        .into_iter()
        .map(|row| EmailTagItem {
            id: row.get("id"),
            name: row.get("name"),
        })
        .collect())
}

pub async fn create(pool: &DbPool, name: &str) -> Result<EmailTagItem, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err("Un tag doit contenir de 1 à 40 caractères.".into());
    }
    sqlx::query("INSERT OR IGNORE INTO email_tags (name) VALUES (?)")
        .bind(name)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    let row = sqlx::query("SELECT id, name FROM email_tags WHERE name = ? COLLATE NOCASE")
        .bind(name)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(EmailTagItem {
        id: row.get("id"),
        name: row.get("name"),
    })
}

pub async fn set_for_email(
    pool: &DbPool,
    email_id: &str,
    tag_id: i64,
    assigned: bool,
) -> Result<(), String> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM emails WHERE id = ?)")
        .bind(email_id)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    if !exists {
        return Err("Le message n'existe plus.".into());
    }
    if assigned {
        let tag_exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM email_tags WHERE id = ?)")
                .bind(tag_id)
                .fetch_one(pool)
                .await
                .map_err(|e| e.to_string())?;
        if !tag_exists {
            return Err("Ce tag n'existe plus.".into());
        }
    }
    let statement = if assigned {
        "INSERT OR IGNORE INTO email_tag_assignments (email_id, tag_id) VALUES (?, ?)"
    } else {
        "DELETE FROM email_tag_assignments WHERE email_id = ? AND tag_id = ?"
    };
    sqlx::query(statement)
        .bind(email_id)
        .bind(tag_id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    async fn pool() -> DbPool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("CREATE TABLE emails (id TEXT PRIMARY KEY)")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("CREATE TABLE email_tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 40))").execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE email_tag_assignments (email_id TEXT NOT NULL REFERENCES emails(id) ON DELETE CASCADE, tag_id INTEGER NOT NULL REFERENCES email_tags(id) ON DELETE CASCADE, PRIMARY KEY (email_id, tag_id))").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO emails (id) VALUES ('email-1')")
            .execute(&pool)
            .await
            .unwrap();
        pool
    }

    #[tokio::test]
    async fn tags_are_normalized_unique_and_persisted_per_email() {
        let pool = pool().await;
        let first = create(&pool, "  Important  ").await.unwrap();
        let duplicate = create(&pool, "important").await.unwrap();
        assert_eq!(first.id, duplicate.id);
        assert_eq!(first.name, "Important");

        set_for_email(&pool, "email-1", first.id, true)
            .await
            .unwrap();
        set_for_email(&pool, "email-1", first.id, true)
            .await
            .unwrap();
        let loaded = load_for_emails(&pool, &["email-1".into()]).await.unwrap();
        assert_eq!(loaded["email-1"], vec![first.clone()]);

        set_for_email(&pool, "email-1", first.id, false)
            .await
            .unwrap();
        assert!(load_for_emails(&pool, &["email-1".into()])
            .await
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn tags_reject_invalid_names_and_missing_references() {
        let pool = pool().await;
        assert!(create(&pool, "   ").await.is_err());
        assert!(create(&pool, &"x".repeat(41)).await.is_err());
        assert!(set_for_email(&pool, "missing-email", 1, true)
            .await
            .is_err());
        sqlx::query("INSERT INTO emails (id) VALUES ('email-2')")
            .execute(&pool)
            .await
            .unwrap();
        assert!(set_for_email(&pool, "email-2", i64::MAX, true)
            .await
            .is_err());
    }
}

pub async fn load_for_emails(
    pool: &DbPool,
    email_ids: &[String],
) -> Result<std::collections::HashMap<String, Vec<EmailTagItem>>, String> {
    let mut result = std::collections::HashMap::<String, Vec<EmailTagItem>>::new();
    if email_ids.is_empty() {
        return Ok(result);
    }
    let mut query = sqlx::QueryBuilder::<sqlx::Sqlite>::new(
        "SELECT a.email_id, t.id, t.name FROM email_tag_assignments a JOIN email_tags t ON t.id = a.tag_id WHERE a.email_id IN (",
    );
    let mut separated = query.separated(",");
    for email_id in email_ids {
        separated.push_bind(email_id);
    }
    separated.push_unseparated(") ORDER BY t.name COLLATE NOCASE");
    let rows = query
        .build()
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())?;
    for row in rows {
        let email_id: String = row.get("email_id");
        result.entry(email_id).or_default().push(EmailTagItem {
            id: row.get("id"),
            name: row.get("name"),
        });
    }
    Ok(result)
}
