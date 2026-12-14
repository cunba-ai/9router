// Credential selection and combo failover with a switched-off provider.
//
// auth.js (the real selectProviderCredentials / getProviderCredentials) and the
// real combo.js run; only the database and the upstream engine are doubles.
// handleComboChat is wrapped in a recording vi.fn that forwards to the real one:
// the `models` list it receives is the output of the capacity-adapter filter,
// observed at its consumer (see the registry-alias and nested-combo tests).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ settings: {}, connections: [] }));
const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getProxyPools: vi.fn(),
  getProviderConnections: vi.fn(),
  updateProviderConnection: vi.fn(),
  handleChatCore: vi.fn(),
  handleComboChat: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  getProviderConnections: mocks.getProviderConnections,
  updateProviderConnection: mocks.updateProviderConnection,
  getProxyPools: mocks.getProxyPools,
  getModelAliases: async () => ({}),
  getComboByName: async (name) => fx.combos?.find((c) => c.name === name) || null,
  getProviderNodes: async () => [],
  getCombos: async () => fx.combos || [],
  getCustomModels: async () => [],
}));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("@/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: async (_p, c) => c,
  updateProviderCredentials: vi.fn(),
}));
vi.mock("@/sse/services/keyAccess.js", () => ({
  getKeyAccessContext: async () => null,
  enforceKeyAccess: async () => null,
  filterAdapterModels: async (_c, augmented) => augmented,
}));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.handleChatCore }));
vi.mock("open-sse/services/combo.js", async (importOriginal) => ({
  ...await importOriginal(),
  handleComboChat: mocks.handleComboChat,
}));
vi.mock("@/lib/pxpipe/loader.js", () => ({ getTransform: async () => null }));
vi.mock("@/lib/pxpipe/events.js", () => ({ appendPxpipeEvent: vi.fn() }));

const { getProviderCredentials, markAccountUnavailable } = await import("../../src/sse/services/auth.js");
const { isProviderDisabledResult } = await import("../../src/sse/services/providerSwitch.js");
const { handleChat } = await import("../../src/sse/handlers/chat.js");

const enc = new TextEncoder();
const okStream = (text) => new Response(new ReadableStream({
  start(c) {
    c.enqueue(enc.encode(`data: {"id":"x","choices":[{"index":0,"delta":{"role":"assistant","content":"${text}"},"finish_reason":null}]}\n\n`));
    c.enqueue(enc.encode("data: [DONE]\n\n"));
    c.close();
  },
}), { status: 200, headers: { "Content-Type": "text/event-stream" } });
const fail = (status, message) => ({
  success: false, status, error: message,
  response: new Response(JSON.stringify({ error: { message } }), { status, headers: { "Content-Type": "application/json" } }),
});
const conn = (overrides = {}) => ({
  id: "conn-a", provider: "openai", authType: "apikey", apiKey: "k", isActive: true,
  testStatus: "active", priority: 1, providerSpecificData: {}, ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  fx.settings = { requireApiKey: false, disabledProviders: [] };
  fx.combos = undefined;
  fx.connections = [];
  mocks.getSettings.mockImplementation(async () => fx.settings);
  mocks.getProxyPools.mockResolvedValue([]);
  mocks.getProviderConnections.mockImplementation(async ({ provider, isActive } = {}) => {
    const own = (isActive === undefined ? fx.connections : fx.connections.filter((c) => c.isActive !== false));
    return own.filter((c) => !provider || c.provider === provider);
  });
  mocks.handleChatCore.mockImplementation(async ({ modelInfo }) => ({ success: true, response: okStream(`from-${modelInfo.model}`) }));
  // the recording double must forward to the ORIGINAL implementation; the mocked
  // module's own export is this double, so take the original from importOriginal
  mocks.handleComboChat.mockImplementation(async (args) => (await vi.importActual("open-sse/services/combo.js")).handleComboChat(args));
});
// every list the real combo received, in call order (outer combo first, then nested)
const comboLists = () => mocks.handleComboChat.mock.calls.map(([args]) => args.models);

afterEach(() => { vi.clearAllMocks(); });

describe("selectProviderCredentials with a switched-off provider", () => {
  it("returns the switch marker instead of injecting a noAuth virtual connection", async () => {
    fx.settings.disabledProviders = ["opencode"];
    const credentials = await getProviderCredentials("opencode");
    expect(isProviderDisabledResult(credentials)).toBe(true);
    // the injected noAuth connection is recognisable by id "noauth" / token "public"
    expect(credentials.id).not.toBe("noauth");
    expect(credentials.accessToken).not.toBe("public");
    expect(credentials.apiKey).toBeUndefined();
  });

  it("does not read proxy pools or connections for the noAuth injection when switched off", async () => {
    fx.settings.disabledProviders = ["opencode"];
    fx.settings.providerStrategies = { opencode: { rotateStrategy: "round-robin" } };
    const credentials = await getProviderCredentials("oc");
    expect(isProviderDisabledResult(credentials)).toBe(true);
    // observed, not assumed: the injection would need both
    expect(mocks.getProxyPools).not.toHaveBeenCalled();
    expect(mocks.getProviderConnections).not.toHaveBeenCalled();
    // the one settings read is the switch itself; the injection never adds its own
    expect(mocks.getSettings).toHaveBeenCalledTimes(1);
  });

  it("reads the settings exactly once for a switched-off provider (the switch's own read)", async () => {
    fx.settings.disabledProviders = ["openai"];
    await getProviderCredentials("openai");
    expect(mocks.getSettings).toHaveBeenCalledTimes(1);
  });

  it("a caller that passes the set needs no settings read at all", async () => {
    // B1: the handlers hand down the set from the settings they already read
    fx.settings.disabledProviders = ["openai"];
    const credentials = await getProviderCredentials("openai", null, "gpt-4o", { disabledProviders: ["openai"] });
    expect(isProviderDisabledResult(credentials)).toBe(true);
    expect(mocks.getSettings).not.toHaveBeenCalled();
  });

  it("an empty set passed by a caller means 'this request read the settings: nothing is off'", async () => {
    // `??` must not treat [] as "not provided" and read again (the point of B1)…
    fx.settings.disabledProviders = [];
    const credentials = await getProviderCredentials("openai", null, "gpt-4o", { disabledProviders: [] });
    expect(isProviderDisabledResult(credentials)).toBe(false);
    expect(mocks.getSettings).not.toHaveBeenCalled();
  });

  it("never caches: a caller without the set sees a switch flipped between two calls", async () => {
    // The feature's safety net. The set lives for one request; nothing remembers it.
    fx.connections = [conn()];
    expect(isProviderDisabledResult(await getProviderCredentials("openai"))).toBe(false);
    fx.settings.disabledProviders = ["openai"];   // the operator switches it off
    expect(isProviderDisabledResult(await getProviderCredentials("openai"))).toBe(true);
    fx.settings.disabledProviders = [];           // …and on again
    expect(isProviderDisabledResult(await getProviderCredentials("openai"))).toBe(false);
  });

  it("a passed set wins for this request only; the next call reads the settings again", async () => {
    fx.connections = [conn()];
    const credentials = await getProviderCredentials("openai", null, "gpt-4o", { disabledProviders: ["openai"] });
    expect(isProviderDisabledResult(credentials)).toBe(true);
    fx.settings.disabledProviders = ["openai"];
    // a later call that does not pass the set reads the (now also switched-off) state itself
    expect(isProviderDisabledResult(await getProviderCredentials("openai"))).toBe(true);
    expect(mocks.getSettings).toHaveBeenCalledTimes(1);
  });

  it("still injects the noAuth virtual connection when the provider is enabled", async () => {
    const credentials = await getProviderCredentials("opencode");
    expect(isProviderDisabledResult(credentials)).toBe(false);
    expect(credentials.id).toBe("noauth");
    expect(credentials.accessToken).toBe("public");
  });

  it("selects no connection for a switched-off credentialed provider, even with active connections", async () => {
    fx.settings.disabledProviders = ["openai"];
    fx.connections = [conn()];
    const credentials = await getProviderCredentials("openai");
    expect(isProviderDisabledResult(credentials)).toBe(true);
    expect(mocks.getProviderConnections).not.toHaveBeenCalled();
  });

  it("does not touch connection state (no lastUsedAt write, no rotation) when switched off", async () => {
    fx.settings.disabledProviders = ["openai"];
    fx.settings.fallbackStrategy = "round-robin";
    fx.connections = [conn({ lastUsedAt: new Date().toISOString() })];
    await getProviderCredentials("openai", null, "gpt-4o");
    expect(mocks.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("selects an active connection as before when the provider is enabled", async () => {
    fx.connections = [conn()];
    const credentials = await getProviderCredentials("openai", null, "gpt-4o");
    expect(credentials?.connectionId).toBe("conn-a");
    expect(credentials.apiKey).toBe("k");
  });

  it("accepts the alias and the id interchangeably", async () => {
    fx.settings.disabledProviders = ["kilocode"];
    expect(isProviderDisabledResult(await getProviderCredentials("kc"))).toBe(true);
    expect(isProviderDisabledResult(await getProviderCredentials("kilocode"))).toBe(true);
    expect(isProviderDisabledResult(await getProviderCredentials("openai"))).toBe(false);
  });

  it("does not run the Codex / Claude lock-recovery probe for a switched-off provider", async () => {
    // getProviderCredentials calls recover*RateLimitLocks for codex/claude before
    // returning; that probe is upstream traffic and must not run.
    fx.settings.disabledProviders = ["codex"];
    fx.connections = [conn({ id: "c1", provider: "codex", authType: "oauth", refreshToken: "r", errorCode: 429, modelLock___all: new Date(Date.now() + 60_000).toISOString() })];
    const credentials = await getProviderCredentials("codex", new Set(), "gpt-5.6");
    expect(isProviderDisabledResult(credentials)).toBe(true);
    expect(mocks.getProviderConnections).not.toHaveBeenCalled();
  });
});

describe("handleChat: combo with a switched-off member", () => {
  const chat = (model) => handleChat(new Request("http://localhost/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: true, messages: [{ role: "user", content: "hi" }] }),
  }));
  const calls = () => mocks.handleChatCore.mock.calls.map(([a]) => a.modelInfo);

  beforeEach(() => {
    fx.settings.comboStrategy = "fallback";
    fx.connections = [conn({ id: "conn-a", provider: "openai" }), conn({ id: "conn-c", provider: "anthropic", authType: "apikey", apiKey: "a" })];
  });

  it("the enabled member serves the request; the disabled member is never tried upstream", async () => {
    fx.settings.disabledProviders = ["openai"];
    fx.combos = [{ id: "c1", name: "Main", models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-5"] }];
    const res = await chat("Main");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("from-claude-sonnet-4-5");
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["anthropic/claude-sonnet-4-5"]);
  });

  it("the switched-off member is tried first and skipped, without delay", async () => {
    fx.settings.disabledProviders = ["openai"];
    fx.combos = [{ id: "c1", name: "Main", models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-5"] }];
    const t0 = Date.now();
    await chat("Main");
    // a 404 is not a transient 502/503/504, so combo.js must not wait before moving on
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("a disabled provider's connection is NOT marked unavailable or locked", async () => {
    fx.settings.disabledProviders = ["openai"];
    fx.combos = [{ id: "c1", name: "Main", models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-5"] }];
    await chat("Main");
    expect(mocks.updateProviderConnection).not.toHaveBeenCalled();
    // the disabled member's connection id never reaches the engine
    expect(mocks.handleChatCore.mock.calls.every(([a]) => a.connectionId !== "conn-a")).toBe(true);
  });

  it("the direct request to a disabled member returns the specific 404", async () => {
    fx.settings.disabledProviders = ["openai"];
    const res = await chat("openai/gpt-4o");
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe('Provider "openai" is disabled by the operator');
    expect(mocks.handleChatCore).not.toHaveBeenCalled();
  });

  it("all members switched off: the combo fails with the disabled message, not a lock", async () => {
    fx.settings.disabledProviders = ["openai", "anthropic"];
    fx.combos = [{ id: "c1", name: "Main", models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-5"] }];
    const res = await chat("Main");
    expect(res.status).toBeGreaterThanOrEqual(400);
    const text = await res.text();
    expect(text).toContain("is disabled by the operator");
    expect(mocks.handleChatCore).not.toHaveBeenCalled();
    expect(mocks.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("does not disturb ordinary failover: an upstream 500 on the first member still moves to the second", async () => {
    fx.combos = [{ id: "c1", name: "Main", models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-5"] }];
    mocks.handleChatCore.mockImplementation(async ({ modelInfo }) => (modelInfo.provider === "openai" ? fail(500, "upstream error") : { success: true, response: okStream("from-anthropic") }));
    const res = await chat("Main");
    expect(res.status).toBe(200);
    expect(calls().map((m) => m.provider)).toEqual(["openai", "anthropic"]);
  });

  // Capacity adapter. alicode/glm-5 is text-only, so a vision request really does
  // prepend adapter models (a claude-* target would not: those already have vision
  // and the adapter never triggers). gemini/gemini-2.5-pro is a credentialed
  // vision model; opencode/union-alpha a noAuth one.
  const visionChat = () => handleChat(new Request("http://localhost/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "alicode/glm-5", stream: true,
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }],
    }),
  }));
  const visionPool = (models) => { fx.settings.capacityAdapter = { vision: { enabled: true, roundRobin: false, models } }; };
  // the engine succeeds only for the given providers; a text-only model rejects the image
  const engine = (...visionProviders) => mocks.handleChatCore.mockImplementation(async ({ modelInfo }) => (
    visionProviders.includes(modelInfo.provider)
      ? { success: true, response: okStream(`from-${modelInfo.provider}`) }
      : fail(400, "model does not support image input")
  ));

  beforeEach(() => {
    fx.connections = [
      ...fx.connections,
      conn({ id: "conn-t", provider: "alicode", authType: "apikey", apiKey: "t" }),
      conn({ id: "conn-g", provider: "gemini", authType: "apikey", apiKey: "g" }),
    ];
  });

  it("the hard-coded default adapter model is added in front when its provider is enabled (unchanged behaviour)", async () => {
    visionPool([]);
    engine("opencode");
    const res = await visionChat();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("from-opencode");
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["opencode/mimo-v2.6-flash-free"]);
  });

  it("the default adapter model is not added when its provider is switched off", async () => {
    fx.settings.disabledProviders = ["opencode"];
    visionPool([]);
    engine("opencode");
    const res = await visionChat();
    // the default (oc/mimo-v2.6-flash-free) is gone; only the original target is
    // tried, so there is no extra hop that would be refused with a 404
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["alicode/glm-5"]);
    expect(res.status).toBe(400);
  });

  // Registry transport aliases: "relay" (deeprelay), "mimo-desktop" / "xmd"
  // (xiaomi-mimo). The registry table — the one parseModel and the capacity
  // adapter's modelSatisfies use — resolves them to the provider id; the dashboard
  // alias table (uiAlias || alias) does not, so a filter built from it let such a
  // candidate through (a wasted hop, refused later with a 404).
  const REGISTRY_ALIAS_CANDIDATE = "relay/deepseek-v4.1-flash";
  // deeprelay needs a connection: without one the candidate would be skipped for a
  // second reason (no credentials), and the tests would say nothing about the filter.
  beforeEach(() => { fx.connections = [...fx.connections, conn({ id: "conn-relay", provider: "deeprelay", authType: "apikey", apiKey: "r" })]; });

  it("an adapter candidate written with a registry transport alias is dropped when its provider is switched off", async () => {
    fx.settings.disabledProviders = ["deeprelay"];
    visionPool([REGISTRY_ALIAS_CANDIDATE, "opencode/union-alpha"]);
    engine("deeprelay", "opencode");
    const res = await visionChat();
    // THE assertion: the candidate is gone from the list the combo receives, i.e.
    // it is removed before any hop. (With the old filter it stayed in the list and
    // cost one refused hop — the final outcome is the same either way.)
    expect(comboLists()).toEqual([["opencode/union-alpha", "alicode/glm-5"]]);
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["opencode/union-alpha"]);
    expect(res.status).toBe(200);
  });

  it("…the control: with deeprelay enabled that candidate IS in the list and is tried first", async () => {
    // Proves the drop above came from the filter — not from the adapter having
    // discarded the candidate, and not from a missing connection.
    visionPool([REGISTRY_ALIAS_CANDIDATE, "opencode/union-alpha"]);
    engine("deeprelay", "opencode");
    const res = await visionChat();
    expect(comboLists()).toEqual([[REGISTRY_ALIAS_CANDIDATE, "opencode/union-alpha", "alicode/glm-5"]]);
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["deeprelay/deepseek-v4.1-flash"]);
    expect(await res.text()).toContain("from-deeprelay");
    expect(res.status).toBe(200);
  });

  it("…the control: the same candidate is dropped when the switch stores the provider's dashboard alias", async () => {
    // stored "dr" (ui alias), candidate written "relay/…": both sides resolved by the registry table
    fx.settings.disabledProviders = ["dr"];
    visionPool([REGISTRY_ALIAS_CANDIDATE, "opencode/union-alpha"]);
    engine("deeprelay", "opencode");
    await visionChat();
    expect(comboLists()).toEqual([["opencode/union-alpha", "alicode/glm-5"]]);
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["opencode/union-alpha"]);
  });

  it("a candidate of an unrelated provider is untouched by the switch", async () => {
    fx.settings.disabledProviders = ["xiaomi-mimo"];
    visionPool([REGISTRY_ALIAS_CANDIDATE, "opencode/union-alpha"]);
    engine("deeprelay", "opencode");
    await visionChat();
    expect(comboLists()).toEqual([[REGISTRY_ALIAS_CANDIDATE, "opencode/union-alpha", "alicode/glm-5"]]);
    expect(calls().map((m) => m.provider)).toEqual(["deeprelay"]);
  });

  it("a configured adapter model on a switched-off provider is skipped and the next one serves", async () => {
    fx.settings.disabledProviders = ["gemini"];
    visionPool(["gemini/gemini-2.5-pro", "opencode/union-alpha"]);
    engine("gemini", "opencode");
    const res = await visionChat();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("from-opencode");
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["opencode/union-alpha"]);
  });

  it("every adapter candidate switched off: only the original target is tried", async () => {
    fx.settings.disabledProviders = ["gemini", "opencode"];
    visionPool(["gemini/gemini-2.5-pro", "opencode/union-alpha"]);
    engine("gemini", "opencode");
    const res = await visionChat();
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["alicode/glm-5"]);
    expect(res.status).toBe(400);
  });

  it("the original target is kept even when its own provider is switched off (it gets the specific 404)", async () => {
    fx.settings.disabledProviders = ["alicode", "opencode"];
    visionPool([]);
    engine("opencode");
    const res = await visionChat();
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe('Provider "alicode" is disabled by the operator');
    expect(mocks.handleChatCore).not.toHaveBeenCalled();
  });

  // A nested combo: the client asks for "Main", whose only member "Inner" is itself
  // a combo of one model. The member is resolved in handleSingleModelChat, which
  // runs its own adapter augmentation for the inner combo — a third site that must
  // apply the same filter as the two in handleChat.
  const nestedCombos = () => {
    fx.combos = [
      { id: "c-inner", name: "Inner", models: ["alicode/glm-5"] },
      { id: "c-outer", name: "Main", models: ["Inner"] },
    ];
  };
  const nestedVisionChat = () => handleChat(new Request("http://localhost/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "Main", stream: true,
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }],
    }),
  }));

  it("a NESTED combo (a member that is itself a combo) drops adapter candidates of switched-off providers too", async () => {
    fx.settings.disabledProviders = ["opencode"];
    visionPool([]);
    engine("opencode");
    nestedCombos();
    const res = await nestedVisionChat();
    // two combo runs: the outer one (its augmentation yields nothing while opencode
    // is off, so it descends into the member) and the nested one for the inner combo.
    // The nested list is where the adapter would be added — it must not contain the
    // default adapter model (oc/mimo-v2.6-flash-free).
    expect(comboLists()).toHaveLength(2);
    expect(comboLists()[1]).toEqual(["alicode/glm-5"]);
    expect(calls().map((m) => `${m.provider}/${m.model}`)).toEqual(["alicode/glm-5"]);
    expect(res.status).toBe(400);
  });

  it("…the outer site is what serves an enabled adapter: the nested site is only reached when it yields nothing", async () => {
    // Traced behaviour, kept as a control for the test above: with opencode enabled
    // the adapter is tried BEFORE the nested member, so there is a single combo run
    // and the nested site never runs. The nested site matters exactly when the
    // adapter's provider is switched off — which is why it needs its own filter.
    visionPool([]);
    engine("opencode");
    nestedCombos();
    const res = await nestedVisionChat();
    expect(comboLists()).toEqual([["oc/mimo-v2.6-flash-free", "Inner"]]);
    expect(await res.text()).toContain("from-opencode");
  });

  it("an enabled adapter still serves when the TARGET provider is switched off", async () => {
    // the adapter is independent of the target's switch: opencode is on, alicode off
    fx.settings.disabledProviders = ["alicode"];
    visionPool([]);
    engine("opencode");
    const res = await visionChat();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("from-opencode");
  });
});

// Why a switched-off provider's connections are never cooled, stated as a fact
// about the code rather than a promise: a 404 IS an account-level rule in
// checkFallbackError, so the only thing keeping the connection unlocked is that
// the refusal happens before any credential exists (asserted by the combo tests
// above: updateProviderConnection is never called).
describe("why the disabled-provider 404 never cools a connection", () => {
  it("checkFallbackError would classify a 404 as a 2-minute account fallback", async () => {
    const { checkFallbackError } = await import("../../open-sse/services/accountFallback.js");
    const result = checkFallbackError(404, 'Provider "openai" is disabled by the operator', 0, "openai");
    expect(result).toMatchObject({ shouldFallback: true, cooldownMs: 2 * 60 * 1000 });
  });

  it("403 and 404 are classified alike, so the status choice is not what protects the connection", async () => {
    const { checkFallbackError } = await import("../../open-sse/services/accountFallback.js");
    const as404 = checkFallbackError(404, "x", 0, "openai");
    const as403 = checkFallbackError(403, "x", 0, "openai");
    expect(as404).toEqual(as403);
  });

  it("the protection is that no credential is selected, so there is no connection id to lock", async () => {
    const { getProviderCredentials } = await import("../../src/sse/services/auth.js");
    fx.settings.disabledProviders = ["openai"];
    fx.connections = [conn({ id: "conn-a", provider: "openai" })];
    const credentials = await getProviderCredentials("openai");
    expect(credentials.connectionId).toBeUndefined();
    // markAccountUnavailable returns early for anything without a real connection id
    vi.clearAllMocks();
    fx.settings.disabledProviders = [];
    await markAccountUnavailable(undefined, 404, "x", "openai", "gpt-4o");
    expect(mocks.updateProviderConnection).not.toHaveBeenCalled();
  });
});
