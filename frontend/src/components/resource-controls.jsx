import React, { useId, useMemo, useState } from "react";
import { CheckCircle2, AlertTriangle, Code2, Plus, Trash2 } from "lucide-react";
import { Button, Field } from "@/components/ui";

export const DEVICE_CAPABILITY_KEYS = [
  ["supports_wpa2", "WPA2"],
  ["supports_wpa3", "WPA3 / SAE"],
  ["supports_2ghz", "2.4 GHz Radio"],
  ["supports_5ghz", "5 GHz Radio"],
  ["supports_6ghz", "6 GHz Radio"],
  ["supports_ssh", "SSH Transport"],
  ["supports_rssi", "RSSI Telemetry"],
  ["supports_packet_capture", "Packet Capture"],
  ["supports_reboot", "Remote Reboot"],
  ["supports_firmware_flash", "Firmware Flash"],
  ["supports_rollback", "Firmware Rollback"],
  ["supports_tftp", "TFTP Transfer"],
];

export function ScopeIndicator({
  globalProjectName = "",
  globalLabName = "",
  localProjectId = "",
  localProjectName = "",
  localLabId = "",
  localLabName = "",
  isOverride = false,
  onReset = null,
}) {
  const scopeText = localProjectId
    ? `Project: ${localProjectName || localProjectId}${localLabId ? ` · Lab: ${localLabName || localLabId}` : " · All Labs"}`
    : "Showing all assigned Projects";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <span className={`nr-scope-pill ${isOverride ? "is-override" : ""}`}>
        {isOverride ? "Local filter override · " : "Global workspace scope · "}
        {scopeText}
        {!localProjectId && globalProjectName ? ` (Header: ${globalProjectName}${globalLabName ? " / " + globalLabName : ""})` : ""}
      </span>
      {isOverride && typeof onReset === "function" ? (
        <Button type="button" size="sm" variant="ghost" onClick={onReset}>
          Sync to header
        </Button>
      ) : null}
    </div>
  );
}

export function ResourceSelect({
  label,
  value = "",
  onChange,
  items = [],
  getValue,
  getLabel,
  placeholder = "Select option",
  required = false,
  disabled = false,
  hint = "",
  searchableThreshold = 5,
  allowManualFallback = false,
  manualPlaceholder = "Enter resource identifier",
  ariaLabel = undefined,
}) {
  const [search, setSearch] = useState("");
  const [manualMode, setManualMode] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const lbl = String(getLabel(item) || "").toLowerCase();
      const val = String(getValue(item) || "").toLowerCase();
      return lbl.includes(q) || val.includes(q);
    });
  }, [items, search, getLabel, getValue]);

  const showManual = manualMode || (allowManualFallback && items.length === 0);

  return (
    <Field label={label} required={required} hint={hint}>
      {!showManual && items.length > searchableThreshold ? (
        <input
          type="search"
          aria-label={`Filter ${label}`}
          placeholder={`Filter ${label.toLowerCase()}…`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          disabled={disabled}
          style={{ marginBottom: 6 }}
        />
      ) : null}
      {showManual ? (
        <input
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={manualPlaceholder}
          required={required}
          disabled={disabled}
        />
      ) : (
        <select
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required={required}
          disabled={disabled}
        >
          <option value="">{placeholder}</option>
          {filtered.map((item) => {
            const optionVal = getValue(item);
            return (
              <option key={optionVal} value={optionVal}>
                {getLabel(item)}
              </option>
            );
          })}
        </select>
      )}
      {allowManualFallback && items.length > 0 ? (
        <button
          type="button"
          className="nr-toast-link"
          style={{ marginTop: 4 }}
          onClick={() => setManualMode((v) => !v)}
        >
          {manualMode ? "Choose from registered list" : "Enter custom ID manually"}
        </button>
      ) : null}
    </Field>
  );
}

export function CredentialSelect({
  label = "Credential",
  value = "",
  onChange,
  credentials = [],
  deviceId = "",
  credentialType = "",
  required = false,
  disabled = false,
  hint = "",
  allowManualFallback = true,
}) {
  const scopedCredentials = useMemo(() => {
    return (credentials || []).filter((item) => {
      if (item.status !== "ACTIVE") return false;
      if (deviceId && item.device_id !== deviceId) return false;
      if (credentialType && item.credential_type !== credentialType) return false;
      return true;
    });
  }, [credentials, deviceId, credentialType]);

  return (
    <ResourceSelect
      label={label}
      value={value}
      onChange={onChange}
      items={scopedCredentials}
      getValue={(item) => item.credential_id}
      getLabel={(item) =>
        `${item.label} · ${item.credential_type} · ${item.verification_status || "UNVERIFIED"} (${item.credential_id.slice(0, 12)})`
      }
      placeholder={deviceId ? "Select active credential for device" : "Select active credential"}
      required={required}
      disabled={disabled}
      hint={hint}
      searchableThreshold={4}
      allowManualFallback={allowManualFallback}
      manualPlaceholder="Opaque OS-vault credential ID"
    />
  );
}

export function CapabilitiesEditor({ value = "{}", onChange, disabled = false }) {
  const textareaId = useId();
  const [showRawJson, setShowRawJson] = useState(true);
  let parsed = null;
  let parseError = "";
  try {
    const obj = JSON.parse(value || "{}");
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      parsed = obj;
    } else {
      parseError = "Capabilities must be a JSON object.";
    }
  } catch (err) {
    parseError = err.message || "Invalid JSON syntax.";
  }

  const toggleKey = (key) => {
    const next = { ...(parsed || {}) };
    next[key] = !Boolean(next[key]);
    onChange(JSON.stringify(next, null, 2));
  };

  return (
    <div className="field full-width">
      <label className="field-label" htmlFor={textareaId}>Capabilities JSON</label>
      <div className="nr-capabilities-grid" role="group" aria-label="Device capability switches">
        {DEVICE_CAPABILITY_KEYS.map(([key, title]) => (
          <label key={key} className="nr-capability-toggle">
            <span>{title}</span>
            <input
              type="checkbox"
              checked={Boolean(parsed?.[key])}
              disabled={disabled || Boolean(parseError)}
              onChange={() => toggleKey(key)}
            />
          </label>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 4 }}>
        <button type="button" className="nr-toast-link" onClick={() => setShowRawJson((v) => !v)}>
          <Code2 size={12} aria-hidden="true" /> {showRawJson ? "Hide advanced JSON" : "Show advanced JSON"}
        </button>
      </div>
      <textarea
        id={textareaId}
        rows={6}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        spellCheck="false"
        disabled={disabled}
        style={showRawJson ? undefined : { position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
      />
      {parseError ? (
        <div className="nr-json-status" style={{ color: "var(--danger)" }}>
          <span><AlertTriangle size={12} style={{ display: "inline", marginRight: 4 }} />{parseError}</span>
        </div>
      ) : null}
      <small>Use capability toggles or inspect raw DeviceCapabilities JSON.</small>
    </div>
  );
}

export function AdvancedJsonEditor({
  label,
  ariaLabel,
  value,
  onChange,
  rows = 8,
  disabled = false,
  hint = "",
  className = "full-width",
  textareaClassName = "",
}) {
  const textareaId = useId();
  let parseError = "";
  try {
    const obj = JSON.parse(value || "{}");
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      parseError = "Must be a valid JSON object.";
    }
  } catch (err) {
    parseError = err.message || "Invalid JSON syntax.";
  }

  const formatPretty = () => {
    try {
      const obj = JSON.parse(value || "{}");
      onChange(JSON.stringify(obj, null, 2));
    } catch {}
  };

  return (
    <div className={"field " + className}>
      <label className="field-label" htmlFor={textareaId}>{label}</label>
      <textarea
        id={textareaId}
        aria-label={ariaLabel || label}
        className={textareaClassName}
        rows={rows}
        spellCheck="false"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      />
      <div className="nr-json-status">
        {parseError ? (
          <span style={{ color: "var(--danger)" }}>
            <AlertTriangle size={12} style={{ display: "inline", marginRight: 4 }} />
            JSON syntax error: {parseError}
          </span>
        ) : (
          <span className="muted">
            <CheckCircle2 size={12} style={{ display: "inline", marginRight: 4, color: "var(--success)" }} />
            Valid JSON object
          </span>
        )}
        <Button type="button" size="sm" variant="ghost" disabled={disabled || Boolean(parseError)} onClick={formatPretty}>
          Format JSON
        </Button>
      </div>
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

export function DeviceCredentialBindingEditor({
  devices = [],
  credentials = [],
  value = "{}",
  onChange,
  disabled = false,
}) {
  const [pickDeviceId, setPickDeviceId] = useState("");
  const [pickCredId, setPickCredId] = useState("");

  let parsed = {};
  try {
    const candidate = JSON.parse(value || "{}");
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) parsed = candidate;
  } catch {}

  const sshCredentials = (credentials || []).filter(
    (c) =>
      c.status === "ACTIVE" &&
      ["SSH_PASSWORD", "SSH_PRIVATE_KEY"].includes(String(c.credential_type || "").toUpperCase()) &&
      (!pickDeviceId || c.device_id === pickDeviceId),
  );

  const addBinding = () => {
    if (!pickDeviceId || !pickCredId) return;
    const next = { ...parsed, [pickDeviceId]: pickCredId };
    onChange(JSON.stringify(next, null, 2));
    setPickCredId("");
  };

  const removeBinding = (devId) => {
    const next = { ...parsed };
    delete next[devId];
    onChange(JSON.stringify(next, null, 2));
  };

  const entries = Object.entries(parsed);

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="form-grid" style={{ alignItems: "end" }}>
        <Field label="Target Device">
          <select
            value={pickDeviceId}
            onChange={(e) => {
              setPickDeviceId(e.target.value);
              setPickCredId("");
            }}
            disabled={disabled}
          >
            <option value="">Select active device</option>
            {devices.map((d) => (
              <option key={d.device_id} value={d.device_id}>
                {d.name} · {d.vendor || d.device_type} · {d.host}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Same-Device SSH Credential">
          <select
            value={pickCredId}
            onChange={(e) => setPickCredId(e.target.value)}
            disabled={disabled || !pickDeviceId}
          >
            <option value="">Select SSH credential</option>
            {sshCredentials.map((c) => (
              <option key={c.credential_id} value={c.credential_id}>
                {c.label} · {c.credential_type} · {c.verification_status || "UNVERIFIED"}
              </option>
            ))}
          </select>
        </Field>
        <div className="form-actions">
          <Button type="button" size="sm" variant="outline" disabled={disabled || !pickDeviceId || !pickCredId} onClick={addBinding}>
            <Plus size={14} aria-hidden="true" /> Bind credential
          </Button>
        </div>
      </div>

      {entries.length > 0 ? (
        <div style={{ display: "grid", gap: 6 }}>
          {entries.map(([devId, credId]) => {
            const dev = devices.find((d) => d.device_id === devId);
            const cred = credentials.find((c) => c.credential_id === credId);
            return (
              <div key={devId} className="nr-preflight-summary" style={{ justifyContent: "space-between" }}>
                <span>
                  <strong>{dev ? dev.name : devId}</strong> → <code>{cred ? `${cred.label} (${credId})` : credId}</code>
                </span>
                <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => removeBinding(devId)}>
                  <Trash2 size={13} aria-hidden="true" /> Remove
                </Button>
              </div>
            );
          })}
        </div>
      ) : null}

      <AdvancedJsonEditor
        label="Credential Vault references by Device ID"
        ariaLabel="Ansible credential bindings JSON"
        value={value}
        onChange={onChange}
        rows={5}
        disabled={disabled}
        textareaClassName="network-intent-editor"
        hint="Maps each target Device ID to its active same-Device SSH_PASSWORD or SSH_PRIVATE_KEY credential ID. Secrets are never entered or persisted."
      />
    </div>
  );
}
