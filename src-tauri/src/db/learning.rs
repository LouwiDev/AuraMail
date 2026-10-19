use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Pool, Row, Sqlite};

pub type DbPool = Pool<Sqlite>;

#[derive(Serialize, Deserialize, Clone, Debug, FromRow)]
pub struct CorrectionEntry {
    pub id: Option<i64>,
    pub email_id: String,
    pub sender: String,
    pub subject_keywords: String,
    pub original_category: String,
    pub corrected_category: String,
    pub original_priority: u8,
    pub corrected_priority: u8,
    pub user_note: Option<String>,
    pub created_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, FromRow)]
pub struct TriageExample {
    pub email_id: String,
    pub sender: String,
    pub subject_keywords: String,
    pub original_category: Option<String>,
    pub corrected_category: Option<String>,
    pub original_priority: Option<i64>,
    pub corrected_priority: Option<i64>,
    pub original_workspace_id: Option<String>,
    pub corrected_workspace_id: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, FromRow)]
pub struct LearnedRule {
    pub id: i64,
    pub workspace_id: String,
    pub rule_text: String,
    pub confidence: f64,
    pub sample_count: i32,
}

/// Enregistre une correction manuelle apportée par l'utilisateur
pub async fn save_correction(pool: &DbPool, c: &CorrectionEntry) -> Result<(), String> {
    sqlx::query(
        r#"
        INSERT INTO ai_corrections (
            email_id, sender, subject_keywords,
            original_category, corrected_category,
            original_priority, corrected_priority,
            user_note
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
        "#,
    )
    .bind(&c.email_id)
    .bind(&c.sender)
    .bind(&c.subject_keywords)
    .bind(&c.original_category)
    .bind(&c.corrected_category)
    .bind(c.original_priority as i32)
    .bind(c.corrected_priority as i32)
    .bind(&c.user_note)
    .execute(pool)
    .await
    .map_err(|e| format!("Erreur enregistrement correction IA : {}", e))?;

    // Corrections are retained as examples; durable rules require explicit confirmation.
    Ok(())
}

/// Recherche les corrections passées les plus pertinentes pour un nouvel email
pub async fn get_relevant_corrections(
    pool: &DbPool,
    sender: &str,
    subject: &str,
    limit: i64,
) -> Result<Vec<CorrectionEntry>, String> {
    let rows = sqlx::query(
        r#"
        SELECT
            id, email_id, sender, subject_keywords,
            original_category, corrected_category,
            original_priority, corrected_priority,
            user_note, created_at
        FROM ai_corrections
        WHERE sender = ?1 OR ?2 LIKE '%' || subject_keywords || '%'
        ORDER BY (sender = ?1) DESC, id DESC
        LIMIT ?3
        "#,
    )
    .bind(sender)
    .bind(subject)
    .bind(limit)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erreur recherche corrections : {}", e))?;

    let corrections = rows
        .into_iter()
        .map(|r| CorrectionEntry {
            id: Some(r.get("id")),
            email_id: r.get("email_id"),
            sender: r.get("sender"),
            subject_keywords: r
                .get::<Option<String>, _>("subject_keywords")
                .unwrap_or_default(),
            original_category: r.get("original_category"),
            corrected_category: r.get("corrected_category"),
            original_priority: r.get::<i32, _>("original_priority") as u8,
            corrected_priority: r.get::<i32, _>("corrected_priority") as u8,
            user_note: r.get("user_note"),
            created_at: Some(r.get("created_at")),
        })
        .collect();

    Ok(corrections)
}

/// Enregistre uniquement une correction IA explicitement modifiée par l'utilisateur.
pub async fn save_triage_example(pool: &DbPool, example: &TriageExample) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO ai_triage_examples (email_id, sender, subject_keywords, original_category, corrected_category, original_priority, corrected_priority, original_workspace_id, corrected_workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(&example.email_id)
    .bind(&example.sender)
    .bind(&example.subject_keywords)
    .bind(&example.original_category)
    .bind(example.corrected_category.as_deref())
    .bind(example.original_priority)
    .bind(example.corrected_priority)
    .bind(&example.original_workspace_id)
    .bind(&example.corrected_workspace_id)
    .execute(pool)
    .await
    .map_err(|e| format!("Erreur enregistrement de l'exemple IA : {e}"))?;
    Ok(())
}

/// Récupère des corrections explicites similaires pour un nouvel email.
pub async fn get_relevant_triage_examples(
    pool: &DbPool,
    sender: &str,
    subject: &str,
    limit: i64,
) -> Result<Vec<TriageExample>, String> {
    let mut examples = sqlx::query_as::<_, TriageExample>(
        "SELECT email_id, sender, subject_keywords, original_category, corrected_category, original_priority, corrected_priority, original_workspace_id, corrected_workspace_id FROM ai_triage_examples WHERE sender = ?1 OR (?2 <> '' AND subject_keywords <> '') ORDER BY (sender = ?1) DESC, rowid DESC LIMIT ?3"
    )
    .bind(sender)
    .bind(subject)
    .bind(limit.saturating_mul(4))
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erreur récupération des exemples IA : {e}"))?;
    examples.truncate(limit.max(0) as usize);
    Ok(examples)
}

/// Récupère toutes les règles apprises pour un workspace
pub async fn get_all_learned_rules(
    pool: &DbPool,
    workspace_id: &str,
) -> Result<Vec<LearnedRule>, String> {
    let rows = sqlx::query(
        r#"
        SELECT id, workspace_id, rule_text, confidence, sample_count
        FROM ai_learned_rules
        WHERE workspace_id = ?1
        ORDER BY sample_count DESC, confidence DESC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erreur récupération règles : {}", e))?;

    let rules = rows
        .into_iter()
        .map(|r| LearnedRule {
            id: r.get("id"),
            workspace_id: r.get("workspace_id"),
            rule_text: r.get("rule_text"),
            confidence: r.get("confidence"),
            sample_count: r.get("sample_count"),
        })
        .collect();

    Ok(rules)
}

/// Réinitialise l'apprentissage (remise à zéro de l'expérience IA)
pub async fn clear_learning_data(pool: &DbPool) -> Result<(), String> {
    sqlx::query("DELETE FROM ai_corrections")
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    sqlx::query("DELETE FROM ai_triage_examples")
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    sqlx::query("DELETE FROM ai_learned_rules")
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    Ok(())
}

/// Enregistre instantanément une règle de réassignation de workspace à haute confiance (0.95)
pub async fn save_reassignment_rule(
    pool: &DbPool,
    workspace_id: &str,
    workspace_name: &str,
    sender: &str,
) -> Result<LearnedRule, String> {
    let rule_text = format!(
        "Classer les emails de '{}' dans le workspace '{}'",
        sender, workspace_name
    );

    let existing = sqlx::query(
        "SELECT id, sample_count FROM ai_learned_rules WHERE workspace_id = ?1 AND rule_text = ?2",
    )
    .bind(workspace_id)
    .bind(&rule_text)
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Erreur recherche règle : {}", e))?;

    if let Some(row) = existing {
        let id: i64 = row.get("id");
        let count: i32 = row.get("sample_count");
        let new_count = count + 1;
        sqlx::query(
            "UPDATE ai_learned_rules SET sample_count = ?1, confidence = 0.95 WHERE id = ?2",
        )
        .bind(new_count)
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| format!("Erreur mise à jour règle : {}", e))?;

        Ok(LearnedRule {
            id,
            workspace_id: workspace_id.to_string(),
            rule_text,
            confidence: 0.95,
            sample_count: new_count,
        })
    } else {
        let res = sqlx::query(
            r#"
            INSERT INTO ai_learned_rules (workspace_id, rule_text, confidence, sample_count)
            VALUES (?1, ?2, 0.95, 1)
            "#,
        )
        .bind(workspace_id)
        .bind(&rule_text)
        .execute(pool)
        .await
        .map_err(|e| format!("Erreur insertion règle : {}", e))?;

        Ok(LearnedRule {
            id: res.last_insert_rowid(),
            workspace_id: workspace_id.to_string(),
            rule_text,
            confidence: 0.95,
            sample_count: 1,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn create_test_pool() -> DbPool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .connect("sqlite::memory:")
            .await
            .unwrap();

        sqlx::query(
            r#"
            CREATE TABLE ai_corrections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email_id TEXT NOT NULL,
                sender TEXT NOT NULL,
                subject_keywords TEXT,
                original_category TEXT NOT NULL,
                corrected_category TEXT NOT NULL,
                original_priority INTEGER NOT NULL,
                corrected_priority INTEGER NOT NULL,
                user_note TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE ai_triage_examples (
                email_id TEXT NOT NULL,
                sender TEXT NOT NULL,
                subject_keywords TEXT NOT NULL,
                original_category TEXT,
                corrected_category TEXT,
                original_priority INTEGER,
                corrected_priority INTEGER,
                original_workspace_id TEXT,
                corrected_workspace_id TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX ai_triage_examples_sender_created ON ai_triage_examples(sender, created_at DESC);
            CREATE TABLE ai_learned_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workspace_id TEXT NOT NULL,
                rule_text TEXT NOT NULL,
                confidence REAL NOT NULL,
                sample_count INTEGER NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            "#,
        )
        .execute(&pool)
        .await
        .unwrap();

        pool
    }

    #[tokio::test]
    async fn test_save_correction_and_rules() {
        let pool = create_test_pool().await;

        let entry = CorrectionEntry {
            id: None,
            email_id: "mail-123".to_string(),
            sender: "test@domain.com".to_string(),
            subject_keywords: "urgent invoice".to_string(),
            original_category: "promotions".to_string(),
            corrected_category: "urgent".to_string(),
            original_priority: 1,
            corrected_priority: 5,
            user_note: Some("Facture critique".to_string()),
            created_at: None,
        };

        save_correction(&pool, &entry)
            .await
            .expect("Save correction 1 doit réussir");

        // 1 seule correction : pas encore de règle synthétisée (seuil = 2)
        let rules_1 = get_all_learned_rules(&pool, "default")
            .await
            .expect("Récupération règles");
        assert_eq!(rules_1.len(), 0);

        // Les exemples restent disponibles, mais ne créent pas de règle sans confirmation explicite.
        let entry2 = CorrectionEntry {
            id: None,
            email_id: "mail-124".to_string(),
            sender: "test@domain.com".to_string(),
            subject_keywords: "urgent invoice 2".to_string(),
            original_category: "promotions".to_string(),
            corrected_category: "urgent".to_string(),
            original_priority: 1,
            corrected_priority: 5,
            user_note: Some("Deuxième facture".to_string()),
            created_at: None,
        };
        save_correction(&pool, &entry2)
            .await
            .expect("Save correction 2 doit réussir");

        let example = TriageExample {
            email_id: "mail-123".into(),
            sender: "test@domain.com".into(),
            subject_keywords: "invoice".into(),
            original_category: Some("low_priority".into()),
            corrected_category: Some("urgent".into()),
            original_priority: Some(1),
            corrected_priority: Some(5),
            original_workspace_id: None,
            corrected_workspace_id: Some("pro".into()),
        };
        save_triage_example(&pool, &example)
            .await
            .expect("Save explicit example");
        let examples = get_relevant_triage_examples(&pool, "test@domain.com", "invoice", 5)
            .await
            .expect("Load explicit example");
        assert_eq!(examples.len(), 1);
        assert_eq!(examples[0].corrected_workspace_id.as_deref(), Some("pro"));

        let corrections = get_relevant_corrections(&pool, "test@domain.com", "urgent invoice", 5)
            .await
            .expect("Récupération corrections");
        assert_eq!(corrections.len(), 2);

        let rules = get_all_learned_rules(&pool, "default")
            .await
            .expect("Récupération règles");
        assert!(
            rules.is_empty(),
            "Aucune règle persistante sans confirmation explicite"
        );

        clear_learning_data(&pool).await.expect("Clear data");
        let rules_after = get_all_learned_rules(&pool, "default")
            .await
            .expect("Après clear");
        assert_eq!(rules_after.len(), 0);
        let examples_after = get_relevant_triage_examples(&pool, "test@domain.com", "invoice", 5)
            .await
            .unwrap();
        assert!(examples_after.is_empty());
    }

    #[tokio::test]
    async fn test_workspace_reassignment_instant_rule() {
        let pool = create_test_pool().await;
        let rule = save_reassignment_rule(&pool, "pro", "Professionnel", "boss@corp.com")
            .await
            .expect("Création règle réassignation doit réussir");

        assert_eq!(rule.workspace_id, "pro");
        assert_eq!(rule.confidence, 0.95);
        assert_eq!(rule.sample_count, 1);
        assert_eq!(
            rule.rule_text,
            "Classer les emails de 'boss@corp.com' dans le workspace 'Professionnel'"
        );

        // Test de réitération (idempotence & incrémentation de sample_count)
        let rule2 = save_reassignment_rule(&pool, "pro", "Professionnel", "boss@corp.com")
            .await
            .expect("Mise à jour règle réassignation doit réussir");
        assert_eq!(rule2.sample_count, 2);
        assert_eq!(rule2.confidence, 0.95);
    }
}
