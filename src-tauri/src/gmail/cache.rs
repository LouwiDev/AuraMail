#![allow(dead_code, unused_imports, unused_variables)]
use super::types::{GmailLabel, GmailThread};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;

#[derive(Clone)]
struct LabelCacheEntry {
    labels: Vec<GmailLabel>,
    fetched_at: Instant,
}

#[derive(Clone)]
struct ThreadCacheEntry {
    thread: GmailThread,
    fetched_at: Instant,
}

static LABEL_CACHE: Mutex<Option<HashMap<String, LabelCacheEntry>>> = Mutex::new(None);
static THREAD_CACHE: Mutex<Option<HashMap<(String, String), ThreadCacheEntry>>> = Mutex::new(None);

pub fn get_cached_labels(account_id: &str) -> Option<Vec<GmailLabel>> {
    let guard = LABEL_CACHE.lock().ok()?;
    let map = guard.as_ref()?;
    let entry = map.get(account_id)?;
    if entry.fetched_at.elapsed().as_secs() < 300 {
        Some(entry.labels.clone())
    } else {
        None
    }
}

pub fn set_cached_labels(account_id: &str, labels: Vec<GmailLabel>) {
    if let Ok(mut guard) = LABEL_CACHE.lock() {
        let map = guard.get_or_insert_with(HashMap::new);
        map.insert(
            account_id.to_owned(),
            LabelCacheEntry {
                labels,
                fetched_at: Instant::now(),
            },
        );
    }
}

pub fn invalidate_labels_cache(account_id: &str) {
    if let Ok(mut guard) = LABEL_CACHE.lock() {
        if let Some(map) = guard.as_mut() {
            map.remove(account_id);
        }
    }
}

pub fn get_cached_thread(account_id: &str, thread_id: &str) -> Option<GmailThread> {
    let guard = THREAD_CACHE.lock().ok()?;
    let map = guard.as_ref()?;
    let entry = map.get(&(account_id.to_owned(), thread_id.to_owned()))?;
    if entry.fetched_at.elapsed().as_secs() < 60 {
        Some(entry.thread.clone())
    } else {
        None
    }
}

pub fn set_cached_thread(account_id: &str, thread_id: &str, thread: GmailThread) {
    if let Ok(mut guard) = THREAD_CACHE.lock() {
        let map = guard.get_or_insert_with(HashMap::new);
        map.insert(
            (account_id.to_owned(), thread_id.to_owned()),
            ThreadCacheEntry {
                thread,
                fetched_at: Instant::now(),
            },
        );
    }
}

pub fn invalidate_thread_cache(account_id: &str, thread_id: &str) {
    if let Ok(mut guard) = THREAD_CACHE.lock() {
        if let Some(map) = guard.as_mut() {
            map.remove(&(account_id.to_owned(), thread_id.to_owned()));
        }
    }
}
