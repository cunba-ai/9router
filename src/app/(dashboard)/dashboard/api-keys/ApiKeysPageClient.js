"use client";

// Standalone API-keys management page (/dashboard/api-keys). Owns the full
// key lifecycle: create (name + note + limits in one step), reveal (modal),
// pause/resume, edit, restrict, delete — moved out of the Endpoint page.
// Access editing lives in a drawer (summary chip in the row opens it), so the
// row stays a single compact line.
import { useState, useEffect, useMemo } from "react";
import { Card, Button, Input, Modal, CardSkeleton, Toggle, ConfirmModal } from "@/shared/components";
import Drawer from "@/shared/components/Drawer";
import Tooltip from "@/shared/components/Tooltip";
import SecurityWarning from "../endpoint/components/SecurityWarning";
import KeyAccessControls from "../endpoint/components/KeyAccessControls";
import KeyLimitFields, { limitFormFromKey, limitFormError, limitPayloadFromForm } from "../endpoint/components/KeyLimitFields";
import KeyNoteField from "../endpoint/components/KeyNoteField";
import { KeyLimitBadge } from "../endpoint/components/KeyLimitStatus";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useNotificationStore } from "@/store/notificationStore";
import useSettingsStore from "@/store/settingsStore";
import { translate } from "@/i18n/runtime";
import { API_KEY_NAME_MAX_LENGTH, KEY_LIMIT_RESETS, KEY_LIMIT_WARN_RATIO } from "@/shared/constants/apiKeys.js";
import { formatLimitAmount } from "@/shared/utils/keyLimits.js";
import { filterApiKeys, matchesStatus, API_KEY_STATUS_FILTERS } from "./filterKeys";

// One source for the chip values (filterKeys.js); only the labels live here.
const STATUS_CHIP_LABELS = { all: "All", active: "Active", paused: "Paused", restricted: "Restricted" };
const STATUS_CHIPS = API_KEY_STATUS_FILTERS.map((value) => ({ value, label: STATUS_CHIP_LABELS[value] }));

// 8 columns: Name | Key | Limit | Reset | Used | Access | Created | Actions
// The header and every row are SEPARATE grid containers, so their track
// sizes must not depend on row content. `auto` for Actions let each row size
// that track by its own button count (limited keys carry a reset button), which
// skewed every fr column differently per row — the header then lined up with no
// row. A fixed track wide enough for all four controls keeps all rows identical.
// 148px = edit + reset + toggle + delete (4 x 32px) + 3 x 6px gaps. This MUST stay a
// plain string literal: Tailwind only emits the utility for a class it can see
// whole in the source. Interpolating the width (`${...}px`) produced the class
// name at runtime with no CSS behind it, and the table collapsed to one column.
const ROW_GRID = "grid grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_minmax(150px,1.1fr)_minmax(0,0.7fr)_148px]";

// Short form shown in the table: the recognizable "sk-" prefix + last 4
// characters (sk-9f2a). The full key only appears in the reveal modal.
const shortKey = (fullKey) => {
  if (!fullKey) return "";
  if (fullKey.length <= 7) return fullKey;
  return fullKey.slice(0, 3) + fullKey.slice(-4);
};

// "12月1日" style next-reset date — the header already says "Reset".
const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

// The three limit cells (Limit / Reset / Used) as one helper so the grid
// layout and the card layout render the exact same figures. Returns null
// figures for keys without a limit.
const limitCells = (status) => {
  if (!status?.limit) return null;
  const { limit, used, ratio, resetsAt, resetCount } = status;
  const resetPeriod = KEY_LIMIT_RESETS.find((r) => r.value === limit.reset)?.per;
  const usedColor = ratio >= 1
    ? "text-red-600 dark:text-red-400"
    : ratio >= KEY_LIMIT_WARN_RATIO ? "text-amber-600 dark:text-amber-400" : "";
  return {
    limit: formatLimitAmount(limit.type, limit.value) + (resetPeriod ? ` / ${translate(resetPeriod)}` : ""),
    used: `${formatLimitAmount(limit.type, used, { unit: false })} / ${resetCount > 0 ? resetCount : "-"}`,
    usedColor,
  };
};

// One row (lg grid) or card (below lg) for a single key. Module-level so a
// parent re-render (search keystroke, copied flash, confirm open) does not
// remount every row. The access cell is a summary chip only — editing happens
// in the drawer. Actions and the key-reveal button are ALWAYS visible.
function ApiKeyRow({ apiKeyProp: key, layout, onReveal, onEdit, onToggle, onDelete, onResetUsage, onOpenAccess }) {
  const isPaused = key.isActive === false;
  const isRestricted = key.access?.restricted === true;
  const allowCount = key.access?.allow?.length || 0;
  const cells = limitCells(key.limitStatus);
  const shell = layout === "grid"
    ? `${ROW_GRID} items-center gap-x-4 border-b border-black/[0.03] px-4 py-3 dark:border-white/[0.03] last:border-b-0`
    : "flex flex-col gap-3 border-b border-black/[0.03] py-4 last:border-b-0 dark:border-white/[0.03]";

  return (
    <div className={`${shell} ${isPaused ? "opacity-60" : ""}`}>
      {/* Name + note; badges (limit reached / expired / paused) sit under the name */}
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-text-main">{key.name}</p>
        {key.note && (
          <p className="truncate text-xs text-text-muted" title={key.note}>{key.note}</p>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {isPaused && (
            <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">Paused</span>
          )}
          <KeyLimitBadge status={key.limitStatus} />
        </div>
      </div>

      {/* Short key (sk-xxxx): ONE line; the eye button opens the full-key modal */}
      <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
        <code className="whitespace-nowrap font-mono text-xs text-text-muted">{shortKey(key.key)}</code>
        <button
          type="button"
          aria-label={`${translate("Show API key")} ${key.name}`}
          onClick={() => onReveal(key)}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
          title={`${translate("Show API key")} ${key.name}`}
        >
          <span className="material-symbols-outlined text-[16px]">visibility</span>
        </button>
      </div>

      {/* Limit: the cap itself, e.g. "$10 / per month"; unlimited keys say so.
          The <lg-only label marks the cell in the stacked card layout (the
          table header covers lg+). The expiry hint lives INSIDE this cell
          (never a 9th grid child). */}
      <div className="flex min-w-0 flex-col">
        <span className="whitespace-nowrap text-xs text-text-muted">
          <span className="mr-1 font-medium text-text-main lg:hidden">{translate("Limit")}</span>
          {cells ? cells.limit : translate("Unlimited")}
        </span>
        {key.limitStatus?.expiresAt && (
          <span className={`whitespace-nowrap text-xs ${key.limitStatus.expired ? "text-red-600 dark:text-red-400" : "text-text-muted"}`}>
            {key.limitStatus.expired ? translate("Expired") : `${translate("Expires")} ${fmtDate(key.limitStatus.expiresAt)}`}
          </span>
        )}
      </div>

      {/* Reset: next automatic reset date; "never" / unlimited show a dash.
          The <lg-only label marks the cell in the stacked card layout. */}
      <span className="whitespace-nowrap text-xs text-text-muted">
        <span className="mr-1 font-medium text-text-main lg:hidden">{translate("Reset")}</span>
        {cells ? (key.limitStatus.resetsAt ? fmtDate(key.limitStatus.resetsAt) : "—") : "—"}
      </span>

      {/* Used: spent in the current period / resets within it (0 resets -> "-").
          The <lg-only label marks the cell in the stacked card layout. */}
      <span className={`whitespace-nowrap text-xs tabular-nums ${cells?.usedColor || "text-text-muted"}`}>
        <span className="mr-1 font-medium text-text-main lg:hidden">{translate("Used")}</span>
        {cells ? cells.used : translate("Unlimited")}
      </span>

      {/* Access: ONE compact line — summary chip opens the drawer */}
      <div className="flex min-w-0 items-center whitespace-nowrap">
        {isRestricted ? (
          <Tooltip text={allowCount > 0 ? (key.access.allow.length > 1 ? key.access.allow.join("\n") : key.access.allow[0]) : undefined}>
            <button
              type="button"
              aria-label={`${translate("Edit access for")} ${key.name}`}
              title={allowCount > 0 ? key.access.allow.join(", ") : undefined}
              onClick={() => onOpenAccess(key)}
              className="flex items-center gap-1 rounded-full bg-brand-500/10 px-2 py-0.5 text-[10px] font-medium text-primary transition-colors hover:bg-brand-500/20"
            >
              {translate("Restricted")} · {allowCount} {translate("models")}
            </button>
          </Tooltip>
        ) : (
          <button
            type="button"
            aria-label={`${translate("Edit access for")} ${key.name}`}
            onClick={() => onOpenAccess(key)}
            className="w-fit rounded-full border border-black/[0.06] px-2 py-0.5 text-[10px] font-medium text-text-muted transition-colors hover:border-brand-500/40 hover:text-primary dark:border-white/10"
          >
            {translate("Unrestricted")}
          </button>
        )}
      </div>

      {/* Created date */}
      <span className="whitespace-nowrap text-xs text-text-muted">
        {new Date(key.createdAt).toLocaleDateString()}
      </span>

      {/* Actions: edit / reset-usage / pause-resume / delete, always visible, right-aligned */}
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          aria-label={`Edit API key ${key.name}`}
          onClick={() => onEdit(key)}
          title="Edit key"
          className="flex size-8 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
        >
          <span className="material-symbols-outlined text-[18px]">edit</span>
        </button>
        {key.limit && (
          <button
            type="button"
            aria-label={`${translate("Reset usage")} ${key.name}`}
            onClick={() => onResetUsage(key)}
            title={translate("Reset usage")}
            className="flex size-8 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
          >
            <span className="material-symbols-outlined text-[18px]">restart_alt</span>
          </button>
        )}
        <Toggle
          size="sm"
          checked={key.isActive ?? true}
          title={isPaused ? `Resume key ${key.name}` : `Pause key ${key.name}`}
          onChange={(checked) => onToggle(key, checked)}
        />
        <button
          type="button"
          aria-label={`Delete API key ${key.name}`}
          onClick={() => onDelete(key.id)}
          title="Delete key"
          className="flex size-8 items-center justify-center rounded-full text-red-500 transition-colors hover:bg-red-500/10"
        >
          <span className="material-symbols-outlined text-[18px]">delete</span>
        </button>
      </div>
    </div>
  );
}

export default function ApiKeysPageClient() {
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [requireApiKey, setRequireApiKey] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyNote, setNewKeyNote] = useState("");
  const [newKeyLimits, setNewKeyLimits] = useState(() => limitFormFromKey(null));
  const [createError, setCreateError] = useState("");
  const [confirmState, setConfirmState] = useState(null);
  const [editKey, setEditKey] = useState(null);
  const [editName, setEditName] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editError, setEditError] = useState("");
  const [editLimits, setEditLimits] = useState(() => limitFormFromKey(null));
  // Access drawer: holds the key id; the live object is derived from `keys`
  // so list edits (add/remove model, toggle) show up immediately.
  const [accessDrawerId, setAccessDrawerId] = useState(null);

  // Reveal modal: the full API key is shown only here, on explicit request.
  const [revealKey, setRevealKey] = useState(null);

  // Toolbar state: text search + status chip.
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  // Client-side local/remote detection (UI hint only, not a security gate).
  const [isRemoteHost, setIsRemoteHost] = useState(false);
  useEffect(() => {
    if (typeof window !== "undefined")
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsRemoteHost(!["localhost", "127.0.0.1", "::1"].includes(window.location.hostname));
  }, []);

  const { copied, copy } = useCopyToClipboard();

  const loadSettings = async () => {
    try {
      const settingsData = await useSettingsStore.getState().fetchSettings();
      if (settingsData) setRequireApiKey(settingsData.requireApiKey || false);
    } catch (error) {
      console.log("Error loading settings:", error);
    }
  };

  const fetchKeys = async () => {
    const res = await fetch("/api/keys");
    if (!res.ok) return [];
    const data = await res.json();
    const list = data.keys || [];
    setKeys(list);
    return list;
  };

  // Initial load only: like the old Endpoint page, auto-provision a default
  // key for first-time users so the gateway works out of the box (requireApiKey
  // defaults true). Later refetches never create.
  const loadKeys = async () => {
    try {
      let existing = await fetchKeys();
      if (existing.length === 0) {
        try {
          const createRes = await fetch("/api/keys", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Default Key" }),
          });
          if (createRes.ok) await fetchKeys();
        } catch { /* fall through to empty render */ }
      }
    } catch (error) {
      console.log("Error fetching keys:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async loader; setState happens after await, not synchronously
    loadKeys();
    loadSettings();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleRequireApiKey = async (value) => {
    try {
      const updated = await useSettingsStore.getState().patchSettings({ requireApiKey: value });
      if (updated) setRequireApiKey(value);
    } catch (error) {
      console.log("Error updating requireApiKey:", error);
    }
  };

  const closeAddModal = () => {
    setShowAddModal(false);
    setNewKeyName("");
    setNewKeyNote("");
    setNewKeyLimits(limitFormFromKey(null));
    setCreateError("");
  };

  const handleCreateKey = async () => {
    if (!newKeyName.trim()) return;
    const invalid = limitFormError(newKeyLimits);
    if (invalid) return setCreateError(invalid);

    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newKeyName, note: newKeyNote, ...limitPayloadFromForm(newKeyLimits) }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        await fetchKeys();
        useNotificationStore.getState().success("API key created");
        closeAddModal();
      } else {
        setCreateError(data.error || "Failed to create key");
      }
    } catch (error) {
      console.log("Error creating key:", error);
      setCreateError("Failed to create key");
    }
  };

  const handleDeleteKey = (id) => {
    setConfirmState({
      title: "Delete API Key",
      message: "Delete this API key?",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/keys/${id}`, { method: "DELETE" });
          if (res.ok) {
            setKeys((prev) => prev.filter((k) => k.id !== id));
            // Closing the reveal modal when its key is gone avoids showing a ghost key.
            setRevealKey((open) => (open?.id === id ? null : open));
            // Closing the drawer when its key is gone avoids editing a ghost.
            setAccessDrawerId((open) => (open === id ? null : open));
          }
        } catch (error) {
          console.log("Error deleting key:", error);
        }
      },
    });
  };

  const handleToggleKey = async (id, isActive) => {
    try {
      const res = await fetch(`/api/keys/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      if (res.ok) {
        setKeys((prev) => prev.map((k) => (k.id === id ? { ...k, isActive } : k)));
      }
    } catch (error) {
      console.log("Error toggling key:", error);
    }
  };

  // Pause/resume from a row: pausing an active key asks for confirmation.
  const handleRowToggle = (key, checked) => {
    if (key.isActive && !checked) {
      setConfirmState({
        title: "Pause API Key",
        subject: key.name,
        message: "This key will stop working immediately but can be resumed later.",
        onConfirm: async () => {
          setConfirmState(null);
          handleToggleKey(key.id, checked);
        },
      });
    } else {
      handleToggleKey(key.id, checked);
    }
  };

  // Reset a key's usage meter: stamps usageResetAt via the API, then the row
  // shows the returned limitStatus (used back to 0) without a full refetch.
  const handleResetUsageKey = (key) => {
    setConfirmState({
      title: "Reset usage",
      subject: key.name,
      message: "Usage for this key is counted from now on. Past requests stay in the usage history.",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/keys/${key.id}/reset-usage`, { method: "POST" });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            setKeys((prev) => prev.map((k) => (k.id === key.id ? { ...k, limitStatus: data.limitStatus } : k)));
          } else {
            console.log("Error resetting key usage:", data.error || res.status);
          }
        } catch (error) {
          console.log("Error resetting key usage:", error);
        }
      },
    });
  };

  // Save a key's access (restricted flag + allow list).
  const handleUpdateKeyAccess = async (id, access) => {
    try {
      const res = await fetch(`/api/keys/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.key) {
        setKeys((prev) => prev.map((k) => (k.id === id ? { ...k, access: data.key.access } : k)));
      } else {
        console.log("Error updating key access:", data.error || res.status);
      }
    } catch (error) {
      console.log("Error updating key access:", error);
    }
  };

  const handleEditKey = (key) => {
    setEditKey(key);
    setEditName(key.name || "");
    setEditNote(key.note || "");
    setEditLimits(limitFormFromKey(key));
    setEditError("");
  };

  // Save the key's editable metadata (name + free-text note) + limits.
  const handleSaveKeyEdit = async () => {
    if (!editKey || !editName.trim()) return;
    const invalid = limitFormError(editLimits);
    if (invalid) return setEditError(invalid);
    try {
      const res = await fetch(`/api/keys/${editKey.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: editName.trim(), note: editNote.trim(), ...limitPayloadFromForm(editLimits) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.key) {
        // Refetch so the usage meter reflects the new limit's period.
        await fetchKeys();
        setEditKey(null);
        setEditError("");
      } else {
        setEditError(data.error || "Failed to save key");
      }
    } catch (error) {
      console.log("Error updating key:", error);
      setEditError("Failed to save key");
    }
  };

  const handleRequestRestrict = (key) => {
    setConfirmState({
      title: "Restrict API Key",
      subject: key.name,
      message: "It will only be able to call the combos and models you add. Until you add one, it can call nothing.",
      onConfirm: async () => {
        setConfirmState(null);
        handleUpdateKeyAccess(key.id, { restricted: true, allow: key.access?.allow || [] });
      },
    });
  };

  // Live key object for the drawer (falls back to null once deleted).
  const accessDrawerKey = useMemo(
    () => (accessDrawerId ? keys.find((k) => k.id === accessDrawerId) || null : null),
    [accessDrawerId, keys]
  );

  const filteredKeys = useMemo(
    () => filterApiKeys(keys, { query, status: statusFilter }),
    [keys, query, statusFilter]
  );
  const hasKeys = keys.length > 0;

  const counts = useMemo(() => {
    const byStatus = { all: keys.length, active: 0, paused: 0, restricted: 0 };
    for (const k of keys) {
      if (matchesStatus(k, "active")) byStatus.active += 1;
      if (matchesStatus(k, "paused")) byStatus.paused += 1;
      if (matchesStatus(k, "restricted")) byStatus.restricted += 1;
    }
    return byStatus;
  }, [keys]);

  if (loading) {
    return (
      <div className="flex flex-col gap-8">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-semibold text-text-main">
            <span className="material-symbols-outlined text-primary">vpn_key</span>
            API Keys
          </h1>
          <p className="mt-1 text-sm text-text-muted">Manage the keys clients use to call this gateway</p>
        </div>
        <Button icon="add" onClick={() => setShowAddModal(true)}>
          Create Key
        </Button>
      </div>

      {/* Security banner */}
      <Card className="lg-pane">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={`material-symbols-outlined shrink-0 ${requireApiKey ? "text-green-600 dark:text-green-400" : "text-amber-600 dark:text-amber-400"}`}
              aria-hidden="true"
            >
              {requireApiKey ? "lock" : "lock_open"}
            </span>
            <div className="min-w-0">
              <p className="font-medium">Require API key</p>
              <p className={`text-sm ${requireApiKey ? "text-green-600 dark:text-green-400" : "text-amber-600 dark:text-amber-400"}`}>
                {requireApiKey
                  ? "Protected · requests without a valid key are rejected"
                  : "Unprotected · anyone can call this endpoint"}
              </p>
            </div>
          </div>
          <Toggle
            checked={requireApiKey}
            onChange={() => handleRequireApiKey(!requireApiKey)}
          />
        </div>
        {isRemoteHost && !requireApiKey && (
          <div className="mt-3">
            <SecurityWarning message="Endpoint is exposed without an API key." />
          </div>
        )}
      </Card>

      {/* Toolbar: search + status chips */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full sm:max-w-xs">
          <Input
            id="api-keys-search"
            type="search"
            icon="search"
            placeholder="Search keys…"
            aria-label="Search keys"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter keys by status">
          {STATUS_CHIPS.map((chip) => {
            const active = statusFilter === chip.value;
            return (
              <button
                key={chip.value}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(chip.value)}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-brand-500/40 bg-brand-500/10 text-primary"
                    : "border-border bg-surface-2 text-text-muted hover:text-text-main"
                }`}
              >
                {chip.label}
                <span className="tabular-nums opacity-70">{counts[chip.value]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Key list */}
      {!hasKeys ? (
        <Card className="lg-pane">
          <div className="py-12 text-center">
            <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
              <span className="material-symbols-outlined text-[32px]">vpn_key</span>
            </div>
            <p className="mb-1 font-medium text-text-main">No API keys yet</p>
            <p className="mb-4 text-sm text-text-muted">Create your first API key to get started</p>
            <Button icon="add" onClick={() => setShowAddModal(true)}>
              Create Key
            </Button>
          </div>
        </Card>
      ) : filteredKeys.length === 0 ? (
        <Card className="lg-pane">
          <div className="py-10 text-center">
            <span className="material-symbols-outlined mb-2 text-[32px] text-text-muted" aria-hidden="true">search_off</span>
            <p className="text-sm text-text-muted">No keys match your search</p>
            <Button
              variant="ghost"
              size="sm"
              className="mt-3"
              onClick={() => { setQuery(""); setStatusFilter("all"); }}
            >
              Clear filters
            </Button>
          </div>
        </Card>
      ) : (
        <Card className="lg-pane">
          {/* lg+: aligned 8-column table; below lg: stacked cards */}
          <div className="hidden min-w-[1000px] lg:block">
            <div className={`${ROW_GRID} items-center gap-x-4 border-b border-border px-4 py-2.5 text-xs font-medium text-text-muted`}>
              <span>Name</span>
              <span>Key</span>
              <span>{translate("Limit")}</span>
              <span>{translate("Reset")}</span>
              <span>{translate("Used")}</span>
              <span>Access</span>
              <span>Created</span>
              <span className="text-right">Actions</span>
            </div>
            {filteredKeys.map((key) => (
              <ApiKeyRow
                key={key.id}
                apiKeyProp={key}
                layout="grid"
                onReveal={setRevealKey}
                onEdit={handleEditKey}
                onToggle={handleRowToggle}
                onDelete={handleDeleteKey}
                onResetUsage={handleResetUsageKey}
                onOpenAccess={(k) => setAccessDrawerId(k.id)}
              />
            ))}
          </div>
          <div className="flex flex-col lg:hidden">
            {filteredKeys.map((key) => (
              <ApiKeyRow
                key={key.id}
                apiKeyProp={key}
                layout="card"
                onReveal={setRevealKey}
                onEdit={handleEditKey}
                onToggle={handleRowToggle}
                onDelete={handleDeleteKey}
                onResetUsage={handleResetUsageKey}
                onOpenAccess={(k) => setAccessDrawerId(k.id)}
              />
            ))}
          </div>
        </Card>
      )}

      {/* Reveal modal: the only place the full key is shown, with copy + close */}
      <Modal
        isOpen={!!revealKey}
        title={revealKey ? `${translate("Show API key")} · ${revealKey.name}` : ""}
        onClose={() => setRevealKey(null)}
        size="sm"
      >
        {revealKey && (
          <div className="flex flex-col gap-4">
            <code
              className="block select-all break-all rounded-xl bg-black/[0.04] p-3 font-mono text-xs text-text-main dark:bg-white/[0.06]"
            >
              {revealKey.key}
            </code>
            <div className="flex gap-2">
              <Button
                icon={copied === revealKey.id ? "check" : "content_copy"}
                onClick={() => copy(revealKey.key, revealKey.id)}
                fullWidth
              >
                {copied === revealKey.id ? "Copied" : translate("Copy")}
              </Button>
              <Button variant="ghost" fullWidth onClick={() => setRevealKey(null)}>
                {translate("Close")}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Access drawer: live key object derived from `keys` so edits show immediately */}
      <Drawer
        isOpen={!!accessDrawerKey}
        onClose={() => setAccessDrawerId(null)}
        title={accessDrawerKey ? `${translate("Access restrictions")} · ${accessDrawerKey.name}` : ""}
        width="md"
      >
        {accessDrawerKey && (
          <KeyAccessControls
            apiKey={accessDrawerKey}
            onChange={(access) => handleUpdateKeyAccess(accessDrawerKey.id, access)}
            onRequestRestrict={() => handleRequestRestrict(accessDrawerKey)}
          />
        )}
      </Drawer>

      {/* Create Key Modal — name + note + limits in one step */}
      <Modal
        isOpen={showAddModal}
        title="Create API Key"
        onClose={closeAddModal}
      >
        <div className="flex flex-col gap-4">
          <Input
            label="Key Name"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Production Key"
            maxLength={API_KEY_NAME_MAX_LENGTH}
            required
          />
          <KeyNoteField id="new-key-note" value={newKeyNote} onChange={(e) => setNewKeyNote(e.target.value)} />
          <div className="border-t border-black/5 pt-4 dark:border-white/10">
            <KeyLimitFields idPrefix="new-key" value={newKeyLimits} onChange={(v) => { setNewKeyLimits(v); setCreateError(""); }} />
          </div>
          {createError && <p className="text-xs text-red-500">{createError}</p>}
          <div className="flex gap-2">
            <Button onClick={handleCreateKey} fullWidth disabled={!newKeyName.trim()}>
              Create
            </Button>
            <Button onClick={closeAddModal} variant="ghost" fullWidth>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit Key Modal */}
      <Modal
        isOpen={!!editKey}
        title="Edit API Key"
        onClose={() => setEditKey(null)}
      >
        <div className="flex flex-col gap-4">
          <Input
            label="Key Name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="Production Key"
            maxLength={API_KEY_NAME_MAX_LENGTH}
            required
          />
          <KeyNoteField id="key-note" value={editNote} onChange={(e) => setEditNote(e.target.value)} />
          <div className="border-t border-black/5 pt-4 dark:border-white/10">
            <KeyLimitFields idPrefix="edit-key" value={editLimits} onChange={(v) => { setEditLimits(v); setEditError(""); }} />
          </div>
          {editError && <p className="text-xs text-red-500">{editError}</p>}
          <div className="flex gap-2">
            <Button onClick={handleSaveKeyEdit} fullWidth disabled={!editName.trim()}>
              Save
            </Button>
            <Button onClick={() => setEditKey(null)} variant="ghost" fullWidth>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirm Modal (Pause / Delete / Restrict) */}
      <ConfirmModal
        isOpen={!!confirmState}
        subject={confirmState?.subject}
        onClose={() => setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        variant="danger"
      />
    </div>
  );
}
