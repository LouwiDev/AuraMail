# Moteur IA embarqué (sidecar llama-server + worker ONNX) et chargement monotone de la boîte mail

* **Author:** LouwiDev
* **Status:** Proposed
* **Date:** 2026-12-08

--------------------------------------------------------------------------------

## Overview

Cette mise à jour supprime la dépendance obligatoire à un serveur Ollama externe et élimine le préchargement simultané de deux modèles LLM (`auramate-v1` et `auradecision-v3`) au démarrage d'AuraMail. L'architecture repose sur trois composants indépendants :

1. **Chargement monotone de la boîte mail et bannière d'état** : suppression des retours vers l'état pré-chargement lors des synchronisations IMAP et isolation des pannes réseau ou IA dans une bannière interne persistante avec actions de reprise séparées.
2. **Copilot à la demande sur sidecar embarqué** : téléchargement à la demande du binaire `llama-server` (`llama.cpp`) lors de l'activation de l'IA locale (URLs de release et empreintes SHA-256 épinglées dans le binaire Rust), chargement à la demande d'`auramate-v1`, déchargement automatique au repos et profil matériel conservateur avec repli CPU automatique sous Linux, Windows et macOS.
3. **Triage léger hors LLM dans un worker éphémère** : exécution prioritaire des règles locales en SQLite, complétée par un classifieur ONNX Runtime quantifié QInt8 (`multilingual-MiniLM-L12-v2`, ~115 Mo sur disque, ≤ 200 Mo pic RSS dans un sous-processus worker tué en fin de lot) et un parseur de dates déterministe FR/EN extrait d'`ai_triage.rs`.

--------------------------------------------------------------------------------

## The Problem

Aujourd'hui, le démarrage et l'usage quotidien d'AuraMail souffrent de quatre problèmes techniques mesurables :

* **Prérequis et surcharge au démarrage** : [ai_config.rs](../../src-tauri/src/ai_config.rs) impose `provider: "ollama"` (`http://localhost:11434`) et deux modèles GGUF Q4_K_M distincts (~1,9 Go cumulés : `auramate-v1` ~941 Mo et `auradecision-v3` ~986 Mo). L'utilisateur doit installer et maintenir Ollama, et le démarrage à froid de deux LLM sature la mémoire et le CPU sur une machine à 8 Go de RAM sans GPU dédié.
* **Chemins de stockage limités à Linux et identifiants divergents** : `auramate_models_dir()` ([ai_config.rs](../../src-tauri/src/ai_config.rs#L624-L630)) et `get_data_dir()` ([db_core.rs](../../src-tauri/src/db_core.rs#L47-L76)) ne résolvent que `XDG_DATA_HOME` / `~/.local/share` (sous `com.auramail.desktop` et `auramail/models`, alors que [tauri.conf.json](../../src-tauri/tauri.conf.json#L5) déclare `fr.auramail.desktop`), sans gestion native de Windows (`LOCALAPPDATA`) ni de macOS (`Application Support`).
* **Régression visuelle au chargement de la boîte mail** : dans [App.tsx](../../src/App.tsx) et [MailListView.tsx](../../src/components/MailListView.tsx), les dépendances instables de `loadInbox`, l'absence de jeton anti-course sur les appels et événements temps réel, les appels concurrents à `triage_unprocessed_inbox` et les rechargements complets après certaines actions utilisateur provoquent un retour de la liste vers son état antérieur.
* **Gestion muette ou éphémère des pannes** : les erreurs de synchronisation `gmail_sync_folder` sont ignorées dès que le cache local n'est pas vide, et les erreurs IA passent par un toast de 2,4 s sans action de récupération.

--------------------------------------------------------------------------------

## Goals

* **Démarrage sans IA en mémoire** : objectif cible d'affichage de la boîte mail depuis SQLite en < 1 s (référence : ~1 000 e-mails en cache sur SSD / 8 Go RAM) avec **0 Mo de RAM alloués à l'IA** et **aucune dépendance externe** (Ollama non requis).
* **Chargement monotone de la boîte mail** : supprimer les appels redondants au montage et empêcher toute réponse tardive (pull, pagination ou événement IDLE) d'écraser un état plus récent.
* **Isolation des pannes** : remplacer les erreurs ignorées ou toasts éphémères par une bannière interne persistante proposant des actions distinctes selon la nature de la panne (IA vs réseau IMAP).
* **Moteur Copilot embarqué à la demande (Linux, Windows, macOS)** : télécharger `llama-server` à la demande depuis le miroir dédié AuraMail (URLs et SHA-256 épinglés dans le binaire), charger `auramate-v1` uniquement sur action Copilot, le décharger après inactivité et brider RAM/threads/contexte avec repli CPU automatique.
* **Triage léger isolé hors LLM** : remplacer `auradecision-v3` par un sous-processus worker éphémère exécutant ONNX Runtime QInt8 (~115 Mo sur disque, ≤ 200 Mo pic RSS, 0 Mo au repos, latence cible ~50 ms/e-mail sur CPU x86_64) couplé au parseur de dates déterministe FR/EN.
* **Chemins multi-OS natifs et rétrocompatibles** : résoudre les répertoires selon les conventions natives de chaque OS sans `AppHandle` (pour préserver `auramail-cli` et les tests), tout en réutilisant `com.auramail.desktop`, `./.auramail_data` et les `.gguf` existants.

--------------------------------------------------------------------------------

## Non-Goals

* Bundler les binaires `llama-server`, les poids GGUF ou le modèle ONNX directement dans les installeurs `.deb`, `.dmg` ou `.exe`.
* Maintenir `auradecision-v3` comme second modèle LLM GGUF obligatoire.
* Maintenir en parallèle cinq moteurs d'inférence natifs (`MLX`, `OpenVINO GenAI`, `ik_llama.cpp`, `ktransformers`, `WebLLM`) dans cette version.
* Introduire dès la v1 une infrastructure de manifeste dynamique signé (Ed25519/Minisign) ou des sondes matérielles spécifiques par vendeur (P-cores/E-cores, VRAM dédiée).
* Réécrire les protocoles IMAP/SMTP ou refondre les écrans de lecture et de composition hors des états de chargement et de notification.

--------------------------------------------------------------------------------

## Open Questions

Aucune question ouverte restante à ce stade : hébergement par URLs/SHA-256 épinglés dans le binaire, distribution à la demande du modèle ONNX et profil matériel conservateur par défaut sont arrêtés pour la v1.

--------------------------------------------------------------------------------

## Critical User Journeys (CUJs)

### CUJ 1: Démarrage à froid sur machine 8 Go RAM sans GPU dédié et sans Ollama

* **Given**: L'utilisateur lance AuraMail sur un PC portable Windows ou Linux (8 Go de RAM, sans GPU dédié ni Ollama installé) avec un cache SQLite existant.
* **When**: L'application démarre et ouvre la boîte de réception.
* **Then**: La liste des e-mails s'affiche depuis SQLite (objectif cible < 1 s pour 1 000 messages) avec 0 Mo de RAM consommés par l'IA ; la synchronisation réseau met à jour la vue de manière incrémentale sans jamais revenir à l'état pré-chargement.

### CUJ 2: Triage automatique d'un e-mail avec échéance (FR/EN)

* **Given**: Un nouvel e-mail contenant une demande d'action et une échéance (« à rendre avant vendredi » ou « due tomorrow ») arrive pendant la synchronisation.
* **When**: Le pipeline de triage s'exécute en arrière-plan.
* **Then**: Les règles locales SQLite sont évaluées en premier ; si aucune règle stricte ne correspond, le worker éphémère ONNX Runtime QInt8 attribue une catégorie sur 1 à 2 threads CPU puis se termine (0 Mo résiduel), et le parseur de dates déterministe extrait une date normalisée (`YYYY-MM-DD`) ou `None` en cas d'ambiguïté, sans démarrer de LLM génératif.

### CUJ 3: Activation à la demande du Copilot local

* **Given**: L'utilisateur active l'IA locale pour la première fois (ou clique sur résumer/rédiger après une période de veille).
* **When**: L'action Copilot est déclenchée.
* **Then**: Au premier usage uniquement, AuraMail télécharge et vérifie par SHA-256 le binaire `llama-server` et le modèle `auramate-v1` (ou réutilise les `.gguf` existants). Une fois en cache disque, le sidecar démarre à froid en 1–3 s avec le profil matériel conservateur (ou le profil choisi), répond à la requête, puis se décharge automatiquement après le délai d'inactivité.

### CUJ 4: Panne réseau IMAP ou arrêt/OOM du moteur IA

* **Given**: L'utilisateur consulte sa boîte mail alors que la connexion IMAP échoue sur un compte ou que le sidecar `llama-server` / worker ONNX s'arrête suite à un manque de mémoire (OOM).
* **When**: L'erreur survient pendant une synchronisation ou une requête IA.
* **Then**: L'application principale reste active et les e-mails en cache restent lisibles. Une bannière interne persistante affiche la cause exacte et les actions adaptées : **[Continuer sans l'IA]** / **[Redémarrer le moteur]** pour une panne IA, ou **[Continuer hors-ligne]** / **[Réessayer]** pour une panne réseau du compte actif.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Vue d'ensemble et flux de données

L'architecture sépare strictement le chemin critique mail (SQLite + IMAP/SMTP) des deux sous-systèmes IA (worker éphémère ONNX hors LLM, et Copilot `llama-server` supervisé à la demande). Le frontend communique uniquement via IPC Tauri ; la WebView n'accède jamais directement au port local du moteur IA.

```mermaid
flowchart TD
    UI["React UI (App.tsx / MailListView.tsx)"] <-->|"IPC Tauri"| CORE["Mail & SQLite Core (db_core.rs / gmail / net_mail.rs)"]
    CORE -->|"Événement sync-error (par accountId)"| BANNER["SystemStatusBanner.tsx"]
    BANNER -->|"Affichage et actions de reprise"| UI
    CORE -->|"E-mails non triés"| TRIAGE["Pipeline Triage (ai_triage.rs)"]
    TRIAGE -->|"1. Règles locales et heuristiques"| RULES["learned_triage_rules (SQLite)"]
    RULES -->|"Si non résolu"| WORKER["Worker éphémère --triage-worker (ort QInt8, 1-2 threads)"]
    TRIAGE -->|"Hors Newsletters / Phishing"| DATEP["date_parser.rs (FR/EN déterministe)"]
    UI -->|"Action Copilot à la demande"| SUP["AiEngineSupervisor (ai_engine.rs)"]
    SUP -->|"Événement ai-engine-status"| BANNER
    SUP -->|"Mutex requête + jeton annulation"| SIDECAR["Sidecar llama-server (127.0.0.1:ephemere + api-key)"]
    SUP -.->|"Repli avancé"| EXT["Ollama / API Externe / rules_only"]
    MIRROR["Miroir dédié AuraMail (URLs + SHA-256 épinglés)"] -.->|"Téléchargement à la demande"| SUP
```

### 2. Superviseur de moteur Copilot (`AiEngineSupervisor` dans `ai_engine.rs`)

* **Profil matériel conservateur par défaut et repli CPU automatique** :
  * Au démarrage du sidecar, `sysinfo` lit la RAM totale et libre ainsi que le nombre de cœurs physiques. Pour éviter la sur-ingénierie et les sondes OS fragiles par vendeur GPU, la v1 applique des profils bornés sur `RAM totale / libre` sans sonde P-core/VRAM spécifique, avec trois paliers sans trou :

  | Profil | Condition de détection par défaut | `num_ctx` | Threads CPU | TTL d'inactivité | Backend / Mémoire |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | **Éco** | RAM totale ≤ 8 Go ou RAM libre < 3 Go | `2048` | `min(physical_cores / 2, 4)` (min `1`) | `120 s` | `mlock = false`, CPU/Vulkan (`-fa 0` par défaut sur iGPU) |
  | **Équilibré** | 8 Go < RAM totale < 24 Go | `4096` | `min(physical_cores, 6)` | `300 s` | `mlock = false`, Metal (`-ngl 99`) sur macOS ou Vulkan/CPU ailleurs |
  | **Performance** | RAM totale ≥ 24 Go | `8192` | `min(physical_cores, 8)` | `600 s` | `-ngl 99`, Metal/CUDA/Vulkan (`-fa 1`), `--cache-type-k q8_0` |

  * *Glossaire des options `llama-server`* : `-ngl 99` décharge les couches sur GPU ; `-fa 0` / `-fa 1` désactive ou active Flash Attention (désactivé par défaut en profil *Éco* pour éviter les régressions sur iGPU Intel Iris Xe) ; `--cache-type-k q8_0` quantifie le cache KV en 8 bits ; `mlock = false` évite de verrouiller les pages mémoire.
  * **Repli CPU automatique** : si `llama-server` échoue à démarrer ou crashe avec accélération GPU (Vulkan/CUDA/Metal), `AiEngineSupervisor` relance automatiquement en mode CPU pur avant d'émettre une erreur vers `SystemStatusBanner`.
  * **Rétrogradation dynamique** : la RAM libre est réévaluée avant chaque lancement du sidecar ; si elle passe sous 3 Go sur une machine *Équilibré*, le superviseur applique le profil *Éco*.
* **Téléchargement à la demande sécurisé par SHA-256 épinglés** :
  * Les URLs de release du miroir dédié AuraMail (ex. dépôt Hugging Face `Owsil/auramail-runtime` ou GitHub Releases AuraMail) et leurs empreintes **SHA-256** par OS/architecture (`linux-x86_64`, `windows-x86_64`, `macos-arm64`, `macos-x86_64`) sont épinglées directement dans le binaire Rust.
  * L'utilitaire de téléchargement factorise `download_gguf_with_progress` ([ai_config.rs](../../src-tauri/src/ai_config.rs#L650-L739)), vérifie le SHA-256 avant tout renommage atomique, applique `chmod +x` sous Linux/macOS, et réutilise les fichiers `.gguf` (`auramate-v1`) déjà présents sur disque.
* **Cycle de vie, sécurité locale et non-blocage** :
  * Démarrage sur `127.0.0.1:<port_ephemere>` avec un secret aléatoire `--api-key <secret_ephemere>` généré par session pour bloquer les accès locaux tiers.
  * Attachement au cycle de vie du processus parent (`PR_SET_PDEATHSIG` sous Linux, Job Object `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` sous Windows) pour empêcher les processus orphelins en cas de `SIGKILL` ou `panic = "abort"`, complété par un arrêt contrôlé sur `RunEvent::Exit`.
  * Séparation du verrou de cycle de vie (permettant à `stop_ai_engine` / `restart_ai_engine` / TTL d'interrompre immédiatement le PID) et de la file d'attente d'inférence, avec timeout et `CancellationToken` côté `reqwest` pour éviter tout interblocage si une génération lente est préemptée.
* **Unification de `provider` et contrats IPC Tauri** :
  * Conservation d'une seule colonne `provider` dans `ai_settings` (valeurs : `embedded`, `ollama`, `auramate_container`, `openai_compatible`, `claude`, `rules_only`) et ajout de `hardware_profile TEXT NOT NULL DEFAULT 'auto'` via migration SQLite `CURRENT_SCHEMA_VERSION = 3`.
  * Commandes Tauri exposées (DTOs `#[serde(rename_all = "camelCase")]`) :
    * `get_ai_engine_status() -> Result<AiEngineStatusDto, String>` (`state`: `idle | starting | running | downloading | error`, `provider`, `activeProfile`, `backend`, `rssMb`, `message`)
    * `install_ai_engine() -> Result<(), String>` (déclenche téléchargement vérifié SHA-256 + progression via événement `ai-engine-install-progress`)
    * `restart_ai_engine() -> Result<AiEngineStatusDto, String>`
    * `stop_ai_engine() -> Result<(), String>`
    * `set_hardware_profile(profile: String) -> Result<AiEngineStatusDto, String>`
  * Événement `ai-engine-status` émis à chaque changement d'état du sidecar (`{ state, backend, rssMb, message }`).

### 3. Pipeline de triage léger isolé (`onnx_triage.rs`, `date_parser.rs`, `ml/triage_onnx/`)

* **Exécution isolée dans un sous-processus worker éphémère (`--triage-worker`)** :
  * Pour respecter la règle d'isolation FFI face à `panic = "abort"` ([Cargo.toml](../../src-tauri/Cargo.toml#L54-L60)), `ort` (C++ ONNX Runtime) et `tokenizers` ne sont jamais exécutés dans le processus principal Tauri.
  * Au début d'un lot de triage non résolu par les règles SQLite/heuristiques, `ai_triage.rs` lance `std::env::current_exe()` avec `--triage-worker` (communication JSON ligne par ligne sur `stdin`/`stdout`, troncature à 256 tokens, `intra_threads = 2`, `inter_threads = 1`), puis termine le worker dès la fin du lot, ramenant l'empreinte RAM ONNX à **0 Mo** sans moniteur mémoire.
* **Alignement des classes et garde-fou `should_auto_delete`** :
  * Le classifieur `multilingual-MiniLM-L12-v2` QInt8 (~115 Mo sur disque, ≤ 200 Mo pic RSS dans le worker) prédit les 4 classes principales mappées vers `TriageDecision` : `Newsletters`, `Phishing`, `Urgent`, `Personnel` (les catégories `Factures`, `Dev` et `custom_categories` restent traitées à l'Étape 1 par les règles SQLite et heuristiques d'`ai_triage.rs`).
  * `should_auto_delete` ([ai_triage.rs](../../src-tauri/src/ai_triage.rs#L57-L59)) reste désactivé pour les prédictions ONNX tant qu'une calibration par *temperature scaling* et un rappel/précision validés sur le jeu de test n'ont pas été mesurés.
  * Les poids ONNX et `tokenizer.json` sont téléchargés à la demande avec empreintes SHA-256 épinglées dans le binaire ; en leur absence, le pipeline bascule en `rules_only`.
* **Parseur de dates déterministe FR/EN (`date_parser.rs`)** :
  * Extraction et extension des fonctions déjà présentes dans [ai_triage.rs](../../src-tauri/src/ai_triage.rs#L1650-L1846) (`compute_relative_deadline`, `compute_relative_deadline_in_text`, `email_has_temporal_cue`, etc.) vers `date_parser.rs`, avec la signature `extract_deadline(subject: &str, snippet: &str, email_date: Option<&str>) -> Option<String>` (entrée ISO 8601 / RFC 2822, repli sur l'horodatage courant si absent).
  * Exécuté sur tous les e-mails hors `Newsletters` et `Phishing` pour ne pas manquer les échéances dans `Personnel`.

### 4. Résolution des chemins multi-OS sans `AppHandle` (`db_core.rs`)

* Extension directe de `db_core::get_data_dir()` en pur Rust (via la crate `dirs` et variables natives `XDG_DATA_HOME`, `LOCALAPPDATA`, `Application Support`), sans dépendre d'un `AppHandle` afin de préserver `open_db()`, `auramail-cli` ([Cargo.toml](../../src-tauri/Cargo.toml#L17-L19)) et `#[cfg(test)] TEST_DATA_DIR`.
* Ordre de priorité rétrocompatible : `AURAMAIL_DATA_DIR` → `./.auramail_data` si existant → répertoire existant `com.auramail.desktop` (évitant toute perte de `auramail.db` et `.secrets_fallback.json`) → répertoire natif `fr.auramail.desktop`. Les sous-dossiers `models/` et `bin/` réutilisent en repli `~/.local/share/auramail/models` pour conserver les `.gguf` déjà téléchargés.

### 5. Fiabilisation du chargement de la boîte mail et bannière d'état (`App.tsx`, `SettingsView.tsx`, `SystemStatusBanner.tsx`)

* **Chargement monotone scopé par compte** :
  * Jeton de séquence et garde `(accountId, folder, requestSeq)` appliqués à toutes les mutations de liste : `loadInbox`, pagination (`sync_older_messages`) et mises à jour temps réel (`gmail_start_idle`).
  * Stabilisation de `loadInbox` en sortant `notify` via un `notifyRef` et en retirant le couplage avec `showProviderQuota` (préférence UI contrôlant l'affichage du quota de stockage dans la barre latérale). Suppression du double appel `loadInbox` dans `selectSavedAccount` et de l'appel pré-synchronisation `triage_unprocessed_inbox` ([App.tsx](../../src/App.tsx#L452)).
  * Enrichissement de l'événement `email-triaged` avec `accountId` côté Rust et scoping de l'état de triage en direct par `accountId` (et vérification du rôle actif de [MailListView.tsx](../../src/components/MailListView.tsx) vs `src/app/views/`).
* **Bannière interne persistante (`SystemStatusBanner.tsx`) avec actions séparées** :
  * Remontée des erreurs `gmail_sync_folder` (scopées par `accountId`, y compris lorsque le cache local n'est pas vide) via événement `sync-error` (`{ accountId, folder, message }`) et des erreurs sidecar via `ai-engine-status`.
  * Deux modes d'affichage distincts sans ambiguïté :
    * *Panne IA* : **[Continuer sans l'IA]** (bascule session en `rules_only` sans écraser les préférences SQLite) ou **[Redémarrer le moteur]** (`restart_ai_engine`).
    * *Panne réseau IMAP (scopée sur le compte actif)* : **[Continuer hors-ligne]** (masque la bannière pour le compte actif jusqu'au prochain clic de sync) ou **[Réessayer]** (`gmail_sync_folder`).

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A : Conserver Ollama obligatoire avec optimisation des paramètres

* **Pros** : aucune gestion de binaires sidecar ni d'empreintes multi-OS dans AuraMail ; API REST déjà branchée dans [ai_config.rs](../../src-tauri/src/ai_config.rs).
* **Cons** : oblige chaque utilisateur à installer et lancer un daemon externe, impose la surcharge hôte d'Ollama et complique l'installation sur une machine à 8 Go de RAM sans GPU dédié.
* **Reason for Rejection** : Écartée par l'auteur : le prérequis d'installation et de maintenance d'un serveur externe contredit l'objectif d'un client mail accessible sur tous les OS dès l'installation.

### Alternative B : Conserver `auradecision-v3` (LLM GGUF ~986 Mo) en batch sur le sidecar

* **Pros** : aucun réentraînement nécessaire ni extension du parseur de dates ; sortie JSON `{tag, deadline}` déjà en place.
* **Cons** : conserve un second modèle génératif d'environ 1 Go sur disque et en RAM/VRAM pour ne prédire que 4 classes, ralentit le triage en arrière-plan sur CPU et impose des bascules de modèles dans `llama-server`.
* **Reason for Rejection** : Écartée par l'auteur au profit d'un classifieur ONNX QInt8 dans un worker éphémère couplé à un parseur de dates déterministe FR/EN écrit en Rust.

### Alternative C : Triage via SetFit (`multilingual-e5-small`) ou classifieur statistique pur Rust (TF-IDF / FastText)

* **Pros** : SetFit demande peu de données labellisées et fournit des vecteurs d'embeddings ; un modèle TF-IDF/FastText pur Rust évite `ort` et tient sous 10 Mo en RAM.
* **Cons** : TF-IDF/FastText échoue sur le phishing reformulé et les urgences sans mots-clés explicites ; SetFit reste en retrait par rapport à un fine-tuning complet sur la distinction fine entre `Personnel` et `Urgent`.
* **Reason for Rejection** : Écartée par l'auteur au profit d'un fine-tuning complet de `multilingual-MiniLM-L12-v2` quantifié QInt8.

### Alternative D : Embarquer les binaires `llama-server` dans les installeurs OS ou maintenir un `manifest.json` dynamique non signé dès la v1

* **Pros** : zéro téléchargement au premier usage si bundlé, ou mise à jour distante des URLs sans nouvelle release client via `manifest.json`.
* **Cons** : inclure les binaires alourdit les installeurs pour les utilisateurs d'API externe ou sans IA ; un `manifest.json` non signé sur le même miroir expose à une RCE en cas de compromission.
* **Reason for Rejection** : Écartée au profit d'un téléchargement à la demande avec URLs et empreintes SHA-256 épinglées dans le binaire Rust pour la v1.

### Alternative E : Inférence FFI directe en Rust (`llama-cpp-2`, `candle` ou `ort` *in-process*)

* **Pros** : pas de sous-processus ni de communication IPC locale ; binaire unique.
* **Cons** : [Cargo.toml](../../src-tauri/Cargo.toml#L54-L60) active `panic = "abort"`, ce qui fait planter toute l'application mail en cas d'OOM ou de crash pilote C++/Vulkan/CUDA/ONNX Runtime.
* **Reason for Rejection** : Écartée pour préserver la stabilité du client mail via l'isolation de processus (`llama-server` pour Copilot et `--triage-worker` éphémère pour `ort`).

### Alternative F : Moteur navigateur WebLLM / Transformers.js dans la WebView

* **Pros** : exécution côté frontend sans binaire natif par OS.
* **Cons** : prise en charge WebGPU inégale sous Linux/WebKitGTK (`webkit2gtk` utilisé par Tauri) et duplication mémoire dans la WebView.
* **Reason for Rejection** : Écartée en raison des limitations WebGPU sous Linux/WebKitGTK et du budget mémoire sur machines 8 Go.

--------------------------------------------------------------------------------

## Non-Functional Requirements

* **Sécurité et confidentialité** : vérification SHA-256 obligatoire contre des empreintes épinglées dans le binaire Rust avant exécution de `llama-server` ou chargement de modèles ; secret `--api-key` éphémère sur `127.0.0.1:<port_ephemere>` (hors portée de la WebView via la CSP de [tauri.conf.json](../../src-tauri/tauri.conf.json#L29)) ; 100 % des e-mails traités localement.
* **Performance et empreinte mémoire** : objectif cible < 1 s au démarrage (1 000 messages en cache sur SSD / 8 Go RAM) avec **0 Mo de RAM IA** ; triage ONNX QInt8 borné à ~115 Mo sur disque, ≤ 200 Mo pic RSS dans un worker éphémère (1–2 threads CPU, ~50 ms/e-mail cible sur x86_64) et 0 Mo au repos ; réveil à froid du sidecar Copilot en 1–3 s cible (hors premier téléchargement à la demande) et libération de sa RAM après expiration du TTL d'inactivité.
* **Déploiement et rollback** : migration SQLite `CURRENT_SCHEMA_VERSION = 3` avec valeur par défaut sur `ai_settings`, réutilisation des bases `com.auramail.desktop` et `.gguf` existants, nettoyage optionnel de l'ancien `auradecision-v3` (~986 Mo), et bascule immédiate vers `rules_only`, Ollama ou API externe.

--------------------------------------------------------------------------------

## Additional Resources

* [Comparatif Moteurs IA Locale Embarquée (2025–2026)](https://docs.google.com/document/d/1CmjkbCnBux4uDzK-tU0kTVq4bBI_KoIMUKarFIalUbc/edit?pli=1&tab=t.0)

--------------------------------------------------------------------------------

## Future Improvements

* Manifeste distant `manifest.json` signé par clé Ed25519/Minisign et pipeline CI automatisant la publication des binaires `llama-server` sur le miroir.
* Détection fine P-cores/E-cores et VRAM dédiée par APIs OS natives si des mesures de terrain sur `auramate-v1` le justifient.
* Recherche sémantique vectorielle dans `ai_search.rs` et backend natif Apple MLX optionnel sur macOS Apple Silicon.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

Le déploiement est découpé en **3 phases livrables indépendamment** pour ne pas retarder la correction de la boîte mail.

### Phase 1 — Fiabilisation de la boîte mail et bannière d'état

#### 1. [`src/App.tsx`](../../src/App.tsx) (Modify)

* **Type / Scope**: Contrôleur principal frontend et synchronisation boîte mail.
* **Proposed Changes**:
  * Ajouter une garde `(accountId, folder, requestSeq)` sur `loadInbox`, `sync_older_messages` et les événements `gmail_start_idle` avant tout `setEmails`, `setStarred` ou `setSelected`.
  * Stabiliser `loadInbox` via `notifyRef` et retirer le double appel dans `selectSavedAccount` ainsi que l'appel pré-synchronisation `triage_unprocessed_inbox` (ligne 452).
  * Émettre les erreurs `gmail_sync_folder` (scopées par `accountId`, même si le cache local n'est pas vide) et `ai-engine-status` vers `SystemStatusBanner`.

#### 2. [`src/components/MailListView.tsx`](../../src/components/MailListView.tsx) (Modify)

* **Type / Scope**: Vue liste des messages (vérification de montage vs `src/app/views/`).
* **Proposed Changes**: Supprimer l'appel redondant `triage_unprocessed_inbox` au montage (ligne 180) et filtrer `liveTriageMap` par `accountId` (aligné sur le payload `email-triaged` enrichi côté Rust).

#### 3. [`src/components/SystemStatusBanner.tsx`](../../src/components/SystemStatusBanner.tsx) (Create)

* **Type / Scope**: Composant UI de notification interne persistante.
* **Proposed Changes**: Afficher de manière non bloquante les pannes réseau IMAP (scopées par `accountId`) et les états/erreurs du moteur IA avec deux jeux d'actions séparés : **[Continuer sans l'IA]** (override session `rules_only`) / **[Redémarrer le moteur]** (`restart_ai_engine`), et **[Continuer hors-ligne]** / **[Réessayer]** (`gmail_sync_folder`).

### Phase 2 — Chemins multi-OS et sidecar `llama-server` embarqué

#### 4. [`src-tauri/Cargo.toml`](../../src-tauri/Cargo.toml) (Modify)

* **Type / Scope**: Configuration de build Rust.
* **Proposed Changes**: Ajouter `"process"` dans les features de `tokio` (`tokio::process::Command`), ajouter `dirs`, `sysinfo`, `flate2`, `tar`, `zip` (en réutilisant `sha2 = "0.10"` déjà présent), et en Phase 3 `ort` (`load-dynamic`) + `tokenizers`.

#### 5. [`src-tauri/src/db_core.rs`](../../src-tauri/src/db_core.rs) (Modify)

* **Type / Scope**: Résolution de chemins multi-OS et migration SQLite.
* **Proposed Changes**: Étendre `get_data_dir()` en pur Rust sans `AppHandle` (Linux, Windows `LOCALAPPDATA`, macOS `Application Support`) en préservant `AURAMAIL_DATA_DIR`, `TEST_DATA_DIR`, `./.auramail_data` et `~/.local/share/com.auramail.desktop`, exposer `get_models_dir()` / `get_bin_dir()` (avec repli sur `~/.local/share/auramail/models`), et passer `CURRENT_SCHEMA_VERSION` de `2` à `3` (`ALTER TABLE ai_settings ADD COLUMN hardware_profile TEXT NOT NULL DEFAULT 'auto'`).

#### 6. [`src-tauri/src/ai_engine.rs`](../../src-tauri/src/ai_engine.rs) (Create)

* **Type / Scope**: Superviseur de cycle de vie du sidecar Copilot (`AiEngineSupervisor`, état managé Tauri).
* **Proposed Changes**:
  * Évaluer le profil matériel (`Éco`, `Équilibré`, `Performance`, avec rétrogradation dynamique si RAM libre < 3 Go) et lancer `llama-server` sur `127.0.0.1:<port_ephemere>` avec `--api-key <secret_ephemere>` et repli CPU automatique en cas d'échec GPU.
  * Factoriser le téléchargement depuis le miroir AuraMail via l'utilitaire issu d'`ai_config.rs` avec URLs/SHA-256 épinglés et `chmod +x` sur Unix.
  * Attacher le processus enfant au parent (`PR_SET_PDEATHSIG` Linux / Job Object Windows), séparer le verrou de cycle de vie du verrou de file d'attente (avec timeout et `CancellationToken`), gérer le TTL d'inactivité (120 s / 300 s / 600 s), l'arrêt contrôlé sur `RunEvent::Exit`, et exposer les commandes IPC (`get_ai_engine_status`, `install_ai_engine`, `restart_ai_engine`, `stop_ai_engine`, `set_hardware_profile`).

#### 7. [`src-tauri/src/ai_config.rs`](../../src-tauri/src/ai_config.rs) & [`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs) (Modify)

* **Type / Scope**: Configuration IA, routage et point d'entrée Tauri.
* **Proposed Changes**: Basculer `AiSettings::default().provider` sur `"embedded"` (sans ajouter `engine_mode`), factoriser `download_gguf_with_progress` pour réutilisation par `ai_engine.rs`, empêcher `install_auramate_model` d'invoquer `ollama create` en mode `embedded`, retirer `migrate_triage_model_to_v3()` et les 4 commandes `*_auradecision_*` obsolètes de `lib.rs`, enregistrer `AiEngineSupervisor` dans `.manage(...)` et son arrêt dans `RunEvent::Exit`.

#### 8. [`src/app/views/SettingsView.tsx`](../../src/app/views/SettingsView.tsx) (Modify) & [`src/components/AiSettingsTab.tsx`](../../src/components/AiSettingsTab.tsx) / [`src/components/AiSettingsPanel.tsx`](../../src/components/AiSettingsPanel.tsx) (Modify or Clean Up)

* **Type / Scope**: Écran actif des réglages *Aura IA*.
* **Proposed Changes**: Mettre à jour `SettingsView.tsx` (qui porte l'écran actif *Aura IA*) pour remplacer le `setInterval` simulé et les champs `ollama`/`auradecision-v3` codés en dur par l'installation réelle du sidecar, le sélecteur `hardwareProfile`, l'état mémoire via `get_ai_engine_status`, le nettoyage optionnel du fichier `auradecision-v3` (~986 Mo), et les options avancées Ollama/API externes ; aligner ou retirer `AiSettingsTab.tsx` / `AiSettingsPanel.tsx`.

### Phase 3 — Triage ONNX isolé et parseur de dates

#### 9. [`src-tauri/src/onnx_triage.rs`](../../src-tauri/src/onnx_triage.rs) & [`src-tauri/src/main.rs`](../../src-tauri/src/main.rs) (Create / Modify)

* **Type / Scope**: Worker éphémère ONNX Runtime QInt8 (`--triage-worker`).
* **Proposed Changes**: Ajouter le mode `--triage-worker` dans `main.rs` lisant des requêtes JSON sur `stdin` et exécutant `ort` (`intra_threads = 2`, `inter_threads = 1`, max 256 tokens) + `tokenizers` pour les 4 classes (`Newsletters`, `Phishing`, `Urgent`, `Personnel`) avant terminaison en fin de lot ; télécharger `model_qint8.onnx` et `tokenizer.json` à la demande avec vérification SHA-256 épinglée.

#### 10. [`src-tauri/src/date_parser.rs`](../../src-tauri/src/date_parser.rs) (Create) & [`src-tauri/src/ai_triage.rs`](../../src-tauri/src/ai_triage.rs) (Modify)

* **Type / Scope**: Extraction du parseur de dates et mise à jour du pipeline de triage.
* **Proposed Changes**: Extraire les fonctions de dates FR/EN d'`ai_triage.rs` (lignes 1650–1846) vers `date_parser.rs` (`extract_deadline(subject: &str, snippet: &str, email_date: Option<&str>) -> Option<String>`) et étendre aux formats absolus/relatifs manquants (exécuté hors `Newsletters` / `Phishing`) ; mettre à jour `spawn_background_auradecision_triage_with_limit` et `start_full_mailbox_triage` pour supporter `provider == "embedded"` / `"rules_only"`, ajouter `accountId` au payload `email-triaged`, et bloquer `should_auto_delete` sur ONNX jusqu'à calibration validée.

#### 11. [`ml/triage_onnx/train_triage_onnx.py`](../../ml/triage_onnx/train_triage_onnx.py) (Create)

* **Type / Scope**: Script d'entraînement et d'export ML hors-application (exécuté sur Google Colab).
* **Proposed Changes**: Fine-tuner `multilingual-MiniLM-L12-v2` sur le jeu de données exporté via `export_harness_dataset` (4 classes), exporter en ONNX QInt8 (`input_ids`, `attention_mask`, `logits`, `max_length = 256`), calibrer par *temperature scaling*, vérifier F1/rappel `Phishing`, et générer les empreintes SHA-256 à reporter dans le binaire Rust.

--------------------------------------------------------------------------------

### Verification Plan

* **Compilation/Build** :
  * Frontend : `npm run build` (`tsc -b && vite build`).
  * Backend Rust : `cargo check --manifest-path src-tauri/Cargo.toml` et `cargo build --release --manifest-path src-tauri/Cargo.toml` (vérification incluant `auramail` et `auramail-cli`).
* **Tests unitaires** :
  * `cargo test --manifest-path src-tauri/Cargo.toml` couvrant :
    * `date_parser.rs` : reprise des tests existants (lignes 5053–5167 d'`ai_triage.rs`) + formats absolus/relatifs FR/EN et retour `None` sur ambiguïté.
    * `db_core.rs` : résolution de chemins multi-OS, migration v2→v3, préservation de `com.auramail.desktop` et `./.auramail_data`.
    * `ai_engine.rs` : sélection des profils (*Éco / Équilibré / Performance*), rétrogradation dynamique, rejet sur SHA-256 invalide, et TTL/annulation.
    * `onnx_triage.rs` : tests purs sur le post-traitement des logits et le repli vers `rules_only` sans nécessiter le téléchargement du fichier `.onnx` de 115 Mo.
* **Validation manuelle / E2E** :
  * **Démarrage à froid** : mesurer le temps d'affichage SQLite (< 1 s cible sur ~1 000 messages) et vérifier via `get_ai_engine_status` et `ps` qu'aucun processus `llama-server` ou `--triage-worker` ne tourne au repos (0 Mo RAM IA).
  * **Chargement monotone de l'inbox** : enchaîner changement de compte, synchronisation IMAP, pagination et restauration d'un message sans retour vers un état antérieur.
  * **Isolation des pannes** : simuler une terminaison forcée (`SIGKILL` / OOM) de `llama-server` et une coupure réseau IMAP, puis valider les actions **[Continuer sans l'IA]**, **[Redémarrer le moteur]**, **[Continuer hors-ligne]** et **[Réessayer]** dans `SystemStatusBanner`.

--------------------------------------------------------------------------------

*Drafted with EGM*
