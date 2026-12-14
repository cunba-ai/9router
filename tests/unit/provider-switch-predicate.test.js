import { describe, it, expect, vi, beforeEach } from "vitest";

const fx = vi.hoisted(() => ({ settings: {} }));
const mocks = vi.hoisted(() => ({ getSettings: vi.fn() }));

vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  updateSettings: vi.fn(),
}));

const { normalizeDisabledProviders, getDisabledProviders, isProviderDisabled, isProviderInDisabledSet,
  isProviderDisabledResult, providerDisabledMessage, providerDisabledResponse } =
  await import("../../src/sse/services/providerSwitch.js");
// The same rule, in its dependency-free form, as the pickers and background
// jobs import it. `kc` and `kilocode` are the same provider.
const { isProviderInDisabledSet: isProviderInDisabledSetPure } = await import("../../src/shared/utils/disabledProviders.js");
const { resolveProviderId } = await import("../../src/shared/constants/providers.js");

const message = (id) => `Provider "${id}" is disabled by the operator`;

beforeEach(() => {
  vi.clearAllMocks();
  fx.settings = {};
  mocks.getSettings.mockImplementation(async () => fx.settings);
});

describe("normalizeDisabledProviders", () => {
  it("keeps canonical ids, dedupes and sorts", () => {
    expect(normalizeDisabledProviders(["opencode", "claude", "opencode"])).toEqual(["claude", "opencode"]);
  });

  it("returns a fresh empty array for an empty input", () => {
    const out = normalizeDisabledProviders([]);
    expect(out).toEqual([]);
    expect(normalizeDisabledProviders([])).not.toBe(out);
  });

  it("treats a non-array as empty", () => {
    for (const value of [undefined, null, "opencode", 42, true, { opencode: true }, {}]) {
      expect(normalizeDisabledProviders(value)).toEqual([]);
    }
  });

  it("drops non-string and blank entries from an array", () => {
    expect(normalizeDisabledProviders(["opencode", 7, null, undefined, {}, ["x"], "", "   "])).toEqual(["opencode"]);
  });

  it("trims ids and dedupes after trimming", () => {
    expect(normalizeDisabledProviders([" opencode", "opencode ", "opencode"])).toEqual(["opencode"]);
  });
});

describe("getDisabledProviders", () => {
  it("reads the setting through getSettings", async () => {
    fx.settings = { disabledProviders: ["opencode"] };
    expect(await getDisabledProviders()).toEqual(["opencode"]);
    expect(mocks.getSettings).toHaveBeenCalledTimes(1);
  });

  it("is empty when the setting is absent (default)", async () => {
    expect(await getDisabledProviders()).toEqual([]);
  });

  it("treats a non-array setting as empty instead of throwing", async () => {
    for (const value of ["opencode", { a: 1 }, 42, true, null, undefined]) {
      fx.settings = { disabledProviders: value };
      expect(await getDisabledProviders()).toEqual([]);
    }
  });

  it("keeps only the string entries of a malformed array", async () => {
    fx.settings = { disabledProviders: ["opencode", 5, null, { id: "claude" }] };
    expect(await getDisabledProviders()).toEqual(["opencode"]);
  });

  it("never throws when settings cannot be read", async () => {
    mocks.getSettings.mockRejectedValue(new Error("db down"));
    await expect(getDisabledProviders()).resolves.toEqual([]);
  });
});

describe("isProviderDisabled", () => {
  beforeEach(() => {
    fx.settings = { disabledProviders: ["opencode", "claude"] };
  });

  it("matches the canonical id", async () => {
    expect(await isProviderDisabled("opencode")).toBe(true);
    expect(await isProviderDisabled("claude")).toBe(true);
  });

  it("normalises an alias to the canonical id (oc / claude are addressed like the id)", async () => {
    expect(await isProviderDisabled("oc")).toBe(true);
  });

  it("does not report a different provider", async () => {
    expect(await isProviderDisabled("openai")).toBe(false);
    expect(await isProviderDisabled("gemini")).toBe(false);
  });

  it("unknown or garbage input is never disabled", async () => {
    for (const value of [undefined, null, "", 0, false, {}, [], "not-a-provider", "opencode "]) {
      expect(await isProviderDisabled(value)).toBe(false);
    }
  });

  it("is false when the setting is malformed", async () => {
    fx.settings = { disabledProviders: "opencode" };
    expect(await isProviderDisabled("opencode")).toBe(false);
  });

  it("is false for an empty array", async () => {
    fx.settings = { disabledProviders: [] };
    expect(await isProviderDisabled("opencode")).toBe(false);
  });

  it("never throws when settings cannot be read", async () => {
    mocks.getSettings.mockRejectedValue(new Error("db down"));
    await expect(isProviderDisabled("opencode")).resolves.toBe(false);
  });

  it("reads the settings exactly once per call, and never remembers the result", async () => {
    await isProviderDisabled("openai");
    expect(mocks.getSettings).toHaveBeenCalledTimes(1);
    // no caching between calls: a second call reads again
    await isProviderDisabled("openai");
    expect(mocks.getSettings).toHaveBeenCalledTimes(2);
  });
});

describe("disabled provider response", () => {
  it("is a 404 with the exact message", async () => {
    const res = providerDisabledResponse("opencode");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({
      error: { message: message("opencode"), type: "invalid_request_error", code: "model_not_found" },
    });
    expect(providerDisabledMessage("opencode")).toBe(message("opencode"));
  });

  // In combo failover (combo.js) checkFallbackError only decides whether to ADVANCE
  // to the next member; it never locks a connection by itself. A 404 advances, so a
  // disabled member is skipped. The lock would happen in the account loop, which
  // never runs for a switched-off provider (no credential is ever selected).
  it("is classified like the existing no-credentials refusal: advance to the next member", async () => {
    const { checkFallbackError } = await import("../../open-sse/services/accountFallback.js");
    expect(providerDisabledResponse("opencode").status).not.toBe(403);
    const disabled = checkFallbackError(404, message("opencode"), 0, "opencode");
    const existing = checkFallbackError(404, "No active credentials for provider: opencode", 0, "opencode");
    expect(disabled.shouldFallback).toBe(true);
    expect(disabled).toEqual(existing);
  });
});

describe("isProviderInDisabledSet", () => {
  // Stored ids are canonical in practice (the API normalises them), but the
  // setting also arrives through importDb, so either side may be an alias.
  const cases = [
    [["opencode"], "opencode", true],
    [["opencode"], "oc", true],
    [["oc"], "opencode", true],
    [["oc"], "oc", true],
    [["claude", "opencode"], "oc", true],
    [["claude"], "opencode", false],
    [["claude"], "oc", false],
    [[], "opencode", false],
    [["opencode"], "openai", false],
  ];
  it.each(cases)("set %j, provider %s -> %s", (set, id, expected) => {
    expect(isProviderInDisabledSet(set, id)).toBe(expected);
    // and the dependency-free form the client code uses, bound to the same resolver
    expect(isProviderInDisabledSetPure(set, id, resolveProviderId)).toBe(expected);
  });

  it("the pure form does not need the registry: the resolver is injected", () => {
    const resolve = (id) => (id === "alias" ? "real" : id);
    expect(isProviderInDisabledSetPure(["real"], "alias", resolve)).toBe(true);
    expect(isProviderInDisabledSetPure(["alias"], "real", resolve)).toBe(true);
    expect(isProviderInDisabledSetPure(["real"], "other", resolve)).toBe(false);
  });

  it.each([[undefined, "opencode"], [null, "opencode"], ["opencode", "opencode"], [{}, "opencode"]])(
    "a non-array set (%j) is never disabled", (set, id) => {
      expect(isProviderInDisabledSet(set, id)).toBe(false);
    });

  it.each([[["opencode"], undefined], [["opencode"], null], [["opencode"], ""], [["opencode"], 7], [["opencode"], {}], [["opencode"], "oc "]])(
    "garbage provider input (%j) is never disabled", (set, id) => {
      expect(isProviderInDisabledSet(set, id)).toBe(false);
    });
});

describe("isProviderDisabled with a stored alias", () => {
  it("switches the provider off when the setting holds an alias", async () => {
    fx.settings = { disabledProviders: ["oc"] };
    expect(await isProviderDisabled("opencode")).toBe(true);
    expect(await isProviderDisabled("oc")).toBe(true);
    expect(await isProviderDisabled("openai")).toBe(false);
  });

  it("does not read settings at all for empty input", async () => {
    expect(await isProviderDisabled("")).toBe(false);
    expect(await isProviderDisabled(null)).toBe(false);
    expect(mocks.getSettings).not.toHaveBeenCalled();
  });
});

describe("isProviderDisabledResult", () => {
  it("recognises only the marker object", () => {
    expect(isProviderDisabledResult({ disabledProvider: true, provider: "opencode" })).toBe(true);
    expect(isProviderDisabledResult(null)).toBe(false);
    expect(isProviderDisabledResult(undefined)).toBe(false);
    expect(isProviderDisabledResult({ apiKey: "k" })).toBe(false);
    expect(isProviderDisabledResult({ allRateLimited: true })).toBe(false);
    expect(isProviderDisabledResult({ disabledProvider: "yes" })).toBe(false);
  });
});
