use chrono::{Datelike, Days, Local, Months, NaiveDate, Weekday};
use regex::Regex;
use std::sync::OnceLock;

fn parse_email_reference_date(email_date: Option<&str>) -> NaiveDate {
    let fallback = Local::now().date_naive();
    let Some(raw) = email_date.map(str::trim).filter(|s| !s.is_empty()) else {
        return fallback;
    };

    if raw.len() >= 10 {
        if let Ok(d) = NaiveDate::parse_from_str(&raw[..10], "%Y-%m-%d") {
            return d;
        }
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(raw) {
        return dt.date_naive();
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc2822(raw) {
        return dt.date_naive();
    }
    fallback
}

fn map_weekday_name(word: &str) -> Option<Weekday> {
    match word.to_lowercase().as_str() {
        "lundi" | "monday" | "mon" => Some(Weekday::Mon),
        "mardi" | "tuesday" | "tue" | "tues" => Some(Weekday::Tue),
        "mercredi" | "wednesday" | "wed" => Some(Weekday::Wed),
        "jeudi" | "thursday" | "thu" | "thurs" => Some(Weekday::Thu),
        "vendredi" | "friday" | "fri" => Some(Weekday::Fri),
        "samedi" | "saturday" | "sat" => Some(Weekday::Sat),
        "dimanche" | "sunday" | "sun" => Some(Weekday::Sun),
        _ => None,
    }
}

fn map_month_name(word: &str) -> Option<u32> {
    match word.to_lowercase().as_str() {
        "janvier" | "janv" | "jan" | "january" => Some(1),
        "février" | "fevrier" | "févr" | "fevr" | "feb" | "february" => Some(2),
        "mars" | "mar" | "march" => Some(3),
        "avril" | "avr" | "apr" | "april" => Some(4),
        "mai" | "may" => Some(5),
        "juin" | "jun" | "june" => Some(6),
        "juillet" | "juil" | "jul" | "july" => Some(7),
        "août" | "aout" | "aug" | "august" => Some(8),
        "septembre" | "sept" | "sep" | "september" => Some(9),
        "octobre" | "oct" | "october" => Some(10),
        "novembre" | "nov" | "november" => Some(11),
        "décembre" | "decembre" | "déc" | "dec" | "december" => Some(12),
        _ => None,
    }
}

fn resolve_day_month_with_rollover(day: u32, month: u32, explicit_year: Option<i32>, ref_date: NaiveDate) -> Option<NaiveDate> {
    if let Some(year) = explicit_year {
        let normalized_year = if year < 100 { 2000 + year } else { year };
        return NaiveDate::from_ymd_opt(normalized_year, month, day);
    }
    let current_year = ref_date.year();
    let candidate = NaiveDate::from_ymd_opt(current_year, month, day)?;
    if candidate < ref_date {
        NaiveDate::from_ymd_opt(current_year + 1, month, day)
    } else {
        Some(candidate)
    }
}

fn next_weekday_from(ref_date: NaiveDate, target: Weekday, strictly_future: bool) -> Option<NaiveDate> {
    let delta = (target.num_days_from_monday() as i64
        - ref_date.weekday().num_days_from_monday() as i64)
        .rem_euclid(7);
    let offset = if delta == 0 && strictly_future { 7 } else { delta } as u64;
    ref_date.checked_add_days(Days::new(offset))
}

/// Extracts a deterministic FR/EN deadline (`YYYY-MM-DD`) from email subject and snippet.
/// Returns `None` when no unambiguous date expression is found.
pub fn extract_deadline(subject: &str, snippet: &str, email_date: Option<&str>) -> Option<String> {
    let combined = format!("{subject}\n{snippet}");
    let text = combined.trim();
    if text.is_empty() {
        return None;
    }

    let ref_date = parse_email_reference_date(email_date);

    static NUMERIC_REL_RE: OnceLock<Regex> = OnceLock::new();
    static AFTER_TOMORROW_RE: OnceLock<Regex> = OnceLock::new();
    static TOMORROW_RE: OnceLock<Regex> = OnceLock::new();
    static TODAY_RE: OnceLock<Regex> = OnceLock::new();
    static BY_WEEKDAY_RE: OnceLock<Regex> = OnceLock::new();
    static NEXT_WEEKDAY_RE: OnceLock<Regex> = OnceLock::new();
    static END_OF_WEEK_RE: OnceLock<Regex> = OnceLock::new();
    static NEXT_WEEK_RE: OnceLock<Regex> = OnceLock::new();
    static NEXT_MONTH_RE: OnceLock<Regex> = OnceLock::new();
    static SLASH_DATE_RE: OnceLock<Regex> = OnceLock::new();
    static FR_MONTH_DATE_RE: OnceLock<Regex> = OnceLock::new();
    static EN_MONTH_DATE_RE: OnceLock<Regex> = OnceLock::new();

    let numeric_rel_re = NUMERIC_REL_RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(?:dans|d['’]ici(?:\s+[àa])?|sous|in|within)\s+(?:(\d+)\s*|(un|une)\s+)(jours?|j|semaines?|mois|days?|weeks?|months?)\b",
        )
        .expect("valid numeric relative regex")
    });
    let after_tomorrow_re = AFTER_TOMORROW_RE.get_or_init(|| {
        Regex::new(r"(?i)\bapr[èe]s[\s-]+demain\b").expect("valid after-tomorrow regex")
    });
    let tomorrow_re = TOMORROW_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:demain|tomorrow)\b").expect("valid tomorrow regex")
    });
    let today_re = TODAY_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:aujourd['’]hui|today)\b").expect("valid today regex")
    });
    let next_weekday_re = NEXT_WEEKDAY_RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(?:(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+prochaine?|next\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b",
        )
        .expect("valid next weekday regex")
    });
    let by_weekday_re = BY_WEEKDAY_RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(?:(?:avant|d['’]ici(?:\s+[àa])?|pour|jusqu['’]?[àa])\s+(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|(?:by|before|until)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b",
        )
        .expect("valid by weekday regex")
    });
    let end_of_week_re = END_OF_WEEK_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:fin\s+de\s+(?:la\s+)?semaine|end\s+of\s+(?:the\s+)?week)\b")
            .expect("valid end of week regex")
    });
    let next_week_re = NEXT_WEEK_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:semaine\s+prochaine|next\s+week)\b").expect("valid next week regex")
    });
    let next_month_re = NEXT_MONTH_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:mois\s+prochain|next\s+month)\b").expect("valid next month regex")
    });
    let slash_date_re = SLASH_DATE_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:le\s+|on\s+|before\s+|avant\s+(?:le\s+)?)?(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?\b")
            .expect("valid slash date regex")
    });
    let fr_month_date_re = FR_MONTH_DATE_RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(\d{1,2})\s+(janvier|janv|f[ée]vrier|f[ée]vr|mars|avril|avr|mai|juin|juillet|juil|ao[ûu]t|septembre|sept|octobre|oct|novembre|nov|d[ée]cembre|d[ée]c|jan|feb|mar|apr|may|jun|jul|aug|sep|dec)(?:\s+(\d{4}))?\b",
        )
        .expect("valid FR month date regex")
    });
    let en_month_date_re = EN_MONTH_DATE_RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b",
        )
        .expect("valid EN month date regex")
    });

    let mut candidates: Vec<(usize, u8, NaiveDate)> = Vec::new();

    if let Some(cap) = numeric_rel_re.captures(text) {
        if let Some(whole) = cap.get(0) {
            let n = cap
                .get(1)
                .and_then(|m| m.as_str().parse::<u64>().ok())
                .or_else(|| cap.get(2).map(|_| 1))
                .filter(|&v| v > 0);
            if let (Some(n), Some(unit)) = (n, cap.get(3)) {
                let computed = match unit.as_str().to_lowercase().as_str() {
                    "j" | "jour" | "jours" | "day" | "days" if (1..=3650).contains(&n) => {
                        ref_date.checked_add_days(Days::new(n))
                    }
                    "semaine" | "semaines" | "week" | "weeks" if (1..=520).contains(&n) => n
                        .checked_mul(7)
                        .and_then(|d| ref_date.checked_add_days(Days::new(d))),
                    "mois" | "month" | "months" if (1..=120).contains(&n) => u32::try_from(n)
                        .ok()
                        .and_then(|m| ref_date.checked_add_months(Months::new(m))),
                    _ => None,
                };
                if let Some(date) = computed {
                    candidates.push((whole.start(), 0, date));
                }
            }
        }
    }

    for cap in fr_month_date_re.captures_iter(text) {
        if let (Some(whole), Some(d_m), Some(mon_m)) = (cap.get(0), cap.get(1), cap.get(2)) {
            if let (Ok(day), Some(month)) = (d_m.as_str().parse::<u32>(), map_month_name(mon_m.as_str())) {
                let year = cap.get(3).and_then(|y| y.as_str().parse::<i32>().ok());
                if let Some(date) = resolve_day_month_with_rollover(day, month, year, ref_date) {
                    candidates.push((whole.start(), 0, date));
                }
            }
        }
    }

    for cap in en_month_date_re.captures_iter(text) {
        if let (Some(whole), Some(mon_m), Some(d_m)) = (cap.get(0), cap.get(1), cap.get(2)) {
            if let (Some(month), Ok(day)) = (map_month_name(mon_m.as_str()), d_m.as_str().parse::<u32>()) {
                let year = cap.get(3).and_then(|y| y.as_str().parse::<i32>().ok());
                if let Some(date) = resolve_day_month_with_rollover(day, month, year, ref_date) {
                    candidates.push((whole.start(), 0, date));
                }
            }
        }
    }

    for cap in slash_date_re.captures_iter(text) {
        if let (Some(whole), Some(d_m), Some(m_m)) = (cap.get(0), cap.get(1), cap.get(2)) {
            if let (Ok(day), Ok(month)) = (d_m.as_str().parse::<u32>(), m_m.as_str().parse::<u32>()) {
                let year = cap.get(3).and_then(|y| y.as_str().parse::<i32>().ok());
                if let Some(date) = resolve_day_month_with_rollover(day, month, year, ref_date) {
                    candidates.push((whole.start(), 1, date));
                }
            }
        }
    }

    if let Some(m) = after_tomorrow_re.find(text) {
        if let Some(date) = ref_date.checked_add_days(Days::new(2)) {
            candidates.push((m.start(), 1, date));
        }
    }
    if let Some(m) = tomorrow_re.find(text) {
        if let Some(date) = ref_date.checked_add_days(Days::new(1)) {
            candidates.push((m.start(), 2, date));
        }
    }
    if let Some(m) = today_re.find(text) {
        candidates.push((m.start(), 2, ref_date));
    }

    if let Some(cap) = next_weekday_re.captures(text) {
        if let Some(whole) = cap.get(0) {
            let wd = cap.get(1).or_else(|| cap.get(2)).and_then(|m| map_weekday_name(m.as_str()));
            if let Some(target) = wd {
                if let Some(date) = next_weekday_from(ref_date, target, true) {
                    candidates.push((whole.start(), 2, date));
                }
            }
        }
    }

    if let Some(cap) = by_weekday_re.captures(text) {
        if let Some(whole) = cap.get(0) {
            let wd = cap.get(1).or_else(|| cap.get(2)).and_then(|m| map_weekday_name(m.as_str()));
            if let Some(target) = wd {
                if let Some(date) = next_weekday_from(ref_date, target, true) {
                    candidates.push((whole.start(), 2, date));
                }
            }
        }
    }

    if let Some(m) = end_of_week_re.find(text) {
        if let Some(date) = next_weekday_from(ref_date, Weekday::Fri, false) {
            candidates.push((m.start(), 3, date));
        }
    }
    if let Some(m) = next_week_re.find(text) {
        if let Some(date) = ref_date.checked_add_days(Days::new(7)) {
            candidates.push((m.start(), 4, date));
        }
    }
    if let Some(m) = next_month_re.find(text) {
        if let Some(date) = ref_date.checked_add_months(Months::new(1)) {
            candidates.push((m.start(), 4, date));
        }
    }

    candidates
        .into_iter()
        .min_by_key(|(start, prio, _)| (*start, *prio))
        .map(|(_, _, date)| date.format("%Y-%m-%d").to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_relative_fr_and_en_expressions() {
        assert_eq!(
            extract_deadline("Action requise", "Merci de répondre demain matin.", Some("2026-12-08T10:00:00Z")),
            Some("2026-12-09".to_string())
        );
        assert_eq!(
            extract_deadline("Urgent", "Please send the report due tomorrow.", Some("2026-12-08T10:00:00Z")),
            Some("2026-12-09".to_string())
        );
        assert_eq!(
            extract_deadline("Relance", "À rendre avant vendredi SVP.", Some("2026-12-08T10:00:00Z")),
            Some("2026-12-11".to_string())
        );
        assert_eq!(
            extract_deadline("Review", "Need this by Friday.", Some("2026-12-08T10:00:00Z")),
            Some("2026-12-11".to_string())
        );
        assert_eq!(
            extract_deadline("Point", "Pour fin de semaine.", Some("2026-12-08T10:00:00Z")),
            Some("2026-12-11".to_string())
        );
    }

    #[test]
    fn parses_absolute_dates_with_year_rollover() {
        assert_eq!(
            extract_deadline("Facture", "Paiement attendu le 15/12.", Some("2026-12-08T10:00:00Z")),
            Some("2026-12-15".to_string())
        );
        // Jan 10 relative to Dec 8, 2026 rolls over to 2027.
        assert_eq!(
            extract_deadline("Contrat", "Signature prévue le 10 janvier.", Some("2026-12-08T10:00:00Z")),
            Some("2027-01-10".to_string())
        );
        assert_eq!(
            extract_deadline("Meeting", "Confirmed for Dec 15.", Some("2026-12-08T10:00:00Z")),
            Some("2026-12-15".to_string())
        );
    }

    #[test]
    fn returns_none_on_ambiguous_or_missing_dates() {
        assert_eq!(
            extract_deadline("Bonjour", "Merci de regarder ce document dès que possible.", Some("2026-12-08T10:00:00Z")),
            None
        );
        assert_eq!(
            extract_deadline("Invalide", "Date impossible 31/02/2026.", Some("2026-12-08T10:00:00Z")),
            None
        );
    }
}
