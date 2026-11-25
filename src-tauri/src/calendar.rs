use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarInvite {
    pub uid: Option<String>,
    pub summary: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    pub organizer: Option<String>,
    pub status: Option<String>,
    pub method: Option<String>,
    pub sequence: Option<i64>,
    pub raw_ics: String,
}

/// Unfolds RFC 5545 multi-line strings (lines starting with space or tab)
fn unfold_ics_lines(raw: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for line in raw.lines() {
        if line.starts_with(' ') || line.starts_with('\t') {
            if let Some(last) = lines.last_mut() {
                last.push_str(&line[1..]);
                continue;
            }
        }
        lines.push(line.to_string());
    }
    lines
}

/// Parses an iCalendar date string like `20261105T140000Z` or `20261105T140000` or `20261105`
pub fn parse_ics_date(val: &str) -> Option<String> {
    let clean = val.trim();
    if clean.len() >= 15 && clean.contains('T') {
        let year = &clean[0..4];
        let month = &clean[4..6];
        let day = &clean[6..8];
        let hour = &clean[9..11];
        let minute = &clean[11..13];
        let second = &clean[13..15];
        let is_utc = clean.ends_with('Z');
        Some(format!(
            "{}-{}-{}T{}:{}:{}{}",
            year,
            month,
            day,
            hour,
            minute,
            second,
            if is_utc { "Z" } else { "" }
        ))
    } else if clean.len() >= 8 {
        let year = &clean[0..4];
        let month = &clean[4..6];
        let day = &clean[6..8];
        Some(format!("{}-{}-{}", year, month, day))
    } else {
        None
    }
}

/// Parses an .ics payload and extracts the first VEVENT
pub fn parse_ics_content(raw: &str) -> Option<CalendarInvite> {
    if !raw.contains("BEGIN:VCALENDAR") || !raw.contains("BEGIN:VEVENT") {
        return None;
    }

    let lines = unfold_ics_lines(raw);

    let mut method = None;
    let mut uid = None;
    let mut summary = String::new();
    let mut description = None;
    let mut location = None;
    let mut start_time = None;
    let mut end_time = None;
    let mut organizer = None;
    let mut status = None;
    let mut sequence = None;

    let mut in_vevent = false;

    for line in lines {
        let line_trimmed = line.trim();
        if let Some(stripped) = line_trimmed.strip_prefix("METHOD:") {
            method = Some(stripped.trim().to_string());
            continue;
        }

        if line_trimmed == "BEGIN:VEVENT" {
            in_vevent = true;
            continue;
        }

        if line_trimmed == "END:VEVENT" {
            break;
        }

        if in_vevent {
            if let Some(pos) = line_trimmed.find(':') {
                let key_part = &line_trimmed[..pos];
                let val_part = line_trimmed[pos + 1..].trim();

                let key = key_part
                    .split(';')
                    .next()
                    .unwrap_or(key_part)
                    .to_uppercase();

                match key.as_str() {
                    "UID" => uid = Some(val_part.to_string()),
                    "SUMMARY" => summary = val_part.replace("\\n", "\n").replace("\\,", ","),
                    "DESCRIPTION" => {
                        description = Some(val_part.replace("\\n", "\n").replace("\\,", ","))
                    }
                    "LOCATION" => {
                        location = Some(val_part.replace("\\n", "\n").replace("\\,", ","))
                    }
                    "DTSTART" => start_time = parse_ics_date(val_part),
                    "DTEND" => end_time = parse_ics_date(val_part),
                    "STATUS" => status = Some(val_part.to_uppercase()),
                    "SEQUENCE" => sequence = val_part.parse::<i64>().ok(),
                    "ORGANIZER" => {
                        // Extract email or CN
                        let mut org_display =
                            val_part.replace("mailto:", "").replace("MAILTO:", "");
                        if let Some(cn_pos) = key_part.find("CN=") {
                            let after_cn = &key_part[cn_pos + 3..];
                            let cn = after_cn
                                .split(';')
                                .next()
                                .unwrap_or(after_cn)
                                .trim_matches('"');
                            org_display = format!("{} <{}>", cn, org_display);
                        }
                        organizer = Some(org_display);
                    }
                    _ => {}
                }
            }
        }
    }

    if summary.is_empty() && uid.is_none() {
        return None;
    }

    Some(CalendarInvite {
        uid,
        summary: if summary.is_empty() {
            "Événement sans titre".to_string()
        } else {
            summary
        },
        description,
        location,
        start_time,
        end_time,
        organizer,
        status,
        method,
        sequence,
        raw_ics: raw.to_string(),
    })
}

/// Generates an iCalendar RSVP response (ACCEPTED, DECLINED, or TENTATIVE)
pub fn generate_ics_rsvp(
    invite: &CalendarInvite,
    attendee_email: &str,
    attendee_name: Option<&str>,
    partstat: &str, // "ACCEPTED" | "DECLINED" | "TENTATIVE"
) -> String {
    let now = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let uid = invite.uid.as_deref().unwrap_or("unknown-uid");
    let seq = invite.sequence.unwrap_or(0);
    let cn = attendee_name.unwrap_or(attendee_email);

    let start_line = invite
        .start_time
        .as_ref()
        .map(|s| format!("DTSTART:{}\r\n", s.replace("-", "").replace(":", "")))
        .unwrap_or_default();

    let end_line = invite
        .end_time
        .as_ref()
        .map(|s| format!("DTEND:{}\r\n", s.replace("-", "").replace(":", "")))
        .unwrap_or_default();

    format!(
        "BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
PRODID:-//AuraMail//NONSGML v1.0//FR\r\n\
METHOD:REPLY\r\n\
BEGIN:VEVENT\r\n\
UID:{uid}\r\n\
DTSTAMP:{now}\r\n\
SEQUENCE:{seq}\r\n\
SUMMARY:{summary}\r\n\
{start_line}{end_line}\
ATTENDEE;CN={cn};PARTSTAT={partstat}:mailto:{attendee_email}\r\n\
END:VEVENT\r\n\
END:VCALENDAR\r\n",
        uid = uid,
        now = now,
        seq = seq,
        summary = invite.summary,
        start_line = start_line,
        end_line = end_line,
        cn = cn,
        partstat = partstat,
        attendee_email = attendee_email
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_ics_content_nominal() {
        let sample = "\
BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
PRODID:-//Google Inc//Google Calendar 70.9054//EN\r\n\
METHOD:REQUEST\r\n\
BEGIN:VEVENT\r\n\
DTSTART:20261110T140000Z\r\n\
DTEND:20261110T153000Z\r\n\
DTSTAMP:20261103T070000Z\r\n\
ORGANIZER;CN=\"Sophie Martin\":mailto:sophie@example.com\r\n\
UID:meet-12345@google.com\r\n\
SUMMARY:Soutenance de projet Informatique\r\n\
DESCRIPTION:Présentation finale des livrables\\net démonstration en direct.\r\n\
LOCATION:Bâtiment Yves Coppens - Salle 104\r\n\
STATUS:CONFIRMED\r\n\
SEQUENCE:1\r\n\
END:VEVENT\r\n\
END:VCALENDAR";

        let invite = parse_ics_content(sample).expect("Should parse valid ICS");
        assert_eq!(invite.summary, "Soutenance de projet Informatique");
        assert_eq!(invite.uid, Some("meet-12345@google.com".to_string()));
        assert_eq!(invite.start_time, Some("2026-11-10T14:00:00Z".to_string()));
        assert_eq!(invite.end_time, Some("2026-11-10T15:30:00Z".to_string()));
        assert_eq!(
            invite.location,
            Some("Bâtiment Yves Coppens - Salle 104".to_string())
        );
        assert_eq!(invite.status, Some("CONFIRMED".to_string()));
        assert_eq!(invite.method, Some("REQUEST".to_string()));
        assert!(invite.organizer.as_ref().unwrap().contains("Sophie Martin"));
        assert!(invite
            .description
            .as_ref()
            .unwrap()
            .contains("démonstration"));
    }

    #[test]
    fn test_generate_ics_rsvp() {
        let invite = CalendarInvite {
            uid: Some("event-999".to_string()),
            summary: "Réunion Budget 2027".to_string(),
            description: None,
            location: Some("Bureau 12".to_string()),
            start_time: Some("2026-11-12T09:00:00Z".to_string()),
            end_time: Some("2026-11-12T10:00:00Z".to_string()),
            organizer: Some("directeur@example.com".to_string()),
            status: Some("CONFIRMED".to_string()),
            method: Some("REQUEST".to_string()),
            sequence: Some(2),
            raw_ics: String::new(),
        };

        let rsvp = generate_ics_rsvp(
            &invite,
            "alex@example.com",
            Some("Alex Martin"),
            "ACCEPTED",
        );
        assert!(rsvp.contains("METHOD:REPLY"));
        assert!(rsvp.contains("PARTSTAT=ACCEPTED"));
        assert!(rsvp.contains("UID:event-999"));
        assert!(rsvp.contains("Alex Martin"));
    }
}
