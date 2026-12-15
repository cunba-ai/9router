"use client";

// Standalone API-keys management page (/dashboard/api-keys). Owns the full
// key lifecycle: create (name + note + limits in one step), reveal/copy,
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
import { KeyLimitBadge, KeyLimitMeter } from "../endpoint/components/KeyLimitStatus";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useNotificationStore } from "@/store/notificationStore";
import useSettingsStore from "@/store/settingsStore";
import { translate } from "@/i18n/runtime";
import { API_KEY_NAME_MAX_LENGTH } from "@/shared/constants/apiKeys.js";
import { filterApiKeys, matchesStatus, API_KEY_STATUS_FILTERS } from "./filterKeys";

// One source for the chip values (filterKeys.js); only the labels live here.
const STATUS_CHIP_LABELS = { all: "All", active: "Active", paused: "Paused", restricted: "Restricted" };
const STATUS_CHIPS = API_KEY_STATUS_FILTERS.map((value) => ({ value, label: STATUS_CHIP_LABELS[value] }));

// 6 columns: Name | Key | Status (incl. limits) | Access | Created | Actions
const ROW_GRID = "grid grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1.35fr)_minmax(150px,1.1fr)_minmax(0,0.7fr)_auto]";

const maskKey = (fullKey) => {
  if (!fullKey || fullKey.length <= 10) return fullKey || "";
  return fullKey.slice(0, 6) + "•".repeat(fullKey.length - 10) + fullKey.slice(-4);
};

// One row (lg grid) or card (below lg) for a single key. Module-level so a
// parent re-render (search keystroke, copied flash, confirm open) does not
// remount every row. The access cell is a summary chip only — editing happens
// in the drawer. Actions, reveal and copy are ALWAYS visible.
function ApiKeyRow({ apiKeyProp: key, layout, revealed, copied, copy, onToggleVisibility, onEdit, onToggle, onDelete, onResetUsage, onAccessChange, onRequestRestrict, onOpenAccess }) {
  const isPaused = key.isActive === false;
  const isRestricted = key.access?.restricted === true;
  const allowCount = key.access?.allow?.length || 0;
  const shell = layout === "grid"
    ? `${ROW_GRID} items-center gap-x-4 border-b border-black/[0.03] px-4 py-3.5 dark:border-white/[0.03] last:border-b-0`
    : "flex flex-col gap-3 border-b border-black/[0.03] py-4 last:border-b-0 dark:border-white/[0.03]";

  return (
    <div className={`${shell} ${isPaused ? "opacity-60" : ""}`}>
      {/* Name + note; the paused pill moved to the Status cell */}
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-text-main">{key.name}</p>
        {key.note && (
          <p className="truncate text-xs text-text-muted" title={key.note}>{key.note}</p>
        )}
      </div>

      {/* Masked key: ONE line, never wrapped, never ellipsized; reveal/copy right after */}
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <code className={`${revealed ? "break-all" : "whitespace-nowrap"} font-mono text-xs text-text-muted`}>
            {revealed ? key.key : maskKey(key.key)}
          </code>
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label={revealed ? `${translate("Hide API key")} ${key.name}` : `${translate("Show API key")} ${key.name}`}
            onClick={() => onToggleVisibility(key.id)}
            className="flex size-7 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
            title={revealed ? `${translate("Hide API key")} ${key.name}` : `${translate("Show API key")} ${key.name}`}
          >
            <span className="material-symbols-outlined text-[16px]">{revealed ? "visibility_off" : "visibility"}</span>
          </button>
          <button
            type="button"
            aria-label={`${translate("Copy API key")} ${key.name}`}
            onClick={() => copy(key.key, key.id)}
            className="flex size-7 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
          >
            <span className="material-symbols-outlined text-[16px]">{copied === key.id ? "check" : "content_copy"}</span>
          </button>
        </div>
      </div>

      {/* Status (incl. limits): never empty */}
      <div className="flex w-full min-w-0 flex-col items-start gap-1">
        {isPaused && (
          <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">Paused</span>
        )}
        <KeyLimitBadge status={key.limitStatus} />
        {key.limitStatus ? (
          <KeyLimitMeter status={key.limitStatus} />
        ) : (
          !isPaused && <span className="text-xs text-text-muted">{translate("Unlimited")}</span>
        )}
      </div>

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

  // Reveal state per key id; newly created keys are auto-revealed once.
  const [visibleKeys, setVisibleKeys] = useState(new Set());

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
        // Efficiency win: the fresh key is revealed in the list immediately
        // (the id comes back from POST), so no second "copy it now" modal.
        if (data.id) {
          setVisibleKeys((prev) => {
            const next = new Set(prev);
            next.add(data.id);
            return next;
          });
        }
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
            setVisibleKeys((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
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

  const toggleKeyVisibility = (keyId) => {
    setVisibleKeys((prev) => {
      const next = new Set(prev);
      if (next.has(keyId)) next.delete(keyId);
      else next.add(keyId);
      return next;
    });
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
          {/* lg+: aligned 6-column table; below lg: stacked cards */}
          <div className="hidden min-w-[880px] lg:block">
            <div className={`${ROW_GRID} items-center gap-x-4 border-b border-border px-4 pb-2 text-xs font-medium text-text-muted`}>
              <span>Name</span>
              <span>Key</span>
              <span>Status</span>
              <span>Access</span>
              <span>Created</span>
              <span className="text-right">Actions</span>
            </div>
            {filteredKeys.map((key) => (
              <ApiKeyRow
                key={key.id}
                apiKeyProp={key}
                layout="grid"
                revealed={visibleKeys.has(key.id)}
                copied={copied}
                copy={copy}
                onToggleVisibility={toggleKeyVisibility}
                onEdit={handleEditKey}
                onToggle={handleRowToggle}
                onDelete={handleDeleteKey}
                onResetUsage={handleResetUsageKey}
                onAccessChange={handleUpdateKeyAccess}
                onRequestRestrict={handleRequestRestrict}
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
                revealed={visibleKeys.has(key.id)}
                copied={copied}
                copy={copy}
                onToggleVisibility={toggleKeyVisibility}
                onEdit={handleEditKey}
                onToggle={handleRowToggle}
                onDelete={handleDeleteKey}
                onResetUsage={handleResetUsageKey}
                onAccessChange={handleUpdateKeyAccess}
                onRequestRestrict={handleRequestRestrict}
                onOpenAccess={(k) => setAccessDrawerId(k.id)}
              />
            ))}
          </div>
        </Card>
      )}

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
