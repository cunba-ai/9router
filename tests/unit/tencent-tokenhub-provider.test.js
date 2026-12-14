
import { describe, expect, it } from "vitest";

import REGISTRY from "../../open-sse/providers/registry/index.js";
import { PROVIDERS, PROVIDER_MODELS } from "../../open-sse/providers/index.js";
import { resolveProviderAlias } from "../../open-sse/services/model.js";

describe("Tencent TokenHub Token Plan provider", () => {
  const entry = REGISTRY.find((e) => e.id === "tencent-tokenhub");

  it("is registered as an apikey provider with OpenAI and Claude lanes", () => {
    expect(entry).toBeDefined();
    expect(entry.category).toBe("apikey");
    expect(entry.authType).toBe("apikey");
    expect(PROVIDERS["tencent-tokenhub"]).toBeDefined();
    expect(PROVIDERS["tencent-tokenhub"].format).toBe("openai");
    expect(PROVIDERS["tencent-tokenhub"].transports.map((t) => t.format)).toEqual(["openai", "claude"]);
  });

  it("targets the tokenhub.tencentmaas.com plan gateway", () => {
    const host = "https://tokenhub.tencentmaas.com";
    expect(PROVIDERS["tencent-tokenhub"].baseUrl).toBe(`${host}/plan/v3/chat/completions`);
    expect(PROVIDERS["tencent-tokenhub"].validateUrl).toBe(`${host}/plan/v3/models`);
    expect(PROVIDERS["tencent-tokenhub"].transports.find((t) => t.format === "claude").baseUrl).toBe(
      `${host}/plan/anthropic/v1/messages`,
    );
  });

  it("resolves every advertised prefix — including the uiAlias — to tencent-tokenhub", () => {
    // The dashboard advertises models as `<uiAlias>/<model>`, but prefix resolution
    // only maps id / alias / aliases. A uiAlias missing from `aliases` reaches the
    // executor as a bare provider id and silently falls back to openai.
    for (const token of [entry.id, entry.alias, entry.uiAlias, ...entry.aliases]) {
      expect(resolveProviderAlias(token), token).toBe("tencent-tokenhub");
    }
  });

  it("does not steal the tokenharbor th alias", () => {
    // "th" already belongs to tokenharbor in ALIAS_TO_PROVIDER_ID — a duplicate
    // badge would silently flip tokenharbor routing to the last-registered id.
    expect(entry.aliases).not.toContain("th");
    expect(resolveProviderAlias("th")).toBe("tokenharbor");
  });

  it("opts into the quota tracker", () => {
    expect(entry.features.usage).toBe(true);
    expect(entry.features.usageApikey).toBe(true);
  });

  it("exposes the models the official plan docs list", () => {
    const ids = (PROVIDER_MODELS["tencent-tokenhub"] || []).map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining([
      "tc-code-latest",
      "glm-5.4",
      "kimi-k3.1-pro",
      "minimax-m4",
      "deepseek-v4.1-flash-1017",
      "hy4",
      "hy3",
    ]));
  });

  it("keeps every registry id unique after adding the provider", () => {
    const ids = REGISTRY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
