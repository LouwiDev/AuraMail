use std::{fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-env-changed=AURAMAIL_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=AURAMAIL_GOOGLE_CLIENT_SECRET");
    println!("cargo:rerun-if-env-changed=AURAMAIL_GOOGLE_REDIRECT_HOST");
    println!("cargo:rerun-if-env-changed=AURAMAIL_MICROSOFT_CLIENT_ID");
    let project_root =
        PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("Cargo sets CARGO_MANIFEST_DIR"))
            .join("..");
    let env_id = std::env::var("AURAMAIL_GOOGLE_CLIENT_ID")
        .ok()
        .map(|s| s.trim().to_owned())
        .unwrap_or_default();
    let env_secret = std::env::var("AURAMAIL_GOOGLE_CLIENT_SECRET")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty() && !s.ends_with(".json") && !std::path::Path::new(s).exists());
    let (client_id, client_secret, redirect_host) = if let Some(secret) = env_secret {
        (env_id, secret, "127.0.0.1".to_owned())
    } else {
        let client_config = fs::read_dir(&project_root).ok().and_then(|entries| {
            entries.flatten().map(|entry| entry.path()).find(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .map(|name| {
                        name.starts_with("client_secret_")
                            && name.ends_with(".apps.googleusercontent.com.json")
                    })
                    .unwrap_or(false)
            })
        });
        client_config
            .and_then(|path| {
                println!("cargo:rerun-if-changed={}", path.display());
                let contents = fs::read_to_string(path).ok()?;
                let json = serde_json::from_str::<serde_json::Value>(&contents).ok()?;
                let installed = json.get("installed")?;
                let client_id = installed
                    .get("client_id")
                    .and_then(serde_json::Value::as_str)?
                    .to_owned();
                let client_secret = installed
                    .get("client_secret")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                let redirect_host = installed
                    .get("redirect_uris")
                    .and_then(serde_json::Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(serde_json::Value::as_str)
                    .find_map(|uri| {
                        let authority = uri.strip_prefix("http://")?.split('/').next()?;
                        let host = authority.split(':').next()?;
                        matches!(host, "localhost" | "127.0.0.1").then(|| host.to_owned())
                    })
                    .unwrap_or_else(|| "127.0.0.1".to_owned());
                Some((client_id, client_secret, redirect_host))
            })
            .unwrap_or_else(|| (String::new(), String::new(), "127.0.0.1".to_owned()))
    };
    println!("cargo:rustc-env=AURAMAIL_GOOGLE_CLIENT_ID={client_id}");
    println!("cargo:rustc-env=AURAMAIL_GOOGLE_CLIENT_SECRET={client_secret}");
    println!("cargo:rustc-env=AURAMAIL_GOOGLE_REDIRECT_HOST={redirect_host}");
    println!("cargo:rustc-env=AURAMAIL_EMBEDDED_GOOGLE_CLIENT_ID={client_id}");
    println!("cargo:rustc-env=AURAMAIL_EMBEDDED_GOOGLE_CLIENT_SECRET={client_secret}");
    tauri_build::build()
}
