(function () {
  const invoke = window.__TAURI__?.core?.invoke;
  const listEl = document.getElementById("probe-list");
  const cmdEl = document.getElementById("install-cmd");
  const scriptEl = document.getElementById("script-cmd");
  const statusEl = document.getElementById("status-note");

  let latestReport = null;

  function renderReport(report) {
    latestReport = report;
    const checks = Array.isArray(report?.checks) ? report.checks : [];
    listEl.textContent = "";
    checks.forEach((item) => {
      const row = document.createElement("div");
      row.className = "probe";
      const left = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = item.check_id || "runtime_check";
      const detail = document.createElement("div");
      detail.style.fontSize = "12px";
      detail.style.color = "#94a3b8";
      detail.textContent = item.detail || "";
      left.appendChild(title);
      left.appendChild(detail);

      const st = String(item.status || "FAIL").toUpperCase();
      const badge = document.createElement("span");
      badge.className = "probe-status " + (st === "PASS" ? "PASS" : st === "WARNING" || st === "WARN" ? "WARNING" : "FAIL");
      badge.textContent = st;

      row.appendChild(left);
      row.appendChild(badge);
      listEl.appendChild(row);
    });
    cmdEl.textContent = report?.install_command || "sudo apt-get update && sudo apt-get install -y libwebkit2gtk-4.1-0 libgtk-3-0 libayatana-appindicator3-1 libfuse2 librsvg2-2 openssh-client ca-certificates";
    scriptEl.textContent = report?.install_script ? `bash "${report.install_script}" --check` : "bash scripts/install-deps.sh --check";
  }

  async function loadReport() {
    if (!invoke) {
      statusEl.textContent = "Preview mode: Tauri runtime IPC is inactive in standard browser sessions.";
      return;
    }
    try {
      const raw = await invoke("get_runtime_probe");
      const report = typeof raw === "string" ? JSON.parse(raw) : raw;
      renderReport(report);
    } catch (err) {
      statusEl.textContent = "Unable to load runtime probe: " + String(err);
    }
  }

  document.getElementById("copy-cmd").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(cmdEl.textContent);
      statusEl.textContent = "Copied install command to clipboard.";
    } catch {
      statusEl.textContent = "Clipboard access denied; copy the command text above manually.";
    }
  });

  document.getElementById("export-diag").addEventListener("click", async () => {
    if (!invoke) return;
    try {
      const outPath = await invoke("export_runtime_diagnostics");
      statusEl.textContent = "Exported runtime diagnostics to: " + outPath;
    } catch (err) {
      statusEl.textContent = "Export failed: " + String(err);
    }
  });

  document.getElementById("retry-btn").addEventListener("click", async () => {
    if (!invoke) return;
    statusEl.textContent = "Re-running pre-launch probes...";
    try {
      const raw = await invoke("retry_runtime_launch");
      const report = typeof raw === "string" ? JSON.parse(raw) : raw;
      renderReport(report);
      statusEl.textContent = report.ready
        ? "All checks passed. Launching NetRegress..."
        : "Some checks still failed. Inspect diagnostics above.";
    } catch (err) {
      statusEl.textContent = "Retry error: " + String(err);
    }
  });

  loadReport();
})();
