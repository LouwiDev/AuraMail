# Connexion Gmail dans AuraMail (application de bureau)

## Architecture de Synchronisation

Conformément à la décision de la Présidence, AuraMail abandonne les passerelles OAuth Google/Microsoft au profit d'une **connexion IMAP/SMTP universelle par Mot de passe d'application**.

L'application utilise un **Moteur Universel IMAP/SMTP avec Cache Local SQLite**, remplaçant définitivement l'ancienne approche via l'API REST Google (`gmail.googleapis.com`).

### Avantages de l'approche "App Password"
Cette transition offre plusieurs bénéfices critiques pour la stabilité et l'expérience utilisateur :
- **Zéro quota REST** : Suppression totale des erreurs `403 Total Query Cost` et des limitations d'unités par minute.
- **Persistance des accès** : Plus d'expiration des tokens de test tous les 7 jours.
- **Simplicité d'installation** : Suppression de l'écran d'avertissement "Application non vérifiée" lors de la connexion.
- **Fonctionnement Offline** : Grâce à la base locale SQLite `auramail.db` et la recherche FTS5, l'application reste pleinement fonctionnelle sans connexion internet.

## Guide de Configuration (Gmail)

Pour connecter votre compte Gmail à AuraMail, suivez ces étapes :

1. **Étape 1 : Sécurisation du compte**
   Assurez-vous que la **Validation en 2 étapes** est activée dans les paramètres de sécurité de votre compte Google.
2. **Étape 2 : Génération du mot de passe d'application**
   Rendez-vous sur [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) et générez un mot de passe pour "Autre (nom personnalisé)" en nommant l'application "AuraMail".
3. **Étape 3 : Configuration dans AuraMail**
   Saisissez votre adresse email complète et le **mot de passe de 16 caractères** généré à l'étape précédente.

## Architecture Technique

### Serveurs et Protocoles
AuraMail communique directement avec les serveurs de messagerie via SSL :
- **IMAP** : `imap.gmail.com:993` (SSL)
- **SMTP** : `smtp.gmail.com:465` (SSL)

### Gestion des Secrets et Données
- **Stockage des secrets** : Les identifiants sont stockés prioritairement dans le **Keyring système**. En cas d'indisponibilité, un repli local est assuré via le fichier `.secrets_fallback.json` (avec permissions strictes `0600`).
- **Stockage local** : Les données sont persistées dans `auramail.db` avec les tables suivantes :
  - `accounts` : Configuration des comptes.
  - `emails` : Métadonnées et corps des messages.
  - `emails_fts` : Index de recherche plein texte via le module SQLite FTS5.

### Philosophie de Développement
La priorité absolue est donnée à la **fiabilité de la boîte mail** (synchronisation robuste, lecture fluide, envoi garanti et recherche instantanée) avant l'implémentation de toute extension IA.

## Expérience Utilisateur : Navigation Zen

L'interface de lecture adopte une mécanique de navigation "Slide/Swipe" optimisée pour la concentration :

- **Pile de Cartes** : Les messages sont présentés sous forme d'une pile de 3 cartes.
- **Physique de Navigation** : Les transitions utilisent une physique de glissement avec une inclinaison de $\pm 12^\circ$ pour un effet naturel.
- **Contrôles** :
  - **Filtres** : Application rapide de filtres de tri.
  - **Raccourcis Clavier** : Navigation rapide via les touches `A` (précédent), `D` (suivant) et `K` (archive/action).
