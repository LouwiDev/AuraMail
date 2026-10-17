# 🌌 Document de Passation — Projet AuraMail

> **Date** : 17 Octobre 2026  
> **Projet** : AuraMail — Client de messagerie desktop open-source (MIT)  
> **Stack** : Tauri v2 (Rust) + React 19 + TypeScript + Tailwind CSS (esthétique Zen Browser) + SQLite FTS5  
> **Statut global** : **100% Terminé & Validé** (`cargo test` **83/83** au vert, `npx tsc --noEmit` & `npm run build` OK), graphe `/graphify` à jour (325 nœuds, 494 arêtes).

---

## 1. Vision & Philosophie du Projet

AuraMail est conçu comme une alternative moderne, minimaliste et respectueuse de la vie privée à Thunderbird et aux clients lourds fermés :
1. **Client Vierge ("Clean Slate")** : Zéro fausse donnée d'exposition ("Alexandre Martin"). Dès l'installation, l'application démarre propre, sans compte factice.
2. **Zéro Intermédiaire Cloud** : Connexions directes depuis la machine locale vers les serveurs IMAP/SMTP et vers les modèles d'IA configurés. Aucun serveur relais tiers.
3. **Bring Your Own Key (BYOK) & IA Locale** : Triage intelligent via modèles locaux (Ollama `127.0.0.1:11434`) ou fournisseurs cloud (Claude, Gemini, OpenAI-compatible).
4. **Apprentissage Continu (Few-Shot)** : L'IA apprend des corrections de l'utilisateur et mémorise ses préférences pour ne plus répéter les mêmes erreurs de classement.
5. **Esthétique Zen Browser** : Interface épurée noir & blanc / dark minimaliste, barre latérale rétractable, navigation par Workspaces, palette globale `Ctrl+K`.

---

## 2. Architecture Technique

```
┌────────────────────────────────────────────────────────────────────────┐
│                        FRONTEND (React 19 + Vite)                      │
│                                                                        │
│  [Zen Sidebar]     [Workspaces]     [Mail List]       [Mail Reader]    │
│  - Folders IMAP    - Personnel      - FTS5 Search     - Sandboxed CSP  │
│  - Collapse Icon   - Pro            - Badges IA       - Smart Replies  │
│  - Drag Targets    - Finance        - Unread Badges   - Plain / HTML   │
│                                                                        │
│                   Command Palette globale (Ctrl+K)                     │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Tauri v2 IPC (invoke / emit)
┌───────────────────────────────────▼────────────────────────────────────┐
│                         BACKEND (Rust / Tauri v2)                      │
│                                                                        │
│ ┌──────────────────────┐ ┌──────────────────────┐ ┌──────────────────┐ │
│ │     Mail Engine      │ │    Storage Engine    │ │   Keyring Store  │ │
│ │ - async-imap (Either)│ │ - SQLite 3 + FTS5    │ │ - OS Keychain    │ │
│ │ - lettre SMTP        │ │ - Triggers auto      │ │   (SecretService)│ │
│ │ - Mozilla ISPDB      │ │ - Batch persistence  │ │ - Fallback 0600  │ │
│ └──────────┬───────────┘ └──────────┬───────────┘ └─────────┬────────┘ │
│            │                        │                       │          │
│            └────────────────────────┼───────────────────────┘          │
│                                     ▼                                  │
│                       ┌───────────────────────────┐                    │
│                       │    AI Triage Pipeline     │                    │
│                       │ - Trait AuraLLM           │                    │
│                       │ - Few-Shot Context Inject │                    │
│                       │ - Ollama / OpenAI compat  │                    │
│                       └───────────────────────────┘                    │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Ce qui a été Réalisé & Validé

### 📧 Protocoles & Messagerie
- **Mozilla ISPDB Autoconfig (`src-tauri/src/mail/autoconfig.rs`)** : Découverte automatique des serveurs IMAP/SMTP à partir de n'importe quel domaine email via l'annuaire Thunderbird (avec fallback heuristique).
- **Moteur IMAP Universel (`src-tauri/src/mail/imap.rs`)** :
  - Implémentation du wrapper `EitherStream` supportant indifféremment les connexions SSL/TLS (port 993) et en clair (port 143).
  - Timeouts réseau stricts de 15 secondes pour éviter tout gel en cas de serveur injoignable.
  - Détection fiable des pièces jointes (`parsed.attachments().count() > 0`).
  - Décodage complet des corps de message (texte brut + HTML) via `mail-parser`.
- **Moteur SMTP (`src-tauri/src/mail/smtp.rs`)** : Envoi de messages avec support des identifiants sans format email (compatibilité cPanel/LDAP).
- **Préréglages Gmail & Outlook (`src/utils/mailPresets.ts`)** : Auto-remplissage immédiat des hôtes et ports, avec guide explicite pour le **Mot de passe d'application Google** (`myaccount.google.com/apppasswords`).

### 💾 Persistance & Base de Données
- **SQLite FTS5 (`src-tauri/src/db/mod.rs`)** :
  - Table virtuelle `emails_fts` avec triggers automatiques (`INSERT`, `UPDATE`, `DELETE`) pour indexation plein texte instantanée.
  - Fonction `sanitize_fts5_query` neutralisant les erreurs de syntaxe sur les caractères spéciaux (`@`, `:`, quotes).
  - Migration auto-réparatrice au démarrage vérifiant l'intégrité du schéma.
- **Sauvegarde par lot (`save_emails_batch`)** : Persistance atomique des courriels relevés en base locale. Les messages restent accessibles hors-ligne après redémarrage.
- **Persistance du Triage IA** : Jointure `LEFT JOIN ai_triage` dans `get_emails`. Les catégories, résumés et priorités calculés par l'IA ne disparaissent plus à la fermeture.

### 🛡️ Sécurité & Trousseau
- **Double Trousseau Sécurisé (`src-tauri/src/auth/mod.rs`)** :
  - Enregistrement prioritaire dans le Secret Service / Keyring de l'OS.
  - Secours chiffré local (`~/.local/share/com.auramail.desktop/.secrets_fallback.json` avec permissions strictes `0600`) pour parer aux défaillances de DBus sur Linux.
- **Rendu HTML Hermétique (`src/utils/sanitize.ts` & `MailReader.tsx`)** :
  - Iframe sandboxing `sandbox="allow-popups"` (exécution de script bannie).
  - Injection systématique d'une Content-Security-Policy stricte (`default-src 'none'; img-src data:`) bloquant les pixels espions par défaut avec bouton de déblocage volontaire.

---

## 4. Bugs Récemment Identifiés & Résolus

| Composant | Problème rencontré | Solution appliquée |
| :--- | :--- | :--- |
| **`commands.rs`** | Préfixe `ai_key_` ajouté par erreur sur les mots de passe de comptes, envoyant un mot de passe vide à IMAP. | Résolution directe de la clé brute `account_pass_...` + fallback backend direct dans `sync_imap_folder`. |
| **`lib.rs / db`** | Panic `table emails_fts has no column named id` sur les bases pré-existantes. | Migration auto-réparatrice vérifiant la colonne `id` et recréant l'index FTS5 proprement sans perte. |
| **`imap.rs`** | Bug d'opérateur booléen `!parsed.attachments().count() > 0`. | Corrigé en `count() > 0`. |
| **`WorkspaceSwitcher.tsx`** | Texte du workspace actif blanc sur fond blanc (`bg-zen-accent text-white`). | Corrigé en `bg-zen-elevated text-zen-text border border-zen-border`. |
| **`App.tsx`** | Échecs de relève avalés silencieusement dans la console. | Ajout de l'état `syncError` et d'un bandeau rouge explicite avec bouton de reconnexion dans `MailList`. |

---

## 5. Chantiers R1–R4 Réalisés & Validés (17 Octobre 2026)

Le plan technique complet (`docs/superpowers/plans/2026-10-17-real-folders-idle-and-workspace-triage.md`) est **100% implémenté et audité** :

### 1. ✅ Affichage des Vrais Dossiers IMAP (R1)
- **Réalisé** : Découverte dynamique via `ImapEngine::list_mailboxes`, normalisation multi-fournisseurs (`normalize_folder_name` pour Gmail, Outlook, RFC 6154, hiérarchies imbriquées), commande IPC `get_account_folders` avec compteurs de non-lus SQLite, et affichage groupé (Système / Personnalisés) dans `ZenSidebar.tsx` & `App.tsx`.

### 2. ✅ Synchronisation en Temps Réel — IMAP IDLE / Background Worker (R2)
- **Réalisé** : Worker Tokio non-bloquant (`src-tauri/src/mail/idle.rs`, `start_account_idle_worker`) avec registre anti-doublon (`ACTIVE_WORKERS`), backoff exponentiel (plafonné à 300s), sauvegarde atomique `save_emails_batch`, émission de l'événement `auramail://new-mail`, démarrage automatique dans `lib.rs` et `commands::add_account`, et rafraîchissement temps réel dans `src/App.tsx`.

### 3. ✅ Triage Thématique Workspaces par l'IA & Badges (R3)
- **Réalisé** : Migration SQLite auto-réparatrice (`emails.workspace_id`), enrichissement de `TriageResult` (`assigned_workspace_id`), constructeur de prompt `build_workspace_triage_prompt` avec garde-fou anti-injection et fallback sécurisé dans `src-tauri/src/ai/mod.rs`, et affichage des badges colorés dynamiques dans `src/components/mail/MailList.tsx`.

### 4. ✅ Glisser-Déposer & Apprentissage Few-Shot Instantané (R4)
- **Réalisé** : Drag-and-Drop HTML5 des cartes d'emails (`MailList.tsx`) vers les Workspaces (`WorkspaceSwitcher.tsx`), commande IPC `reassign_email_workspace`, création/mise à jour immédiate d'une règle apprise à **95% de confiance** (`0.95`) dans `src-tauri/src/db/learning.rs` (`save_reassignment_rule`), et toast de confirmation dans `src/App.tsx`.

---

## 6. Commandes Clés & Procédure de Test

### Lancer en développement
```bash
npm run tauri dev
```

### Exécuter la suite de tests Rust
```bash
cargo test --manifest-path src-tauri/Cargo.toml
```
*(83 tests unitaires et d'intégration adversariale tous au vert : 10 tests unitaires `src/` + 73 tests d'intégration `tests/`)*

### Compiler le frontend TypeScript
```bash
npm run build
```

### Construire le paquet de production (AppImage / Binaire natif)
```bash
npm run tauri build
```
Les artefacts générés se trouvent dans `src-tauri/target/release/bundle/appimage/`.

---

## 7. Règles de Contribution & Conventions

- **Doctrine Git** : Aucun push automatique sans validation explicite de l'utilisateur (dépôt actuellement en pause locale sur `main`).
- **Ligne d'attribution obligatoire** pour les commits :  
  `Co-Authored-By: Claude Code <noreply@anthropic.com>`
- **Pas de troncature de code** : Tout code modifié ou créé doit être complet, testable et sans placeholders paresseux (`// ... reste du code`).
- **Graphe d'architecture persistant** : Consultable via `graphify-out/graph.html` ou interrogeable via `/graphify query "<question>"`.
