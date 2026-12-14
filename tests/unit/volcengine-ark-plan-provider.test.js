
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
    // The official Agent Plan catalog (console page) diverges from the coding
    // gateway's set on purpose; the plan gateway has no model-list endpoint.
    expect(planIds).not.toEqual(arkIds);
    expect(planIds).toEqual([
      "Doubao-Seed-2.1-pro",
      "Doubao-Seed-Evolving",
      "Doubao-Seed-2.1-lite",
      "Doubao-Seed-2.0-mini",
      "Kimi-K3.1-Pro",
      "MiniMax-M4",
      "Kimi-K2.8-Preview",
      "DeepSeek-V4.1-Flash",
      "DeepSeek-V4.1-Flash-Economy",
      "DeepSeek-V4-Flash",
      "GLM-5.3",
      "DeepSeek-V4-Pro",
      "GLM-5.3-Flash",
      "GLM-5.4",
    ]);
  });

  it("keeps every registry id unique after adding the provider", () => {
    const ids = REGISTRY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
