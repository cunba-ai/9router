import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  json: vi.fn((body, init) => ({ status: init?.status || 200, body })),
}));

vi.mock("next/server", () => ({
  NextResponse: { json: mocks.json },
}));

// Production situation: Next.js bundles server code once per entry, so the
// EasytierError class thrown by the manager copy reached from
// src/instrumentation.js is a DIFFERENT module instance than anything a route
// imported. Load http.js first, then a fresh manager instance, and map errors
// produced by it.
const { toErrorResponse, isEasytierError } = await import("../../src/lib/easytier/http.js");
vi.resetModules();
const { EasytierError } = await import("../../src/lib/easytier/manager.js");

describe("toErrorResponse across module instances", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("maps a cross-instance invalid_config to 400 with fields", () => {
    const error = new EasytierError("invalid_config", { networkName: "Network name is required." });
    expect(isEasytierError(error)).toBe(true);
    const response = toErrorResponse(error, "EasyTier config");
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "EasyTier config is invalid.",
      code: "invalid_config",
      fields: { networkName: "Network name is required." },
    });
  });

  it("maps cross-instance not_installed to 503 and other codes to 500", () => {
    const unavailable = toErrorResponse(new EasytierError("not_installed"), "EasyTier start");
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ error: "EasyTier is not installed on this host.", code: "not_installed" });

    const exited = toErrorResponse(new EasytierError("exited"), "EasyTier start");
    expect(exited.status).toBe(500);
    expect(exited.body).toEqual({ error: "easytier-core exited unexpectedly.", code: "exited" });
  });

  it("never treats a plain Error as an EasyTier error", () => {
    const plain = new Error("EasyTier config is invalid.");
    expect(isEasytierError(plain)).toBe(false);
    const response = toErrorResponse(plain, "EasyTier config");
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "EasyTier config is invalid." });
    expect(response.body.code).toBeUndefined();
  });

  it("rejects look-alike objects without both name and string code", () => {
    expect(isEasytierError({ name: "EasytierError" })).toBe(false);
    expect(isEasytierError({ code: "invalid_config" })).toBe(false);
    expect(isEasytierError(null)).toBe(false);
    expect(isEasytierError(undefined)).toBe(false);
  });
});
