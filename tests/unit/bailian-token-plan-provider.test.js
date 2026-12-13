import { describe, expect, it } from "vitest";

import REGISTRY from "../../open-sse/providers/registry/index.js";
import { PROVIDERS, PROVIDER_MODELS } from "../../open-sse/providers/index.js";
import { resolveProviderAlias } from "../../open-sse/services/model.js";

describe("Bailian (Aliyun Model Studio) Token Plan provider", () => {
  const entry = REGISTRY.find((e) => e.id === "bailian");

  it("is registered as an apikey provider with OpenAI and Claude lanes", () => {
    expect(entry).toBeDefined();
    expect(entry.category).toBe("apikey");
    expect(PROVIDERS.bailian).toBeDefined();
    expect(PROVIDERS.bailian.format).toBe("openai");
    expect(PROVIDERS.bailian.transports.map((t) => t.format)).toEqual(["openai", "claude"]);
  });

  it("targets the Beijing Token Plan host in compatible mode", () => {
    const host = "https://token-plan.cn-beijing.maas.aliyuncs.com";
    expect(PROVIDERS.bailian.baseUrl).toBe(`${host}/compatible-mode/v1/chat/completions`);
    expect(PROVIDERS.bailian.validateUrl).toBe(`${host}/compatible-mode/v1/models`);
    expect(PROVIDERS.bailian.transports.find((t) => t.format === "claude").baseUrl).toBe(
      `${host}/apps/anthropic/v1/messages`,
    );
  });

  it("does not collide with the other Alibaba key types", () => {
    const hosts = ["alicode", "alicode-intl", "alims-intl", "alitp-intl", "bailian"]
      .map((id) => new URL(PROVIDERS[id].baseUrl).host);
    expect(new Set(hosts).size).toBe(hosts.length);
  });

  it("resolves every advertised prefix — including the uiAlias — to bailian", () => {
    // The dashboard advertises models as `<uiAlias>/<model>`, but prefix resolution
    // only maps id / alias / aliases. A uiAlias missing from `aliases` reaches the
    // executor as a bare provider id and silently falls back to openai.
    for (const token of [entry.id, entry.alias, entry.uiAlias, ...entry.aliases]) {
      expect(resolveProviderAlias(token), token).toBe("bailian");
    }
  });

  it("opts into the quota tracker", () => {
    expect(entry.features.usage).toBe(true);
    expect(entry.features.usageApikey).toBe(true);
  });

  it("exposes the models the plan actually serves", () => {
    const ids = (PROVIDER_MODELS.bailian || []).map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining([
      "qwen3.8-max",
      "qwen3.7-plus",
      "glm-5.2",
      "deepseek-v4-pro",
      "deepseek-v4.1-flash",
    ]));
  });

  it("keeps every registry id unique after adding the provider", () => {
    const ids = REGISTRY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
