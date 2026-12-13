import { NextResponse } from "next/server";

// Next.js bundles server code once per entry, so the manager copy loaded from
// src/instrumentation.js and the copy bundled into a route are DIFFERENT module
// instances with two EasytierError classes. Never use instanceof for errors
// crossing that boundary — identify ours structurally (the constructor keeps
// setting `name`).
export function isEasytierError(error) {
  return Boolean(error) && error.name === "EasytierError" && typeof error.code === "string";
}

// These routes are reachable from the VPN network itself, so a cross-origin
// form post must not be able to drive them: a body is only accepted with
// Content-Type: application/json (browser forms cannot send that for
// cross-origin simple POSTs).
export function isJsonContentType(request) {
  const type = String(request?.headers?.get("content-type") || "").trim().toLowerCase();
  return type.startsWith("application/json");
}

export async function readJsonBody(request) {
  let raw = "";
  try {
    raw = await request.text();
  } catch { /* unreadable body → treated as absent */ }
  if (raw.length > 0 && !isJsonContentType(request)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Content-Type must be application/json", code: "unsupported_media_type" },
        { status: 415 },
      ),
    };
  }
  if (raw.trim().length === 0) return { ok: true, value: {} };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    return { ok: true, value: parsed };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON body", code: "invalid_json" }, { status: 400 }),
    };
  }
}

export function toErrorResponse(error, logLabel) {
  if (isEasytierError(error)) {
    if (error.code === "invalid_config") {
      return NextResponse.json(
        { error: error.message, code: error.code, fields: error.fields || {} },
        { status: 400 },
      );
    }
    if (error.code === "not_installed") {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 503 });
    }
    return NextResponse.json({ error: error.message, code: error.code }, { status: 500 });
  }
  console.error(`${logLabel} error:`, error);
  return NextResponse.json({ error: error?.message || "Internal error" }, { status: 500 });
}
