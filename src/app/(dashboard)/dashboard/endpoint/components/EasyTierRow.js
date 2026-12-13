"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, ConfirmModal, Spinner } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useNotificationStore } from "@/store/notificationStore";
import { STATUS_POLL_FAST_MS } from "../endpointConstants";
import EasyTierModal from "./EasyTierModal";

const STATUS_URL = "/api/easytier/status";
const START_URL = "/api/easytier/start";
const STOP_URL = "/api/easytier/stop";
const CONFIG_URL = "/api/easytier/config";
const STARTING_POLL_MS = 1000;
const DEFAULT_RELAY = "tcp://public.easytier.top:11010";
const ERROR_LOG_LINES = 8;

const DANGER_BUTTON_CLASS = "border-red-500/40 text-red-500 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400";

const EASYTIER_ERROR_TITLES = {
  exited: "easytier-core exited unexpectedly",
  start_failed: "Failed to start easytier-core",
  start_timeout: "easytier-core did not become ready in time",
  permission_denied: "EasyTier needs permission to create a virtual network adapter",
};

function formatUptime(startedAt, nowTs) {
  if (!startedAt || typeof startedAt !== "number") return "";
  const totalMinutes = Math.max(0, Math.floor((nowTs - startedAt) / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 1) return `${minutes} m`;
  return `${hours} h ${minutes} m`;
}

function formatLatency(latencyMs) {
  if (typeof latencyMs !== "number" || Number.isNaN(latencyMs)) return "";
  return `${latencyMs} ms`;
}

// Index p2p peers by ipv4/hostname so route lines can show a Direct badge
// with the measured latency.
function buildP2pIndex(peers) {
  const names = new Set();
  const latency = new Map();
  (peers || []).forEach((peer) => {
    if (!peer || peer.connection !== "p2p") return;
    if (peer.ipv4) {
      names.add(peer.ipv4);
      if (typeof peer.latencyMs === "number") latency.set(peer.ipv4, peer.latencyMs);
    }
    if (peer.hostname) {
      names.add(peer.hostname);
      if (typeof peer.latencyMs === "number") latency.set(peer.hostname, peer.latencyMs);
    }
  });
  return { names, latency };
}

function resolveRouteConnection(route, p2p) {
  const matched = Boolean(
    (route.ipv4 && p2p.names.has(route.ipv4)) || (route.hostname && p2p.names.has(route.hostname))
  );
  if (!matched && route.nextHopHostname) return { direct: false, latency: null };
  let latency = null;
  if (route.ipv4 && p2p.latency.has(route.ipv4)) latency = p2p.latency.get(route.ipv4);
  else if (route.hostname && p2p.latency.has(route.hostname)) latency = p2p.latency.get(route.hostname);
  return { direct: true, latency: typeof latency === "number" ? latency : null };
}

// Round icon button that copies `value`; shows a check mark for a moment after.
function CopyButton({ label, value, copyId, copied, copy }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => copy(value, copyId)}
      className="flex size-7 shrink-0 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
    >
      <span className="material-symbols-outlined text-[16px]">{copied === copyId ? "check" : "content_copy"}</span>
    </button>
  );
}

/**
 * EasyTier Networking row in the API Endpoint card. Owns its status polling,
 * the enable/edit modal and the stop confirmation.
 */
export default function EasyTierRow() {
  const [status, setStatus] = useState(null);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState("enable");
  const [modalInitial, setModalInitial] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);
  const { copied, copy } = useCopyToClipboard();
  const pollFailedRef = useRef(false);

  const state = status?.state || null;
  const node = status?.node || null;
  const routes = Array.isArray(status?.routes) ? status.routes : null;
  const peers = Array.isArray(status?.peers) ? status.peers : null;
  const config = status?.config || null;

  // Every endpoint, mutating or not, answers with the full status.
  const showStatus = (data) => {
    setStatus(data);
    setNowTs(Date.now());
  };

  // Field-level problems go back to the form; anything else is a toast.
  const showRequestError = (data) => {
    if (data && data.fields) setFieldErrors(data.fields);
    else useNotificationStore.getState().error(data?.error || "Network request failed");
  };

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch(STATUS_URL, { cache: "no-store" });
      if (!res.ok) throw new Error(`status ${res.status}`);
      showStatus(await res.json());
      pollFailedRef.current = false;
    } catch {
      // Keep the last status on screen; toast once per failure streak so the
      // fast poll cannot spam notifications.
      if (!pollFailedRef.current) {
        pollFailedRef.current = true;
        useNotificationStore.getState().error("Network request failed");
      }
    }
  }, []);

  // Deferred initial fetch: keeps setState out of the effect body
  // (react-hooks/set-state-in-effect) while still running once on mount.
  useEffect(() => {
    const timer = setTimeout(refreshStatus, 0);
    return () => clearTimeout(timer);
  }, [refreshStatus]);

  // Poll every second while starting, slower once running, never otherwise. A
  // hidden tab does not poll (same as the other rows on this page) and catches
  // up as soon as it is visible again.
  useEffect(() => {
    if (state !== "starting" && state !== "running") return;
    const interval = state === "starting" ? STARTING_POLL_MS : STATUS_POLL_FAST_MS;
    const timer = setInterval(() => { if (!document.hidden) refreshStatus(); }, interval);
    const onVisible = () => { if (!document.hidden) refreshStatus(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [state, refreshStatus]);

  const openConfigModal = (mode) => {
    setModalMode(mode);
    setModalInitial({
      peers: config ? config.peers.join("\n") : DEFAULT_RELAY,
      networkName: config?.networkName || "",
      hostname: config?.hostname || "",
      ipv4: config?.ipv4 || "",
      hasSecret: Boolean(config?.hasSecret),
    });
    setFieldErrors({});
    setConfigModalOpen(true);
  };

  const submitConfig = async (payload) => {
    setSubmitting(true);
    setFieldErrors({});
    const editMode = modalMode === "edit";
    try {
      const res = await fetch(editMode ? CONFIG_URL : START_URL, {
        method: editMode ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showRequestError(data);
        return;
      }
      // PUT only restarts an already-active network. From stopped/error the
      // button promises "Save and Start", so follow up with a body-less start
      // that runs on the freshly stored config.
      const putState = data?.state;
      const restartedActive = putState === "starting" || putState === "running";
      if (editMode && !restartedActive) {
        const startRes = await fetch(START_URL, { method: "POST", headers: { "Content-Type": "application/json" } });
        const startData = await startRes.json().catch(() => ({}));
        if (!startRes.ok) {
          showRequestError(startData);
          return;
        }
        setConfigModalOpen(false);
        useNotificationStore.getState().success("EasyTier networking started");
        showStatus(startData);
        return;
      }
      setConfigModalOpen(false);
      useNotificationStore.getState().success(editMode ? "Configuration saved" : "EasyTier networking started");
      showStatus(data);
    } catch {
      useNotificationStore.getState().error("Network request failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStop = async () => {
    setStopping(true);
    try {
      const res = await fetch(STOP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        useNotificationStore.getState().error(data?.error || "Network request failed");
        return;
      }
      setStopConfirmOpen(false);
      useNotificationStore.getState().success("EasyTier networking stopped");
      showStatus(data);
    } catch {
      useNotificationStore.getState().error("Network request failed");
    } finally {
      setStopping(false);
    }
  };

  const handleRetry = async () => {
    setSubmitting(true);
    try {
      if (!config) {
        openConfigModal("enable");
        return;
      }
      const payload = {
        peers: config.peers.join("\n"),
        networkName: config.networkName || "",
        networkSecret: "",
        hostname: config.hostname || "",
        ipv4: config.ipv4 || "",
      };
      const res = await fetch(START_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data && data.fields) {
          // Field-level problems need the form, so surface them there.
          openConfigModal("edit");
          setFieldErrors(data.fields);
          return;
        }
        useNotificationStore.getState().error(data?.error || "Network request failed");
        return;
      }
      useNotificationStore.getState().success("EasyTier networking started");
      showStatus(data);
    } catch {
      useNotificationStore.getState().error("Network request failed");
    } finally {
      setSubmitting(false);
    }
  };

  const runningRpcIssue = state === "running" && status?.errorCode === "rpc_unavailable";
  const permissionDenied = state === "error" && status?.errorCode === "permission_denied";
  const errorCode = status?.errorCode;
  const errorTitle = errorCode && Object.hasOwn(EASYTIER_ERROR_TITLES, errorCode)
    ? EASYTIER_ERROR_TITLES[errorCode]
    : "EasyTier networking error";
  const logLines = (status?.logTail || []).slice(-ERROR_LOG_LINES);
  const hasIp = Boolean(node?.ipv4);
  const accessUrl = hasIp ? `http://${node.ipv4}:${status.servicePort}` : "";
  const uptime = formatUptime(status?.startedAt, nowTs);
  const p2pIndex = buildP2pIndex(peers);
  const memberCount = routes ? routes.length : 0;
  const restartMode = state === "starting" || state === "running";
  const modalTitle = modalMode === "edit" ? "Edit EasyTier Configuration" : "Enable EasyTier Networking";
  const submitLabel = restartMode ? "Save and Restart" : "Save and Start";
  const description = state === "unavailable"
    ? "EasyTier is not installed on this host."
    : "Join this machine to an EasyTier virtual network so other members can reach this server by its virtual IP.";

  const stopButton = (
    <Button
      variant="outline"
      size="md"
      icon="power_settings_new"
      className={DANGER_BUTTON_CLASS}
      onClick={() => setStopConfirmOpen(true)}
    >
      Stop Networking
    </Button>
  );

  const editButton = (
    <Button variant="secondary" size="md" icon="tune" onClick={() => openConfigModal("edit")}>
      Edit Configuration
    </Button>
  );

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full lg-inset text-text-muted">
          <span className="material-symbols-outlined text-[20px]">hub</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-text-main">EasyTier Networking</p>
          <p className="truncate text-xs text-text-muted">{description}</p>
        </div>
        {state === "starting" ? (
          <div className="flex shrink-0 items-center gap-2 pr-1 text-sm text-text-muted">
            <Spinner size="sm" />
            <span>Starting...</span>
            {stopButton}
          </div>
        ) : state === "running" ? (
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="success" dot>Running</Badge>
            {editButton}
            {stopButton}
          </div>
        ) : state === "error" ? (
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="error" icon="error">Error</Badge>
            {!permissionDenied && (
              {stopButton}
            )}
            <Button variant="primary" size="md" loading={submitting} onClick={handleRetry}>
              Retry
            </Button>
            {editButton}
          </div>
        ) : state === "unavailable" ? (
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="default">Not Installed</Badge>
            <Button variant="primary" size="md" icon="hub" disabled>
              Enable EasyTier
            </Button>
          </div>
        ) : status === null ? (
          <div className="flex shrink-0 items-center pr-1">
            <Spinner size="sm" />
          </div>
        ) : (
          <div className="flex shrink-0">
            <Button variant="primary" size="md" icon="hub" onClick={() => openConfigModal("enable")}>
              Enable EasyTier
            </Button>
          </div>
        )}
      </div>

      {/* Networking details while running */}
      {state === "running" && (runningRpcIssue ? (
        <div className="mt-2 flex h-9 items-center gap-2 rounded-lg border border-amber-300 bg-amber-500/5 px-3 text-sm text-amber-600 dark:border-amber-800 dark:text-amber-400">
          <span className="material-symbols-outlined animate-spin text-sm">progress_activity</span>
          Could not read the networking status. Retrying...
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3">
          {/* Virtual IP */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="shrink-0 text-xs text-text-muted">Virtual IP</span>
            {hasIp ? (
              <>
                <code className="break-all font-mono text-xs text-text-main">{node.ipv4}</code>
                <CopyButton label="Copy virtual IP" value={node.ipv4} copyId="easytier_ip" copied={copied} copy={copy} />
              </>
            ) : (
              <span className="text-xs text-amber-600 dark:text-amber-400">
                Waiting for IP assignment. The network needs an online node with a static IP.
              </span>
            )}
          </div>
          {/* Access URL */}
          {hasIp && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-text-muted">Other members can reach this service at</span>
              <code className="break-all font-mono text-xs text-text-main">{accessUrl}</code>
              <CopyButton label="Copy access URL" value={accessUrl} copyId="easytier_url" copied={copied} copy={copy} />
            </div>
          )}
          {/* Node facts */}
          {node && (
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4">
              <div className="flex min-w-0 flex-col">
                <span className="text-xs text-text-muted">Hostname</span>
                <span className="truncate font-mono text-xs text-text-main">{node.hostname}</span>
              </div>
              <div className="flex min-w-0 flex-col">
                <span className="text-xs text-text-muted">Node ID</span>
                <span className="truncate font-mono text-xs text-text-main">{node.peerId}</span>
              </div>
              <div className="flex min-w-0 flex-col">
                <span className="text-xs text-text-muted">Version</span>
                <span className="truncate font-mono text-xs text-text-main">{node.version}</span>
              </div>
              <div className="flex min-w-0 flex-col">
                <span className="text-xs text-text-muted">Uptime</span>
                <span className="truncate text-xs text-text-main">{uptime}</span>
              </div>
            </div>
          )}
          {/* Network members */}
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-medium text-text-main">
              Network Members
              <span className="ml-1.5 text-text-muted">{memberCount}</span>
            </p>
            {!routes || routes.length === 0 ? (
              <p className="text-xs text-text-muted">No other members online yet.</p>
            ) : (
              <div className="flex flex-col gap-1">
                {routes.map((route, index) => {
                  const connection = resolveRouteConnection(route, p2pIndex);
                  const latencyText = formatLatency(connection.latency);
                  return (
                    <div
                      key={route.ipv4 || route.hostname || index}
                      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
                    >
                      <span className="font-medium text-text-main">{route.hostname}</span>
                      {route.ipv4 && <span className="font-mono text-text-muted">{route.ipv4}</span>}
                      {connection.direct ? (
                        <>
                          <Badge variant="success" size="sm">Direct</Badge>
                          {latencyText && <span className="text-text-muted">{latencyText}</span>}
                        </>
                      ) : (
                        <>
                          <Badge variant="info" size="sm">Relay</Badge>
                          <span className="text-text-muted">via</span>
                          <span className="truncate font-mono text-text-muted">{route.nextHopHostname}</span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ))}

      {/* Error details */}
      {state === "error" && (
        <div className="mt-2 flex flex-col gap-2 rounded-lg border border-red-300 bg-red-500/5 p-3 dark:border-red-800">
          <p className="text-sm font-medium text-red-600 dark:text-red-400">{errorTitle}</p>
          {status?.error && <p className="text-xs text-text-muted">{status.error}</p>}
          {permissionDenied && (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-text-muted">
                Docker: add NET_ADMIN to cap_add and /dev/net/tun to devices for the 9router container.
              </p>
              <p className="text-xs text-text-muted">
                Otherwise run sudo setcap cap_net_admin,cap_net_raw+ep on the easytier-core binary.
              </p>
            </div>
          )}
          {logLines.length > 0 && (
            <pre
              data-i18n-skip
              className="custom-scrollbar max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-black/5 p-2 font-mono text-xs text-text-muted dark:bg-white/5"
            >
              {logLines.join("\n")}
            </pre>
          )}
        </div>
      )}

      {configModalOpen && (
        <EasyTierModal
          isOpen
          title={modalTitle}
          submitLabel={submitLabel}
          initial={modalInitial}
          submitting={submitting}
          fieldErrors={fieldErrors}
          onClose={() => setConfigModalOpen(false)}
          onSubmit={submitConfig}
        />
      )}

      <ConfirmModal
        isOpen={stopConfirmOpen}
        onClose={() => { if (!stopping) setStopConfirmOpen(false); }}
        onConfirm={handleStop}
        title="Stop EasyTier Networking?"
        message="Other members will no longer be able to reach this server through the virtual network."
        confirmText="Stop Networking"
        variant="danger"
        loading={stopping}
      />
    </>
  );
}
