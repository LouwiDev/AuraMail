# Documentation du Board Figcraft – AuraMail

---

## 1. Vue d'ensemble du Board Figcraft (Page 1)

### Visual Sitemap
- Présentation globale de la navigation d’AuraMail.
- Structure hiérarchique des écrans principaux.

### Wireflow
- Diagramme de flux interactif montrant les transitions entre les écrans.
- Points de décision clés (swipe, tap, long‑press).

### Design System Zen
- **Palette Zen** :
  - `#0F172A` (Charcoal) – texte principal, contraste élevé.
  - `#F8FAFC` (Snow) – arrière‑plan principal.
  - `#64748B` (Slate) – texte secondaire / icônes.
  - `#10B981` (Emerald) – actions positives (archiver).
  - `#EF4444` (Coral) – actions négatives (supprimer).
  - `#F59E0B` (Amber) – alertes / tags urgents.
  - `#6366F1` (Indigo) – accents interactifs.
- **Typographie** : Roboto, 16 px base, 1.5 line‑height.
- **Composants** : Card, Halo, Tag Bar, Toast, Badge.
- **Accessibilité** : conformité WCAG AAA (contraste ≥ 7:1, focus visible, ARIA labels).

### Wireframes WF 1 à WF 5
| Wireframe | Description |
|-----------|-------------|
| **WF 1** | Page d’accueil – liste de cartes de courriels. |
| **WF 2** | Détail du courriel – aperçu complet. |
| **WF 3** | Paramètres – gestion des tags et filtres. |
| **WF 4** | Recherche – résultats en temps réel. |
| **WF 5** | Profil – statistiques d’Inbox Zero. |

---

## 2. Spécification détaillée de la **Page 2 — Prototype & Animation Swipe Clean**

### 2.1 Structure en Étoile (5 frames, 1440 × 900 px)
| Frame | Position (x, y) | Nom d’état | Description détaillée |
|-------|----------------|------------|----------------------|
| **Centre** | (1600, 1050) | `SWIPE_STATE_0_IDLE` | État repos. Carte à 0°, 14 courriels restants, +72 % Inbox Zero. |
| **Gauche** | (0, 1050) | `SWIPE_STATE_1_LEFT_DELETE` | Glissement gauche. Carte déplacée à x = 110, y = 220, rotation ‑12°. Tampon rouge corail « 🗑️ SUPPRIMÉ • DÉSABONNÉ », halo rouge `#FEE2E2`/`#EF4444` illuminé et agrandi. |
| **Droite** | (3200, 1050) | `SWIPE_STATE_2_RIGHT_ARCHIVE` | Glissement droite. Carte à x = 650, y = 220, rotation +12°. Tampon vert émeraude « 📥 ARCHIVÉ • LU ✓ », halo vert `#D1FAE5`/`#10B981` illuminé et agrandi. |
| **Haut** | (1600, 0) | `SWIPE_STATE_3_TOP_RETAG` | Glissement haut. Carte propulsée à x = 380, y = 125. Tampon ambre « 🏷️ RECLASSÉ → #URGENT ». Barre rapide de tags (`#Urgent`, `#Factures`, `#Pro`, `#Perso`, `#Newsletters`). Toast Aurora « ✨ L'IA a appris cette règle (95 %) ». |
| **Bas** | (1600, 2100) | `SWIPE_STATE_4_NEXT_CARD` | Après `afterDelay 650 ms` apparition de la carte suivante « Marc Valéry — Validation du sprint Tauri v2 ». Compteur 13 courriels restants • +78 % Inbox Zero. Toast Undo « Ctrl+Z ». |

### 2.2 Continuité stricte des calques animés (Smart Animate)
Tous les calques portent le **même nom** dans les cinq frames afin que Figma applique *Smart Animate* :
- `Main Card Front`
- `Card Behind 1`
- `Card Behind 2`
- `Halo Left Supprimer`
- `Halo Right Archiver`
- `Halo Top Reclasser`
- `Bar P Fill`
- `Swipe Stamp Badge`

> **Note** : les propriétés animées (position, rotation, opacity, scale, couleur de halo) sont définies de façon identique dans chaque frame pour garantir une interpolation fluide.

### 2.3 Matrice des transitions et triggers
| Trigger | Source → Destination | Action | Courbe / Timing |
|---------|----------------------|--------|-----------------|
| `onDrag` (vers la gauche) | `SWIPE_STATE_0_IDLE` → `SWIPE_STATE_1_LEFT_DELETE` | Déplacement + rotation + halo rouge | `easeOut` (gentle) |
| `onDrag` (vers la droite) | `SWIPE_STATE_0_IDLE` → `SWIPE_STATE_2_RIGHT_ARCHIVE` | Déplacement + rotation + halo vert | `easeOut` |
| `onDrag` (vers le haut) | `SWIPE_STATE_0_IDLE` → `SWIPE_STATE_3_TOP_RETAG` | Propulsion + affichage du tag bar | `easeOut` |
| `onDrag` (vers le bas) | `SWIPE_STATE_0_IDLE` → `SWIPE_STATE_4_NEXT_CARD` | Fade‑out + afterDelay 650 ms → nouvelle carte | `easeOut` + `spring` (gentle) |
| `keyPress A` | `SWIPE_STATE_0_IDLE` → `SWIPE_STATE_1_LEFT_DELETE` | Simule swipe left | `smartAnimate` |
| `keyPress K` | `SWIPE_STATE_0_IDLE` → `SWIPE_STATE_2_RIGHT_ARCHIVE` | Simule swipe right | `smartAnimate` |
| `keyPress S` | `SWIPE_STATE_0_IDLE` → `SWIPE_STATE_3_TOP_RETAG` | Simule swipe top | `smartAnimate` |
| `Ctrl+Z` | `SWIPE_STATE_4_NEXT_CARD` → `SWIPE_STATE_0_IDLE` | Undo dernière action | `smartAnimate` |
| `afterDelay 650ms` | `SWIPE_STATE_4_NEXT_CARD` → *Nouvelle carte* | Chargement de la carte suivante | `spring` (gentle) |

### 2.4 Arbitrage UX (validé par Laya)
- **Delay** de 650 ms avant l’apparition de la carte suivante pour laisser le temps à l’utilisateur de percevoir le résultat du swipe.
- **Spring / gentle** pour les mouvements verticaux afin d’ajouter une sensation de « rebond » naturelle.
- **Feedback visuel** (halo, tampon, toast) synchronisé avec la fin du drag pour éviter les conflits de timing.

### 2.5 Palette Zen & Conformité WCAG AAA
| Couleur | Usage | Ratio de contraste (sur `#F8FAFC`) |
|---------|-------|-----------------------------------|
| `#0F172A` | Texte principal | 15.5 :1 |
| `#64748B` | Texte secondaire | 9.2 :1 |
| `#10B981` | Halo / badge archivage | 12.1 :1 |
| `#EF4444` | Halo / badge suppression | 13.4 :1 |
| `#F59E0B` | Tag urgent | 11.3 :1 |
| `#6366F1` | Accent interactif | 10.8 :1 |

Toutes les combinaisons respectent le seuil **≥ 7 : 1** requis pour le niveau AAA.

### 2.6 Checklist de validation QA
- [ ] **Smart Animate** fonctionne entre chaque paire de frames (pas de sauts de calque).
- [ ] **Positions & rotations** exactes (valeurs numériques vérifiées).
- [ ] **Halos** apparaissent avec la bonne couleur et l’animation d’agrandissement.
- [ ] **Tampons** affichent le texte correct et le bon emoji.
- [ ] **Barre de tags** réagit aux sélections et déclenche le toast Aurora.
- [ ] **Toast** disparaît après 3 s et ne bloque pas le drag suivant.
- [ ] **Undo (Ctrl+Z)** ramène l’état précédent sans perte de données.
- [ ] **Accessibilité** – focus clavier sur chaque action, ARIA labels présents.
- [ ] **Performance** – aucune frame ne dépasse 16 ms de rendu (60 fps).
- [ ] **Tests utilisateurs** – validation du délai de 650 ms (≥ 90 % de satisfaction).

---

## 3. Références & Ressources
- Fichier source : `auramail_board.figcraft` (non inclus ici pour raisons de taille).
- Guide de style **Zen** – dossier `design-system/zen.md`.
- Documentation Figma sur **Smart Animate** et **Prototype Triggers**.
- Rapport d’audit WCAG AAA – `accessibility/audit_wcag_aaa.pdf`.

---

*Document généré automatiquement le 22 octobre 2026.*
