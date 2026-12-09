#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use tauri::{Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};

struct BackendState {
    base_url: Mutex<String>,
    child: Mutex<Option<Child>>,
}

struct RuntimePathsState {
    data_dir: PathBuf,
    config_dir: PathBuf,
    logs_dir: PathBuf,
    results_dir: PathBuf,
    runtime_dir: PathBuf,
    process_dir: PathBuf,
    resource_dir: PathBuf,
    probe_json: Mutex<String>,
}

fn io_error(message: impl Into<String>) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::Other, message.into())
}

fn json_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 8);
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out
}

fn ensure_private_directory(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    fs::create_dir_all(path)?;
    let metadata = fs::symlink_metadata(path)?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(io_error("application data path must be a real directory").into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn choose_loopback_port() -> Result<u16, Box<dyn std::error::Error>> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    Ok(listener.local_addr()?.port())
}

fn backend_executable(resource_dir: &Path) -> PathBuf {
    resource_dir.join("backend").join("netregress-backend")
}

fn detect_install_command() -> &'static str {
    if let Ok(os_release) = fs::read_to_string("/etc/os-release") {
        let lower = os_release.to_lowercase();
        if lower.contains("fedora") || lower.contains("rhel") || lower.contains("centos") || lower.contains("rocky") {
            return "sudo dnf install -y webkit2gtk4.1 gtk3 libappindicator-gtk3 fuse-libs librsvg2 openssh-clients ca-certificates openssl";
        }
        if lower.contains("arch") || lower.contains("manjaro") {
            return "sudo pacman -Sy --needed webkit2gtk-4.1 gtk3 libappindicator-gtk3 fuse2 librsvg openssh ca-certificates openssl";
        }
    }
    "sudo apt-get update && sudo apt-get install -y libwebkit2gtk-4.1-0 libgtk-3-0 libayatana-appindicator3-1 libfuse2 librsvg2-2 openssh-client ca-certificates openssl"
}

fn collect_runtime_probe(paths: &RuntimePathsState) -> (bool, String) {
    let mut ready = true;
    let mut check_entries: Vec<String> = Vec::new();
    let executable = backend_executable(&paths.resource_dir);

    if executable.is_file() {
        check_entries.push(format!(
            r#"{{"check_id":"backend_binary","status":"PASS","detail":"Found {}"}}"#,
            json_escape(&executable.display().to_string())
        ));
    } else {
        ready = false;
        check_entries.push(format!(
            r#"{{"check_id":"backend_binary","status":"FAIL","detail":"Packaged backend missing at {}"}}"#,
            json_escape(&executable.display().to_string())
        ));
    }

    if executable.is_file() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = fs::metadata(&executable) {
                let mut perms = meta.permissions();
                if perms.mode() & 0o111 == 0 {
                    perms.set_mode(0o700);
                    let _ = fs::set_permissions(&executable, perms);
                }
            }
        }
        let probe = Command::new(&executable)
            .arg("--healthcheck")
            .current_dir(&paths.data_dir)
            .env("NETREGRESS_PACKAGED", "1")
            .env("NETREGRESS_USER_DATA_DIR", &paths.data_dir)
            .env("NETREGRESS_CONFIG_DIR", &paths.config_dir)
            .env("NETREGRESS_LOG_DIR", &paths.logs_dir)
            .env("NETREGRESS_RUNTIME_DIR", &paths.runtime_dir)
            .env("NETREGRESS_RESULTS_DIR", &paths.results_dir)
            .env("NETREGRESS_PROCESS_DIR", &paths.process_dir)
            .env("PYTHONNOUSERSITE", "1")
            .output();
        match probe {
            Ok(out) if out.status.success() => {
                check_entries.push(
                    r#"{"check_id":"sidecar_healthcheck","status":"PASS","detail":"Backend Python runtime and migration modules verified"}"#.to_string(),
                );
            }
            Ok(out) => {
                ready = false;
                let msg = format!(
                    "Sidecar --healthcheck exited {}: {}{}",
                    out.status,
                    String::from_utf8_lossy(&out.stdout),
                    String::from_utf8_lossy(&out.stderr)
                );
                check_entries.push(format!(
                    r#"{{"check_id":"sidecar_healthcheck","status":"FAIL","detail":"{}"}}"#,
                    json_escape(msg.trim())
                ));
            }
            Err(err) => {
                ready = false;
                check_entries.push(format!(
                    r#"{{"check_id":"sidecar_healthcheck","status":"FAIL","detail":"Failed to execute sidecar healthcheck: {}"}}"#,
                    json_escape(&err.to_string())
                ));
            }
        }
    }

    #[cfg(unix)]
    if executable.is_file() {
        if let Ok(ldd_out) = Command::new("ldd").arg(&executable).output() {
            let stdout = String::from_utf8_lossy(&ldd_out.stdout);
            let missing: Vec<&str> = stdout
                .lines()
                .filter(|line| line.contains("not found"))
                .collect();
            if missing.is_empty() {
                check_entries.push(
                    r#"{"check_id":"shared_libraries","status":"PASS","detail":"No missing shared libraries detected via ldd"}"#.to_string(),
                );
            } else {
                ready = false;
                check_entries.push(format!(
                    r#"{{"check_id":"shared_libraries","status":"FAIL","detail":"Missing libraries: {}"}}"#,
                    json_escape(&missing.join("; "))
                ));
            }
        }
    }

    for bin_name in ["ssh", "openssl"] {
        let bin_check = Command::new(bin_name).arg("-V").output();
        let alt_check = if bin_name == "openssl" {
            Command::new(bin_name).arg("version").output()
        } else {
            bin_check
        };
        match alt_check {
            Ok(_) => check_entries.push(format!(
                r#"{{"check_id":"binary_{}","status":"PASS","detail":"System binary {} available"}}"#,
                bin_name, bin_name
            )),
            Err(err) => check_entries.push(format!(
                r#"{{"check_id":"binary_{}","status":"FAIL","detail":"Optional lab tool {} missing: {}"}}"#,
                bin_name,
                bin_name,
                json_escape(&err.to_string())
            )),
        }
    }

    let install_script = paths.resource_dir.join("setup").join("install-deps.sh");
    let report_json = format!(
        r#"{{"ready":{},"install_command":"{}","install_script":"{}","checks":[{}]}}"#,
        if ready { "true" } else { "false" },
        json_escape(detect_install_command()),
        json_escape(&install_script.display().to_string()),
        check_entries.join(",")
    );
    let _ = fs::write(paths.logs_dir.join("runtime-probe.json"), &report_json);
    (ready, report_json)
}

fn wait_for_backend(child: &mut Child, port: u16) -> Result<(), Box<dyn std::error::Error>> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let started = Instant::now();
    let timeout = Duration::from_secs(35);
    while started.elapsed() < timeout {
        if let Some(status) = child.try_wait()? {
            return Err(io_error(format!(
                "NetRegress backend exited during startup with status {status}; inspect the backend log under the application data directory"
            )).into());
        }
        if let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(300)) {
            stream.set_read_timeout(Some(Duration::from_secs(2)))?;
            stream.write_all(
                b"GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
            )?;
            let mut reader = BufReader::new(stream);
            let mut status_line = String::new();
            if reader.read_line(&mut status_line).is_ok()
                && (status_line.starts_with("HTTP/1.1 200")
                    || status_line.starts_with("HTTP/1.0 200"))
            {
                return Ok(());
            }
        }
        thread::sleep(Duration::from_millis(250));
    }
    let _ = child.kill();
    let _ = child.wait();
    Err(io_error(
        "NetRegress backend did not become healthy within 35 seconds; inspect the backend log under the application data directory",
    ).into())
}

fn spawn_backend(paths: &RuntimePathsState) -> Result<(String, Child), Box<dyn std::error::Error>> {
    let executable = backend_executable(&paths.resource_dir);
    let port = choose_loopback_port()?;
    let log_path = paths.logs_dir.join("backend.log");
    let mut log_options = OpenOptions::new();
    log_options.create(true).append(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        log_options.mode(0o600);
    }
    let log_file = log_options.open(&log_path)?;
    let log_stderr = log_file.try_clone()?;

    let mut command = Command::new(&executable);
    command
        .current_dir(&paths.data_dir)
        .env("NETREGRESS_PACKAGED", "1")
        .env("NETREGRESS_HOST", "127.0.0.1")
        .env("NETREGRESS_PORT", port.to_string())
        .env("NETREGRESS_AUTH_REQUIRED", "1")
        .env("NETREGRESS_AUTH_USERS_JSON", "")
        .env("NETREGRESS_USER_DATA_DIR", &paths.data_dir)
        .env("NETREGRESS_LOCAL_DIR", &paths.data_dir)
        .env("NETREGRESS_CONFIG_DIR", &paths.config_dir)
        .env("NETREGRESS_LOG_DIR", &paths.logs_dir)
        .env("NETREGRESS_RUNTIME_DIR", &paths.runtime_dir)
        .env("NETREGRESS_RESULTS_DIR", &paths.results_dir)
        .env("NETREGRESS_PROCESS_DIR", &paths.process_dir)
        .env("NETREGRESS_DATABASE_PATH", paths.results_dir.join("test_results.db"))
        .env("NETREGRESS_SESSION_COOKIE_SECURE", "1")
        .env("NETREGRESS_SESSION_COOKIE_SAMESITE", "None")
        .env("PYTHONNOUSERSITE", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::from(log_file))
        .stderr(Stdio::from(log_stderr));

    let mut child = command.spawn()?;
    if let Err(error) = wait_for_backend(&mut child, port) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok((format!("http://127.0.0.1:{port}"), child))
}

fn stop_backend(state: &BackendState) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            if child.try_wait().ok().flatten().is_none() {
                let _ = child.kill();
            }
            let _ = child.wait();
        }
    }
}

#[tauri::command]
fn api_base_url(state: State<'_, BackendState>) -> String {
    state.base_url.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
fn get_runtime_probe(state: State<'_, RuntimePathsState>) -> String {
    state.probe_json.lock().map(|g| g.clone()).unwrap_or_else(|_| "{}".to_string())
}

#[tauri::command]
fn export_runtime_diagnostics(state: State<'_, RuntimePathsState>) -> Result<String, String> {
    let probe = state.probe_json.lock().map(|g| g.clone()).unwrap_or_else(|_| "{}".to_string());
    let os_rel = fs::read_to_string("/etc/os-release").unwrap_or_default();
    let uname = Command::new("uname")
        .arg("-a")
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|_| std::env::consts::OS.to_string());
    let out_path = state.logs_dir.join("netregress-runtime-diagnostics.json");
    let doc = format!(
        r#"{{"app_version":"{}","uname":"{}","os_release":"{}","probe":{}}}"#,
        env!("CARGO_PKG_VERSION"),
        json_escape(&uname),
        json_escape(&os_rel),
        probe
    );
    fs::write(&out_path, doc).map_err(|e| e.to_string())?;
    Ok(out_path.display().to_string())
}

#[tauri::command]
fn retry_runtime_launch(
    app: tauri::AppHandle,
    paths: State<'_, RuntimePathsState>,
    backend: State<'_, BackendState>,
) -> Result<String, String> {
    let (ready, report_json) = collect_runtime_probe(&paths);
    if let Ok(mut guard) = paths.probe_json.lock() {
        *guard = report_json.clone();
    }
    if ready {
        let already_running = backend.child.lock().map(|g| g.is_some()).unwrap_or(false);
        if !already_running {
            let (base_url, child) = spawn_backend(&paths).map_err(|e| e.to_string())?;
            if let Ok(mut guard) = backend.base_url.lock() {
                *guard = base_url;
            }
            if let Ok(mut guard) = backend.child.lock() {
                *guard = Some(child);
            }
        }
        let _ = WebviewWindowBuilder::new(&app, "main", WebviewUrl::App("index.html".into()))
            .title("NetRegress — Wi-Fi Validation Runner")
            .inner_size(1480.0, 960.0)
            .build();
        if let Some(setup_win) = app.get_webview_window("setup") {
            let _ = setup_win.close();
        }
    }
    Ok(report_json)
}

fn main() {
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            api_base_url,
            get_runtime_probe,
            export_runtime_diagnostics,
            retry_runtime_launch
        ])
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let config_dir = app.path().app_config_dir()?;
            let logs_dir = data_dir.join("logs");
            let results_dir = data_dir.join("results");
            let runtime_dir = data_dir.join("runtime");
            let process_dir = results_dir.join("processes");
            for directory in [
                data_dir.as_path(),
                config_dir.as_path(),
                logs_dir.as_path(),
                results_dir.as_path(),
                runtime_dir.as_path(),
                process_dir.as_path(),
            ] {
                ensure_private_directory(directory)?;
            }

            let resource_dir = app.path().resource_dir()?;
            let paths_state = RuntimePathsState {
                data_dir: data_dir.clone(),
                config_dir,
                logs_dir,
                results_dir,
                runtime_dir,
                process_dir,
                resource_dir,
                probe_json: Mutex::new(String::from("{}")),
            };
            let (ready, probe_json) = collect_runtime_probe(&paths_state);
            if let Ok(mut guard) = paths_state.probe_json.lock() {
                *guard = probe_json;
            }

            let mut started_url = String::new();
            let mut started_child: Option<Child> = None;
            if ready {
                match spawn_backend(&paths_state) {
                    Ok((url, child)) => {
                        started_url = url;
                        started_child = Some(child);
                    }
                    Err(_) => {
                        if let Some(main_win) = app.get_webview_window("main") {
                            let _ = main_win.close();
                        }
                        let _ = WebviewWindowBuilder::new(app, "setup", WebviewUrl::App("setup.html".into()))
                            .title("NetRegress — Runtime Setup & Diagnostics")
                            .inner_size(900.0, 680.0)
                            .build();
                    }
                }
            } else {
                if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.close();
                }
                let _ = WebviewWindowBuilder::new(app, "setup", WebviewUrl::App("setup.html".into()))
                    .title("NetRegress — Runtime Setup & Diagnostics")
                    .inner_size(900.0, 680.0)
                    .build();
            }

            app.manage(paths_state);
            app.manage(BackendState {
                base_url: Mutex::new(started_url),
                child: Mutex::new(started_child),
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build NetRegress desktop application");

    app.run(|handle, event| {
        if matches!(event, RunEvent::Exit) {
            if let Some(state) = handle.try_state::<BackendState>() {
                stop_backend(&state);
            }
        }
    });
}
