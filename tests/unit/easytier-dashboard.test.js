import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf-8");

const pageSource = read("../../src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js");
const rowSource = read("../../src/app/(dashboard)/dashboard/endpoint/components/EasyTierRow.js");
const modalSource = read("../../src/app/(dashboard)/dashboard/endpoint/components/EasyTierModal.js");

const LOCALES = [
  "ar", "bn", "cs", "da", "de", "el", "es", "fa", "fi", "fr", "he", "hi", "hu",
  "id", "it", "ja", "km", "ko", "nl", "no", "pl", "pt-BR", "pt-PT", "ro", "ru",
  "sv", "th", "tl", "tr", "uk", "ur", "vi", "zh-CN", "zh-TW",
];

// Every user-visible literal introduced by the EasyTier row/modal plus the
// reused shared labels ("Running", "Error", "Cancel", "Retry").
const LITERALS = [
  "EasyTier Networking",
  "Join this machine to an EasyTier virtual network so other members can reach this server by its virtual IP.",
  "EasyTier is not installed on this host.",
  "Not Installed",
  "Starting...",
  "Enable EasyTier",
  "Stop Networking",
  "Edit Configuration",
  "Virtual IP",
  "Waiting for IP assignment. The network needs an online node with a static IP.",
  "Other members can reach this service at",
  "Hostname",
  "Node ID",
  "Version",
  "Uptime",
  "Network Members",
  "No other members online yet.",
  "Direct",
  "Relay",
  "via",
  "Could not read the networking status. Retrying...",
  "easytier-core exited unexpectedly",
  "Failed to start easytier-core",
  "easytier-core did not become ready in time",
  "EasyTier networking error",
  "EasyTier needs permission to create a virtual network adapter",
  "Docker: add NET_ADMIN to cap_add and /dev/net/tun to devices for the 9router container.",
  "Otherwise run sudo setcap cap_net_admin,cap_net_raw+ep on the easytier-core binary.",
  "Copy virtual IP",
  "Copy access URL",
  "Enable EasyTier Networking",
  "Edit EasyTier Configuration",
  "Relay Server(s)",
  "One per line or separated by commas.",
  "Network Name",
  "Network Password",
  "Saved. Leave blank to keep.",
  "Node Name",
  "Shown to other members. Defaults to this machine's name.",
  "Automatic (DHCP)",
  "Leave blank for automatic assignment, or set a static address such as 10.147.33.10.",
  "Save and Start",
  "Save and Restart",
  "Show password",
  "Hide password",
  "Stop EasyTier Networking?",
  "Other members will no longer be able to reach this server through the virtual network.",
  "EasyTier networking started",
  "EasyTier networking stopped",
  "Configuration saved",
  "Network request failed",
  "Enter at least one relay server.",
  "Use addresses like tcp://host:port (port is required).",
  "At most 16 relay servers.",
  "Network name is required.",
  "Network name is too long (max 128 characters).",
  "Network password is required.",
  "Network password is too long (max 256 characters).",
  "Node name is too long (max 64 characters).",
  "Enter an IPv4 address such as 10.147.33.10 or 10.147.33.10/24.",
  "Running",
  "Error",
  "Cancel",
  "Retry",
];

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const assertTranslation = (locale, dict, literal) => {
  const value = dict[literal];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${locale}: missing or empty translation for: ${literal}`);
  }
  if (literal.length > 20 && value.trim() === literal) {
    throw new Error(`${locale}: translation identical to English (>20 chars): ${literal}`);
  }
};

describe("EasyTier dashboard row", () => {
  it("is rendered inside the API Endpoint card after the Tailscale row", () => {
    expect(pageSource).toContain('import EasyTierRow from "./components/EasyTierRow";');
    const rowsStart = pageSource.indexOf("{/* Endpoint rows */}");
    const gate = pageSource.indexOf("{/* Pre-enable security gate banner */}");
    expect(rowsStart).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(rowsStart);
    const card = pageSource.slice(rowsStart, gate);
    const tailscale = card.indexOf("{/* Tailscale */}");
    const easytier = card.indexOf("{/* EasyTier Networking */}");
    expect(tailscale).toBeGreaterThan(-1);
    expect(easytier).toBeGreaterThan(tailscale);
    expect(card.slice(easytier)).toContain("<EasyTierRow />");
  });

  it("implements the status/start/stop/config flow", () => {
    expect(rowSource).toContain('"/api/easytier/status"');
    expect(rowSource).toContain('"/api/easytier/start"');
    expect(rowSource).toContain('"/api/easytier/stop"');
    expect(rowSource).toContain('"/api/easytier/config"');
    expect(rowSource).toContain('{ cache: "no-store" }');
    expect(rowSource).toContain('"Content-Type": "application/json"');
    expect(rowSource).toContain("STATUS_POLL_FAST_MS");
    expect(rowSource).toContain("STARTING_POLL_MS = 1000");
  });

  it("renders the modal fields with prefill and password reveal", () => {
    expect(modalSource).toContain("Relay Server(s)");
    expect(modalSource).toContain('placeholder="tcp://public.easytier.top:11010"');
    expect(modalSource).toContain('label="Network Name"');
    expect(modalSource).toContain("Network Password");
    expect(modalSource).toContain('label="Node Name"');
    expect(modalSource).toContain('label="Virtual IP"');
    expect(modalSource).toContain('"Saved. Leave blank to keep."');
    expect(modalSource).toContain('"Automatic (DHCP)"');
    expect(modalSource).toContain("One per line or separated by commas.");
    expect(modalSource).toContain("Shown to other members. Defaults to this machine's name.");
    expect(modalSource).toContain("Leave blank for automatic assignment, or set a static address such as 10.147.33.10.");
    expect(modalSource).toContain('type={showSecret ? "text" : "password"}');
    expect(modalSource).toContain('"visibility_off" : "visibility"');
    expect(rowSource).toContain('DEFAULT_RELAY = "tcp://public.easytier.top:11010"');
  });

  it("confirms stopping through the shared ConfirmModal", () => {
    expect(rowSource).toContain("<ConfirmModal");
    expect(rowSource).toContain('title="Stop EasyTier Networking?"');
    expect(rowSource).toContain("Other members will no longer be able to reach this server through the virtual network.");
    expect(rowSource).toContain('confirmText="Stop Networking"');
  });

  it("offers the shared Stop Networking confirm while starting", () => {
    const branch = rowSource.match(/\{state === "starting" \? \(([\s\S]*?)\) : state === "running"/)?.[1];
    expect(branch).toBeDefined();
    expect(branch).toContain("<span>Starting...</span>");
    expect(branch).toContain("{stopButton}");
  });

  it("renders one shared Stop Networking button in every active state", () => {
    const definition = rowSource.match(/const stopButton = \([\s\S]*?<\/Button>\n  \);/)?.[0];
    expect(definition).toBeDefined();
    expect(definition).toContain('onClick={() => setStopConfirmOpen(true)}');
    expect(definition).toContain("Stop Networking");
    expect(rowSource.match(/\{stopButton\}/g)?.length).toBe(3);
  });

  it("renders one shared Edit Configuration button and shared copy buttons", () => {
    const definition = rowSource.match(/const editButton = \([\s\S]*?<\/Button>\n  \);/)?.[0];
    expect(definition).toContain('onClick={() => openConfigModal("edit")}');
    expect(definition).toContain("Edit Configuration");
    expect(rowSource.match(/\{editButton\}/g)?.length).toBe(2);
    // the icon-button markup exists once; both copies pass their own label and value
    expect(rowSource.match(/<button[\s\S]*?content_copy[\s\S]*?<\/button>/g)?.length).toBe(1);
    expect(rowSource).toContain('<CopyButton label="Copy virtual IP" value={node.ipv4} copyId="easytier_ip"');
    expect(rowSource).toContain('<CopyButton label="Copy access URL" value={accessUrl} copyId="easytier_url"');
  });

  it("highlights invalid hand-rolled fields like the shared Input does", () => {
    expect(modalSource).toContain("aria-invalid={fieldErrors.peers ? true : undefined}");
    expect(modalSource).toContain("aria-invalid={fieldErrors.networkSecret ? true : undefined}");
    expect(modalSource).toContain("fieldErrors.peers && FIELD_ERROR_CLASS");
    expect(modalSource).toContain("fieldErrors.networkSecret && FIELD_ERROR_CLASS");
  });

  it("starts the network after a saved edit when it was not active (PUT then POST)", () => {
    const body = rowSource.match(/const submitConfig = async \(payload\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(body).toBeDefined();
    expect(body).toContain("editMode ? CONFIG_URL : START_URL");
    expect(body).toContain('method: editMode ? "PUT" : "POST"');
    const guard = body.indexOf('const restartedActive = putState === "starting" || putState === "running";');
    expect(guard).toBeGreaterThan(-1);
    const followUp = body.indexOf("if (editMode && !restartedActive)");
    expect(followUp).toBeGreaterThan(guard);
    // The follow-up start carries no body (stored config) and no POST happens
    // when the PUT response already shows an active network.
    const noBodyPost = body.indexOf('fetch(START_URL, { method: "POST", headers: { "Content-Type": "application/json" } })');
    expect(noBodyPost).toBeGreaterThan(followUp);
    expect(body.slice(noBodyPost, noBodyPost + 120)).not.toContain("body:");
    expect(body).toContain('editMode ? "Configuration saved" : "EasyTier networking started"');
    expect(body).toContain("showRequestError(startData)");
  });

  it("shows the status a mutation already returned instead of requesting it again", () => {
    const showStatus = rowSource.match(/const showStatus = \(data\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(showStatus).toBeDefined();
    expect(showStatus).toContain("setStatus(data);");
    // stop, retry, start and the PUT-then-POST path each apply their own response
    expect(rowSource.match(/showStatus\(data\);/g)?.length).toBe(3);
    expect(rowSource).toContain("showStatus(startData);");
    expect(rowSource).not.toContain("await refreshStatus()");
  });

  it("does not poll while the tab is hidden and catches up once it is visible again", () => {
    expect(rowSource).toContain("if (!document.hidden) refreshStatus();");
    expect(rowSource).toContain('document.addEventListener("visibilitychange", onVisible);');
    expect(rowSource).toContain('document.removeEventListener("visibilitychange", onVisible);');
  });

  it("shows a retrying notice while running with rpc_unavailable", () => {
    expect(rowSource).toContain('status?.errorCode === "rpc_unavailable"');
    expect(rowSource).toContain("Could not read the networking status. Retrying...");
  });

  it("looks up error titles with an own-property check", () => {
    expect(rowSource).toContain("Object.hasOwn(EASYTIER_ERROR_TITLES");
    expect(rowSource).not.toContain("EASYTIER_ERROR_TITLES[status?.errorCode]");
  });

  it("maps permission_denied to a dedicated title and hints without Stop", () => {
    expect(rowSource).toContain('status?.errorCode === "permission_denied"');
    expect(rowSource).toContain("EasyTier needs permission to create a virtual network adapter");
    expect(rowSource).toContain("Docker: add NET_ADMIN to cap_add and /dev/net/tun to devices for the 9router container.");
    expect(rowSource).toContain("Otherwise run sudo setcap cap_net_admin,cap_net_raw+ep on the easytier-core binary.");
    const errorBranch = rowSource.match(/\) : state === "error" \? \(([\s\S]*?)\) : state === "unavailable"/)?.[1];
    expect(errorBranch).toBeDefined();
    const guard = errorBranch.indexOf("{!permissionDenied && (");
    expect(guard).toBeGreaterThan(-1);
    const stopButton = errorBranch.indexOf("{stopButton}");
    expect(stopButton).toBeGreaterThan(guard);
    expect(errorBranch).toContain("Retry");
    expect(errorBranch).toContain("{editButton}");
  });

  it("keeps the error log tail untranslated inside a skipped <pre>", () => {
    const preBlock = rowSource.match(/<pre[\s\S]*?<\/pre>/)?.[0];
    expect(preBlock).toBeDefined();
    expect(preBlock).toContain("data-i18n-skip");
    expect(preBlock).toContain("logLines.join");
  });

  it("never glues dynamic values into translatable text nodes", () => {
    expect(rowSource).not.toContain("`Uptime: ${");
    expect(rowSource).not.toContain('{" ms"}');
    expect(rowSource).not.toContain('{" h"}');
    expect(rowSource).not.toContain('{" m"}');
    expect(rowSource).not.toMatch(/Uptime:/);
    expect(rowSource).not.toMatch(/Hostname:/);
    expect(modalSource).not.toContain('{" ms"}');
    expect(modalSource).not.toContain("`Relay: ${");
  });
});

describe("EasyTier dashboard translations", () => {
  it.each(LOCALES)("covers every feature literal in %s", (locale) => {
    const dict = JSON.parse(read(`../../public/i18n/literals/${locale}.json`));
    for (const literal of LITERALS) assertTranslation(locale, dict, literal);
  });

  it.each(LOCALES)("has exactly one dictionary entry per feature literal in %s", (locale) => {
    const raw = read(`../../public/i18n/literals/${locale}.json`);
    for (const literal of LITERALS) {
      const pattern = `^\\s*"${escapeRegExp(literal)}"\\s*:`;
      const matches = raw.match(new RegExp(pattern, "gm")) || [];
      if (matches.length !== 1) {
        throw new Error(`${locale}: expected exactly 1 entry for "${literal}", found ${matches.length}`);
      }
    }
  });
});
