
import { describe, expect, it } from "vitest";

import REGISTRY from "../../open-sse/providers/registry/index.js";
import { PROVIDERS, PROVIDER_MODELS } from "../../open-sse/providers/index.js";
import { resolveProviderAlias } from "../../open-sse/services/model.js";

describe("Volcengine Ark Token Plan provider", () => {
  const entry = REGISTRY.find((e) => e.id === "volcengine-ark-plan");

  it("is registered as an apikey provider with OpenAI and Claude lanes", () => {
    expect(entry).toBeDefined();
    expect(entry.category).toBe("apikey");
    expect(PROVIDERS["volcengine-ark-plan"]).toBeDefined();
    expect(PROVIDERS["volcengine-ark-plan"].format).toBe("openai");
    expect(PROVIDERS["volcengine-ark-plan"].transports.map((t) => t.format)).toEqual(["openai", "claude"]);
  });

  it("targets the plan gateway next to the coding gateway", () => {
    const host = "https://ark.cn-beijing.volces.com";
    expect(PROVIDERS["volcengine-ark-plan"].baseUrl).toBe(`${host}/api/plan/v3/chat/completions`);
    expect(PROVIDERS["volcengine-ark-plan"].validateUrl).toBe(`${host}/api/plan/v3/models`);
    expect(PROVIDERS["volcengine-ark-plan"].transports.find((t) => t.format === "claude").baseUrl).toBe(
      `${host}/api/plan/anthropic/v1/messages`,
    );
    // Same family as volcengine-ark but a distinct gateway — the path prefixes
    // must not collapse into each other.
    expect(new URL(PROVIDERS["volcengine-ark"].baseUrl).pathname).toContain("/api/coding/");
    expect(new URL(PROVIDERS["volcengine-ark-plan"].baseUrl).pathname).toContain("/api/plan/");
  });

  it("resolves every advertised prefix — including the uiAlias — to volcengine-ark-plan", () => {
    for (const token of [entry.id, entry.alias, entry.uiAlias, ...entry.aliases]) {
      expect(resolveProviderAlias(token), token).toBe("volcengine-ark-plan");
    }
  });

  it("keeps the ark aliases distinct from the plan aliases", () => {
    expect(resolveProviderAlias("ark")).toBe("volcengine-ark");
    expect(resolveProviderAlias("arkp")).toBe("volcengine-ark-plan");
  });

  it("opts into the quota tracker via the AK/SK GetAFPUsage fetcher", () => {
    expect(entry.features?.usage).toBe(true);
    expect(entry.features?.usageApikey).toBe(true);
  });

  it("serves the live-probed plan model set (different from the coding gateway)", () => {
    const planIds = (PROVIDER_MODELS["volcengine-ark-plan"] || []).map((m) => m.id);
    const arkIds = (PROVIDER_MODELS["volcengine-ark"] || []).map((m) => m.id);
    // Live-probed 2026-12-14: GLM-5.1 / MiniMax-M2.7 / Doubao-Seed-2.0-* answer
    // UnsupportedModel on the plan gateway, so the sets diverge on purpose.
    expect(planIds).not.toEqual(arkIds);
    expect(planIds).toEqual([
      "doubao-seed-evolving",
      "doubao-seed-2.1-pro",
      "doubao-seed-2.1-lite",
      "DeepSeek-V4-Flash",
      "DeepSeek-V4-Pro",
      "Kimi-K2.6",
    ]);
  });

  it("keeps every registry id unique after adding the provider", () => {
    const ids = REGISTRY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
