use crate::ai_config::{
    download_file_with_progress, get_ai_settings_from_db, save_ai_settings_to_db, AiSettings,
};
use crate::db_core::{get_bin_dir, get_models_dir};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use sysinfo::System;
use tauri::Emitter;
use tokio::process::{Child, Command};
use tokio::sync::{watch, Mutex, Semaphore};

static ENGINE_INSTALL_CANCEL: AtomicBool = AtomicBool::new(false);
static GLOBAL_SUPERVISOR: OnceLock<Arc<AiEngineSupervisor>> = OnceLock::new();

pub fn global_supervisor() -> Arc<AiEngineSupervisor> {
    GLOBAL_SUPERVISOR
        .get_or_init(|| Arc::new(AiEngineSupervisor::new()))
        .clone()
}

pub fn shutdown_sync() {
    if let Some(sup) = GLOBAL_SUPERVISOR.get() {
        if let Ok(mut state) = sup.lifecycle.try_lock() {
            if let Some(mut child) = state.child.take() {
                let _ = child.start_kill();
            }
            state.status = "idle".to_string();
            state.port = None;
            state.api_key = None;
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HardwareProfile {
    Eco,
    Balanced,
    Performance,
}

impl HardwareProfile {
    pub fn as_str(&self) -> &'static str {
        match self {
            HardwareProfile::Eco => "eco",
            HardwareProfile::Balanced => "balanced",
            HardwareProfile::Performance => "performance",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedProfileConfig {
    pub profile_name: &'static str,
    pub num_ctx: u32,
    pub threads: usize,
    pub idle_ttl_secs: u64,
    pub gpu_layers: i32,
    pub flash_attn: bool,
    pub cache_type_k: Option<&'static str>,
    pub mlock: bool,
}

/// Resolves the conservative hardware profile from total/free RAM, physical core count, and OS.
pub fn resolve_hardware_profile(
    requested: &str,
    total_ram_mb: u64,
    free_ram_mb: u64,
    physical_cores: usize,
    os: &str,
) -> ResolvedProfileConfig {
    let cores = physical_cores.max(1);
    let req = requested.trim().to_lowercase();

    let mut chosen = match req.as_str() {
        "eco" => HardwareProfile::Eco,
        "balanced" => HardwareProfile::Balanced,
        "performance" => HardwareProfile::Performance,
        _ => {
            if total_ram_mb <= 8192 || free_ram_mb < 3072 {
                HardwareProfile::Eco
            } else if total_ram_mb < 24576 {
                HardwareProfile::Balanced
            } else {
                HardwareProfile::Performance
            }
        }
    };

    // Dynamic downgrade under active memory pressure.
    if (req.is_empty() || req == "auto" || req == "balanced") && free_ram_mb < 3072 {
        chosen = HardwareProfile::Eco;
    }

    match chosen {
        HardwareProfile::Eco => ResolvedProfileConfig {
            profile_name: "eco",
            num_ctx: 2048,
            threads: (cores / 2).clamp(1, 4),
            idle_ttl_secs: 120,
            gpu_layers: 0,
            flash_attn: false,
            cache_type_k: None,
            mlock: false,
        },
        HardwareProfile::Balanced => ResolvedProfileConfig {
            profile_name: "balanced",
            num_ctx: 4096,
            threads: cores.clamp(1, 6),
            idle_ttl_secs: 300,
            gpu_layers: if os == "macos" { 99 } else { 0 },
            flash_attn: os == "macos",
            cache_type_k: None,
            mlock: false,
        },
        HardwareProfile::Performance => ResolvedProfileConfig {
            profile_name: "performance",
            num_ctx: 8192,
            threads: cores.clamp(1, 8),
            idle_ttl_secs: 600,
            gpu_layers: 99,
            flash_attn: true,
            cache_type_k: Some("q8_0"),
            mlock: false,
        },
    }
}

pub fn verify_sha256_bytes(bytes: &[u8], expected_hex: &str) -> Result<(), String> {
    let expected = expected_hex.trim();
    if expected.is_empty() {
        return Ok(());
    }
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let actual = format!("{:x}", hasher.finalize());
    if !actual.eq_ignore_ascii_case(expected) {
        return Err(format!(
            "SHA-256 verification failed: expected {expected}, got {actual}"
        ));
    }
    Ok(())
}

struct PinnedBinaryRelease {
    url: &'static str,
    sha256: &'static str,
    archive_kind: &'static str,
    binary_name: &'static str,
}

fn pinned_llama_server_release() -> Result<PinnedBinaryRelease, String> {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        Ok(PinnedBinaryRelease {
            url: "https://huggingface.co/Owsil/auramail-runtime/resolve/main/llama-server-linux-x86_64.tar.gz",
            sha256: "9dfd06783e12d2d03db426fa77497f380acea847b8b3ce1c24b9d6b11b401e9b",
            archive_kind: "tar.gz",
            binary_name: "llama-server",
        })
    }
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        Ok(PinnedBinaryRelease {
            url: "https://huggingface.co/Owsil/auramail-runtime/resolve/main/llama-server-windows-x86_64.zip",
            sha256: "71436f810fce3195ce5f90603184cc14da31f5401c60d1624ef8c723ff74a0cd",
            archive_kind: "zip",
            binary_name: "llama-server.exe",
        })
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        Ok(PinnedBinaryRelease {
            url: "https://huggingface.co/Owsil/auramail-runtime/resolve/main/llama-server-macos-arm64.tar.gz",
            sha256: "2aabc6be47f7287c30c734c6af2118a765b8e1db17bde84af3a34c134561d84b",
            archive_kind: "tar.gz",
            binary_name: "llama-server",
        })
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        Ok(PinnedBinaryRelease {
            url: "https://huggingface.co/Owsil/auramail-runtime/resolve/main/llama-server-macos-x86_64.tar.gz",
            sha256: "bae9cd399cb4d676a85c736edbc7c0ef4e186a5be615efd0b8d17bdaaff04b86",
            archive_kind: "tar.gz",
            binary_name: "llama-server",
        })
    }
    #[cfg(not(any(
        all(target_os = "linux", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "x86_64"),
        all(target_os = "macos", target_arch = "aarch64"),
        all(target_os = "macos", target_arch = "x86_64")
    )))]
    {
        Err("Unsupported OS/architecture for embedded llama-server".to_string())
    }
}

pub fn sidecar_binary_path() -> PathBuf {
    let name = if cfg!(target_os = "windows") {
        "llama-server.exe"
    } else {
        "llama-server"
    };
    get_bin_dir().join(name)
}

fn model_gguf_path() -> PathBuf {
    get_models_dir().join("auramate-v1-Q4_K_M.gguf")
}

fn legacy_auradecision_path() -> PathBuf {
    get_models_dir().join("auradecision-v3-Q4_K_M.gguf")
}

fn find_available_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to allocate ephemeral localhost port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read ephemeral port: {e}"))?
        .port();
    Ok(port)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiEngineStatusDto {
    pub state: String,
    pub provider: String,
    pub active_profile: String,
    pub backend: String,
    pub rss_mb: u64,
    pub binary_installed: bool,
    pub model_installed: bool,
    pub legacy_auradecision_mb: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiEngineStatusEvent {
    state: String,
    backend: String,
    rss_mb: u64,
    message: Option<String>,
}

struct EngineProcessState {
    child: Option<Child>,
    port: Option<u16>,
    api_key: Option<String>,
    status: String,
    active_profile: String,
    backend: String,
    last_used: Instant,
    idle_ttl_secs: u64,
    last_error: Option<String>,
}

impl Default for EngineProcessState {
    fn default() -> Self {
        Self {
            child: None,
            port: None,
            api_key: None,
            status: "idle".to_string(),
            active_profile: "auto".to_string(),
            backend: "cpu".to_string(),
            last_used: Instant::now(),
            idle_ttl_secs: 120,
            last_error: None,
        }
    }
}

pub struct AiEngineSupervisor {
    lifecycle: Mutex<EngineProcessState>,
    inference_gate: Arc<Semaphore>,
    cancel_tx: watch::Sender<u64>,
    reaper_started: AtomicBool,
}

impl AiEngineSupervisor {
    pub fn new() -> Self {
        let (cancel_tx, _) = watch::channel(0u64);
        Self {
            lifecycle: Mutex::new(EngineProcessState::default()),
            inference_gate: Arc::new(Semaphore::new(1)),
            cancel_tx,
            reaper_started: AtomicBool::new(false),
        }
    }

    fn emit_status(&self, app: Option<&tauri::AppHandle>, state: &str, backend: &str, rss_mb: u64, message: Option<String>) {
        if let Some(handle) = app {
            let _ = handle.emit(
                "ai-engine-status",
                AiEngineStatusEvent {
                    state: state.to_string(),
                    backend: backend.to_string(),
                    rss_mb,
                    message,
                },
            );
        }
    }

    fn ensure_reaper_started(self: &Arc<Self>, app: Option<tauri::AppHandle>) {
        if self.reaper_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let sup = Arc::clone(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(15)).await;
                let mut should_emit_idle = false;
                let mut backend_str = String::new();
                {
                    let mut st = sup.lifecycle.lock().await;
                    if let Some(child) = st.child.as_mut() {
                        if let Ok(Some(exit)) = child.try_wait() {
                            st.child = None;
                            st.port = None;
                            st.api_key = None;
                            if !exit.success() {
                                st.status = "error".to_string();
                                st.last_error = Some(format!("llama-server exited unexpectedly ({exit})"));
                                if let Some(ref handle) = app {
                                    let _ = handle.emit(
                                        "ai-engine-status",
                                        AiEngineStatusEvent {
                                            state: "error".to_string(),
                                            backend: st.backend.clone(),
                                            rss_mb: 0,
                                            message: st.last_error.clone(),
                                        },
                                    );
                                }
                            } else {
                                st.status = "idle".to_string();
                                should_emit_idle = true;
                                backend_str = st.backend.clone();
                            }
                        } else if st.last_used.elapsed() >= Duration::from_secs(st.idle_ttl_secs) {
                            if let Some(mut c) = st.child.take() {
                                let _ = c.start_kill();
                            }
                            st.port = None;
                            st.api_key = None;
                            st.status = "idle".to_string();
                            should_emit_idle = true;
                            backend_str = st.backend.clone();
                        }
                    }
                }
                if should_emit_idle {
                    sup.emit_status(app.as_ref(), "idle", &backend_str, 0, None);
                }
            }
        });
    }

    pub async fn stop_engine(&self, app: Option<&tauri::AppHandle>) -> Result<(), String> {
        let next_gen = self.cancel_tx.borrow().wrapping_add(1);
        let _ = self.cancel_tx.send(next_gen);

        let backend;
        {
            let mut st = self.lifecycle.lock().await;
            if let Some(mut child) = st.child.take() {
                let _ = child.start_kill();
                let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
            }
            st.port = None;
            st.api_key = None;
            st.status = "idle".to_string();
            st.last_error = None;
            backend = st.backend.clone();
        }
        self.emit_status(app, "idle", &backend, 0, None);
        Ok(())
    }

    fn current_hardware_config(requested_profile: &str) -> ResolvedProfileConfig {
        let mut sys = System::new_all();
        sys.refresh_memory();
        let total_ram_mb = sys.total_memory() / (1024 * 1024);
        let free_ram_mb = sys.available_memory() / (1024 * 1024);
        let physical_cores = sys.physical_core_count().unwrap_or(2);
        resolve_hardware_profile(
            requested_profile,
            total_ram_mb,
            free_ram_mb,
            physical_cores,
            std::env::consts::OS,
        )
    }

    async fn spawn_and_wait_health(
        bin_path: &Path,
        model_path: &Path,
        port: u16,
        api_key: &str,
        cfg: &ResolvedProfileConfig,
        gpu_layers_override: Option<i32>,
    ) -> Result<Child, String> {
        let ngl = gpu_layers_override.unwrap_or(cfg.gpu_layers);
        let mut cmd = Command::new(bin_path);
        cmd.arg("--host")
            .arg("127.0.0.1")
            .arg("--port")
            .arg(port.to_string())
            .arg("--api-key")
            .arg(api_key)
            .arg("--model")
            .arg(model_path)
            .arg("-c")
            .arg(cfg.num_ctx.to_string())
            .arg("-t")
            .arg(cfg.threads.to_string())
            .arg("-ngl")
            .arg(ngl.to_string())
            .arg("-fa")
            .arg(if cfg.flash_attn && ngl > 0 { "1" } else { "0" })
            .kill_on_drop(true)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());

        if let Some(cache_k) = cfg.cache_type_k {
            if ngl > 0 {
                cmd.arg("--cache-type-k").arg(cache_k);
            }
        }

        #[cfg(target_os = "linux")]
        unsafe {
            cmd.pre_exec(|| {
                // Ensure llama-server exits if the AuraMail parent process dies unexpectedly.
                extern "C" {
                    fn prctl(
                        option: std::os::raw::c_int,
                        arg2: std::os::raw::c_ulong,
                        ...
                    ) -> std::os::raw::c_int;
                }
                const PR_SET_PDEATHSIG: std::os::raw::c_int = 1;
                const SIGKILL: std::os::raw::c_ulong = 9;
                let _ = prctl(PR_SET_PDEATHSIG, SIGKILL);
                Ok(())
            });
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn llama-server: {e}"))?;

        let health_url = format!("http://127.0.0.1:{port}/health");
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(2))
            .build()
            .map_err(|e| e.to_string())?;

        for _ in 0..30 {
            if let Ok(Some(status)) = child.try_wait() {
                return Err(format!("llama-server exited during startup ({status})"));
            }
            if let Ok(resp) = client.get(&health_url).send().await {
                if resp.status().is_success() {
                    return Ok(child);
                }
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }

        let _ = child.start_kill();
        Err("llama-server health check timed out after 15s".to_string())
    }

    pub async fn ensure_running(
        self: &Arc<Self>,
        settings: &AiSettings,
        app: Option<&tauri::AppHandle>,
    ) -> Result<(u16, String), String> {
        self.ensure_reaper_started(app.cloned());

        let mut st = self.lifecycle.lock().await;
        if let Some(child) = st.child.as_mut() {
            if let Ok(None) = child.try_wait() {
                if let (Some(port), Some(key)) = (st.port, st.api_key.clone()) {
                    st.last_used = Instant::now();
                    return Ok((port, key));
                }
            } else {
                st.child = None;
                st.port = None;
                st.api_key = None;
            }
        }

        let bin_path = sidecar_binary_path();
        if !bin_path.exists() {
            let msg = "Le moteur IA local (llama-server) n'est pas installé.".to_string();
            st.status = "error".to_string();
            st.last_error = Some(msg.clone());
            self.emit_status(app, "error", &st.backend, 0, Some(msg.clone()));
            return Err(msg);
        }

        let model_path = model_gguf_path();
        if !model_path.exists() {
            let msg = "Le modèle local auramate-v1 n'est pas installé.".to_string();
            st.status = "error".to_string();
            st.last_error = Some(msg.clone());
            self.emit_status(app, "error", &st.backend, 0, Some(msg.clone()));
            return Err(msg);
        }

        let cfg = Self::current_hardware_config(&settings.hardware_profile);
        let port = find_available_port()?;
        let api_key = uuid::Uuid::new_v4().to_string();
        let mut backend = if cfg.gpu_layers > 0 {
            if cfg!(target_os = "macos") {
                "metal".to_string()
            } else {
                "gpu".to_string()
            }
        } else {
            "cpu".to_string()
        };

        st.status = "starting".to_string();
        st.active_profile = cfg.profile_name.to_string();
        st.idle_ttl_secs = cfg.idle_ttl_secs;
        self.emit_status(app, "starting", &backend, 0, None);

        let child = match Self::spawn_and_wait_health(&bin_path, &model_path, port, &api_key, &cfg, None).await {
            Ok(c) => c,
            Err(gpu_err) if cfg.gpu_layers > 0 => {
                // Automatic CPU fallback when GPU acceleration fails.
                backend = "cpu".to_string();
                Self::spawn_and_wait_health(&bin_path, &model_path, port, &api_key, &cfg, Some(0))
                    .await
                    .map_err(|cpu_err| format!("GPU launch failed ({gpu_err}); CPU fallback failed ({cpu_err})"))?
            }
            Err(err) => {
                st.status = "error".to_string();
                st.last_error = Some(err.clone());
                self.emit_status(app, "error", &backend, 0, Some(err.clone()));
                return Err(err);
            }
        };

        st.child = Some(child);
        st.port = Some(port);
        st.api_key = Some(api_key.clone());
        st.backend = backend.clone();
        st.status = "running".to_string();
        st.last_used = Instant::now();
        st.last_error = None;
        self.emit_status(app, "running", &backend, 0, None);

        Ok((port, api_key))
    }

    pub async fn status_dto(&self) -> AiEngineStatusDto {
        let settings = get_ai_settings_from_db().unwrap_or_default();
        let bin_exists = sidecar_binary_path().exists();
        let model_exists = model_gguf_path().exists();
        let legacy_mb = std::fs::metadata(legacy_auradecision_path())
            .ok()
            .map(|m| m.len() / (1024 * 1024))
            .unwrap_or(0);

        let mut st = self.lifecycle.lock().await;
        let mut rss_mb = 0u64;
        if let Some(child) = st.child.as_mut() {
            if let Ok(None) = child.try_wait() {
                if let Some(pid) = child.id() {
                    let mut sys = System::new();
                    let sys_pid = sysinfo::Pid::from_u32(pid);
                    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[sys_pid]), true);
                    if let Some(proc_info) = sys.process(sys_pid) {
                        rss_mb = proc_info.memory() / (1024 * 1024);
                    }
                }
            } else {
                st.child = None;
                st.port = None;
                st.api_key = None;
                st.status = "idle".to_string();
            }
        }

        let resolved = Self::current_hardware_config(&settings.hardware_profile);
        let msg = st.last_error.clone().unwrap_or_else(|| {
            if !bin_exists || !model_exists {
                "Moteur embarqué prêt à être installé à la demande.".to_string()
            } else if st.status == "running" {
                format!("Actif ({} · {} · {} Mo)", resolved.profile_name, st.backend, rss_mb)
            } else {
                format!("Veille · 0 Mo (profil {})", resolved.profile_name)
            }
        });

        AiEngineStatusDto {
            state: st.status.clone(),
            provider: settings.provider,
            active_profile: resolved.profile_name.to_string(),
            backend: st.backend.clone(),
            rss_mb,
            binary_installed: bin_exists,
            model_installed: model_exists,
            legacy_auradecision_mb: legacy_mb,
            message: msg,
        }
    }
}

pub async fn call_embedded_llm(
    settings: &AiSettings,
    system_prompt: &str,
    user_prompt: &str,
    temperature: Option<f32>,
) -> Result<String, String> {
    let sup = global_supervisor();
    let mut cancel_rx = sup.cancel_tx.subscribe();
    let start_gen = *cancel_rx.borrow();

    let _permit = tokio::select! {
        res = sup.inference_gate.clone().acquire_owned() => res.map_err(|_| "Inference gate closed".to_string())?,
        _ = cancel_rx.changed() => return Err("AI request cancelled due to engine restart/stop".to_string()),
    };

    if *cancel_rx.borrow() != start_gen {
        return Err("AI request cancelled".to_string());
    }

    let (port, api_key) = sup.ensure_running(settings, None).await?;
    let url = format!("http://127.0.0.1:{port}/v1/chat/completions");

    let bounded_system: String = system_prompt.chars().take(2000).collect();
    let bounded_user: String = user_prompt.chars().take(4000).collect();
    let payload = serde_json::json!({
        "model": "auramate-v1",
        "messages": [
            { "role": "system", "content": bounded_system },
            { "role": "user", "content": bounded_user }
        ],
        "temperature": temperature.unwrap_or(0.2),
        "max_tokens": 384,
        "stream": false
    });

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = tokio::select! {
        r = client.post(&url).bearer_auth(&api_key).json(&payload).send() => r.map_err(|e| format!("Embedded llama-server request failed: {e}"))?,
        _ = cancel_rx.changed() => return Err("AI request cancelled by engine restart".to_string()),
    };

    if !resp.status().is_success() {
        return Err(format!("Embedded llama-server HTTP {}", resp.status()));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid llama-server JSON response: {e}"))?;

    let content = json["choices"][0]["message"]["content"]
        .as_str()
        .ok_or_else(|| "Missing choices[0].message.content in llama-server response".to_string())?;

    {
        let mut st = sup.lifecycle.lock().await;
        st.last_used = Instant::now();
    }

    Ok(content.trim().to_string())
}

fn extract_sidecar_archive(archive_path: &Path, archive_kind: &str, dest_bin: &Path, binary_name: &str) -> Result<(), String> {
    let bytes = std::fs::read(archive_path)
        .map_err(|e| format!("Failed to read downloaded archive: {e}"))?;

    if archive_kind == "tar.gz" {
        let gz = flate2::read::GzDecoder::new(std::io::Cursor::new(bytes));
        let mut archive = tar::Archive::new(gz);
        for entry in archive.entries().map_err(|e| format!("Invalid tar.gz: {e}"))? {
            let mut entry = entry.map_err(|e| format!("Invalid tar entry: {e}"))?;
            let path = entry.path().map_err(|e| e.to_string())?;
            if path.file_name().and_then(|n| n.to_str()) == Some(binary_name) {
                if let Some(parent) = dest_bin.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                entry.unpack(dest_bin).map_err(|e| format!("Failed to unpack {binary_name}: {e}"))?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let mut perms = std::fs::metadata(dest_bin).map_err(|e| e.to_string())?.permissions();
                    perms.set_mode(0o755);
                    std::fs::set_permissions(dest_bin, perms).map_err(|e| e.to_string())?;
                }
                return Ok(());
            }
        }
        Err(format!("Binary {binary_name} not found in archive"))
    } else if archive_kind == "zip" {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes))
            .map_err(|e| format!("Invalid zip archive: {e}"))?;
        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
            let name = file.name().to_string();
            if Path::new(&name).file_name().and_then(|n| n.to_str()) == Some(binary_name) {
                if let Some(parent) = dest_bin.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut out = std::fs::File::create(dest_bin).map_err(|e| e.to_string())?;
                std::io::copy(&mut file, &mut out).map_err(|e| e.to_string())?;
                return Ok(());
            }
        }
        Err(format!("Binary {binary_name} not found in zip archive"))
    } else {
        Err(format!("Unsupported archive format: {archive_kind}"))
    }
}

#[tauri::command]
pub async fn get_ai_engine_status() -> Result<AiEngineStatusDto, String> {
    Ok(global_supervisor().status_dto().await)
}

#[tauri::command]
pub async fn install_ai_engine(app: tauri::AppHandle) -> Result<AiEngineStatusDto, String> {
    ENGINE_INSTALL_CANCEL.store(false, Ordering::SeqCst);
    let release = pinned_llama_server_release()?;
    let bin_dir = get_bin_dir();
    std::fs::create_dir_all(&bin_dir).map_err(|e| format!("Failed to create bin directory: {e}"))?;

    let dest_bin = sidecar_binary_path();
    if !dest_bin.exists() {
        let archive_path = bin_dir.join(format!("llama-server.{}", release.archive_kind));
        let tmp_path = bin_dir.join(format!("llama-server.{}.part", release.archive_kind));
        let expected_sha = if release.sha256.is_empty() {
            None
        } else {
            Some(release.sha256)
        };
        download_file_with_progress(
            &app,
            "ai-engine-install-progress",
            &ENGINE_INSTALL_CANCEL,
            release.url,
            &archive_path,
            &tmp_path,
            "llama-server",
            expected_sha,
        )
        .await?;

        extract_sidecar_archive(&archive_path, release.archive_kind, &dest_bin, release.binary_name)?;
        let _ = std::fs::remove_file(&archive_path);
    }

    Ok(global_supervisor().status_dto().await)
}

#[tauri::command]
pub async fn restart_ai_engine(app: tauri::AppHandle) -> Result<AiEngineStatusDto, String> {
    let sup = global_supervisor();
    sup.stop_engine(Some(&app)).await?;
    let settings = get_ai_settings_from_db().unwrap_or_default();
    let _ = sup.ensure_running(&settings, Some(&app)).await?;
    Ok(sup.status_dto().await)
}

#[tauri::command]
pub async fn stop_ai_engine(app: tauri::AppHandle) -> Result<(), String> {
    global_supervisor().stop_engine(Some(&app)).await
}

#[tauri::command]
pub async fn set_hardware_profile(
    app: tauri::AppHandle,
    profile: String,
) -> Result<AiEngineStatusDto, String> {
    let normalized = match profile.trim().to_lowercase().as_str() {
        "eco" => "eco",
        "balanced" => "balanced",
        "performance" => "performance",
        _ => "auto",
    };
    let mut settings = get_ai_settings_from_db().unwrap_or_default();
    settings.hardware_profile = normalized.to_string();
    save_ai_settings_to_db(&settings)?;
    let sup = global_supervisor();
    let _ = sup.stop_engine(Some(&app)).await;
    Ok(sup.status_dto().await)
}

#[tauri::command]
pub async fn cleanup_legacy_auradecision() -> Result<u64, String> {
    let path = legacy_auradecision_path();
    if !path.exists() {
        return Ok(0);
    }
    let mb = std::fs::metadata(&path)
        .map(|m| m.len() / (1024 * 1024))
        .unwrap_or(0);
    std::fs::remove_file(&path)
        .map_err(|e| format!("Failed to remove legacy auradecision-v3 file: {e}"))?;
    Ok(mb)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hardware_profile_resolves_eco_balanced_and_performance() {
        let eco = resolve_hardware_profile("auto", 8192, 5000, 8, "linux");
        assert_eq!(eco.profile_name, "eco");
        assert_eq!(eco.num_ctx, 2048);
        assert!(!eco.flash_attn);
        assert_eq!(eco.threads, 4);

        // 18 GB RAM machine must resolve to balanced (no 16-24 GB gap).
        let balanced = resolve_hardware_profile("auto", 18432, 10000, 8, "macos");
        assert_eq!(balanced.profile_name, "balanced");
        assert_eq!(balanced.num_ctx, 4096);
        assert_eq!(balanced.gpu_layers, 99);

        let perf = resolve_hardware_profile("auto", 32768, 20000, 12, "linux");
        assert_eq!(perf.profile_name, "performance");
        assert_eq!(perf.num_ctx, 8192);
        assert!(perf.flash_attn);
        assert_eq!(perf.cache_type_k, Some("q8_0"));
    }

    #[test]
    fn hardware_profile_downgrades_when_free_ram_low() {
        let downgraded = resolve_hardware_profile("balanced", 16384, 2048, 8, "linux");
        assert_eq!(downgraded.profile_name, "eco");
        assert_eq!(downgraded.num_ctx, 2048);
    }

    #[test]
    fn sha256_verification_accepts_valid_and_rejects_tampered() {
        let payload = b"auramail-test-binary";
        let mut hasher = Sha256::new();
        hasher.update(payload);
        let hex = format!("{:x}", hasher.finalize());

        assert!(verify_sha256_bytes(payload, &hex).is_ok());
        assert!(verify_sha256_bytes(b"tampered-binary", &hex).is_err());
    }
}
