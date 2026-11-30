use std::cell::Cell;
use std::rc::Rc;

use gtk::prelude::*;
use tauri::{Emitter, WebviewWindow};

const URI_TARGET_NAMES: [&str; 3] = [
    "text/uri-list",
    "application/x-kde-urilist",
    "x-special/gnome-copied-files",
];

/// Finds the highest-priority URI drag target offered by the drag source.
fn find_uri_target(ctx: &gdk::DragContext) -> Option<gdk::Atom> {
    let targets = ctx.list_targets();
    for preferred in URI_TARGET_NAMES {
        if let Some(atom) = targets.iter().find(|atom| atom.name().as_str() == preferred) {
            return Some(atom.clone());
        }
    }
    None
}

/// Converts a raw `file://` URI or local path string into a local filesystem path.
fn parse_uri_to_path(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('\r');
    if trimmed.is_empty()
        || trimmed.starts_with('#')
        || trimmed == "copy"
        || trimmed == "cut"
    {
        return None;
    }

    if trimmed.starts_with("file://") {
        if let Ok(parsed) = url::Url::parse(trimmed) {
            if let Ok(path_buf) = parsed.to_file_path() {
                return path_buf.to_str().map(str::to_owned);
            }
        }
        let without_scheme = trimmed.trim_start_matches("file://");
        let path_part = without_scheme.strip_prefix("localhost").unwrap_or(without_scheme);
        return Some(percent_decode(path_part));
    }

    if trimmed.starts_with('/') {
        return Some(trimmed.to_owned());
    }

    None
}

/// Percent-decodes a UTF-8 URI path segment as a fallback when `Url::to_file_path` fails.
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Extracts local filesystem paths from GTK `SelectionData`, handling both
/// `text/uri-list` and `x-special/gnome-copied-files` / `application/x-kde-urilist`.
fn extract_paths_from_selection_data(data: &gtk::SelectionData) -> Vec<String> {
    let mut paths = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for uri in data.uris() {
        if let Some(path) = parse_uri_to_path(uri.as_str()) {
            if seen.insert(path.clone()) {
                paths.push(path);
            }
        }
    }

    if !paths.is_empty() {
        return paths;
    }

    let raw_text = data
        .text()
        .map(|s| s.to_string())
        .or_else(|| {
            let bytes = data.data();
            if bytes.is_empty() {
                None
            } else {
                Some(String::from_utf8_lossy(&bytes).into_owned())
            }
        });

    if let Some(text) = raw_text {
        for line in text.lines() {
            if let Some(path) = parse_uri_to_path(line) {
                if seen.insert(path.clone()) {
                    paths.push(path);
                }
            }
        }
    }

    paths
}

/// Installs a GTK3/Wayland-compatible file drag-and-drop handler on the WebView.
///
/// On KDE Plasma Wayland (Dolphin), `text/uri-list` / `application/x-kde-urilist`
/// payload data is only delivered after `widget.drag_get_data(...)` is called
/// inside `connect_drag_drop`, which `wry` does not do during `drag_drop`.
pub fn install_linux_drag_drop(window: &WebviewWindow) {
    let win_for_webview = window.clone();
    if let Err(err) = window.with_webview(move |platform_webview| {
        let webview = platform_webview.inner();

        webview.drag_dest_add_uri_targets();
        if let Some(target_list) = webview.drag_dest_get_target_list() {
            target_list.add(
                &gdk::Atom::intern("application/x-kde-urilist"),
                gtk::TargetFlags::OTHER_APP.bits(),
                0,
            );
            target_list.add(
                &gdk::Atom::intern("x-special/gnome-copied-files"),
                gtk::TargetFlags::OTHER_APP.bits(),
                0,
            );
        }

        let dragging = Rc::new(Cell::new(false));
        let dropping = Rc::new(Cell::new(false));

        {
            let dragging = Rc::clone(&dragging);
            let dropping = Rc::clone(&dropping);
            let win = win_for_webview.clone();
            webview.connect_drag_motion(move |_widget, ctx, _x, _y, time| {
                if find_uri_target(ctx).is_some() {
                    ctx.drag_status(gdk::DragAction::COPY, time);
                    if !dragging.get() {
                        dropping.set(false);
                        dragging.set(true);
                        let _ = win.emit("auramail://drag-enter", ());
                    }
                    true
                } else {
                    false
                }
            });
        }

        {
            let dropping = Rc::clone(&dropping);
            webview.connect_drag_drop(move |widget, ctx, _x, _y, time| {
                if let Some(atom) = find_uri_target(ctx) {
                    dropping.set(true);
                    widget.drag_get_data(ctx, &atom, time);
                    true
                } else {
                    false
                }
            });
        }

        {
            let dragging = Rc::clone(&dragging);
            let dropping = Rc::clone(&dropping);
            let win = win_for_webview.clone();
            webview.connect_drag_data_received(move |widget, ctx, _x, _y, data, _info, time| {
                if !dropping.get() {
                    return;
                }

                let paths = extract_paths_from_selection_data(data);
                dropping.set(false);
                dragging.set(false);

                let success = !paths.is_empty();
                let _ = win.emit(
                    "auramail://drag-drop",
                    serde_json::json!({ "paths": paths }),
                );
                ctx.drag_finish(success, false, time);
                widget.stop_signal_emission_by_name("drag-data-received");
            });
        }

        {
            let dragging = Rc::clone(&dragging);
            let dropping = Rc::clone(&dropping);
            let win = win_for_webview.clone();
            webview.connect_drag_leave(move |_widget, _ctx, _time| {
                let dragging = Rc::clone(&dragging);
                let dropping = Rc::clone(&dropping);
                let win = win.clone();
                gtk::glib::idle_add_local_once(move || {
                    if !dropping.get() && dragging.get() {
                        dragging.set(false);
                        let _ = win.emit("auramail://drag-leave", ());
                    }
                });
            });
        }
    }) {
        eprintln!("[AuraMail] Failed to install Linux GTK3 drag-drop handler: {err}");
    }
}
