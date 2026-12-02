import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, Bell, CheckCircle2, Info, Trash2, X } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { navigate } from "@/router";

const noopContext = {
  notifications: [],
  activeToasts: [],
  unreadCount: 0,
  notify: () => null,
  dismissToast: () => {},
  markAllRead: () => {},
  clearAll: () => {},
};

const NotificationContext = createContext(noopContext);

const TONE_META = {
  success: { label: "Updated", icon: CheckCircle2, role: "status", ariaLive: "polite" },
  info: { label: "Notice", icon: Info, role: "status", ariaLive: "polite" },
  warning: { label: "Warning", icon: AlertTriangle, role: "alert", ariaLive: "assertive" },
  error: { label: "Action failed", icon: AlertCircle, role: "alert", ariaLive: "assertive" },
};

function ToastItem({ toast, onDismiss }) {
  const meta = TONE_META[toast.tone] || TONE_META.info;
  const Icon = meta.icon;
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!toast.durationMs || toast.durationMs <= 0 || paused) return undefined;
    const timer = window.setTimeout(() => onDismiss(toast.id), toast.durationMs);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.durationMs, paused, onDismiss]);

  return (
    <div
      className={`nr-toast nr-toast-${toast.tone}`}
      role={meta.role}
      aria-live={meta.ariaLive}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <span className="nr-toast-icon" aria-hidden="true">
        <Icon size={17} />
      </span>
      <div className="nr-toast-body">
        <div className="nr-toast-title-row">
          <strong>{toast.title}</strong>
          {toast.category ? <span className="nr-toast-cat">{toast.category}</span> : null}
        </div>
        {toast.description ? <p className="nr-toast-desc">{toast.description}</p> : null}
        {toast.route || toast.onAction ? (
          <div className="nr-toast-actions">
            <button
              type="button"
              className="nr-toast-link"
              onClick={() => {
                if (typeof toast.onAction === "function") toast.onAction();
                else if (toast.route) navigate(toast.route);
                onDismiss(toast.id);
              }}
            >
              {toast.actionLabel || "Open"}
            </button>
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="nr-toast-close"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(toast.id)}
      >
        <X size={14} />
      </button>
    </div>
  );
}

const STORAGE_KEY = "netregress.notifications";

function storageKeyFor(scopeKey) {
  const safe = String(scopeKey || "anon").trim().toLowerCase() || "anon";
  return `${STORAGE_KEY}.${safe}`;
}

function loadStoredNotifications(scopeKey) {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return [];
    const raw = window.sessionStorage.getItem(storageKeyFor(scopeKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
  } catch {
    return [];
  }
}

function saveStoredNotifications(scopeKey, items) {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    const serializable = items.slice(0, 50).map(({ onAction, ...rest }) => rest);
    window.sessionStorage.setItem(storageKeyFor(scopeKey), JSON.stringify(serializable));
  } catch {}
}

export function NotificationProvider({ children, scopeKey = "anon" }) {
  const [notifications, setNotifications] = useState(() => loadStoredNotifications(scopeKey));
  const [activeToasts, setActiveToasts] = useState([]);
  const seqRef = useRef(0);

  useEffect(() => {
    setNotifications(loadStoredNotifications(scopeKey));
    setActiveToasts([]);
  }, [scopeKey]);

  useEffect(() => {
    saveStoredNotifications(scopeKey, notifications);
  }, [scopeKey, notifications]);

  const dismissToast = useCallback((id) => {
    setActiveToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const markRead = useCallback((id) => {
    setNotifications((prev) => prev.map((item) => (item.id === id && !item.read ? { ...item, read: true } : item)));
  }, []);

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((item) => (item.read ? item : { ...item, read: true })));
  }, []);

  const clearAll = useCallback(() => {
    setNotifications([]);
    setActiveToasts([]);
  }, []);

  const notify = useCallback((input) => {
    const opts = typeof input === "string" ? { title: input } : (input || {});
    const tone = opts.tone && TONE_META[opts.tone] ? opts.tone : "info";
    const id = `nr-ntf-${Date.now()}-${++seqRef.current}`;
    const defaultDuration = tone === "error" || tone === "warning" ? 0 : 5000;
    const entry = {
      id,
      title: String(opts.title || "Notification"),
      description: opts.description ? String(opts.description) : "",
      tone,
      category: opts.category ? String(opts.category).toUpperCase() : "SYSTEM",
      route: opts.route || null,
      actionLabel: opts.actionLabel || null,
      onAction: typeof opts.onAction === "function" ? opts.onAction : null,
      createdAt: new Date().toISOString(),
      read: false,
      durationMs: opts.durationMs !== undefined ? opts.durationMs : defaultDuration,
    };
    if (opts.persist !== false) {
      setNotifications((prev) => [entry, ...prev].slice(0, 50));
    }
    if (opts.toast !== false) {
      setActiveToasts((prev) => [entry, ...prev].slice(0, 3));
    }
    return id;
  }, []);

  const unreadCount = useMemo(
    () => notifications.reduce((acc, item) => acc + (item.read ? 0 : 1), 0),
    [notifications],
  );

  const value = useMemo(
    () => ({
      notifications,
      activeToasts,
      unreadCount,
      notify,
      dismissToast,
      markRead,
      markAllRead,
      clearAll,
    }),
    [notifications, activeToasts, unreadCount, notify, dismissToast, markRead, markAllRead, clearAll],
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <div className="nr-toast-viewport" aria-label="Live notifications">
        {activeToasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={dismissToast} />
        ))}
      </div>
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  return useContext(NotificationContext) || noopContext;
}

export function NotificationBellDrawer() {
  const { notifications, unreadCount, markRead, markAllRead, clearAll } = useNotifications();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("ALL");
  const filterTabRefs = useRef([]);
  const filterTabs = [
    { id: "ALL", label: "All" },
    { id: "CONFIG", label: "Config & Topology" },
    { id: "RUNS", label: "Runs & Pipelines" },
    { id: "ALERTS", label: "Warnings" },
  ];

  const filtered = useMemo(() => {
    if (filter === "ALL") return notifications;
    if (filter === "CONFIG") return notifications.filter((n) => ["CONFIG", "INTENT", "TOPOLOGY", "WORKSPACE"].includes(n.category));
    if (filter === "RUNS") return notifications.filter((n) => ["RUN", "PIPELINE", "PREFLIGHT", "INFRASTRUCTURE"].includes(n.category));
    return notifications.filter((n) => n.tone === "warning" || n.tone === "error");
  }, [notifications, filter]);

  const handleFilterKeyDown = (event, idx) => {
    let next = null;
    if (event.key === "ArrowRight") next = (idx + 1) % filterTabs.length;
    else if (event.key === "ArrowLeft") next = (idx - 1 + filterTabs.length) % filterTabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = filterTabs.length - 1;
    if (next !== null) {
      event.preventDefault();
      setFilter(filterTabs[next].id);
      filterTabRefs.current[next]?.focus();
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="nr-bell-btn"
        aria-label={unreadCount > 0 ? `Activity notifications (${unreadCount} unread)` : "Activity notifications"}
        title="Session activity notifications"
        onClick={() => setOpen(true)}
      >
        <Bell size={17} />
        {unreadCount > 0 ? <span className="nr-bell-badge">{unreadCount > 9 ? "9+" : unreadCount}</span> : null}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" size="narrow" aria-describedby="nr-notif-desc">
          <SheetHeader>
            <SheetTitle>Session Activity &amp; Configuration Log</SheetTitle>
            <SheetDescription id="nr-notif-desc">
              Recent browser-session workspace switches, config revisions, pre-flight checks, and runtime actions. Persistent audit logs live in Administration.
            </SheetDescription>
          </SheetHeader>
          <div className="nr-notif-filters" role="tablist" aria-label="Filter notifications">
            {filterTabs.map((tab, idx) => (
              <button
                key={tab.id}
                ref={(el) => { filterTabRefs.current[idx] = el; }}
                type="button"
                role="tab"
                tabIndex={filter === tab.id ? 0 : -1}
                aria-selected={filter === tab.id}
                className={`nr-notif-chip ${filter === tab.id ? "is-active" : ""}`}
                onClick={() => setFilter(tab.id)}
                onKeyDown={(event) => handleFilterKeyDown(event, idx)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {filtered.length === 0 ? (
            <div className="nr-notif-empty">
              <Bell size={22} />
              <strong>No matching events yet</strong>
              <p>Updates from Workspace switching, Configuration edits, Preflight checks, and Run actions appear here during this session.</p>
            </div>
          ) : (
            <div className="nr-notif-list">
              {filtered.map((item) => {
                const meta = TONE_META[item.tone] || TONE_META.info;
                const Icon = meta.icon;
                const timeLabel = new Date(item.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
                return (
                  <div key={item.id} className={`nr-notif-item nr-notif-${item.tone} ${item.read ? "" : "is-unread"}`}>
                    <span className="nr-notif-icon" aria-hidden="true"><Icon size={16} /></span>
                    <div className="nr-notif-body">
                      <div className="nr-notif-head">
                        <strong>{item.title}</strong>
                        <span className="nr-notif-time">{timeLabel}</span>
                      </div>
                      {item.description ? <p>{item.description}</p> : null}
                      <div className="nr-notif-meta">
                        <span>{item.category}</span>
                        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                          {!item.read ? (
                            <button type="button" className="nr-toast-link" onClick={() => markRead(item.id)}>
                              Mark read
                            </button>
                          ) : null}
                          {item.route ? (
                            <button
                              type="button"
                              className="nr-toast-link"
                              onClick={() => {
                                markRead(item.id);
                                navigate(item.route);
                                setOpen(false);
                              }}
                            >
                              {item.actionLabel || "Inspect"}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <SheetFooter>
            <Button variant="outline" size="sm" onClick={markAllRead} disabled={unreadCount === 0}>
              Mark all read
            </Button>
            <Button variant="outline" size="sm" onClick={clearAll} disabled={notifications.length === 0}>
              <Trash2 size={14} /> Clear log
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
