use chrono::{Datelike, Duration, Local, NaiveDate, TimeZone, Timelike, Utc};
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
            "Untitled event".to_string()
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarFeedEvent {
    pub uid: String,
    pub title: String,
    pub date_key: String, // YYYY-MM-DD
    pub time: Option<String>, // "HH:MM" or None for all-day
    pub end_time: Option<String>, // "HH:MM" or None for all-day
    pub duration_minutes: Option<u32>,
    pub end_date_key: Option<String>,
    pub location: Option<String>,
    pub description: Option<String>,
    pub all_day: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarFeedResult {
    pub calendar_name: Option<String>,
    pub events: Vec<CalendarFeedEvent>,
}

/// Unescapes RFC 5545 TEXT values (`\n`/`\N` -> newline, `\,` -> `,`, `\;` -> `;`, `\\` -> `\`).
fn unescape_ics_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(',') => out.push(','),
                Some(';') => out.push(';'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Parses an ICS date/datetime property (`key_part` with optional `;VALUE=DATE` / `;TZID=...`, and `val_part`).
/// Returns `(NaiveDate, Option<"HH:MM">, is_all_day)`.
fn parse_feed_datetime(key_part: &str, val_part: &str) -> Option<(NaiveDate, Option<String>, bool)> {
    let clean = val_part.trim();
    if clean.len() < 8 {
        return None;
    }

    let year: i32 = clean.get(0..4)?.parse().ok()?;
    let month: u32 = clean.get(4..6)?.parse().ok()?;
    let day: u32 = clean.get(6..8)?.parse().ok()?;
    let date = NaiveDate::from_ymd_opt(year, month, day)?;

    let has_value_date = key_part
        .split(';')
        .skip(1)
        .any(|p| p.trim().eq_ignore_ascii_case("VALUE=DATE"));

    if has_value_date || !clean.contains('T') {
        return Some((date, None, true));
    }

    let t_pos = clean.find('T')?;
    let time_part = &clean[t_pos + 1..];
    if time_part.len() < 4 {
        return Some((date, None, true));
    }

    let hour: u32 = time_part.get(0..2)?.parse().ok()?;
    let minute: u32 = time_part.get(2..4)?.parse().ok()?;
    let second: u32 = time_part
        .get(4..6)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    if hour > 23 || minute > 59 || second > 59 {
        return None;
    }

    if clean.ends_with('Z') || clean.ends_with('z') {
        let naive_dt = date.and_hms_opt(hour, minute, second)?;
        let local_dt = Utc.from_utc_datetime(&naive_dt).with_timezone(&Local);
        return Some((
            local_dt.date_naive(),
            Some(format!("{:02}:{:02}", local_dt.hour(), local_dt.minute())),
            false,
        ));
    }

    Some((date, Some(format!("{:02}:{:02}", hour, minute)), false))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RruleFreq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug, Clone)]
struct ParsedRrule {
    freq: RruleFreq,
    interval: i32,
    count: Option<usize>,
    until: Option<NaiveDate>,
}

fn parse_rrule(raw: &str) -> Option<ParsedRrule> {
    let mut freq = None;
    let mut interval: i32 = 1;
    let mut count: Option<usize> = None;
    let mut until: Option<NaiveDate> = None;

    for part in raw.trim().split(';') {
        let Some((k, v)) = part.split_once('=') else {
            continue;
        };
        let key = k.trim().to_uppercase();
        let val = v.trim();
        match key.as_str() {
            "FREQ" => {
                freq = match val.to_uppercase().as_str() {
                    "DAILY" => Some(RruleFreq::Daily),
                    "WEEKLY" => Some(RruleFreq::Weekly),
                    "MONTHLY" => Some(RruleFreq::Monthly),
                    "YEARLY" => Some(RruleFreq::Yearly),
                    _ => None,
                };
            }
            "INTERVAL" => {
                if let Ok(n) = val.parse::<i32>() {
                    interval = n.max(1);
                }
            }
            "COUNT" => {
                if let Ok(n) = val.parse::<usize>() {
                    count = Some(n);
                }
            }
            "UNTIL" => {
                if let Some((d, _, _)) = parse_feed_datetime("UNTIL", val) {
                    until = Some(d);
                }
            }
            _ => {}
        }
    }

    freq.map(|f| ParsedRrule {
        freq: f,
        interval,
        count,
        until,
    })
}

fn days_in_month(year: i32, month: u32) -> u32 {
    let next_month = if month == 12 {
        NaiveDate::from_ymd_opt(year + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(year, month + 1, 1)
    };
    next_month
        .and_then(|d| d.pred_opt())
        .map(|d| d.day())
        .unwrap_or(28)
}

fn add_months(date: NaiveDate, months: i32) -> Option<NaiveDate> {
    let total_months = date.year() * 12 + (date.month0() as i32) + months;
    let year = total_months.div_euclid(12);
    let month = total_months.rem_euclid(12) as u32 + 1;
    let day = date.day().min(days_in_month(year, month));
    NaiveDate::from_ymd_opt(year, month, day)
}

fn expand_rrule_dates(
    start: NaiveDate,
    rrule: &ParsedRrule,
    window_start: NaiveDate,
    window_end: NaiveDate,
) -> Vec<NaiveDate> {
    const MAX_OCCURRENCES: usize = 500;
    const MAX_STEPS: usize = 50_000;

    let mut dates = Vec::new();
    let mut step: usize = 0;

    while step < MAX_STEPS && dates.len() < MAX_OCCURRENCES {
        if let Some(limit) = rrule.count {
            if step >= limit {
                break;
            }
        }

        let occ = match rrule.freq {
            RruleFreq::Daily => start.checked_add_signed(Duration::days((step as i64) * (rrule.interval as i64))),
            RruleFreq::Weekly => start.checked_add_signed(Duration::weeks((step as i64) * (rrule.interval as i64))),
            RruleFreq::Monthly => add_months(start, (step as i32) * rrule.interval),
            RruleFreq::Yearly => add_months(start, (step as i32) * 12 * rrule.interval),
        };

        let Some(occ_date) = occ else {
            break;
        };

        if let Some(until) = rrule.until {
            if occ_date > until {
                break;
            }
        }

        if occ_date > window_end {
            break;
        }

        if occ_date >= window_start {
            dates.push(occ_date);
        }

        step += 1;
    }

    dates
}

#[derive(Default)]
struct RawVevent {
    uid: Option<String>,
    summary: Option<String>,
    description: Option<String>,
    location: Option<String>,
    dtstart: Option<(NaiveDate, Option<String>, bool)>,
    dtend: Option<(NaiveDate, Option<String>, bool)>,
    duration: Option<String>,
    rrule: Option<String>,
    status: Option<String>,
}

fn parse_hhmm_minutes(hhmm: &str) -> Option<i64> {
    let (h, m) = hhmm.split_once(':')?;
    let hours: i64 = h.parse().ok()?;
    let mins: i64 = m.parse().ok()?;
    if !(0..=23).contains(&hours) || !(0..=59).contains(&mins) {
        return None;
    }
    Some(hours * 60 + mins)
}

/// Parses an RFC 5545 DURATION string like `PT1H30M`, `PT45M`, `P1D`, `P1DT2H` into minutes.
fn parse_ics_duration_minutes(raw: &str) -> Option<u32> {
    let s = raw.trim().to_ascii_uppercase();
    let s = s.strip_prefix('P')?;
    if s.is_empty() {
        return None;
    }
    let (date_part, time_part) = match s.split_once('T') {
        Some((d, t)) => (d, Some(t)),
        None => (s, None),
    };
    let mut total_minutes: u32 = 0;
    let mut num_buf = String::new();
    for ch in date_part.chars() {
        if ch.is_ascii_digit() {
            num_buf.push(ch);
        } else {
            let val: u32 = num_buf.parse().ok()?;
            num_buf.clear();
            match ch {
                'W' => total_minutes = total_minutes.saturating_add(val.saturating_mul(7 * 1440)),
                'D' => total_minutes = total_minutes.saturating_add(val.saturating_mul(1440)),
                _ => return None,
            }
        }
    }
    if let Some(tp) = time_part {
        for ch in tp.chars() {
            if ch.is_ascii_digit() {
                num_buf.push(ch);
            } else {
                let val: u32 = num_buf.parse().ok()?;
                num_buf.clear();
                match ch {
                    'H' => total_minutes = total_minutes.saturating_add(val.saturating_mul(60)),
                    'M' => total_minutes = total_minutes.saturating_add(val),
                    'S' => total_minutes = total_minutes.saturating_add(val / 60),
                    _ => return None,
                }
            }
        }
    }
    if total_minutes > 0 {
        Some(total_minutes)
    } else {
        None
    }
}

/// Parses an entire ICS calendar feed, expanding basic RRULEs and ignoring nested VALARM blocks.
pub fn parse_ics_feed(raw: &str) -> Result<CalendarFeedResult, String> {
    if !raw.contains("BEGIN:VCALENDAR") {
        return Err("Invalid ICS feed: missing BEGIN:VCALENDAR".to_string());
    }

    let lines = unfold_ics_lines(raw);
    let mut calendar_name: Option<String> = None;
    let mut events: Vec<CalendarFeedEvent> = Vec::new();

    let mut in_vevent = false;
    let mut nested_depth: usize = 0;
    let mut current = RawVevent::default();
    let mut event_idx: usize = 0;

    let today = chrono::Utc::now().date_naive();
    let window_start = today - Duration::days(365);
    let window_end = today + Duration::days(730);

    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        if !in_vevent {
            if trimmed.eq_ignore_ascii_case("BEGIN:VEVENT") {
                in_vevent = true;
                nested_depth = 0;
                current = RawVevent::default();
                continue;
            }
            if let Some((key_part, val_part)) = trimmed.split_once(':') {
                let key = key_part.split(';').next().unwrap_or(key_part).trim().to_uppercase();
                if key == "X-WR-CALNAME" {
                    let name = unescape_ics_text(val_part.trim());
                    if !name.is_empty() {
                        calendar_name = Some(name);
                    }
                }
            }
            continue;
        }

        // Inside VEVENT: track nested components (e.g. VALARM) so their SUMMARY/DESCRIPTION
        // do not overwrite the parent VEVENT fields.
        if trimmed.to_uppercase().starts_with("BEGIN:") {
            nested_depth += 1;
            continue;
        }

        if trimmed.to_uppercase().starts_with("END:") {
            if nested_depth > 0 {
                nested_depth -= 1;
                continue;
            }
            if trimmed.eq_ignore_ascii_case("END:VEVENT") {
                in_vevent = false;
                event_idx += 1;
                let finished = std::mem::take(&mut current);

                let is_cancelled = finished
                    .status
                    .as_deref()
                    .map(|s| s.eq_ignore_ascii_case("CANCELLED"))
                    .unwrap_or(false);
                if is_cancelled {
                    continue;
                }

                let Some((start_date, start_time, all_day)) = finished.dtstart else {
                    continue;
                };

                let base_uid = finished
                    .uid
                    .filter(|u| !u.is_empty())
                    .unwrap_or_else(|| format!("ics-event-{}", event_idx));
                let title = finished
                    .summary
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "Untitled event".to_string());

                // Compute inclusive multi-day span in days (if any)
                let span_days: Option<i64> = finished.dtend.as_ref().and_then(|(end_date, _, _)| {
                    let effective_end = if all_day && *end_date > start_date {
                        end_date.pred_opt().unwrap_or(*end_date)
                    } else {
                        *end_date
                    };
                    let diff = (effective_end - start_date).num_days();
                    if diff > 0 {
                        Some(diff)
                    } else {
                        None
                    }
                });

                let occurrence_dates = if let Some(rrule_str) = finished.rrule.as_deref() {
                    if let Some(parsed_rrule) = parse_rrule(rrule_str) {
                        expand_rrule_dates(start_date, &parsed_rrule, window_start, window_end)
                    } else {
                        vec![start_date]
                    }
                } else {
                    vec![start_date]
                };

                // Compute end_time and duration_minutes for timed events
                let (end_time, duration_minutes): (Option<String>, Option<u32>) = if all_day {
                    (None, None)
                } else if let Some(start_hhmm) = start_time.as_deref() {
                    if let Some((end_date, Some(end_hhmm), false)) = finished.dtend.as_ref() {
                        let start_mins = parse_hhmm_minutes(start_hhmm);
                        let end_mins = parse_hhmm_minutes(end_hhmm);
                        let day_diff = (*end_date - start_date).num_days();
                        let dur = match (start_mins, end_mins) {
                            (Some(sm), Some(em)) => {
                                let total = day_diff * 1440 + (em - sm);
                                if total > 0 {
                                    Some((total as u32).min(1440))
                                } else {
                                    None
                                }
                            }
                            _ => None,
                        };
                        (Some(end_hhmm.clone()), dur)
                    } else if let Some(dur) = finished
                        .duration
                        .as_deref()
                        .and_then(parse_ics_duration_minutes)
                    {
                        let end_hhmm = parse_hhmm_minutes(start_hhmm).map(|sm| {
                            let end_mod = (sm + dur as i64).rem_euclid(1440);
                            format!("{:02}:{:02}", end_mod / 60, end_mod % 60)
                        });
                        (end_hhmm, Some(dur.min(1440)))
                    } else {
                        (None, None)
                    }
                } else {
                    (None, None)
                };

                for (occ_idx, occ_date) in occurrence_dates.into_iter().enumerate() {
                    let uid = if occ_idx == 0 {
                        base_uid.clone()
                    } else {
                        format!("{}_{}", base_uid, occ_date.format("%Y%m%d"))
                    };
                    let end_date_key = span_days.and_then(|d| {
                        occ_date
                            .checked_add_signed(Duration::days(d))
                            .map(|ed| ed.format("%Y-%m-%d").to_string())
                    });

                    events.push(CalendarFeedEvent {
                        uid,
                        title: title.clone(),
                        date_key: occ_date.format("%Y-%m-%d").to_string(),
                        time: if all_day { None } else { start_time.clone() },
                        end_time: end_time.clone(),
                        duration_minutes,
                        end_date_key,
                        location: finished.location.clone(),
                        description: finished.description.clone(),
                        all_day,
                    });
                }
            }
            continue;
        }

        if nested_depth > 0 {
            continue;
        }

        if let Some((key_part, val_part)) = trimmed.split_once(':') {
            let key = key_part
                .split(';')
                .next()
                .unwrap_or(key_part)
                .trim()
                .to_uppercase();
            let val = val_part.trim();

            match key.as_str() {
                "UID" => current.uid = Some(val.to_string()),
                "SUMMARY" => current.summary = Some(unescape_ics_text(val)),
                "DESCRIPTION" => current.description = Some(unescape_ics_text(val)),
                "LOCATION" => current.location = Some(unescape_ics_text(val)),
                "DTSTART" => current.dtstart = parse_feed_datetime(key_part, val),
                "DTEND" => current.dtend = parse_feed_datetime(key_part, val),
                "DURATION" => current.duration = Some(val.to_string()),
                "RRULE" => current.rrule = Some(val.to_string()),
                "STATUS" => current.status = Some(val.to_uppercase()),
                _ => {}
            }
        }
    }

    Ok(CalendarFeedResult {
        calendar_name,
        events,
    })
}

/// Normalizes `webcal://` / `webcals://` to `https://` and validates `http://` or `https://` scheme.
pub fn normalize_ics_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("Calendar URL cannot be empty".to_string());
    }

    let lower = trimmed.to_ascii_lowercase();
    let normalized = if lower.starts_with("webcals://") {
        format!("https://{}", &trimmed["webcals://".len()..])
    } else if lower.starts_with("webcal://") {
        format!("https://{}", &trimmed["webcal://".len()..])
    } else {
        trimmed.to_string()
    };

    let norm_lower = normalized.to_ascii_lowercase();
    if !norm_lower.starts_with("http://") && !norm_lower.starts_with("https://") {
        return Err(
            "Invalid calendar URL scheme: expected http://, https://, webcal://, or webcals://"
                .to_string(),
        );
    }

    Ok(normalized)
}

#[tauri::command]
pub async fn calendar_fetch_ics_url(url: String) -> Result<CalendarFeedResult, String> {
    let normalized = normalize_ics_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("AuraMail/0.2")
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {}", e))?;

    let response = client
        .get(&normalized)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch ICS URL: {}", e))?;

    if !response.status().is_success() {
        return Err(format!(
            "ICS server returned HTTP status {}",
            response.status()
        ));
    }

    let body = response
        .text()
        .await
        .map_err(|e| format!("Failed to read ICS response body: {}", e))?;

    parse_ics_feed(&body)
}

#[tauri::command]
pub async fn calendar_parse_ics_feed(raw_ics: String) -> Result<CalendarFeedResult, String> {
    parse_ics_feed(&raw_ics)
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

    #[test]
    fn test_parse_ics_feed_multi_event_unfolding_and_cancelled() {
        let ics = "BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
X-WR-CALNAME:Équipe\\, AuraMail\r\n\
BEGIN:VEVENT\r\n\
UID:evt-1\r\n\
DTSTART:20261201T093000Z\r\n\
DTEND:20261201T103000Z\r\n\
SUMMARY:Point hebdo\\; Projet\r\n\
DESCRIPTION:Ordre du jour:\\n1. Backend\r\n\t2. Frontend\\\\UI\r\n\
LOCATION:Salle A\\, 2e étage\r\n\
STATUS:CONFIRMED\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:evt-cancelled\r\n\
DTSTART:20261202T110000Z\r\n\
SUMMARY:Annulé\r\n\
STATUS:CANCELLED\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:evt-2\r\n\
DTSTART:20261203T140000\r\n\
SUMMARY:Démo client\r\n\
END:VEVENT\r\n\
END:VCALENDAR";

        let res = parse_ics_feed(ics).expect("Should parse multi-event ICS");
        assert_eq!(res.calendar_name.as_deref(), Some("Équipe, AuraMail"));
        assert_eq!(res.events.len(), 2);

        let expected_local = Utc
            .with_ymd_and_hms(2026, 12, 1, 9, 30, 0)
            .single()
            .unwrap()
            .with_timezone(&Local);
        let expected_date = expected_local.format("%Y-%m-%d").to_string();
        let expected_time = expected_local.format("%H:%M").to_string();

        let e1 = &res.events[0];
        assert_eq!(e1.uid, "evt-1");
        assert_eq!(e1.title, "Point hebdo; Projet");
        assert_eq!(e1.date_key, expected_date);
        assert_eq!(e1.time.as_deref(), Some(expected_time.as_str()));
        assert_eq!(e1.duration_minutes, Some(60));
        assert!(e1.end_time.is_some());
        assert_eq!(e1.end_date_key, None);
        assert!(!e1.all_day);
        assert_eq!(e1.location.as_deref(), Some("Salle A, 2e étage"));
        assert_eq!(
            e1.description.as_deref(),
            Some("Ordre du jour:\n1. Backend2. Frontend\\UI")
        );

        let e2 = &res.events[1];
        assert_eq!(e2.uid, "evt-2");
        assert_eq!(e2.date_key, "2026-12-03");
        assert_eq!(e2.time.as_deref(), Some("14:00"));
    }

    #[test]
    fn test_parse_ics_feed_ignores_nested_valarm() {
        let ics = "\
BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:alarm-test-1
DTSTART:20261210T150000Z
SUMMARY:Vrai titre de l'événement
DESCRIPTION:Vraie description
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT15M
SUMMARY:Reminder: VALARM Summary Should Be Ignored
DESCRIPTION:VALARM Description Should Be Ignored
END:VALARM
LOCATION:Paris
END:VEVENT
END:VCALENDAR";

        let res = parse_ics_feed(ics).expect("Should parse ICS with VALARM");
        assert_eq!(res.events.len(), 1);
        let ev = &res.events[0];
        assert_eq!(ev.title, "Vrai titre de l'événement");
        assert_eq!(ev.description.as_deref(), Some("Vraie description"));
        assert_eq!(ev.location.as_deref(), Some("Paris"));
    }

    #[test]
    fn test_parse_ics_feed_all_day_and_tzid() {
        let ics = "\
BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:allday-1
DTSTART;VALUE=DATE:20261224
DTEND;VALUE=DATE:20261227
SUMMARY:Vacances d'hiver
END:VEVENT
BEGIN:VEVENT
UID:tzid-1
DTSTART;TZID=Europe/Paris:20261215T084500
DTEND;TZID=Europe/Paris:20261215T094500
SUMMARY:Café d'équipe
END:VEVENT
END:VCALENDAR";

        let res = parse_ics_feed(ics).expect("Should parse VALUE=DATE and TZID");
        assert_eq!(res.events.len(), 2);

        let allday = &res.events[0];
        assert!(allday.all_day);
        assert_eq!(allday.time, None);
        assert_eq!(allday.date_key, "2026-12-24");
        assert_eq!(allday.end_date_key.as_deref(), Some("2026-12-26"));

        let tzid = &res.events[1];
        assert!(!tzid.all_day);
        assert_eq!(tzid.date_key, "2026-12-15");
        assert_eq!(tzid.time.as_deref(), Some("08:45"));
    }

    #[test]
    fn test_parse_ics_feed_rrule_expansion() {
        let today = chrono::Utc::now().date_naive();
        let dtstart = today.format("%Y%m%d").to_string();
        let until = (today + Duration::days(20)).format("%Y%m%d").to_string();

        let ics = format!(
            "BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
BEGIN:VEVENT\r\n\
UID:weekly-1\r\n\
DTSTART:{}T100000Z\r\n\
SUMMARY:Standup\r\n\
RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=3\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:daily-until\r\n\
DTSTART;VALUE=DATE:{}\r\n\
SUMMARY:Sprint\r\n\
RRULE:FREQ=DAILY;INTERVAL=5;UNTIL={}\r\n\
END:VEVENT\r\n\
END:VCALENDAR",
            dtstart, dtstart, until
        );

        let res = parse_ics_feed(&ics).expect("Should expand RRULEs");
        let weekly: Vec<_> = res
            .events
            .iter()
            .filter(|e| e.title == "Standup")
            .collect();
        assert_eq!(weekly.len(), 3);
        assert_eq!(
            weekly[1].date_key,
            (today + Duration::weeks(1)).format("%Y-%m-%d").to_string()
        );
        assert_eq!(
            weekly[2].date_key,
            (today + Duration::weeks(2)).format("%Y-%m-%d").to_string()
        );

        let daily: Vec<_> = res
            .events
            .iter()
            .filter(|e| e.title == "Sprint")
            .collect();
        // days 0, 5, 10, 15, 20 => 5 occurrences
        assert_eq!(daily.len(), 5);
    }

    #[test]
    fn test_normalize_ics_url_and_invalid_ics() {
        assert_eq!(
            normalize_ics_url("  webcal://calendar.example.com/feed.ics  ").unwrap(),
            "https://calendar.example.com/feed.ics"
        );
        assert_eq!(
            normalize_ics_url("WEBCALS://example.com/a.ics").unwrap(),
            "https://example.com/a.ics"
        );
        assert_eq!(
            normalize_ics_url("http://localhost:8080/test.ics").unwrap(),
            "http://localhost:8080/test.ics"
        );
        assert!(normalize_ics_url("ftp://example.com/a.ics").is_err());
        assert!(normalize_ics_url("   ").is_err());

        let err = parse_ics_feed("NOT AN ICS FILE").unwrap_err();
        assert!(err.contains("BEGIN:VCALENDAR"));
    }

    #[test]
    fn test_parse_ics_feed_utc_conversion_and_midnight_rollover() {
        let ics = "\
BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:utc-late
DTSTART:20261201T233000Z
SUMMARY:Late UTC Event
END:VEVENT
END:VCALENDAR";

        let res = parse_ics_feed(ics).expect("Should parse UTC event");
        assert_eq!(res.events.len(), 1);
        let expected_local = Utc
            .with_ymd_and_hms(2026, 12, 1, 23, 30, 0)
            .single()
            .unwrap()
            .with_timezone(&Local);
        assert_eq!(res.events[0].date_key, expected_local.format("%Y-%m-%d").to_string());
        assert_eq!(
            res.events[0].time.as_deref(),
            Some(expected_local.format("%H:%M").to_string().as_str())
        );
    }

    #[test]
    fn test_parse_ics_feed_duration_property() {
        let ics = "\
BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:dur-1
DTSTART:20261205T140000
DURATION:PT1H30M
SUMMARY:Atelier UX
END:VEVENT
END:VCALENDAR";

        let res = parse_ics_feed(ics).expect("Should parse DURATION");
        assert_eq!(res.events.len(), 1);
        assert_eq!(res.events[0].time.as_deref(), Some("14:00"));
        assert_eq!(res.events[0].end_time.as_deref(), Some("15:30"));
        assert_eq!(res.events[0].duration_minutes, Some(90));
    }
}
