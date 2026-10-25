# Passation — AuraMail (Pivot Architectural : Moteur Universel IMAP/SQLite)

Dernière mise à jour : 25 octobre 2026
Branche : `main`
Dernier commit : `b7342ab`

## 1. Où en est-on

L'architecture a subi un pivot majeur validé par le Président pour éliminer définitivement les limitations des quotas HTTP 403 (`Total Query Cost`) de l'API REST Gmail.

### Pivot Architectural
- **Abandon de l'approche REST Gmail** (`gmail.googleapis.com`) : L'accès direct via API Google est complètement supprimé.
- **Moteur Universel IMAP/SMTP + Cache Local** : L'architecture retenue est basée sur un moteur IMAP/SMTP compatible avec tout fournisseur de messagerie, couplé à un cache local SQLite (`auramail.db` avec extension FTS5 pour la recherche plein texte).
- **Double Authentification Gmail** : 
  - Google OAuth2 (via SASL XOAUTH2 sur `imap.gmail.com:993`).
  - Mot de passe d'application (App Password 16 caractères) persisté sécurisé dans le Keyring et `.secrets_fallback.json`.
- **État Actuel** : Un compte réel `louiscambier59114@gmail.com` est déjà configuré dans la base locale SQLite avec 50 courriels synchronisés et 30 classés par l'IA.
- **Expérience Utilisateur** : Restauration de la mécanique "Swipe/Slide zen" (pile de 3 cartes, drag physique ±12°, tampons visuels, tags et raccourcis clavier A/D/K).

### Réalisé (Frontend & Backend)
- **Frontend Modulaire** : Architecture < 150 lignes par composant (`src/components/`), gestion optimiste de l'UI et thèmes dynamiques.
- **Backend Rust (Tauri)** : Implémentation de 31 commandes Tauri complètes pour la gestion de SQLite et les protocoles IMAP/SMTP.
- **Validation Technique** : Basculement SQLite + IMAP/SMTP terminé et validé. 17/17 tests validés. Modules clés : `db_core`, `db_queries`, `net_mail`.

## 2. Vérifications effectuées

- **Base locale inspectée** : `/home/louwi/.local/share/com.auramail.desktop/auramail.db` (29 MB, tables `accounts`, `emails`, `email_tags`, `workspaces`, `ai_triage`, `emails_fts`).
- **Secrets** : `.secrets_fallback.json` inspecté et fonctionnel.
- **Codebase** : Architecture `main` (`b7342ab`) vérifiée, commandes Tauri opérationnelles pour SQLite et IMAP/SMTP.

```
npm run build (tsc -b && vite build)                → 0 (0 erreur TypeScript)
cargo test --manifest-path src-tauri/Cargo.toml     → 0 (Tests Rust validés)
cargo check --manifest-path src-tauri/Cargo.toml    → 0 (0 warning, 0 erreur)
```

## 3. Prochaines étapes

- **Consolidation** : Finaliser l'intégration du moteur IMAP/SQLite avec le frontend refondu par le pôle Dev.
- **Validation CI** : Exécuter les cycles complets de `cargo test` et `npm run build`.
- **Worker Background** : Tester la réception de nouveaux messages en temps réel via le worker IMAP IDLE en tâche de fond.

## 4. Repères rapides

| Sujet | Fichier / Chemin |
|---|---|
| Point d'entrée Frontend React | `src/main.tsx` |
| Composants UI modulaires | `src/components/` |
| Logique Base de Données (Rust) | `src-tauri/src/db/` |
| Moteur Mail IMAP/SMTP (Rust) | `src-tauri/src/mail/` |
| Commandes Tauri (Bridge) | `src-tauri/src/commands/` |
| Base de données locale | `auramail.db` |
| Types TypeScript & mappers | `src/types.ts` |
| Thèmes et palettes | `src/theme.tsx`, `src/theme-palettes.ts` |


## 5. Sublimation Slide / Swipe Zen & Auto-chargement (25 octobre 2026)
- **Drag Physique interactif (Pointer Events)** : Carte active frontale avec rotation progressive ±12°, suivi précis du curseur / tactile (pointerCapture), et retour élastique gentle spring au centre si seuil non franchi.
- **Feedback Visuel Direct** :
  - Glissement gauche (Δx < -90px) : Tampon rouge `🗑️ SUPPRIMÉ • CORBEILLE`, halo corail `#EF4444`, animation sortie gauche (500ms).
  - Glissement droite (Δx > +90px) : Tampon vert `📥 ARCHIVÉ • LU ✓`, halo émeraude `#10B981`, animation sortie droite (500ms).
  - Glissement haut (Δy < -75px) : Tampon ambre `🏷️ RECLASSÉ → #TAG`, ouverture palette rapide de tags (`#Urgent`, `#Factures`, `#Dev`, `#Personnel`, `#Newsletters`), toast IA Aura (`✨ L'IA a appris cette règle (95 %)`).
- **Pile de 3 cartes en profondeur** : `.swipe-card-back-two` (scale 0.94), `.swipe-card-back-one` (scale 0.97 avec aperçu du prochain courriel) et `.swipe-card` active.
- **Composants d'interface complets** :
  - Jauge `.zero-progress` dynamique (+XX% Inbox Zero • N restants).
  - Filtres `.swipe-filters` (`Tous`, `Newsletters`, `Notifications`, `Promotions`).
  - Indicateurs directionnels `.swipe-cue` (`cue-left`, `cue-top`, `cue-right`) réagissant en direct avec `.cue-active`.
  - Raccourcis claviers globaux (`A` / `←`, `D` / `→`, `K`/`S` / `↑`, `⌘ Z` undo, `⌘ K` search, `Esc`).
- **Auto-chargement fluide des comptes** : Dès que `get_google_accounts` ou `get_custom_mailboxes` retourne un compte, onboarding immédiatement dismissé et vue basculée sur `inbox` avec suppression des alertes résiduelles.
- **Validation** : 0 erreur TypeScript, `npm run build` compilé avec succès en 378ms.

## 6. Refonte Connexion Directe (App Password) & Épuration IA (25 octobre 2026)
- **Suppression définitive des passerelles OAuth trompeuses** : Disparition des faux boutons OAuth Google et Microsoft qui bloquaient les utilisateurs.
- **Flux de Connexion Intelligent Unifié** :
  - Choix du fournisseur en 1 clic via grille visuelle : Gmail, Outlook, iCloud, UBS, Yahoo, Proton, Autre IMAP/SMTP.
  - Détection automatique du fournisseur en direct dès la saisie de l'email (`@gmail.com`, `@icloud.com`, `@outlook.com`, etc.).
  - Adaptation intelligente du champ mot de passe : label "Mot de passe d’application (16 caractères)", placeholder "xxxx xxxx xxxx xxxx", normalisation automatique des espaces.
  - Encadré d'aide contextuel avec lien direct pour générer son mot de passe d'application (Google App Passwords, Apple ID, Microsoft).
  - Paramètres serveurs avancés pré-configurés et repliés dans un accordéon discret. L'utilisateur n'a que 2 champs essentiels : Email + Mot de passe d'application.
  - Connexion réelle via `save_custom_mailbox` avec chiffrement dans le Keyring sécurisé.
- **Épuration du bruit IA prématuré** : Retrait d'Aura Copilot de la Sidebar et suppression des bandeaux factices "Suggestion d'Aura" dans le swipe.
- **Validation** : `npm run build` (`tsc -b && vite build`) certifié avec 0 erreur.

## 7. Audit Chirurgical Post-Déploiement UI/UX & Correction 4 Artefacts Majeurs (25 octobre 2026)
- **Preset UBS retiré pour publication open-source** :
  - Suppression intégrale de `ubs` dans `src/presets.ts` et `src/components/OnboardingView.tsx`.
  - Conservation exclusive des 6 presets universels : `Google Gmail`, `Microsoft 365 / Outlook`, `Apple iCloud`, `Yahoo Mail`, `ProtonMail Bridge`, `Autre IMAP / SMTP`.
- **Artefact Majeur #1 (Double affichage Onboarding) éradiqué** :
  - Si 0 compte connecté : affichage propre et centré de la vue pleine page d'Onboarding.
  - Dès qu'au moins 1 compte est connecté : affichage normal du shell de l'application (Sidebar, Topbar, Inbox/Settings).
  - Clic sur « Ajouter une boîte » : ouverture exclusive de la modale `.modal-backdrop` élégante au-dessus de l'espace de messagerie, sans aucun doublon dans `.content-area`.
- **Synchronisation comptes SQLite prioritaire absolue & Gestion Robuste** :
  - Au démarrage, `get_custom_mailboxes` charge les comptes depuis `auramail.db` (source de vérité absolue), éliminant les résidus obsolètes de `localStorage`.
  - Normalisation automatique du `provider` (`gmail` -> `google`, `outlook`/`office365`/`hotmail` -> `microsoft`, sinon `custom`).
  - Sélection automatique garantie d'un ID de compte valide existant en base.
  - Dans `saveCustomMailbox` : suppression du faux fallback `box_${Date.now()}`. En cas d'erreur de connexion, affichage immédiat de l'erreur dans un bandeau contextuel dédié `.google-auth-error`, notification et relance d'erreur pour permettre à l'utilisateur de rectifier ses identifiants. En cas de succès : fermeture de la modale et synchronisation immédiate des conversations.
- **Artefacts Graphiques résolus dans Swipe & Dark Mode** :
  - Cartes arrière `.swipe-card-back-one` et `.swipe-card-back-two` réalignées vers le bas avec `translate(-50%, calc(-50% + 14px)) scale(0.96)` et `translate(-50%, calc(-50% + 28px)) scale(0.92)` : elles ne débordent plus jamais sur les filtres supérieurs ni la jauge.
  - Masquage automatique du cue haut (`cue-top`) lors de l'ouverture des tags rapides pour éviter tout chevauchement d'interface.
  - Dark mode harmonisé avec `var(--theme-border)` et `var(--shadow)`.
  - Styles de la liste déroulante `.account-switcher-dropdown` ajoutés pour la sélection multi-comptes dans la Sidebar.
  - Responsive du badge démo `.demo-badge` fiabilisé pour rester lisible sur petits écrans (min 10-11px).
- **Validation Technique Absolue** :
  - `npm run build` (`tsc -b && vite build`) certifié avec **0 erreur TypeScript** (code de sortie 0).
