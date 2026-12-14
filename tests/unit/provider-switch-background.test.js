// Background traffic and the operator switch: batch tests, token refresh and
// quota auto-ping skip switched-off providers. The single-connection test route
// is not covered here on purpose — it is an operator action and must keep working.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ connections: [] }));
const mocks = vi.hoisted(() => ({
  testSingleConnection: vi.fn(),
  getSettings: vi.fn(),
  // usage readers of the quota auto-ping. runQuotaAutoPingTick takes them from a
  // module-level map, not from its deps, so the only seam is the module mock
  // (same as tests/unit/quota-auto-ping.test.js). Without it a tick with real
  // connections would call the provider's usage endpoint.
  getClaudeUsage: vi.fn(),
  getCodexUsage: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: { json: vi.fn((body, init) => ({ status: init?.status || 200, body })) },
}));
vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  getProviderConnections: async () => fx.connections,
  getProviderNodes: async () => [],
  updateProviderConnection: vi.fn(),
}));
vi.mock("@/models", () => ({
  getProviderConnections: async ({ isActive } = {}) => (isActive ? fx.connections.filter((c) => c.isActive !== false) : fx.connections),
}));
// Alias form: a root-relative "../src/..." path does not resolve to the module
// the route imports, and the real tester would run instead of the double.
vi.mock("@/app/api/providers/[id]/test/testUtils.js", () => ({ testSingleConnection: mocks.testSingleConnection }));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: vi.fn(async () => ({})) }));
vi.mock("open-sse/services/usage/claude.js", () => ({ getClaudeUsage: mocks.getClaudeUsage }));
vi.mock("open-sse/services/usage/codex.js", () => ({ getCodexUsage: mocks.getCodexUsage }));
// last line of defence: were a reader ever real again, its fetch would be this double
vi.mock("open-sse/utils/proxyFetch.js", () => ({ proxyAwareFetch: vi.fn() }));
// The two heavy imports of quotaAutoPing.js, mocked as in tests/unit/quota-auto-ping.test.js.
// Loaded for real they cost ~2.5 s (the whole executor registry), all inside the first
// quota auto-ping test, which then approaches vitest's 5 s limit under full-suite load.
// Neither is under test here: the index import is side effects only, and the tick takes
// getExecutor from its deps.
vi.mock("open-sse/index.js", () => ({}), { virtual: true });
vi.mock("open-sse/executors/index.js", () => ({ getExecutor: vi.fn() }));

const setSwitch = (...ids) => { mocks.getSettings.mockResolvedValue({ disabledProviders: ids }); };
const conn = (provider, overrides = {}) => ({ id: `conn-${provider}`, provider, authType: "apikey", apiKey: "k", isActive: true, providerSpecificData: {}, ...overrides });

let batchRoute;
let providersRoute;
beforeEach(async () => {
  vi.clearAllMocks();
  fx.connections = [];
  setSwitch([]);
  mocks.testSingleConnection.mockResolvedValue({ valid: true, latencyMs: 5 });
  vi.resetModules();
  // The route imports testUtils through a relative path; resolve it after the reset.
  batchRoute = await import("../../src/app/api/providers/test-batch/route.js");
  providersRoute = await import("../../src/app/api/providers/route.js");
});
afterEach(() => { vi.restoreAllMocks(); });

const batch = (body) => batchRoute.POST({ json: async () => body });

describe("POST /api/providers/test-batch", () => {
  beforeEach(() => {
    fx.connections = [conn("openai"), conn("claude", { authType: "oauth" })];
  });

  it("tests the active connections of enabled providers", async () => {
    const res = await batch({ mode: "all" });
    expect(res.status).toBe(200);
    expect(res.body.summary.total).toBe(2);
    // Guards every other test here: if the route were calling the real tester,
    // the skip assertions below would pass without proving anything.
    expect(mocks.testSingleConnection).toHaveBeenCalledTimes(2);
    expect(mocks.testSingleConnection.mock.calls.map((c) => c[0]).sort()).toEqual(["conn-claude", "conn-openai"]);
  });

  it("skips the connections of a switched-off provider in 'all' mode", async () => {
    setSwitch("claude");
    const res = await batch({ mode: "all" });
    expect(res.body.summary.total).toBe(1);
    expect(mocks.testSingleConnection).toHaveBeenCalledTimes(1);
    expect(mocks.testSingleConnection.mock.calls[0][0]).toBe("conn-openai");
  });

  it("mode 'provider' for a switched-off provider returns empty results and tests nothing", async () => {
    setSwitch("claude");
    const res = await batch({ mode: "provider", providerId: "claude" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mode: "provider", providerId: "claude", results: [], summary: { total: 0, passed: 0, failed: 0 } });
    expect(mocks.testSingleConnection).not.toHaveBeenCalled();
  });

  it.each([
    ["oauth", "claude"],
    ["apikey", "openai"],
  ])("mode '%s' skips a switched-off provider (%s)", async (mode, disabled) => {
    // claude reports authType oauth -> group "oauth"; openai apikey -> "apikey"
    fx.connections = [conn("openai"), conn("claude", { authType: "oauth" })];
    // control: without the switch this mode tests the provider's connection
    const control = await batch({ mode });
    expect(mocks.testSingleConnection.mock.calls.map((c) => c[0])).toContain(`conn-${disabled}`);
    mocks.testSingleConnection.mockClear();
    setSwitch(disabled);
    const res = await batch({ mode });
    expect(res.body.summary.total).toBe(control.body.summary.total - 1);
    expect(mocks.testSingleConnection.mock.calls.map((c) => c[0])).not.toContain(`conn-${disabled}`);
  });

  it("a stored alias switches the provider off here as well (importDb path)", async () => {
    setSwitch("oc");
    fx.connections = [conn("opencode")];
    const res = await batch({ mode: "all" });
    expect(res.body.summary.total).toBe(0);
    expect(mocks.testSingleConnection).not.toHaveBeenCalled();
  });
});

describe("GET /api/providers publishes the switched-off set for the model pickers", () => {
  it("returns disabledProviders next to the connections", async () => {
    setSwitch("opencode", "claude");
    const res = await providersRoute.GET();
    expect(res.status).toBe(200);
    expect(res.body.disabledProviders).toEqual(["claude", "opencode"]);
    expect(Array.isArray(res.body.connections)).toBe(true);
  });

  it("is an empty array when nothing is switched off", async () => {
    const res = await providersRoute.GET();
    expect(res.body.disabledProviders).toEqual([]);
  });

  it("fails open to an empty array when the setting cannot be read", async () => {
    mocks.getSettings.mockRejectedValue(new Error("db down"));
    const res = await providersRoute.GET();
    expect(res.status).toBe(200);
    expect(res.body.disabledProviders).toEqual([]);
  });
});

describe("background token refresh", () => {
  const NOW = Date.parse("2026-08-01T12:00:00.000Z");
  const due = (provider, id) => ({
    id, provider, authType: "oauth", refreshToken: "rt-1", isActive: true,
    expiresAt: new Date(NOW + 10 * 60 * 1000).toISOString(),
  });

  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  async function tick(connections, deps = {}) {
    const mod = await import("../../src/sse/services/backgroundTokenRefresh.js");
    const refreshConnection = vi.fn(async (c) => c);
    const loadDisabledProviders = deps.loadDisabledProviders || (async () => deps.disabled || []);
    await mod.runBackgroundTokenRefreshTick({ loadConnections: async () => connections, refreshConnection, sleep: async () => {}, loadDisabledProviders });
    return refreshConnection;
  }

  it("refreshes due connections of enabled providers", async () => {
    const refresh = await tick([due("grok-cli", "a"), due("cursor", "b")]);
    expect(refresh.mock.calls.map((c) => c[0].id).sort()).toEqual(["a", "b"]);
  });

  it("skips due connections of a switched-off provider", async () => {
    const refresh = await tick([due("grok-cli", "a"), due("cursor", "b")], { disabled: ["cursor"] });
    expect(refresh.mock.calls.map((c) => c[0].id)).toEqual(["a"]);
  });

  it("skips nothing when the switch is empty", async () => {
    const refresh = await tick([due("grok-cli", "a")], { disabled: [] });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("honours a stored alias as well as the id", async () => {
    const refresh = await tick([due("kilocode", "a"), due("cursor", "b")], { disabled: ["kc"] });
    expect(refresh.mock.calls.map((c) => c[0].id)).toEqual(["b"]);
  });

  it("fails open: an unreadable switch refreshes as before", async () => {
    const refresh = await tick([due("grok-cli", "a")], { loadDisabledProviders: async () => { throw new Error("db down"); } });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("quota auto-ping", () => {
  // The tick takes injected deps for the stores and the transports; the usage
  // readers come from the mocked usage modules (see the top of the file).
  const PING_SETTINGS = {
    claudeAutoPing: { connections: { "c-claude": true } },
    codexAutoPing: { connections: { "c-codex": true } },
  };
  // No reset in the usage and no schedule: the tick has nothing to warm up and
  // must stop before sendPing. `quotas` is empty on purpose.
  const USAGE_NOT_DUE = { quotas: {} };

  beforeEach(() => {
    mocks.getClaudeUsage.mockResolvedValue(USAGE_NOT_DUE);
    mocks.getCodexUsage.mockResolvedValue(USAGE_NOT_DUE);
  });

  async function pingTick(settings, deps = {}) {
    const mod = await import("../../src/shared/services/quotaAutoPing.js");
    const proxyAwareFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    const execute = vi.fn(async () => ({ response: new Response("x", { status: 200 }) }));
    const base = {
      getSettings: async () => settings,
      getProviderConnections: async ({ provider }) => [
        { id: "c-claude", provider: "claude", authType: "oauth", accessToken: "t", providerSpecificData: {} },
        { id: "c-codex", provider: "codex", authType: "oauth", accessToken: "t", providerSpecificData: {} },
      ].filter((c) => !provider || c.provider === provider),
      updateProviderConnection: vi.fn(),
      resolveConnectionProxyConfig: async () => ({}),
      refreshAndUpdateCredentials: async (c) => ({ connection: c }),
      proxyAwareFetch,
      getExecutor: () => ({ execute }),
      // the tick resolves stored ids through it; stored ids in these tests are canonical
      resolveProviderId: (id) => id,
    };
    const state = { running: false, resetCache: {}, failureCache: {} };
    await mod.runQuotaAutoPingTick({ ...base, ...deps }, state);
    return { ...base, execute };
  }

  it("reads provider connections for enabled providers", async () => {
    const getProviderConnections = vi.fn(async ({ provider }) => [
      { id: "c-claude", provider: "claude", authType: "oauth", accessToken: "t", providerSpecificData: {} },
      { id: "c-codex", provider: "codex", authType: "oauth", accessToken: "t", providerSpecificData: {} },
    ].filter((c) => !provider || c.provider === provider));
    const deps = await pingTick({ ...PING_SETTINGS }, { getProviderConnections });
    expect(getProviderConnections.mock.calls.map((c) => c[0].provider).sort()).toEqual(["claude", "codex"]);
    // Guards that this test is offline: the usage was read through the doubles,
    // with the fake token, and nothing reached a transport.
    expect(mocks.getClaudeUsage.mock.calls.map((c) => c[0])).toEqual(["t"]);
    expect(mocks.getCodexUsage.mock.calls.map((c) => c[0])).toEqual(["t"]);
    expect(deps.proxyAwareFetch).not.toHaveBeenCalled();
    expect(deps.execute).not.toHaveBeenCalled();
  });

  it("reads usage only for connections the tick did not skip", async () => {
    // the readers are called once per connection that reaches getUsage, in
    // provider order, and only with the token of that connection
    const getProviderConnections = vi.fn(async ({ provider }) => [
      { id: `c-${provider}`, provider, authType: "oauth", accessToken: `token-${provider}`, providerSpecificData: {} },
    ]);
    await pingTick({ ...PING_SETTINGS }, { getProviderConnections });
    expect(mocks.getClaudeUsage.mock.calls).toEqual([["token-claude", expect.anything()]]);
    expect(mocks.getCodexUsage.mock.calls).toEqual([["token-codex", expect.anything()]]);
  });

  it("does not load connections, refresh credentials, read usage or ping for a switched-off provider", async () => {
    const getProviderConnections = vi.fn(async ({ provider }) => [
      { id: "c-claude", provider: "claude", authType: "oauth", accessToken: "t", providerSpecificData: {} },
      { id: "c-codex", provider: "codex", authType: "oauth", accessToken: "t", providerSpecificData: {} },
    ].filter((c) => !provider || c.provider === provider));
    const refreshAndUpdateCredentials = vi.fn(async (c) => ({ connection: c }));
    const deps = await pingTick({ ...PING_SETTINGS, disabledProviders: ["claude"] }, { getProviderConnections, refreshAndUpdateCredentials });
    expect(getProviderConnections.mock.calls.map((c) => c[0].provider)).toEqual(["codex"]);
    expect(refreshAndUpdateCredentials.mock.calls.every((c) => c[0].provider !== "claude")).toBe(true);
    expect(mocks.getClaudeUsage).not.toHaveBeenCalled();
    expect(mocks.getCodexUsage).toHaveBeenCalledTimes(1);
    expect(deps.proxyAwareFetch).not.toHaveBeenCalled();
    expect(deps.execute).not.toHaveBeenCalled();
  });

  it("switching off every auto-ping provider loads nothing", async () => {
    const getProviderConnections = vi.fn(async () => []);
    await pingTick({ ...PING_SETTINGS, disabledProviders: ["claude", "codex"] }, { getProviderConnections });
    expect(getProviderConnections).not.toHaveBeenCalled();
    expect(mocks.getClaudeUsage).not.toHaveBeenCalled();
    expect(mocks.getCodexUsage).not.toHaveBeenCalled();
  });

  it("a malformed switch value leaves auto-ping untouched", async () => {
    const getProviderConnections = vi.fn(async () => []);
    await pingTick({ ...PING_SETTINGS, disabledProviders: "claude" }, { getProviderConnections });
    expect(getProviderConnections.mock.calls.map((c) => c[0].provider).sort()).toEqual(["claude", "codex"]);
  });
});
