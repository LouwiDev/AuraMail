use crate::ai_triage::{self, LayaScoreInput, ReclassifyInput};
use crate::db_core;
use rusqlite::params;
use std::time::Instant;

pub async fn run_cli(args: Vec<String>) -> Result<(), String> {
    if args.is_empty() || args[0] == "help" || args[0] == "--help" || args[0] == "-h" {
        print_help();
        return Ok(());
    }

    // Initialize SQLite database
    let _ = db_core::init_db().map_err(|e| format!("Erreur initialisation DB: {e}"))?;

    let command = args[0].as_str();
    let cmd_args = &args[1..];

    match command {
        "stats" => handle_stats(cmd_args).await,
        "categories" | "rules" => handle_categories().await,
        "classify" => handle_classify(cmd_args).await,
        "inspect" => handle_inspect(cmd_args).await,
        "reclassify" => handle_reclassify(cmd_args).await,
        "deep-triage" | "triage" => handle_deep_triage(cmd_args).await,
        "clear-tags" | "untag" => handle_clear_tags(cmd_args).await,
        "list-emails" | "list" => handle_list_emails(cmd_args).await,
        "accounts" => handle_accounts().await,
        "sync" => handle_sync(cmd_args).await,
        other => {
            eprintln!(
                "Commande inconnue : '{}'. Tapez 'auramail-cli help' pour voir l'aide.",
                other
            );
            std::process::exit(1);
        }
    }
}

fn print_help() {
    println!(
        r#"
╔═══════════════════════════════════════════════════════════════════════════════╗
║                      AuraMail CLI — Diagnostic Moteur & IA                    ║
╚═══════════════════════════════════════════════════════════════════════════════╝

UTILISATION:
    auramail-cli <COMMANDE> [ARGUMENTS...]
    cargo run --bin auramail-cli -- <COMMANDE> [ARGUMENTS...]

COMMANDES DISPONIBLES:

    stats [account_id]
        Affiche les statistiques globales de la boîte (chemin DB, total courriels,
        courriels déjà triés, restants, répartition par dossier et par catégorie).

    categories (alias: rules)
        Liste toutes les catégories configurées (système et personnalisées),
        leurs priorités, règles strictes d'expéditeurs et de mots-clés.

    classify <expéditeur> <sujet> [extrait]
        Simule la classification locale instantanée Laya sur un courriel.
        Affiche la catégorie prédite, le niveau de confiance, la règle appliquée
        et la latence de calcul exacte en microsecondes.

    inspect <id_ou_message_id>
        Inspecte en profondeur un e-mail dans la base de données :
        métadonnées complètes, statut dans triaged_email_records et historique ai_triage_feedback.

    reclassify <message_id> <nouvelle_catégorie> [--domain | --sender] [--keyword MOT_CLE]
        Reclasse un e-mail et applique l'apprentissage automatique Laya.
        Affiche la règle mémorisée et teste son effet immédiat.

    deep-triage [--limit N] [--folder DOSSIER]
        Exécute un lot de triage Laya en profondeur directement en arrière-plan
        et affiche le rapport de performance et de répartition.

    clear-tags [account_id]
        Réinitialise et détague l'intégralité des courriels (tous dossiers compris)
        pour repartir de zéro.

    list-emails [--folder DOSSIER] [--limit N]
        Liste les derniers messages enregistrés dans la base avec leur statut de tri.

    accounts
        Liste les boîtes et comptes configurés dans la base locale.

    sync [account_id] [dossier]
        Synchronise immédiatement via IMAP le dossier demandé (INBOX par défaut).

EXEMPLES:
    auramail-cli stats
    auramail-cli categories
    auramail-cli classify "scolarite@univ-ubs.fr" "Emploi du temps du semestre"
    auramail-cli classify "factures@edf.fr" "Votre facture d'électricité n° 48192"
    auramail-cli inspect "custom-bc316c98238bfb61:INBOX:msg-15034"
"#
    );
}

async fn handle_stats(args: &[String]) -> Result<(), String> {
    let account_id = args.first().cloned();
    let db_path = db_core::get_db_path();

    println!("[DB] Base de données : {}", db_path.display());
    println!(
        "[COMPTE] Compte filtré : {}",
        account_id.as_deref().unwrap_or("Tous les comptes")
    );
    println!("--------------------------------------------------");

    let stats = ai_triage::get_deep_triage_stats(account_id.clone(), Some(true)).await?;

    let percent_done = if stats.total_emails > 0 {
        (stats.triaged_count as f64 / stats.total_emails as f64) * 100.0
    } else {
        100.0
    };

    println!(
        "[STATS] Total courriels (tous dossiers) : {}",
        stats.total_emails
    );
    println!(
        "[OK] Déjà triés                         : {} ({:.1}%)",
        stats.triaged_count, percent_done
    );
    println!(
        "[INFO] Restants à trier                 : {}",
        stats.remaining_count
    );
    println!(
        "[DOSSIERS] Nombre de dossiers           : {}",
        stats.folders.len()
    );

    println!("\n[DOSSIERS] Répartition par dossier :");
    for f in &stats.folders {
        println!("   • {:<24} : {:>5} courriel(s)", f.folder, f.count);
    }

    // Category distribution in triaged_email_records
    let conn = db_core::open_db()?;
    let acc_filter = account_id.unwrap_or_default();
    let mut stmt = conn.prepare(
        "SELECT t.category, count(*) FROM triaged_email_records t
         JOIN emails e ON e.message_id = t.message_id AND e.account_id = t.account_id
         WHERE (?1 = '' OR t.account_id = ?1)
           AND lower(e.folder) NOT IN ('trash', 'corbeille', '[gmail]/corbeille', 'spam', '[gmail]/spam')
         GROUP BY t.category ORDER BY count(*) DESC"
    ).map_err(|e| e.to_string())?;

    let cat_rows = stmt
        .query_map(params![acc_filter], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, usize>(1)?))
        })
        .map_err(|e| e.to_string())?;

    println!("\n[CATEGORIES] Répartition par catégorie triée :");
    let mut total_cats = 0;
    for cr in cat_rows.flatten() {
        total_cats += cr.1;
        println!("   • #{:<20} : {:>5} courriel(s)", cr.0, cr.1);
    }
    if total_cats == 0 {
        println!("   (Aucun courriel trié actuellement dans triaged_email_records)");
    }

    Ok(())
}

async fn handle_categories() -> Result<(), String> {
    let categories = ai_triage::list_triage_categories().await?;
    println!(
        "[REGLES] Catégories & Règles configurées ({} au total) :",
        categories.len()
    );
    println!("===============================================================================");

    for cat in &categories {
        let tag = if cat.is_system {
            "système"
        } else {
            "personnalisée"
        };
        println!(
            "• #{} [{}] — Priorité {} — Action: {}",
            cat.name, tag, cat.priority, cat.suggested_action
        );
        if !cat.description.is_empty() {
            println!("  Description : {}", cat.description);
        }
        if !cat.strict_senders.is_empty() {
            println!(
                "  Expéditeurs stricts ({}) : {}",
                cat.strict_senders.split(',').count(),
                cat.strict_senders
            );
        } else {
            println!("  Expéditeurs stricts : (aucun)");
        }
        if !cat.strict_keywords.is_empty() {
            println!(
                "  Mots-clés stricts ({})   : {}",
                cat.strict_keywords.split(',').count(),
                cat.strict_keywords
            );
        } else {
            println!("  Mots-clés stricts   : (aucun)");
        }
        println!("-------------------------------------------------------------------------------");
    }

    Ok(())
}

async fn handle_classify(args: &[String]) -> Result<(), String> {
    if args.len() < 2 {
        eprintln!("Usage: auramail-cli classify <expéditeur> <sujet> [extrait]");
        return Ok(());
    }

    let sender = &args[0];
    let subject = &args[1];
    let snippet = args.get(2).map(|s| s.as_str()).unwrap_or("");

    let categories = ai_triage::list_triage_categories().await?;
    let input = LayaScoreInput {
        message_id: Some("cli-test".into()),
        sender: sender.clone(),
        subject: subject.clone(),
        snippet: snippet.to_string(),
        body: None,
    };

    let start = Instant::now();
    let score = ai_triage::laya_compute_score(&categories, &input);
    let elapsed = start.elapsed();

    println!("[CLASSIFY] Résultat classification Laya :");
    println!("--------------------------------------------------");
    println!("Expéditeur        : {}", sender);
    println!("Sujet             : {}", subject);
    if !snippet.is_empty() {
        println!("Extrait           : {}", snippet);
    }
    println!("Catégorie prédite : #{}", score.category);
    println!(
        "Niveau confiance  : {:.1}% ({})",
        score.confidence * 100.0,
        score.confidence
    );
    println!("Action suggérée   : {}", score.action);
    println!("Raison / Règle    : {}", score.reason);
    if let Some(ref sec) = score.second_category {
        println!("Seconde catégorie : #{} (marge: {:.2})", sec, score.margin);
    }
    println!(
        "Temps de calcul   : {:?} ({} µs)",
        elapsed,
        elapsed.as_micros()
    );
    println!(
        "Ambiguïté / Grill : {}",
        if score.is_ambiguous {
            "OUI (dilemme serré)"
        } else {
            "NON (classification autonome)"
        }
    );

    Ok(())
}

async fn handle_inspect(args: &[String]) -> Result<(), String> {
    if args.is_empty() {
        eprintln!("Usage: auramail-cli inspect <id_ou_message_id>");
        return Ok(());
    }

    let query_id = &args[0];
    let conn = db_core::open_db()?;

    // Search in emails table
    let mut stmt = conn.prepare(
        "SELECT id, account_id, folder, message_id, thread_id, from_name, from_address, subject, snippet, date, is_read FROM emails WHERE id = ?1 OR message_id = ?1 LIMIT 1"
    ).map_err(|e| e.to_string())?;

    let email_row = stmt.query_row(params![query_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, Option<String>>(4)?,
            r.get::<_, Option<String>>(5)?,
            r.get::<_, String>(6)?,
            r.get::<_, Option<String>>(7)?,
            r.get::<_, Option<String>>(8)?,
            r.get::<_, String>(9)?,
            r.get::<_, bool>(10)?,
        ))
    });

    match email_row {
        Ok((
            id,
            acc_id,
            folder,
            message_id,
            thread_id,
            from_name,
            from_addr,
            subject,
            snippet,
            date,
            is_read,
        )) => {
            println!("[RECHERCHE] Inspection e-mail :");
            println!("==================================================");
            println!("ID interne SQLite  : {}", id);
            println!("RFC Message-ID     : {}", message_id);
            println!("Compte ID          : {}", acc_id);
            println!("Dossier            : {}", folder);
            println!(
                "Thread ID          : {}",
                thread_id.unwrap_or_else(|| "N/A".into())
            );
            println!(
                "Expéditeur         : {} <{}>",
                from_name.unwrap_or_default(),
                from_addr
            );
            println!(
                "Sujet              : {}",
                subject.unwrap_or_else(|| "(Sans objet)".into())
            );
            println!("Date               : {}", date);
            println!(
                "Lu                 : {}",
                if is_read { "Oui" } else { "Non" }
            );
            println!("Extrait            : {}", snippet.unwrap_or_default());

            // Check triaged_email_records
            println!("\n[CATEGORIES] Statut dans triaged_email_records :");
            let mut tstmt = conn.prepare(
                "SELECT category, action, confidence, triaged_at FROM triaged_email_records WHERE message_id = ?1 OR message_id = ?2"
            ).map_err(|e| e.to_string())?;

            let mut found_triage = false;
            let rows = tstmt
                .query_map(params![id, message_id], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, f64>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                })
                .map_err(|e| e.to_string())?;

            for tr in rows.flatten() {
                found_triage = true;
                println!("   • Catégorie   : #{}", tr.0);
                println!("   • Action      : {}", tr.1);
                println!("   • Confiance   : {:.1}%", tr.2 * 100.0);
                println!("   • Trié le     : {}", tr.3);
            }
            if !found_triage {
                println!("   (Non présent dans triaged_email_records -> Non trié)");
            }

            // Check ai_triage_feedback
            println!("\n[FEEDBACK] Historique ai_triage_feedback :");
            let mut fstmt = conn.prepare(
                "SELECT predicted_category, corrected_category, user_action, created_at FROM ai_triage_feedback WHERE email_id = ?1 OR email_id = ?2"
            ).map_err(|e| e.to_string())?;

            let mut found_feedback = false;
            let frows = fstmt
                .query_map(params![id, message_id], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                })
                .map_err(|e| e.to_string())?;

            for fb in frows.flatten() {
                found_feedback = true;
                println!(
                    "   • Prédit: #{} -> Corrigé: #{} [{}] le {}",
                    fb.0, fb.1, fb.2, fb.3
                );
            }
            if !found_feedback {
                println!("   (Aucun feedback enregistré pour cet email)");
            }
        }
        Err(_) => {
            println!(
                "[ERREUR] Aucun email trouvé avec l'identifiant '{}'",
                query_id
            );
        }
    }

    Ok(())
}

async fn handle_reclassify(args: &[String]) -> Result<(), String> {
    if args.len() < 2 {
        eprintln!("Usage: auramail-cli reclassify <message_id> <nouvelle_catégorie> [--domain | --sender] [--keyword MOT_CLE]");
        return Ok(());
    }

    let message_id = args[0].clone();
    let new_category = args[1].clone();

    let mut rule_type = "domain".to_string();
    let mut custom_keyword: Option<String> = None;

    let mut idx = 2;
    while idx < args.len() {
        match args[idx].as_str() {
            "--domain" => rule_type = "domain".to_string(),
            "--sender" => rule_type = "sender".to_string(),
            "--keyword" => {
                if idx + 1 < args.len() {
                    custom_keyword = Some(args[idx + 1].clone());
                    idx += 1;
                }
            }
            _ => {}
        }
        idx += 1;
    }

    let conn = db_core::open_db()?;
    // Look up email info
    let email_info = conn.query_row(
        "SELECT account_id, thread_id, from_name, from_address, subject, snippet FROM emails WHERE id = ?1 OR message_id = ?1 LIMIT 1",
        params![message_id],
        |r| Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<String>>(1)?,
            r.get::<_, Option<String>>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, Option<String>>(4)?,
            r.get::<_, Option<String>>(5)?,
        )),
    ).ok();

    let (acc_id, th_id, sender_name, sender_email, subject, snippet) =
        email_info.unwrap_or(("".into(), None, None, "".into(), None, None));

    let display_sender = if let Some(n) = sender_name {
        format!("{} <{}>", n, sender_email)
    } else {
        sender_email.clone()
    };

    let input = ReclassifyInput {
        account_id: acc_id,
        message_id: message_id.clone(),
        thread_id: th_id,
        sender: display_sender,
        email_address: Some(sender_email),
        subject,
        snippet,
        old_category: None,
        new_category: new_category.clone(),
        learn_rule: Some(true),
        rule_type: Some(rule_type),
        custom_keyword,
    };

    let res = ai_triage::reclassify_email_and_learn(input).await?;
    println!("[OK] Reclassement réussi !");
    println!("Catégorie     : #{}", res.new_category);
    if let Some(ref rule) = res.learned_rule {
        println!("Règle apprise : {}", rule);
    }

    Ok(())
}

async fn handle_deep_triage(args: &[String]) -> Result<(), String> {
    let mut limit = 100;
    let mut all_folders = true;

    let mut idx = 0;
    while idx < args.len() {
        match args[idx].as_str() {
            "--limit" => {
                if idx + 1 < args.len() {
                    if let Ok(n) = args[idx + 1].parse::<usize>() {
                        limit = n;
                    }
                    idx += 1;
                }
            }
            "--inbox-only" => {
                all_folders = false;
            }
            _ => {}
        }
        idx += 1;
    }

    println!(
        "[RUN] Lancement du triage par lot Laya (limite: {}, tous dossiers: {})...",
        limit, all_folders
    );
    let start = Instant::now();
    let res = ai_triage::run_deep_laya_batch(None, Some(all_folders), Some(limit)).await?;
    let elapsed = start.elapsed();

    println!(
        "[OK] Lot terminé en {:?} (moteur: {} ms) !",
        elapsed, res.duration_ms
    );
    println!("Courriels triés  : {}", res.triaged_count);
    println!("Cas ambigus      : {}", res.ambiguous_count);
    println!("Restants en file : {}", res.remaining_count);
    println!("\nRépartition par catégorie :");
    for (cat, count) in &res.categories_breakdown {
        println!("   • #{:<18} : {:>4}", cat, count);
    }

    Ok(())
}

async fn handle_clear_tags(args: &[String]) -> Result<(), String> {
    let account_id = args.first().cloned();
    println!("[ATTENTION] Nettoyage de tous les tags de triage...");
    let res = ai_triage::deep_clear_all_triage_tags(account_id).await?;
    println!("[OK] Nettoyage terminé avec succès !");
    println!("Enregistrements effacés : {}", res.cleared_records);
    println!("Total courriels boîte   : {}", res.total_emails_in_mailbox);
    println!("Dossiers concernés      : {}", res.total_folders);

    Ok(())
}

async fn handle_list_emails(args: &[String]) -> Result<(), String> {
    let mut limit = 15;
    let mut folder_filter: Option<String> = None;

    let mut idx = 0;
    while idx < args.len() {
        match args[idx].as_str() {
            "--limit" => {
                if idx + 1 < args.len() {
                    if let Ok(n) = args[idx + 1].parse::<usize>() {
                        limit = n;
                    }
                    idx += 1;
                }
            }
            "--folder" => {
                if idx + 1 < args.len() {
                    folder_filter = Some(args[idx + 1].clone());
                    idx += 1;
                }
            }
            _ => {}
        }
        idx += 1;
    }

    let conn = db_core::open_db()?;
    let f_clause = if let Some(ref f) = folder_filter {
        format!("WHERE folder = '{}'", f.replace('\'', "''"))
    } else {
        "".to_string()
    };

    let sql = format!(
        "SELECT id, folder, from_address, subject, date FROM emails {} ORDER BY date DESC LIMIT ?1",
        f_clause
    );

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit as i64], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .map_err(|e| e.to_string())?;

    println!("[STATS] Derniers {} courriels enregistrés :", limit);
    println!(
        "{:<45} | {:<12} | {:<30} | {}",
        "ID", "Dossier", "Expéditeur", "Sujet"
    );
    println!("---------------------------------------------------------------------------------------------------------");

    for r in rows.flatten() {
        let (id, fld, from, subj, _date) = r;
        let short_id = if id.len() > 43 {
            format!("{}...", &id[..40])
        } else {
            id
        };
        let short_subj = subj.unwrap_or_default();
        let short_subj = if short_subj.len() > 40 {
            format!("{}...", &short_subj[..37])
        } else {
            short_subj
        };
        println!(
            "{:<45} | {:<12} | {:<30} | {}",
            short_id, fld, from, short_subj
        );
    }

    Ok(())
}

async fn handle_accounts() -> Result<(), String> {
    let conn = db_core::open_db()?;
    let mut stmt = conn
        .prepare("SELECT id, email, name, provider, imap_host FROM accounts")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?,
            ))
        })
        .map_err(|e| e.to_string())?;

    println!("[COMPTES] Comptes et boîtes de messagerie configurés :");
    println!("--------------------------------------------------");
    let mut count = 0;
    for r in rows.flatten() {
        count += 1;
        let (id, email, name, provider, host) = r;
        println!("• {} [{}]", email, provider);
        println!("  ID       : {}", id);
        if let Some(n) = name {
            println!("  Nom      : {}", n);
        }
        if let Some(h) = host {
            println!("  Serveur  : {}", h);
        }
    }
    if count == 0 {
        println!("(Aucun compte enregistré dans la table accounts)");
    }

    Ok(())
}

async fn handle_sync(args: &[String]) -> Result<(), String> {
    let account_id = if let Some(explicit) = args.first().filter(|s| !s.trim().is_empty()) {
        explicit.clone()
    } else {
        let accounts = db_core::load_accounts_from_db()?;
        accounts
            .first()
            .map(|a| a.id.clone())
            .ok_or_else(|| "Aucun compte enregistré dans la base locale.".to_string())?
    };
    let folder = args.get(1).map(|s| s.as_str()).unwrap_or("INBOX");
    println!("[SYNC] Synchronisation IMAP de {} ({})...", account_id, folder);
    let inserted = crate::net_mail::sync_imap_folder(&account_id, folder, 100).await?;
    println!("[OK] {} message(s) synchronisé(s) dans SQLite.", inserted);
    Ok(())
}
