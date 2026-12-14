import { NextResponse } from "next/server";
import { getSettings, updateSettings, updateSettingsWhere } from "@/lib/localDb";
import { AI_PROVIDERS, resolveProviderId } from "@/shared/constants/providers";
import { normalizeDisabledProviders } from "@/sse/services/providerSwitch.js";

// Operator switch for built-in providers: always protected. A dashboard session
// or the CLI token is mandatory even when requireLogin is off (the route is in
// ALWAYS_PROTECTED of src/dashboardGuard.js), because it decides which models the
// whole gateway serves.
//
// This route is reachable over the VPN network, so a body is only accepted with
// Content-Type: application/json: a cross-origin browser form cannot send that,
// which rules out a CSRF-driven toggle. No settings beyond the switched-off ids
// are ever returned.

function json(body, status) {
  return NextResponse.json(body, { status });
}

// Mirrors the body rules of src/lib/easytier/http.js (readJsonBody). Not imported
// from there: that module belongs to the EasyTier manager and this route has no
// business pulling it in.
async function readJsonObject(request) {
  let raw = "";
  try {
    raw = await request.text();
  } catch { /* unreadable body → treated as absent */ }
  const type = String(request?.headers?.get("content-type") || "").trim().toLowerCase();
  if (raw.length > 0 && !type.startsWith("application/json")) {
    return { error: json({ error: "Content-Type must be application/json", code: "unsupported_media_type" }, 415) };
  }
  if (raw.trim().length === 0) return { value: {} };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    return { value: parsed };
  } catch {
    return { error: json({ error: "Invalid JSON body", code: "invalid_json" }, 400) };
  }
}

export async function GET() {
  try {
    return json({ disabled: await readSwitch() }, 200);
  } catch (error) {
    console.error("Error reading disabled providers:", error);
    return json({ error: "Failed to read disabled providers" }, 500);
  }
}

// Read the stored value the same way the request path reads it: a malformed blob
// counts as "nothing switched off" rather than an error, so a bad value can
// never lock the operator out of the switch. The next PUT rewrites it as a
// clean array.
async function readSwitch() {
  const settings = await getSettings();
  return normalizeDisabledProviders(settings?.disabledProviders);
}

export async function PUT(request) {
  // readJsonObject never throws: an unreadable or non-JSON body is a 415 / 400 in
  // its result, so there is nothing here that could become a 500.
  const body = await readJsonObject(request);
  if (body.error) return body.error;

  const { provider, disabled } = body.value;
  if (typeof provider !== "string" || !provider.trim()) {
    return json({ error: "provider is required", code: "invalid_request" }, 400);
  }
  if (typeof disabled !== "boolean") {
    return json({ error: "disabled must be a boolean", code: "invalid_request" }, 400);
  }

  // Aliases address the same switch as the id (oc, opencode, …): store the
  // canonical id. resolveProviderId passes unknown input through unchanged, so
  // the result only counts as a provider if the built-in registry knows it.
  const canonical = resolveProviderId(provider.trim());
  if (!Object.prototype.hasOwnProperty.call(AI_PROVIDERS, canonical)) {
    return json({ error: `Unknown provider: ${provider.trim()}`, code: "unknown_provider" }, 400);
  }

  try {
    // Merge inside the settings transaction: two concurrent PUTs (two operators,
    // or two cards clicked within one round-trip) must not overwrite each other.
    const saved = await updateSettingsWhere("disabledProviders", (current) => {
      const next = new Set(normalizeDisabledProviders(current));
      if (disabled) next.add(canonical);
      else next.delete(canonical);
      return [...next].sort();
    });
    return json({ disabled: normalizeDisabledProviders(saved?.disabledProviders) }, 200);
  } catch (error) {
    console.error("Error updating disabled providers:", error);
    return json({ error: "Failed to update disabled providers" }, 500);
  }
}
