// Model listings hide every model of a switched-off provider, including custom
// models registered under one of its aliases. The real route modules run with a
// database double.
import { beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ connections: [], customModels: [], modelAliases: {} }));
const mocks = vi.hoisted(() => ({ getSettings: vi.fn() }));

vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  getProviderConnections: async () => fx.connections,
  getCombos: async () => [],
  getCustomModels: async () => fx.customModels,
  getModelAliases: async () => fx.modelAliases,
  setModelAlias: vi.fn(),
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/sse/services/keyAccess.js", () => ({
  getKeyAccessContext: async () => null,
  filterModelsListForKey: async (_c, list) => list,
}));
vi.mock("@/models", () => ({
  getModelAliases: async () => fx.modelAliases,
  setModelAlias: vi.fn(),
  getCustomModels: async () => fx.customModels,
}));

// Live catalogs would call the network; none of these tests needs one.
vi.mock("open-sse/services/kiroModels.js", () => ({ resolveKiroModels: async () => null }));
vi.mock("open-sse/services/kimchiModels.js", () => ({ resolveKimchiModels: async () => null }));
vi.mock("open-sse/services/qoderModels.js", () => ({ resolveQoderModels: async () => null, routableQoderModels: () => [] }));
vi.mock("open-sse/services/copilotModels.js", () => ({ resolveCopilotModels: async () => null }));
vi.mock("open-sse/services/clinepassModels.js", () => ({ resolveClinepassModels: async () => null, resolveClineModels: async () => null }));
vi.mock("open-sse/services/grokCliModels.js", () => ({ resolveGrokCliModels: async () => null }));
vi.mock("open-sse/services/cursorModels.js", () => ({ resolveCursorModels: async () => null }));
vi.mock("open-sse/shared/zedAuth.js", () => ({ resolveZedModels: async () => null }));
vi.mock("open-sse/services/commandcodeModels.js", () => ({ resolveCommandCodeModels: async () => null }));
vi.mock("open-sse/services/minimaxModels.js", () => ({ resolveMiniMaxModels: async () => null }));
vi.mock("@/sse/services/tokenRefresh", () => ({ updateProviderCredentials: vi.fn() }));

const modelsRoute = await import("../../src/app/api/v1/models/route.js");
const infoRoute = await import("../../src/app/api/v1/models/info/route.js");
const geminiModelsRoute = await import("../../src/app/api/v1beta/models/route.js");
const apiModelsRoute = await import("../../src/app/api/models/route.js");
const { buildModelsList } = modelsRoute;
const { getProviderAlias } = await import("../../src/shared/constants/providers.js");
// published prefixes, read from the same constants the routes use
const P = Object.fromEntries(["opencode", "anthropic", "openai", "mimo-free", "tavily"].map((id) => [id, getProviderAlias(id)]));

const setSwitch = (...ids) => { mocks.getSettings.mockResolvedValue({ disabledProviders: ids }); };
const v1Ids = async () => (await (await modelsRoute.GET(new Request("http://localhost/v1/models"))).json()).data.map((m) => m.id);
const apiModels = async () => (await (await apiModelsRoute.GET()).json()).models.map((m) => m.fullModel);
const info = async (id) => infoRoute.GET(new Request(`http://localhost/v1/models/info?id=${encodeURIComponent(id)}`));
const oc = (id) => `oc/${id}`;

beforeEach(() => {
  vi.clearAllMocks();
  fx.connections = []; fx.customModels = []; fx.modelAliases = {};
  setSwitch([]);
  global.fetch = vi.fn(async () => { throw new Error("no network in listing tests"); });
});

describe("/v1/models with a switched-off noAuth provider (opencode)", () => {
  beforeEach(() => {
    // On the live server these two are custom models registered under the `oc` alias.
    fx.customModels = [
      { providerAlias: "oc", id: "deepseek-v4.1-flash-free", type: "llm", name: "DeepSeek V4.1 Flash Free" },
      { providerAlias: "oc", id: "hy4-flash-free", type: "llm", name: "HY4 Flash Free" },
    ];
  });

  it("lists the provider's registry models and its custom models when enabled", async () => {
    const ids = await v1Ids();
    expect(ids).toContain(oc("union-alpha"));
    expect(ids).toContain(oc("deepseek-v4.1-flash-free"));
    expect(ids).toContain(oc("hy4-flash-free"));
  });

  it("omits the provider's registry models AND its custom models when switched off", async () => {
    setSwitch("opencode");
    const ids = await v1Ids();
    expect(ids.some((id) => id.startsWith("oc/"))).toBe(false);
    expect(ids).not.toContain(oc("deepseek-v4.1-flash-free"));
    expect(ids).not.toContain(oc("hy4-flash-free"));
    expect(ids).toContain("openai/gpt-4o"); // an enabled provider is unaffected
  });

  it("the same switch is addressed by the alias (oc) as by the id", async () => {
    // The API only ever stores the id, but the setting can arrive through importDb
    // with an alias in it; it must still switch the provider off.
    setSwitch("oc");
    expect((await v1Ids()).some((id) => id.startsWith(`${P.opencode}/`))).toBe(false);
  });

  it("does not call the provider's live-catalog resolver when switched off", async () => {
    setSwitch("opencode");
    await v1Ids();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("another noAuth provider stays listed", async () => {
    const enabled = await v1Ids();
    const mimoFreeIds = enabled.filter((id) => id.startsWith(`${P["mimo-free"]}/`));
    expect(mimoFreeIds.length).toBeGreaterThan(0); // sanity: the provider is on the list at all
    setSwitch("opencode");
    const ids = await v1Ids();
    expect(ids.filter((id) => id.startsWith(`${P["mimo-free"]}/`))).toEqual(mimoFreeIds);
  });
});

describe("/v1/models with a switched-off credentialed provider", () => {
  beforeEach(() => {
    fx.connections = [
      { id: "c1", provider: "anthropic", authType: "apikey", apiKey: "a", isActive: true, providerSpecificData: {} },
      { id: "c2", provider: "openai", authType: "apikey", apiKey: "o", isActive: true, providerSpecificData: {} },
    ];
  });

  it("drops the provider's models, keeps the other provider's", async () => {
    const before = await v1Ids();
    const anthropicIds = before.filter((id) => id.startsWith(`${P.anthropic}/`));
    const openaiIds = before.filter((id) => id.startsWith(`${P.openai}/`));
    expect(anthropicIds.length).toBeGreaterThan(0);
    expect(openaiIds.length).toBeGreaterThan(0);
    setSwitch("anthropic");
    const after = await v1Ids();
    expect(after.filter((id) => id.startsWith(`${P.anthropic}/`))).toEqual([]);
    expect(after.filter((id) => id.startsWith(`${P.openai}/`))).toEqual(openaiIds);
    // nothing else disappeared
    expect(before.length - after.length).toBe(anthropicIds.length);
  });

  it("drops a custom model registered for the switched-off provider", async () => {
    fx.customModels = [
      { providerAlias: P.anthropic, id: "custom-claude", type: "llm" },
      { providerAlias: P.openai, id: "custom-openai", type: "llm" },
    ];
    const before = await v1Ids();
    expect(before).toContain(`${P.anthropic}/custom-claude`);
    expect(before).toContain(`${P.openai}/custom-openai`);
    setSwitch("anthropic");
    const ids = await v1Ids();
    expect(ids).not.toContain(`${P.anthropic}/custom-claude`);
    expect(ids).toContain(`${P.openai}/custom-openai`);
  });

  it("drops the provider's virtual search / fetch entries", async () => {
    // web providers are exposed per active connection
    fx.connections = [{ id: "c3", provider: "tavily", authType: "apikey", apiKey: "t", isActive: true, providerSpecificData: {} }];
    const withSearch = await buildModelsList(["webSearch", "webFetch"]);
    expect(withSearch.some((m) => m.id.startsWith(`${P.tavily}/`))).toBe(true);
    setSwitch("tavily");
    const withoutSearch = await buildModelsList(["webSearch", "webFetch"]);
    expect(withoutSearch.some((m) => m.id.startsWith(`${P.tavily}/`))).toBe(false);
  });

  it("static fallback branch (database unavailable) also hides the provider", async () => {
    // connections = [] makes buildModelsList take the static-catalog branch
    fx.connections = [];
    fx.customModels = [{ providerAlias: "oc", id: "deepseek-v4.1-flash-free", type: "llm" }];
    setSwitch("opencode");
    const ids = await v1Ids();
    expect(ids.some((id) => id.startsWith("oc/"))).toBe(false);
  });
});

describe("/v1/models/info", () => {
  it("returns 404 for a model of a switched-off provider", async () => {
    setSwitch("opencode");
    const res = await info(oc("union-alpha"));
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe(`Model not found: ${oc("union-alpha")}`);
  });

  it("returns the model when the provider is enabled", async () => {
    const res = await info(oc("union-alpha"));
    expect(res.status).toBe(200);
  });

  it("still answers for an enabled provider while another is switched off", async () => {
    setSwitch("opencode");
    const res = await info("openai/gpt-4o");
    expect(res.status).toBe(200);
  });
});

describe("/v1beta/models (Gemini catalog)", () => {
  const names = async () => (await (await geminiModelsRoute.GET()).json()).models.map((m) => m.name);

  it("omits the switched-off provider's models", async () => {
    const before = await names();
    expect(before.some((n) => n.startsWith("models/anthropic/"))).toBe(true);
    const openaiBefore = before.filter((n) => n.startsWith("models/openai/"));
    expect(openaiBefore.length).toBeGreaterThan(0);
    setSwitch("anthropic");
    const after = await names();
    expect(after.some((n) => n.startsWith("models/anthropic/"))).toBe(false);
    expect(after.filter((n) => n.startsWith("models/openai/"))).toEqual(openaiBefore);
  });

  // The catalog is keyed by published prefix, here "oc" for opencode. A filter
  // that only normalised the queried side would miss a STORED alias and keep
  // every opencode entry — so each test asserts that the entries are GONE and
  // that nothing else disappeared.
  const ocEntries = (list) => list.filter((n) => n.startsWith("models/oc/") || n.startsWith("models/opencode/"));

  it("lists the provider's entries when nothing is switched off", async () => {
    const before = await names();
    expect(ocEntries(before).length).toBeGreaterThan(0); // the provider is on the list at all
    expect(before.some((n) => n.startsWith("models/openai/"))).toBe(true);
  });

  it("honours a stored alias: no entry of the provider remains, everything else does", async () => {
    const before = await names();
    expect(ocEntries(before).length).toBeGreaterThan(0); // control: it was listed
    setSwitch("oc"); // the alias, as importDb may store it
    const after = await names();
    expect(ocEntries(after)).toEqual([]);
    expect(after).toEqual(before.filter((n) => !ocEntries([n]).length));
  });

  it("the canonical id switches off the same entries as the alias", async () => {
    const before = await names();
    setSwitch("opencode");
    const byId = await names();
    setSwitch("oc");
    const byAlias = await names();
    expect(byId).toEqual(byAlias);
    expect(ocEntries(byId)).toEqual([]);
    expect(before.length - byId.length).toBe(ocEntries(before).length);
  });
});

describe("/api/models (dashboard catalog)", () => {
  it("omits registry models and custom models of a switched-off provider", async () => {
    fx.customModels = [{ providerAlias: P.opencode, id: "deepseek-v4.1-flash-free", type: "llm" }];
    const before = await apiModels();
    // AI_MODELS is built from PROVIDER_MODELS, which keys OpenCode under its alias
    const ocBefore = before.filter((m) => m.startsWith("oc/"));
    expect(ocBefore.length).toBeGreaterThan(1); // registry rows …
    expect(ocBefore).toContain(oc("deepseek-v4.1-flash-free")); // … plus the custom row
    setSwitch("opencode");
    const after = await apiModels();
    // every oc/ row is gone — registry and custom alike — and nothing else
    expect(after.some((m) => m.startsWith("oc/"))).toBe(false);
    expect(before.filter((m) => !m.startsWith("oc/"))).toEqual(after);
  });

  it("resolves the custom model's alias to the provider (oc -> opencode)", async () => {
    fx.customModels = [{ providerAlias: "oc", id: "by-alias-custom", type: "llm" }];
    setSwitch("opencode");
    const list = await apiModels();
    expect(list.some((m) => m.endsWith("/by-alias-custom"))).toBe(false);
  });

  it("an enabled provider is unaffected", async () => {
    const before = await apiModels();
    setSwitch("opencode");
    const after = await apiModels();
    const openaiBefore = before.filter((m) => m.startsWith("openai/"));
    expect(openaiBefore.length).toBeGreaterThan(0);
    expect(after.filter((m) => m.startsWith("openai/"))).toEqual(openaiBefore);
  });

  it("a provider keyed by its id is filtered the same way", async () => {
    const before = await apiModels();
    expect(before.some((m) => m.startsWith("anthropic/"))).toBe(true);
    setSwitch("anthropic");
    expect((await apiModels()).some((m) => m.startsWith("anthropic/"))).toBe(false);
  });
});
