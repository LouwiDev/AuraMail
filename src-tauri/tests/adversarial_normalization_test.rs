use auramail_lib::mail::imap::ImapEngine;

const VALID_SLUGS: &[&str] = &[
    "inbox", "sent", "drafts", "trash", "spam", "archive", "starred", "custom",
];

fn assert_valid_output(raw: &str, label: &str, role: &str) {
    assert!(
        VALID_SLUGS.contains(&role),
        "Invalid role slug '{}' returned for input '{}'",
        role,
        raw
    );
    // If role is not custom, label should typically not be empty
    if role != "custom" {
        assert!(
            !label.is_empty(),
            "System role '{}' has empty display label for input '{}'",
            role,
            raw
        );
    }
}

#[test]
fn test_adversarial_nested_gmail_labels() {
    let cases = vec![
        ("[Gmail]/All Mail", "archive"),
        ("[Gmail]/Important", "custom"),
        ("[Gmail]/Drafts", "drafts"),
        ("[Gmail]/Trash", "trash"),
        ("[Gmail]/Spam", "spam"),
        ("[Gmail]/Starred", "starred"),
        ("[Gmail]/Sent Mail", "sent"),
        ("[Gmail]/Bin", "trash"),
        ("[gmail]/all mail", "archive"),
        ("[GMAIL]/TRASH", "trash"),
        ("[Google Mail]/Drafts", "drafts"),
        ("[google mail]/sent", "sent"),
        ("[Gmail]/Work/SubProject", "custom"),
        ("[Gmail]/Archives/Sent", "custom"),
        ("[Gmail]/", "custom"),
        ("[Gmail]", "custom"),
    ];

    for (raw, expected_role) in cases {
        let (label, role) = ImapEngine::normalize_folder_name(raw);
        assert_valid_output(raw, label, role);
        assert_eq!(
            role, expected_role,
            "Mismatch for '{}': expected role '{}', got '{}'",
            raw, expected_role, role
        );
    }
}

#[test]
fn test_adversarial_localized_mailboxes() {
    // French mailboxes (must map to canonical system roles)
    let fr_cases = vec![
        ("Boîte de réception", "inbox"),
        ("boite de reception", "inbox"),
        ("Courrier entrant", "inbox"),
        ("Messages envoyés", "sent"),
        ("messages envoyes", "sent"),
        ("Éléments envoyés", "sent"),
        ("elements envoyes", "sent"),
        ("Envoyés", "sent"),
        ("envoyes", "sent"),
        ("Corbeille", "trash"),
        ("Éléments supprimés", "trash"),
        ("elements supprimes", "trash"),
        ("Messages supprimés", "trash"),
        ("Supprimés", "trash"),
        ("Brouillons", "drafts"),
        ("brouillon", "drafts"),
        ("Pourriel", "spam"),
        ("Courrier indésirable", "spam"),
        ("courrier indesirable", "spam"),
        ("Indésirables", "spam"),
        ("Tous les messages", "archive"),
        ("Archives", "archive"),
        ("Archive", "archive"),
        ("Étoilés", "starred"),
        ("etoiles", "starred"),
        ("Suivis", "starred"),
        ("Messages suivis", "starred"),
    ];

    for (raw, expected_role) in fr_cases {
        let (label, role) = ImapEngine::normalize_folder_name(raw);
        assert_valid_output(raw, label, role);
        assert_eq!(
            role, expected_role,
            "French mailbox '{}' expected role '{}', got '{}'",
            raw, expected_role, role
        );
    }

    // German mailboxes - evaluate behavior
    let de_cases = vec![
        "Posteingang",
        "Gesendete Elemente",
        "Gesendet",
        "Entwürfe",
        "Papierkorb",
        "Gelöschte Elemente",
        "Spam",
        "Junk-E-Mail",
        "Archiv",
        "Unerwünschte E-Mails",
    ];

    for raw in de_cases {
        let (label, role) = ImapEngine::normalize_folder_name(raw);
        assert_valid_output(raw, label, role);
        // Record output for report
        println!("DE: '{}' -> ('{}', '{}')", raw, label, role);
    }

    // Spanish mailboxes - evaluate behavior
    let es_cases = vec![
        "Bandeja de entrada",
        "Elementos enviados",
        "Enviados",
        "Borradores",
        "Papelera",
        "Elementos eliminados",
        "Correo no deseado",
        "Archivo",
        "Destacados",
    ];

    for raw in es_cases {
        let (label, role) = ImapEngine::normalize_folder_name(raw);
        assert_valid_output(raw, label, role);
        // Record output for report
        println!("ES: '{}' -> ('{}', '{}')", raw, label, role);
    }
}

#[test]
fn test_adversarial_strange_delimiters_and_hierarchy() {
    let cases = vec![
        "INBOX.Sent",
        "INBOX/Trash",
        "INBOX.Drafts",
        "INBOX\\Trash",
        "INBOX|Trash",
        "INBOX..Sent",
        "INBOX//Trash",
        "/INBOX",
        "INBOX/",
        "INBOX.",
        "inbox.",
        "inbox/",
        ".",
        "/",
        "///",
        "...",
        "\\\\",
        "~",
        "#shared/sales/Inbox",
        "user.john.Sent",
    ];

    for raw in cases {
        let (label, role) = ImapEngine::normalize_folder_name(raw);
        assert_valid_output(raw, label, role);
        println!("DELIM: '{}' -> ('{}', '{}')", raw, label, role);
    }
}

#[test]
fn test_adversarial_utf8_boundaries_and_special_chars() {
    // Generate strings where multibyte UTF-8 characters straddle critical prefix lengths:
    // prefix lengths are: 6 ("inbox.", "inbox/"), 8 ("[gmail]/"), 13 ("[google mail]/")

    // Byte 6 split: 5 ASCII bytes + 2-byte char (é = 0xC3, 0xA9) -> total 7 bytes, split at 6
    let straddle_6 = "12345étest";
    // Byte 8 split: 7 ASCII bytes + 2-byte char -> total 9 bytes, split at 8
    let straddle_8 = "1234567étest";
    // Byte 13 split: 12 ASCII bytes + 2-byte char -> total 14 bytes, split at 13
    let straddle_13 = "123456789012étest";

    // 3-byte UTF-8 char: € (0xE2, 0x82, 0xAC)
    let euro_straddle_8 = "1234567€test"; // 7 + 3 = 10 bytes, byte 8 is middle of €
                                          // 4-byte UTF-8 char: 📬 (0xF0, 0x9F, 0x93, 0xAC)
    let emoji_straddle_8 = "1234567📬test"; // byte 8 is middle of emoji

    let cases = vec![
        straddle_6,
        straddle_8,
        straddle_13,
        euro_straddle_8,
        emoji_straddle_8,
        "📬 Boîte de réception 📬",
        "🚀 Sent Items 🚀",
        "Éléments envoyés",
        "Éléments supprimés",
        "Brouillons & Notes",
        "Folder\0NullByte",
        "Folder\u{200B}ZeroWidth",
        "Folder\u{202E}RTLOverride",
        "مجلد وارد",
        "受信トレイ",
        "Входящие",
        "收件箱",
    ];

    for raw in cases {
        let (label, role) = ImapEngine::normalize_folder_name(raw);
        assert_valid_output(raw, label, role);
        println!("UTF8: '{}' -> ('{}', '{}')", raw, label, role);
    }
}

#[test]
fn test_adversarial_empty_whitespace_and_extreme_inputs() {
    let cases = vec![
        "",
        " ",
        "   ",
        "\t",
        "\n",
        "\r\n",
        " \t\r\n ",
        " \t [Gmail]/Sent Mail \r\n ",
        " \t INBOX \t ",
        "null",
        "undefined",
        "NaN",
        "{}",
        "[]",
        "None",
    ];

    for raw in cases {
        let (label, role) = ImapEngine::normalize_folder_name(raw);
        assert_valid_output(raw, label, role);
    }

    // Extreme length test (100,000 characters)
    let long_folder = "A".repeat(100_000);
    let (label, role) = ImapEngine::normalize_folder_name(&long_folder);
    assert_valid_output(&long_folder, label, role);
    assert_eq!(role, "custom");

    // Extreme nested path
    let nested_folder = "[Gmail]/".to_string() + &"level/".repeat(500) + "Final";
    let (label, role) = ImapEngine::normalize_folder_name(&nested_folder);
    assert_valid_output(&nested_folder, label, role);
    assert_eq!(role, "custom");
}
