# Plan d'Exécution & Remise à Niveau AuraMail

## 1. Objectif
Transformer AuraMail en un client mail desktop open-source de premier ordre :
- Persistance complète et robuste des emails rapatriés via IMAP dans SQLite
- Indexation SQLite FTS5 (Full-Text Search) pour recherche instantanée locale
- Sécurisation hermétique du rendu HTML des courriels contre les failles XSS
- Factorisation propre de la configuration de compte (ISPDB + Presets Gmail/Outlook)
- Nettoyage du code mort et renforcement des tests unitaires Rust

---

## 2. Découpage en Tâches

### Tâche 1 : Persistance automatique IMAP vers SQLite (`src-tauri/src/mail/imap.rs` & `commands.rs`)
- Dans `sync_imap_folder` ou `commands.rs`, insérer automatiquement en base SQLite chaque email téléchargé via `db::save_email` s'il n'existe pas déjà (unicité basée sur `id` ou `message_id`).
- Mettre à jour `db/mod.rs` si besoin pour supporter l'insertion idempotente (`INSERT OR IGNORE` / `ON CONFLICT DO UPDATE`).
- Valider la persistance : quand on relance l'application ou qu'on clique sur un dossier, `get_emails` restitue bien les courriels sauvegardés sans nécessiter une ré-interrogation réseau complète.

### Tâche 2 : Indexation & Recherche Plein Texte FTS5 (`src-tauri/src/db/mod.rs` & `commands.rs`)
- Créer la table virtuelle SQLite `emails_fts` avec triggers de synchronisation automatique lors des `INSERT`, `UPDATE`, `DELETE` sur `emails`.
- Implémenter une commande Tauri `search_emails_fts(query: String, account_id: Option<String>) -> Vec<EmailRow>` ultra-performante.
- Relier cette commande à la palette `Ctrl+K` (`CommandPalette.tsx`) et à la barre de recherche rapide de `MailList.tsx`.

### Tâche 3 : Sécurisation du Rendu HTML & Prévention XSS (`src/components/mail/MailReader.tsx`)
- Installer ou intégrer un assainissement rigoureux (DOMPurify ou iframe sandboxing strict avec `sandbox=""` et gestion sans injection de scripts).
- S'assurer que le contenu HTML ne peut exécuter aucun script malveillant ni fuiter des cookies ou accéder au runtime Tauri.
- Mode texte brut par défaut avec bascule propre HTML sans risque.

### Tâche 4 : Factorisation des Préréglages et Nettoyage UI (`src/utils/mailPresets.ts`, `AccountModal.tsx`, `OnboardingWizard.tsx`)
- Extraire la logique d'auto-complétion Gmail/Outlook et d'autoconfiguration Mozilla ISPDB dans un utilitaire commun testé (`src/utils/mailPresets.ts`).
- Éliminer le code dupliqué entre l'assistant d'accueil (`OnboardingWizard.tsx`) et la modale d'ajout de compte (`AccountModal.tsx`).
- Supprimer les reliquats d'OAuth2 factice et clarifier les messages d'aide pour l'utilisateur.

### Tâche 5 : Tests Unitaires & Fiabilité Rust (`src-tauri/`)
- Ajouter des tests unitaires dans `src-tauri/src/db/mod.rs` (initialisation de base, insertion, recherche FTS5, corrections de triage).
- Ajouter des tests unitaires pour le parser XML Mozilla Autoconfig (`mail/autoconfig.rs`).
- Vérifier que `cargo test` s'exécute et passe à 100%.
