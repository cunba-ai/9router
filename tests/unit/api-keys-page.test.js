// Standalone API-keys page (/dashboard/api-keys): the pure filter helper is
// exercised directly; the React components are asserted at the source level,
// in the style of provider-switch-ui.test.js.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { filterApiKeys } from "@/app/(dashboard)/dashboard/api-keys/filterKeys.js";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf-8");
const clientSource = read("../../src/app/(dashboard)/dashboard/api-keys/ApiKeysPageClient.js");
const pageSource = read("../../src/app/(dashboard)/dashboard/api-keys/page.js");
const sidebarSource = read("../../src/shared/components/Sidebar.js");
const endpointSource = read("../../src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js");

const LOCALES = [
  "ar", "bn", "cs", "da", "de", "el", "es", "fa", "fi", "fr", "he", "hi", "hu",
  "id", "it", "ja", "km", "ko", "nl", "no", "pl", "pt-BR", "pt-PT", "ro", "ru",
  "sv", "th", "tl", "tr", "uk", "ur", "vi", "zh-CN", "zh-TW",
];

// Representative set of the literals this feature added (the full manifest of
// 14 is merged into all 34 dictionaries; a subset keeps the test readable).
const NEW_LITERALS = [
  "Manage the keys clients use to call this gateway",
  "Protected · requests without a valid key are rejected",
  "Unprotected · anyone can call this endpoint",
  "Unrestricted",
  "Search keys…",
  "Filter keys by status",
  "No keys match your search",
  "Clear filters",
  "API key created",
  "Restrict API Key",
  "Edit API Key",
  "Copy API key",
  "Edit key",
  "Delete key",
  "Limits",
  "Access",
  "Actions",
  "Key",
  "Show API key",
  "Hide API key",
  "Note",
  "Delete this API key?",
  "Failed to create key",
  "Failed to save key",
  "Unlimited",
  "models",
  "Access restrictions",
  "Allowed models",
  "Add model",
  "When restricted, this key can only call the models listed below.",
  "Edit access for",
];

const key = (extra = {}) => ({
  id: "k1",
  name: "Production Key",
  note: "for the web app",
  isActive: true,
  access: { restricted: false, allow: [] },
  ...extra,
});

describe("filterApiKeys", () => {
  it("returns everything for an empty query and the all status", () => {
    const keys = [key(), key({ id: "k2", name: "Test" })];
    expect(filterApiKeys(keys, { query: "", status: "all" })).toEqual(keys);
    expect(filterApiKeys(keys, {})).toEqual(keys);
    expect(filterApiKeys(keys)).toEqual(keys);
  });

  it("matches by name", () => {
    const keys = [key(), key({ id: "k2", name: "CI Token" })];
    expect(filterApiKeys(keys, { query: "CI", status: "all" }).map((k) => k.id)).toEqual(["k2"]);
  });

  it("matches by note", () => {
    const keys = [key(), key({ id: "k2", name: "Other", note: "ci pipeline" })];
    expect(filterApiKeys(keys, { query: "pipeline", status: "all" }).map((k) => k.id)).toEqual(["k2"]);
  });

  it("is case-insensitive", () => {
    const keys = [key({ name: "PRODUCTION" })];
    expect(filterApiKeys(keys, { query: "production", status: "all" })).toHaveLength(1);
    expect(filterApiKeys(keys, { query: "PRODUCT", status: "all" })).toHaveLength(1);
  });

  it("filters paused keys", () => {
    const keys = [key(), key({ id: "k2", isActive: false })];
    expect(filterApiKeys(keys, { query: "", status: "paused" }).map((k) => k.id)).toEqual(["k2"]);
  });

  it("filters restricted keys", () => {
    const keys = [key(), key({ id: "k2", access: { restricted: true, allow: [] } })];
    expect(filterApiKeys(keys, { query: "", status: "restricted" }).map((k) => k.id)).toEqual(["k2"]);
  });

  it("the active filter excludes paused keys", () => {
    const keys = [key(), key({ id: "k2", isActive: false })];
    expect(filterApiKeys(keys, { query: "", status: "active" }).map((k) => k.id)).toEqual(["k1"]);
  });

  it("combines query and status", () => {
    const keys = [
      key({ name: "Alpha" }),
      key({ id: "k2", name: "Alpha paused", isActive: false }),
      key({ id: "k3", name: "Beta" }),
    ];
    const got = filterApiKeys(keys, { query: "alpha", status: "active" });
    expect(got.map((k) => k.id)).toEqual(["k1"]);
  });

  it("returns [] when nothing matches", () => {
    expect(filterApiKeys([key()], { query: "zzz", status: "all" })).toEqual([]);
  });
});

describe("api-keys page wiring", () => {
  it("renders the client directly, without a Suspense boundary", () => {
    expect(pageSource).toContain("<ApiKeysPageClient />");
    expect(pageSource).not.toContain("<Suspense");
  });

  it("talks to the keys API (GET/POST/PUT/DELETE) and toggles requireApiKey via the settings store", () => {
    expect(clientSource).toContain('fetch("/api/keys")');
    expect(clientSource).toContain('method: "POST"');
    expect(clientSource).toContain("JSON.stringify({ name: newKeyName, note: newKeyNote");
    expect(clientSource).toContain("fetch(`/api/keys/${id}`, { method: \"DELETE\" })");
    expect(clientSource).toContain("fetch(`/api/keys/${editKey.id}`");
    expect(clientSource).toContain("useSettingsStore.getState().fetchSettings()");
    expect(clientSource).toContain("useSettingsStore.getState().patchSettings({ requireApiKey: value })");
    // no raw settings traffic from the page
    expect(clientSource).not.toContain('fetch("/api/settings"');
  });

  it("auto-provisions a Default Key once on the initial load when the list is empty", () => {
    const load = clientSource.match(/const loadKeys = async \(\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(load).toBeDefined();
    expect(load).toContain('JSON.stringify({ name: "Default Key" })');
    // only the initial mount effect provisions; later refetches go through fetchKeys
    const mount = clientSource.match(/useEffect\(\(\) => \{[\s\S]*?loadKeys\(\);[\s\S]*?\}\);/)?.[0];
    expect(mount).toContain("loadKeys()");
    expect(mount).not.toContain("handleCreateKey");
    // the Default Key POST lives only inside loadKeys, not in fetchKeys
    const fetchFn = clientSource.match(/const fetchKeys = async \(\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(fetchFn).toBeDefined();
    expect(fetchFn).not.toContain("Default Key");
  });

  it("shows reveal/copy controls and never hover-gates the row actions", () => {
    expect(clientSource).toContain("{revealed ? \"visibility_off\" : \"visibility\"}");
    expect(clientSource).toContain("{copied === key.id ? \"check\" : \"content_copy\"}");
    // hover-gating used opacity-0 + group-hover on the old endpoint rows
    expect(clientSource).not.toContain("sm:opacity-0");
    expect(clientSource).not.toContain("group-hover:opacity-100");
    expect(clientSource).toContain("aria-label={`Edit API key ${key.name}`}");
    expect(clientSource).toContain("aria-label={`Delete API key ${key.name}`}");
  });

  it("builds reveal/copy labels from translatable prefixes plus the key name", () => {
    expect(clientSource).toContain('translate("Hide API key")');
    expect(clientSource).toContain('translate("Show API key")');
    expect(clientSource).toContain('translate("Copy API key")');
    expect(clientSource).not.toContain("aria-label={revealed ? `Hide API key ${key.name}`");
  });

  it("renders ApiKeyRow from module level so parent re-renders do not remount rows", () => {
    // the row component is declared before the page component and receives
    // its collaborators as props (no closure over parent state)
    const rowPos = clientSource.indexOf("function ApiKeyRow(");
    const pagePos = clientSource.indexOf("export default function ApiKeysPageClient()");
    expect(rowPos).toBeGreaterThan(-1);
    expect(pagePos).toBeGreaterThan(rowPos);
    expect(clientSource).toContain("onToggleVisibility={toggleKeyVisibility}");
    expect(clientSource).toContain("onAccessChange={handleUpdateKeyAccess}");
    expect(clientSource).toContain("revealed={visibleKeys.has(key.id)}");
  });

  it("wires the row delete button to the real delete confirm (not restrict)", () => {
    const row = clientSource.match(/function ApiKeyRow\([\s\S]*?\n}\n\nexport default/)?.[0];
    expect(row).toBeDefined();
    expect(row).toContain("onDelete");
    expect(row).not.toContain('onRequestRestrict(key, "delete")');
    // parent passes the dedicated handler to both layouts
    const page = clientSource.slice(clientSource.indexOf("export default function ApiKeysPageClient()"));
    expect(page.match(/onDelete={handleDeleteKey}/g)?.length).toBe(2);
    expect(page).toContain("onRequestRestrict={handleRequestRestrict}");
  });

  it("renders a compact 6-column row with a single-line key", () => {
    // Six tracks, the last being the auto-sized actions track. Pin the SHAPE only:
    // widths and units (fr / px minimums) are a tuning knob that changed several
    // times in review to stop columns overlapping.
    const rowGrid = clientSource.match(/const ROW_GRID = "([^"]+)"/)?.[1] ?? "";
    expect(rowGrid).toContain("grid-cols-[");
    const template = rowGrid.match(/grid-cols-\[([^\]]+)\]/)?.[1] ?? "";
    expect(template.split("_")).toHaveLength(6);
    expect(template.endsWith("_auto")).toBe(true);
    // header: 6 columns, no separate Limits header
    const header = clientSource.match(/<span>Name<\/span>[\s\S]*?<span className="text-right">Actions<\/span>/)?.[0];
    expect(header).toBeDefined();
    expect(header).toContain("<span>Key</span>");
    expect(header).toContain("<span>Status</span>");
    expect(header).toContain("<span>Access</span>");
    expect(header).not.toContain("<span>Limits</span>");
    // the key code never wraps
    // masked: one line; revealed: the full key wraps (it is longer than the column
    // and must not be clipped — revealing exists to read the whole key)
    expect(clientSource).toContain(
      'className={`${revealed ? "break-all" : "whitespace-nowrap"} font-mono text-xs text-text-muted`}'
    );
    expect(clientSource).not.toContain('className="whitespace-nowrap font-mono text-xs text-text-muted"');
    expect(clientSource).not.toContain("break-all font-mono");
  });

  it("shows a status cell that is never empty", () => {
    expect(clientSource).toContain("Unlimited");
    // paused pill lives in the status cell now
    expect(clientSource).toContain(">Paused</span>");
    // badge + meter stay reused in the same cell
    const row = clientSource.match(/function ApiKeyRow\([\s\S]*?\n}\n\nexport default/)?.[0];
    expect(row).toContain("<KeyLimitBadge status={key.limitStatus} />");
    expect(row).toContain("<KeyLimitMeter status={key.limitStatus} />");
  });

  it("keeps the row one line high: access is a chip, not the inline controls", () => {
    const row = clientSource.match(/function ApiKeyRow\([\s\S]*?\n}\n\nexport default/)?.[0];
    expect(row).not.toContain("<KeyAccessControls");
    expect(row).toContain("onOpenAccess(key)");
    expect(row).toContain("translate(\"Restricted\")} · {allowCount} {translate(\"models\")}");
    // hover lists every allowed model
    expect(row).toContain("Tooltip");
    expect(row).toContain('key.access.allow.join("\\n")');
    expect(row).toContain('key.access.allow.join(", ")');
    expect(row).toContain('translate("Edit access for")');
    // the old warning sentence is gone from the whole client
    expect(clientSource).not.toContain("No combos or models allowed");
  });

  it("manages access in a drawer fed by live key state", () => {
    expect(clientSource).toContain('import Drawer from "@/shared/components/Drawer";');
    expect(clientSource).toContain("accessDrawerId");
    // live object derived from keys so edits refresh the drawer
    expect(clientSource).toContain("keys.find((k) => k.id === accessDrawerId)");
    expect(clientSource).toContain('translate("Access restrictions")');
    // drawer closes when its key is deleted
    expect(clientSource).toContain("setAccessDrawerId((open) => (open === id ? null : open))");
    // the drawer body is the rewritten KeyAccessControls (drawer layout)
    const kac = read("../../src/app/(dashboard)/dashboard/endpoint/components/KeyAccessControls.js");
    expect(kac).toContain("Allowed models");
    expect(kac).toContain("<ModelSelectModal");
    expect(kac).toContain('fetch("/api/providers")');
    expect(kac).toContain('fetch("/api/models/alias")');
    expect(kac).toContain("addedModelValues={access.allow}");
    expect(kac).toContain("closeOnSelect={false}");
    expect(kac).toContain('title={`Allowed for "${apiKey.name}"`}');
    // zero-allow branch shows only the count, never the warning sentence
    expect(kac).not.toContain("No combos or models allowed");
    expect(kac).toContain("0 {translate(\"models\")}");
    expect(kac).toContain("Add model");
    expect(kac).toContain("When restricted, this key can only call the models listed below.");
  });

  it("shares one Note field between the create and edit modals", () => {
    expect(clientSource).toContain("<KeyNoteField id=\"new-key-note\" value={newKeyNote}");
    expect(clientSource).toContain("<KeyNoteField id=\"key-note\" value={editNote}");
    expect(clientSource).not.toContain('rows={3}');
  });

  it("creates in one step (note field) and auto-reveals the new key", () => {
    const create = clientSource.match(/const handleCreateKey = async \(\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(create).toBeDefined();
    expect(create).toContain("note: newKeyNote");
    expect(create).toContain("next.add(data.id)");
    expect(clientSource).toContain('id="new-key-note"');
    expect(clientSource).not.toContain('title="API Key Created"');
    // the shared Note field owns the counter/maxLength
    expect(clientSource).toContain('import KeyNoteField from "../endpoint/components/KeyNoteField";');
    const noteField = read("../../src/app/(dashboard)/dashboard/endpoint/components/KeyNoteField.js");
    expect(noteField).toContain("API_KEY_NOTE_MAX_LENGTH");
  });

  it("reflects requireApiKey state in the security banner", () => {
    expect(clientSource).toContain("Protected · requests without a valid key are rejected");
    expect(clientSource).toContain("Unprotected · anyone can call this endpoint");
    expect(clientSource).toContain("isRemoteHost && !requireApiKey");
    expect(clientSource).toContain('message="Endpoint is exposed without an API key."');
  });

  it("renders filter chips with live counts", () => {
    expect(clientSource).toContain("aria-pressed={active}");
    expect(clientSource).toContain("{counts[chip.value]}");
    // chips derive from the single source in filterKeys.js
    expect(clientSource).toContain("API_KEY_STATUS_FILTERS.map");
    expect(clientSource).toContain('all: "All", active: "Active", paused: "Paused", restricted: "Restricted"');
    // counts reuse the shared predicate
    expect(clientSource).toContain("matchesStatus(k, \"active\")");
    expect(clientSource).toContain("matchesStatus(k, \"paused\")");
    expect(clientSource).toContain("matchesStatus(k, \"restricted\")");
  });

  it("keeps the empty state and the no-match state distinct", () => {
    expect(clientSource).toContain("No API keys yet");
    expect(clientSource).toContain("No keys match your search");
    // the no-match card offers clearing the filters; the empty one does not
    const noMatch = clientSource.slice(clientSource.indexOf("No keys match your search"));
    expect(noMatch).toContain("Clear filters");
  });
});

describe("sidebar navigation", () => {
  it("lists the standalone api-keys entry right after Endpoint", () => {
    const nav = sidebarSource.match(/const navItems = \[[\s\S]*?\n\];/)?.[0];
    expect(nav).toContain('{ href: "/dashboard/api-keys", label: "API Keys", icon: "vpn_key" }');
    const endpointPos = nav.indexOf('"/dashboard/endpoint"');
    const apiKeysPos = nav.indexOf('"/dashboard/api-keys"');
    expect(apiKeysPos).toBeGreaterThan(endpointPos);
    expect(nav).toContain('label: "Endpoint"');
    expect(nav).not.toContain("Endpoint & Key");
  });
});

describe("endpoint page cleanup", () => {
  it("no longer manages API keys", () => {
    expect(endpointSource).not.toContain("{/* API Keys */}");
    expect(endpointSource).not.toContain("handleCreateKey");
    expect(endpointSource).not.toContain("KeyLimitFields");
    expect(endpointSource).not.toContain('title="Create API Key"');
    expect(endpointSource).not.toContain('title="Edit API Key"');
    expect(endpointSource).not.toContain('title="API Key Created"');
  });

  it("still owns the endpoint card and the EasyTier section", () => {
    expect(endpointSource).toContain("{/* Endpoint Card */}");
    expect(endpointSource).toContain("<EasyTierRow />");
    expect(endpointSource).toContain('fetch("/api/tunnel/status"');
  });
});

describe("api-keys page translations", () => {
  it.each(LOCALES)("covers every new literal in %s", (locale) => {
    const dict = JSON.parse(read(`../../public/i18n/literals/${locale}.json`));
    for (const literal of NEW_LITERALS) {
      expect(dict, `${locale}: missing "${literal}"`).toHaveProperty(literal);
      expect(dict[literal].trim()).not.toBe("");
    }
  });

  it.each(["zh-CN", "zh-TW"])("translates the main labels into %s", (locale) => {
    const dict = JSON.parse(read(`../../public/i18n/literals/${locale}.json`));
    for (const literal of ["Manage the keys clients use to call this gateway", "Search keys…", "Clear filters", "Restrict API Key", "Edit API Key"]) {
      expect(dict[literal]).not.toBe(literal);
    }
  });
});
