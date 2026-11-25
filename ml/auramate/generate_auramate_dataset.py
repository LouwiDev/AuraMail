#!/usr/bin/env python3
"""
Générateur de dataset ChatML/ShareGPT pour AuraMate (auramate-v1).
Couvre 3 capacités :
  1. Rédaction & reformulation calquée sur le style de l'utilisateur (exemples SENT)
  2. Résumé concis de fils de discussion (Points clés, Décisions, Actions attendues)
  3. Recherche sémantique & filtrage de pièces jointes (JSON strict pour SQLite)
"""

import json
import random
from pathlib import Path

OUTPUT_PATH = Path(__file__).parent / "auramate_dataset.jsonl"

SYSTEM_STYLE = (
    "Tu es AuraMate, l'assistant de rédaction d'AuraMail. "
    "Reproduis fidèlement le ton, la structure, les formules d'appel/politesse et la signature "
    "des exemples d'emails envoyés fournis par l'utilisateur."
)

SYSTEM_SUMMARY = (
    "Tu es AuraMate, l'assistant de synthèse d'AuraMail. "
    "Résume le fil de discussion de manière concise et structurée avec : "
    "Points clés, Décisions, et Actions attendues."
)

SYSTEM_SEARCH = (
    "Tu es AuraMate, le moteur de recherche sémantique d'AuraMail. "
    "Convertis la requête utilisateur en un objet JSON strict exploitable par SQLite, "
    "sans aucun texte autour. Clés obligatoires : "
    "has_attachment (bool|null), keywords (list[str]), attachment_keywords (list[str]), "
    "file_extensions (list[str]), sender_hint (str|null), date_range (str|null)."
)

# --- 1. Exemples de styles d'utilisateurs (SENT) ---
STYLE_PERSONAS = [
    {
        "name": "Formel / Corporate FR",
        "sent_examples": [
            "Bonjour Marc,\n\nJe vous remercie pour votre retour rapide. Nous validons le calendrier proposé pour le déploiement.\n\nBien cordialement,\nClaire Dupont",
            "Bonjour,\n\nVeuillez trouver ci-joint le compte-rendu de notre réunion de cadrage. N'hésitez pas à me faire part de vos remarques.\n\nBien cordialement,\nClaire Dupont",
            "Bonjour Sophie,\n\nPourriez-vous me confirmer la disponibilité de la salle B pour jeudi à 14h ?\n\nMerci par avance.\nBien cordialement,\nClaire Dupont",
        ],
        "tasks": [
            ("Demander à Thomas de reporter le point budget à lundi matin.",
             "Bonjour Thomas,\n\nSerait-il possible de reporter notre point budget à lundi matin ? Cela nous permettrait d'intégrer les derniers chiffres.\n\nMerci par avance.\nBien cordialement,\nClaire Dupont"),
            ("Reformuler ce brouillon : 'Salut Paul, j'ai bien reçu le contrat, je te l'envoie signé demain.'",
             "Bonjour Paul,\n\nJe vous confirme la bonne réception du contrat. Je vous le retournerai signé dès demain.\n\nBien cordialement,\nClaire Dupont"),
            ("Remercier l'équipe pour la livraison de la v2 dans les délais.",
             "Bonjour à tous,\n\nJe tiens à vous remercier pour votre mobilisation ayant permis la livraison de la v2 dans les délais impartis.\n\nBien cordialement,\nClaire Dupont"),
        ],
    },
    {
        "name": "Direct & Concis FR",
        "sent_examples": [
            "Salut Lucas,\nC'est bon pour moi demain 10h.\nA+,\nLou",
            "Hello,\nTu peux m'envoyer le lien Figma ? Merci !\nLou",
            "Salut Sarah,\nBien vu pour le bug, je pousse le fix ce soir.\nLou",
        ],
        "tasks": [
            ("Dire à Alex que le serveur de staging est relancé et qu'il peut tester.",
             "Salut Alex,\nLe serveur de staging est relancé, tu peux tester quand tu veux.\nLou"),
            ("Reformuler : 'Bonjour Monsieur, je souhaiterais savoir si vous avez avancé sur la maquette.'",
             "Hello,\nTu as pu avancer sur la maquette ?\nMerci !\nLou"),
            ("Prévenir Léa qu'on aura 10 min de retard pour le call.",
             "Salut Léa,\nOn aura 10 min de retard pour le call, désolé !\nLou"),
        ],
    },
    {
        "name": "Chaleureux / Associatif FR",
        "sent_examples": [
            "Coucou Marie,\n\nMerci infiniment pour ton aide sur l'affiche, elle est superbe ! On se voit samedi pour installer la salle.\n\nBises,\nCamille",
            "Bonjour à toute l'équipe,\n\nUn immense merci pour votre énergie lors du forum d'hier ! On se retrouve très vite pour débriefer autour d'un café.\n\nChaleureusement,\nCamille",
            "Salut Julien,\n\nJ'espère que tu vas bien ! Est-ce que tu aurais 5 minutes cette semaine pour qu'on regarde ensemble le planning des bénévoles ?\n\nÀ très vite,\nCamille",
        ],
        "tasks": [
            ("Inviter les bénévoles à la réunion de préparation de la fête de quartier vendredi 18h.",
             "Bonjour à toute l'équipe,\n\nJ'espère que vous allez bien ! On se retrouve vendredi à 18h pour préparer ensemble la fête de quartier. Hâte de vous voir !\n\nChaleureusement,\nCamille"),
            ("Remercier Nadia pour les gâteaux apportés à l'atelier.",
             "Coucou Nadia,\n\nUn immense merci pour les gâteaux apportés à l'atelier, tout le monde s'est régalé !\n\nÀ très vite,\nCamille"),
        ],
    },
    {
        "name": "Professional EN",
        "sent_examples": [
            "Hi David,\n\nThanks for sharing the updated deck. I'll review it by EOD and circle back with notes.\n\nBest,\nAlex",
            "Hi team,\n\nQuick reminder that our sprint retro starts in 15 minutes. Please add your items to the board.\n\nBest,\nAlex",
            "Hi Elena,\n\nCould you please grant me access to the staging S3 bucket? Thanks in advance!\n\nBest,\nAlex",
        ],
        "tasks": [
            ("Ask Priya to reschedule tomorrow's sync to Thursday afternoon.",
             "Hi Priya,\n\nWould it be possible to move tomorrow's sync to Thursday afternoon? Let me know what time works best for you.\n\nBest,\nAlex"),
            ("Confirm to Sam that the PR has been merged and deployed.",
             "Hi Sam,\n\nJust a quick note to confirm the PR is merged and deployed to production.\n\nBest,\nAlex"),
        ],
    },
]

# --- 2. Résumés de fils de discussion ---
THREAD_EXAMPLES = [
    (
        "De: Marc <marc@acme.fr> | Sujet: Migration serveur\n"
        "On doit migrer la base PostgreSQL samedi entre 2h et 4h du matin. Qui est dispo pour surveiller ?\n"
        "---\n"
        "De: Julie <julie@acme.fr>\n"
        "Je suis dispo de 2h à 4h. Par contre il faut prévenir les clients avant vendredi midi.\n"
        "---\n"
        "De: Marc <marc@acme.fr>\n"
        "Top, je m'occupe du mail client jeudi soir. Julie gère la bascule.",
        "**Points clés :**\n- Migration de la base PostgreSQL prévue samedi de 2h à 4h.\n\n"
        "**Décisions :**\n- Bascule maintenue sur le créneau nocturne.\n\n"
        "**Actions attendues :**\n- Marc : envoyer l'email d'information aux clients jeudi soir.\n- Julie : superviser la migration samedi de 2h à 4h."
    ),
    (
        "De: RH <rh@entreprise.fr> | Sujet: Notes de frais octobre\n"
        "Merci de déposer vos justificatifs avant le 5 novembre.\n"
        "---\n"
        "De: Paul <paul@entreprise.fr>\n"
        "Le portail affiche une erreur 500 sur les PDF de plus de 2 Mo.\n"
        "---\n"
        "De: IT <it@entreprise.fr>\n"
        "Correctif déployé à l'instant, la limite passe à 10 Mo.",
        "**Points clés :**\n- Dépôt des notes de frais d'octobre attendu avant le 5 novembre.\n- Bug d'upload sur les PDF > 2 Mo résolu par l'IT (limite portée à 10 Mo).\n\n"
        "**Décisions :**\n- Portail opérationnel avec nouvelle limite de 10 Mo.\n\n"
        "**Actions attendues :**\n- Tous : déposer les justificatifs avant le 5 novembre."
    ),
    (
        "From: Sarah <sarah@startup.io> | Subject: Q4 Roadmap\n"
        "Should we prioritize the mobile offline mode or SSO login for Q4?\n"
        "---\n"
        "From: Tom <tom@startup.io>\n"
        "Enterprise clients are blocking on SSO. Offline mode can wait until Q1.\n"
        "---\n"
        "From: Sarah <sarah@startup.io>\n"
        "Agreed. Let's lock SSO for Q4 and push offline mode to Q1.",
        "**Key Points:**\n- Q4 prioritization between mobile offline mode and SSO login.\n- Enterprise deals are blocked on SSO.\n\n"
        "**Decisions:**\n- Prioritize SSO login for Q4; defer mobile offline mode to Q1.\n\n"
        "**Action Items:**\n- Product/Eng: scope and schedule SSO implementation for Q4."
    ),
]

# --- 3. Recherche sémantique & filtrage pièces jointes (JSON strict) ---
SEARCH_EXAMPLES = [
    (
        "Donne-moi les mails contenant les pièces jointes d'une inscription",
        {
            "has_attachment": True,
            "keywords": ["inscription", "dossier", "admission", "candidature"],
            "attachment_keywords": ["inscription", "formulaire", "attestation", "dossier", "cerfa"],
            "file_extensions": ["pdf", "docx", "jpg", "png"],
            "sender_hint": None,
            "date_range": None,
        },
    ),
    (
        "Factures EDF ou téléphone en PDF de cette année",
        {
            "has_attachment": True,
            "keywords": ["facture", "edf", "téléphone", "abonnement"],
            "attachment_keywords": ["facture", "invoice", "edf", "relevé"],
            "file_extensions": ["pdf"],
            "sender_hint": "EDF",
            "date_range": "this_year",
        },
    ),
    (
        "Billets de train SNCF ou cartes d'embarquement",
        {
            "has_attachment": True,
            "keywords": ["train", "sncf", "billet", "voyage", "embarquement"],
            "attachment_keywords": ["billet", "ticket", "sncf", "boarding", "e-billet"],
            "file_extensions": ["pdf", "pkpass", "png"],
            "sender_hint": "SNCF",
            "date_range": None,
        },
    ),
    (
        "Mails de Marc à propos du budget sans pièce jointe particulière",
        {
            "has_attachment": None,
            "keywords": ["budget", "prévision", "finance"],
            "attachment_keywords": [],
            "file_extensions": [],
            "sender_hint": "Marc",
            "date_range": None,
        },
    ),
    (
        "Contrat de travail ou avenant signé envoyé par les RH",
        {
            "has_attachment": True,
            "keywords": ["contrat", "avenant", "signé", "rh"],
            "attachment_keywords": ["contrat", "avenant", "signature"],
            "file_extensions": ["pdf", "docx"],
            "sender_hint": "RH",
            "date_range": None,
        },
    ),
    (
        "Find emails with tax documents or W2 attachments from last month",
        {
            "has_attachment": True,
            "keywords": ["tax", "w2", "return", "irs"],
            "attachment_keywords": ["tax", "w2", "1099", "statement"],
            "file_extensions": ["pdf"],
            "sender_hint": None,
            "date_range": "last_month",
        },
    ),
    (
        "Photos ou images reçues de Julie",
        {
            "has_attachment": True,
            "keywords": ["photo", "image"],
            "attachment_keywords": ["photo", "img", "image"],
            "file_extensions": ["jpg", "jpeg", "png", "heic", "webp"],
            "sender_hint": "Julie",
            "date_range": None,
        },
    ),
    (
        "RIB ou attestation bancaire",
        {
            "has_attachment": True,
            "keywords": ["rib", "iban", "banque", "attestation"],
            "attachment_keywords": ["rib", "iban", "attestation", "bancaire"],
            "file_extensions": ["pdf", "png", "jpg"],
            "sender_hint": None,
            "date_range": None,
        },
    ),
]


def build_dataset(repeat_factor: int = 12) -> list[dict]:
    records: list[dict] = []

    for _ in range(repeat_factor):
        # 1. Style personas
        for persona in STYLE_PERSONAS:
            examples_block = "\n---\n".join(persona["sent_examples"])
            for instruction, output in persona["tasks"]:
                records.append({
                    "messages": [
                        {"role": "system", "content": SYSTEM_STYLE},
                        {
                            "role": "user",
                            "content": (
                                f"Exemples d'emails envoyés (SENT) :\n{examples_block}\n\n"
                                f"Consigne : {instruction}"
                            ),
                        },
                        {"role": "assistant", "content": output},
                    ]
                })

        # 2. Thread summaries
        for thread_text, summary in THREAD_EXAMPLES:
            records.append({
                "messages": [
                    {"role": "system", "content": SYSTEM_SUMMARY},
                    {"role": "user", "content": f"Résume ce fil de discussion :\n\n{thread_text}"},
                    {"role": "assistant", "content": summary},
                ]
            })

        # 3. Semantic search JSON
        for query, expected_json in SEARCH_EXAMPLES:
            records.append({
                "messages": [
                    {"role": "system", "content": SYSTEM_SEARCH},
                    {"role": "user", "content": query},
                    {"role": "assistant", "content": json.dumps(expected_json, ensure_ascii=False)},
                ]
            })

    random.seed(42)
    random.shuffle(records)
    return records


def main():
    records = build_dataset(repeat_factor=12)
    with OUTPUT_PATH.open("w", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    print(f"Generated {len(records)} ChatML examples -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
