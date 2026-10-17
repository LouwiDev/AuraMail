use crate::db::learning::CorrectionEntry;
use crate::mail::WorkspaceItem;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TriageResult {
    pub category: String, // 'urgent' | 'action_required' | 'newsletter' | 'receipt' | 'low_priority'
    pub priority_score: u8, // 1 to 5
    pub summary: String, // One-line TL;DR
    pub reasoning: String, // Transparent reason
    pub suggested_quick_replies: Vec<String>,
    #[serde(default)]
    pub assigned_workspace_id: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct EmailContent {
    pub id: String,
    pub from: String,
    pub subject: String,
    pub body_plain: String,
    pub date: String,
}

#[async_trait]
pub trait AuraLLM: Send + Sync {
    async fn triage_email(
        &self,
        email: &EmailContent,
        learning_context: &[CorrectionEntry],
        workspaces: &[WorkspaceItem],
    ) -> Result<TriageResult, String>;
    async fn generate_reply(&self, email: &EmailContent, intent: &str) -> Result<String, String>;
}

fn build_few_shot_instructions(learning_context: &[CorrectionEntry]) -> String {
    if learning_context.is_empty() {
        return String::new();
    }

    let mut instructions = String::from(
        "\n\n🚨 RÈGLES ET EXEMPLES APPRIS DE L'UTILISATEUR (Respecte impérativement ces préférences) :\n"
    );
    for (i, c) in learning_context.iter().enumerate() {
        instructions.push_str(&format!(
            "- Exemple {}: Expéditeur '{}' (mots-clés sujet: '{}') => Corrigé en catégorie '{}' avec priorité {}/5.{}\n",
            i + 1,
            c.sender,
            c.subject_keywords,
            c.corrected_category,
            c.corrected_priority,
            c.user_note.as_ref().map(|n| format!(" Note utilisateur: '{}'", n)).unwrap_or_default()
        ));
    }
    instructions
}

/// Construit la section du prompt système listant les workspaces thématiques de l'utilisateur
pub fn build_workspace_triage_prompt(workspaces: &[WorkspaceItem]) -> String {
    if workspaces.is_empty() {
        return String::new();
    }

    let mut prompt = String::from("\n\n🎯 WORKSPACES THÉMATIQUES DISPONIBLES :\n");
    prompt.push_str("Attribue impérativement cet email au workspace le plus pertinent parmi la liste suivante en renseignant le champ 'assigned_workspace_id' avec son ID exact :\n");
    for ws in workspaces {
        prompt.push_str(&format!("- ID: \"{}\" | Nom: \"{}\"\n", ws.id, ws.name));
    }
    prompt.push_str("Si aucun workspace ne convient spécifiquement ou en cas de doute, utilise le premier workspace disponible ou retourne sa valeur.\n");
    prompt
}

/// Valide et sécurise l'ID de workspace retourné par le LLM avec repli sécurisé (safe fallback)
pub fn sanitize_assigned_workspace_id(
    assigned_id: Option<String>,
    workspaces: &[WorkspaceItem],
) -> Option<String> {
    if workspaces.is_empty() {
        return None;
    }

    match assigned_id {
        Some(ref id) if !id.trim().is_empty() => {
            let trimmed = id.trim();
            if let Some(matched) = workspaces.iter().find(|w| w.id == trimmed) {
                Some(matched.id.clone())
            } else {
                // ID inconnu ou halluciné par le LLM -> repli sécurisé sur le premier workspace
                Some(workspaces[0].id.clone())
            }
        }
        _ => {
            // Champ absent, null ou chaîne vide -> repli sécurisé sur le premier workspace
            Some(workspaces[0].id.clone())
        }
    }
}

/// Fournisseur Local Ollama (zéro fuite de données, localhost:11434)
pub struct OllamaProvider {
    pub base_url: String,
    pub model: String,
}

impl OllamaProvider {
    pub fn new(base_url: Option<String>, model: Option<String>) -> Self {
        Self {
            base_url: base_url.unwrap_or_else(|| "http://127.0.0.1:11434".to_string()),
            model: model.unwrap_or_else(|| "llama3.2".to_string()),
        }
    }
}

#[async_trait]
impl AuraLLM for OllamaProvider {
    async fn triage_email(
        &self,
        email: &EmailContent,
        learning_context: &[CorrectionEntry],
        workspaces: &[WorkspaceItem],
    ) -> Result<TriageResult, String> {
        let client = reqwest::Client::new();
        let few_shot = build_few_shot_instructions(learning_context);
        let ws_prompt = build_workspace_triage_prompt(workspaces);
        let prompt = format!(
            "Tu es l'assistant de tri d'AuraMail. Analyse cet email et réponds UNIQUEMENT en JSON avec la structure exacte :\n\
            {{\"category\": \"urgent|action_required|newsletter|receipt|low_priority\", \"priority_score\": 1-5, \"summary\": \"résumé en 1 phrase\", \"reasoning\": \"pourquoi cette note\", \"suggested_quick_replies\": [\"réponse 1\", \"réponse 2\"], \"assigned_workspace_id\": \"id_workspace\"}}\n\
            {}{}\n\n\
            De : {}\nSujet : {}\nDate : {}\nCorps :\n{}",
            few_shot, ws_prompt, email.from, email.subject, email.date, email.body_plain
        );

        let body = serde_json::json!({
            "model": self.model,
            "messages": [
                {"role": "system", "content": "You are a precise email triage assistant. Output valid JSON only."},
                {"role": "user", "content": prompt}
            ],
            "format": "json",
            "stream": false
        });

        let res = client
            .post(format!("{}/api/chat", self.base_url))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Erreur de connexion Ollama : {}", e))?;

        let val: serde_json::Value = res
            .json()
            .await
            .map_err(|e| format!("Erreur parsing réponse Ollama : {}", e))?;

        let content_str = val["message"]["content"]
            .as_str()
            .ok_or_else(|| "Champ content manquant dans la réponse Ollama".to_string())?;

        let mut triage: TriageResult = serde_json::from_str(content_str)
            .map_err(|e| format!("Échec du décodage du JSON de triage : {}. Contenu brut : {}", e, content_str))?;

        // Application du repli sécurisé pour assigned_workspace_id
        triage.assigned_workspace_id = sanitize_assigned_workspace_id(triage.assigned_workspace_id, workspaces);

        Ok(triage)
    }

    async fn generate_reply(&self, email: &EmailContent, intent: &str) -> Result<String, String> {
        let client = reqwest::Client::new();
        let prompt = format!(
            "Rédige une réponse d'email professionnelle et soignée basée sur cette consigne utilisateur : '{}'.\n\nEmail reçu :\nDe : {}\nSujet : {}\nCorps :\n{}",
            intent, email.from, email.subject, email.body_plain
        );

        let body = serde_json::json!({
            "model": self.model,
            "messages": [
                {"role": "system", "content": "Tu es un rédacteur d'email concis, élégant et professionnel. Rédige uniquement le corps de l'email sans formule de méta-commentaire."},
                {"role": "user", "content": prompt}
            ],
            "stream": false
        });

        let res = client
            .post(format!("{}/api/chat", self.base_url))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Erreur Ollama : {}", e))?;

        let val: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
        Ok(val["message"]["content"].as_str().unwrap_or("").to_string())
    }
}

/// Fournisseur universel compatible OpenAI (Claude via proxy, Gemini via compat, Groq, DeepSeek, vLLM)
pub struct OpenAICompatibleProvider {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

impl OpenAICompatibleProvider {
    pub fn new(base_url: String, api_key: String, model: String) -> Self {
        Self { base_url, api_key, model }
    }
}

#[async_trait]
impl AuraLLM for OpenAICompatibleProvider {
    async fn triage_email(
        &self,
        email: &EmailContent,
        learning_context: &[CorrectionEntry],
        workspaces: &[WorkspaceItem],
    ) -> Result<TriageResult, String> {
        let client = reqwest::Client::new();
        let few_shot = build_few_shot_instructions(learning_context);
        let ws_prompt = build_workspace_triage_prompt(workspaces);
        let prompt = format!(
            "Analyse cet email et réponds UNIQUEMENT en JSON avec la structure exacte :\n\
            {{\"category\": \"urgent|action_required|newsletter|receipt|low_priority\", \"priority_score\": 1-5, \"summary\": \"résumé en 1 phrase\", \"reasoning\": \"pourquoi\", \"suggested_quick_replies\": [\"réponse 1\", \"réponse 2\"], \"assigned_workspace_id\": \"id_workspace\"}}\n\
            {}{}\n\n\
            De : {}\nSujet : {}\nCorps :\n{}",
            few_shot, ws_prompt, email.from, email.subject, email.body_plain
        );

        let body = serde_json::json!({
            "model": self.model,
            "messages": [
                {"role": "system", "content": "You are a precise email triage assistant. Output valid JSON only."},
                {"role": "user", "content": prompt}
            ],
            "response_format": { "type": "json_object" }
        });

        let url = format!("{}/chat/completions", self.base_url.trim_end_matches('/'));
        let res = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", self.api_key))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Erreur appel API : {}", e))?;

        let val: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
        let content_str = val["choices"][0]["message"]["content"]
            .as_str()
            .ok_or_else(|| "Pas de message de l'IA".to_string())?;

        let mut triage: TriageResult = serde_json::from_str(content_str)
            .map_err(|e| format!("Échec décodage JSON : {}. Contenu : {}", e, content_str))?;

        // Application du repli sécurisé pour assigned_workspace_id
        triage.assigned_workspace_id = sanitize_assigned_workspace_id(triage.assigned_workspace_id, workspaces);

        Ok(triage)
    }

    async fn generate_reply(&self, email: &EmailContent, intent: &str) -> Result<String, String> {
        let client = reqwest::Client::new();
        let prompt = format!(
            "Rédige une réponse d'email concise basée sur : '{}'.\n\nEmail reçu :\nDe : {}\nSujet : {}\nCorps :\n{}",
            intent, email.from, email.subject, email.body_plain
        );

        let body = serde_json::json!({
            "model": self.model,
            "messages": [
                {"role": "system", "content": "Rédige uniquement le corps de l'email sans bla-bla d'introduction."},
                {"role": "user", "content": prompt}
            ]
        });

        let url = format!("{}/chat/completions", self.base_url.trim_end_matches('/'));
        let res = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", self.api_key))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Erreur appel API : {}", e))?;

        let val: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
        Ok(val["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_workspace_prompt_inclusion() {
        let workspaces = vec![WorkspaceItem {
            id: "pro".into(),
            name: "Professionnel".into(),
            icon: "briefcase".into(),
            color: "#3b82f6".into(),
            unread_count: 0,
        }];
        let prompt = build_workspace_triage_prompt(&workspaces);
        assert!(prompt.contains("Professionnel"));
        assert!(prompt.contains("assigned_workspace_id"));
        assert!(prompt.contains("pro"));
    }

    #[test]
    fn test_workspace_prompt_empty() {
        let workspaces: Vec<WorkspaceItem> = vec![];
        let prompt = build_workspace_triage_prompt(&workspaces);
        assert_eq!(prompt, "");
    }

    #[test]
    fn test_workspace_prompt_multiple() {
        let workspaces = vec![
            WorkspaceItem {
                id: "pro".into(),
                name: "Professionnel".into(),
                icon: "briefcase".into(),
                color: "#3b82f6".into(),
                unread_count: 0,
            },
            WorkspaceItem {
                id: "perso".into(),
                name: "Personnel".into(),
                icon: "user".into(),
                color: "#10b981".into(),
                unread_count: 0,
            },
        ];
        let prompt = build_workspace_triage_prompt(&workspaces);
        assert!(prompt.contains("Professionnel"));
        assert!(prompt.contains("pro"));
        assert!(prompt.contains("Personnel"));
        assert!(prompt.contains("perso"));
        assert!(prompt.contains("assigned_workspace_id"));
    }

    #[test]
    fn test_sanitize_assigned_workspace_id() {
        let workspaces = vec![
            WorkspaceItem {
                id: "pro".into(),
                name: "Professionnel".into(),
                icon: "briefcase".into(),
                color: "#3b82f6".into(),
                unread_count: 0,
            },
            WorkspaceItem {
                id: "perso".into(),
                name: "Personnel".into(),
                icon: "user".into(),
                color: "#10b981".into(),
                unread_count: 0,
            },
        ];

        // 1. ID valide et existant
        assert_eq!(
            sanitize_assigned_workspace_id(Some("perso".to_string()), &workspaces),
            Some("perso".to_string())
        );

        // 2. ID valide avec espaces superflus
        assert_eq!(
            sanitize_assigned_workspace_id(Some("  pro  ".to_string()), &workspaces),
            Some("pro".to_string())
        );

        // 3. ID halluciné ou inconnu -> repli sécurisé sur le premier workspace ("pro")
        assert_eq!(
            sanitize_assigned_workspace_id(Some("unknown_workspace".to_string()), &workspaces),
            Some("pro".to_string())
        );

        // 4. ID absent (None) -> repli sécurisé sur le premier workspace ("pro")
        assert_eq!(
            sanitize_assigned_workspace_id(None, &workspaces),
            Some("pro".to_string())
        );

        // 5. Chaîne vide -> repli sécurisé sur le premier workspace ("pro")
        assert_eq!(
            sanitize_assigned_workspace_id(Some("".to_string()), &workspaces),
            Some("pro".to_string())
        );
        assert_eq!(
            sanitize_assigned_workspace_id(Some("   ".to_string()), &workspaces),
            Some("pro".to_string())
        );

        // 6. Aucun workspace disponible -> None sans panique
        assert_eq!(
            sanitize_assigned_workspace_id(Some("pro".to_string()), &[]),
            None
        );
        assert_eq!(
            sanitize_assigned_workspace_id(None, &[]),
            None
        );
    }

    #[test]
    fn test_triage_result_deserialization_default_assigned_workspace_id() {
        let json_without_ws = r#"{
            "category": "urgent",
            "priority_score": 5,
            "summary": "Serveur inaccessible",
            "reasoning": "Alerte critique d'infrastructure",
            "suggested_quick_replies": ["En cours d'investigation"]
        }"#;

        let triage: TriageResult = serde_json::from_str(json_without_ws)
            .expect("Doit se désérialiser avec assigned_workspace_id par défaut à None");
        assert_eq!(triage.assigned_workspace_id, None);
        assert_eq!(triage.category, "urgent");
        assert_eq!(triage.priority_score, 5);

        let json_with_ws = r#"{
            "category": "action_required",
            "priority_score": 4,
            "summary": "Contrat à signer",
            "reasoning": "Document juridique",
            "suggested_quick_replies": ["Reçu"],
            "assigned_workspace_id": "pro"
        }"#;

        let triage2: TriageResult = serde_json::from_str(json_with_ws)
            .expect("Doit se désérialiser avec assigned_workspace_id présent");
        assert_eq!(triage2.assigned_workspace_id, Some("pro".to_string()));

        let json_with_null = r#"{
            "category": "newsletter",
            "priority_score": 1,
            "summary": "Infolettre hebdo",
            "reasoning": "Email promotionnel",
            "suggested_quick_replies": [],
            "assigned_workspace_id": null
        }"#;

        let triage3: TriageResult = serde_json::from_str(json_with_null)
            .expect("Doit se désérialiser quand assigned_workspace_id est explicitement null");
        assert_eq!(triage3.assigned_workspace_id, None);
    }
}
