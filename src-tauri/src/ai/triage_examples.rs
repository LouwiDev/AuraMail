use crate::db::learning::TriageExample;

/// N'utilise que des corrections proches par expéditeur exact ou mots significatifs du sujet.
pub fn select_relevant_examples<'a>(
    examples: &'a [TriageExample],
    sender: &str,
    subject: &str,
    limit: usize,
) -> Vec<&'a TriageExample> {
    let normalized_subject = subject.to_lowercase();
    examples
        .iter()
        .filter(|example| {
            let sender_matches = example.sender.eq_ignore_ascii_case(sender);
            let terms = example
                .subject_keywords
                .split(|character: char| !character.is_alphanumeric())
                .filter(|term| term.chars().count() >= 4)
                .collect::<Vec<_>>();
            let subject_matches = !terms.is_empty()
                && terms
                    .iter()
                    .all(|term| normalized_subject.contains(&term.to_lowercase()));
            sender_matches || subject_matches
        })
        .take(limit)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example(sender: &str, subject: &str) -> TriageExample {
        TriageExample {
            email_id: format!("{sender}:{subject}"),
            sender: sender.into(),
            subject_keywords: subject.into(),
            original_category: None,
            corrected_category: Some("receipt".into()),
            original_priority: None,
            corrected_priority: Some(2),
            original_workspace_id: None,
            corrected_workspace_id: None,
        }
    }

    #[test]
    fn requires_exact_sender_or_all_significant_subject_terms() {
        let examples = vec![
            example("shop@example.test", "invoice april"),
            example("other@example.test", "invoice april"),
            example("other@example.test", "invoice may"),
            example("other@example.test", ""),
        ];
        let selected = select_relevant_examples(&examples, "shop@example.test", "Something new", 5);
        assert_eq!(selected.len(), 1);
        assert_eq!(selected[0].subject_keywords, "invoice april");

        let selected =
            select_relevant_examples(&examples, "new@example.test", "Invoice April due", 5);
        assert_eq!(selected.len(), 3);
    }

    #[test]
    fn respects_the_small_context_limit() {
        let examples = vec![
            example("a@example.test", "invoice"),
            example("b@example.test", "invoice"),
        ];
        assert_eq!(
            select_relevant_examples(&examples, "a@example.test", "invoice", 1).len(),
            1
        );
    }
}
