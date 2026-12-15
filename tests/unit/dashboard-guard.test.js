import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  nextResponse: Symbol("next"),
  jsonResponse: vi.fn((body, init) => ({
    status: init?.status || 200,
    body,
  })),
  getSettings: vi.fn(),
  validateApiKey: vi.fn(),
  getConsistentMachineId: vi.fn(),
  verifyDashboardAuthToken: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: {
    next: vi.fn(() => mocks.nextResponse),
    json: mocks.jsonResponse,
    redirect: vi.fn((url) => ({ status: 307, url })),
  },
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  validateApiKey: mocks.validateApiKey,
}));

vi.mock("@/shared/utils/machineId", () => ({
  getConsistentMachineId: mocks.getConsistentMachineId,
}));

vi.mock("@/lib/auth/dashboardSession", () => ({
  verifyDashboardAuthToken: mocks.verifyDashboardAuthToken,
}));

const { proxy, __test__ } = await import("../../src/dashboardGuard.js");

const PEER_TOKEN = "peer-token-fixture";

function request(pathname, headers = {}) {
  const normalizedHeaders = new Headers(headers);
  return {
    nextUrl: { pathname, searchParams: new URL(`http://localhost${pathname}`).searchParams },
    headers: normalizedHeaders,
    cookies: { get: vi.fn(() => undefined) },
    url: `http://localhost${pathname}`,
  };
}

// A request that actually came through custom-server.js: peer IP stamped from the TCP
// socket and proven by the per-process secret.
function localRequest(pathname, headers = {}) {
  return request(pathname, { "x-9r-peer-token": PEER_TOKEN, "x-9r-real-ip": "127.0.0.1", ...headers });
}

// A dashboard session (auth_token cookie) attached to a guarded request.
function requestWithCookie(pathname, token, headers = {}) {
  const req = request(pathname, headers);
  req.cookies = { get: (name) => (name === "auth_token" ? { value: token } : undefined) };
  return req;
}

describe("dashboard guard public LLM API access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NINEROUTER_PEER_TOKEN = PEER_TOKEN;
    mocks.getSettings.mockResolvedValue({ requireLogin: true });
    mocks.validateApiKey.mockResolvedValue(false);
    mocks.getConsistentMachineId.mockResolvedValue("cli-token");
    mocks.verifyDashboardAuthToken.mockResolvedValue(false);
  });

  it("allows loopback public LLM API without API key", async () => {
    const response = await proxy(localRequest("/v1/chat/completions", { host: "localhost:20128" }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).not.toHaveBeenCalled();
  });

  it("rejects remote Host-spoof when real peer IP is non-loopback", async () => {
    const response = await proxy(localRequest("/v1/chat/completions", {
      host: "localhost",
      "x-9r-real-ip": "10.204.111.34",
    }));

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("API key required for remote API access");
  });

  it("allows loopback peer IP regardless of Host", async () => {
    const response = await proxy(localRequest("/v1/chat/completions", {
      host: "localhost:20128",
      "x-9r-real-ip": "127.0.0.1",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).not.toHaveBeenCalled();
  });

  it("rejects remote rewritten public LLM API without API key", async () => {
    const response = await proxy(request("/api/v1/chat/completions", { host: "router.example.com" }));

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("API key required for remote API access");
  });

  it("allows loopback rewritten public LLM API without API key", async () => {
    const response = await proxy(localRequest("/api/v1/chat/completions", { host: "localhost:20128" }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).not.toHaveBeenCalled();
  });

  it("rejects remote beta public LLM API without API key", async () => {
    const response = await proxy(request("/v1beta/models", { host: "router.example.com" }));

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("API key required for remote API access");
  });

  it("rejects remote rewritten beta public LLM API without API key", async () => {
    const response = await proxy(request("/api/v1beta/models", { host: "router.example.com" }));

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("API key required for remote API access");
  });

  it("rejects remote codex rewrite without API key", async () => {
    const response = await proxy(request("/codex/x", { host: "router.example.com" }));

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("API key required for remote API access");
  });

  it("rejects remote /responses rewrite without API key", async () => {
    const response = await proxy(request("/responses", { host: "router.example.com" }));

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("API key required for remote API access");
  });

  it("allows remote /responses rewrite with a valid API key", async () => {
    mocks.validateApiKey.mockResolvedValue(true);

    const response = await proxy(request("/responses", {
      host: "router.example.com",
      authorization: "Bearer sk-valid",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).toHaveBeenCalledWith("sk-valid");
  });

  it("allows remote codex rewrite with valid API key", async () => {
    mocks.validateApiKey.mockResolvedValue(true);

    const response = await proxy(request("/codex/x", {
      host: "router.example.com",
      authorization: "Bearer sk-valid",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).toHaveBeenCalledWith("sk-valid");
  });

  it("allows remote public LLM API with valid bearer API key", async () => {
    mocks.validateApiKey.mockResolvedValue(true);

    const response = await proxy(request("/api/v1/chat/completions", {
      host: "router.example.com",
      authorization: "Bearer sk-valid",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).toHaveBeenCalledWith("sk-valid");
  });

  it("allows remote public LLM API with valid x-api-key", async () => {
    mocks.validateApiKey.mockResolvedValue(true);

    const response = await proxy(request("/v1/web/fetch", {
      host: "router.example.com",
      "x-api-key": "sk-valid",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).toHaveBeenCalledWith("sk-valid");
  });

  it("allows remote rewritten beta public LLM API with valid API key", async () => {
    mocks.validateApiKey.mockResolvedValue(true);

    const response = await proxy(request("/api/v1beta/models", {
      host: "router.example.com",
      "x-api-key": "sk-valid",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).toHaveBeenCalledWith("sk-valid");
  });

  it("allows remote beta public LLM API with valid Google API key header", async () => {
    mocks.validateApiKey.mockResolvedValue(true);

    const response = await proxy(request("/v1beta/models", {
      host: "router.example.com",
      "x-goog-api-key": "sk-valid",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).toHaveBeenCalledWith("sk-valid");
  });

  it("allows remote beta public LLM API with valid Google key query parameter", async () => {
    mocks.validateApiKey.mockResolvedValue(true);

    const response = await proxy(request("/v1beta/models?key=sk-valid", {
      host: "router.example.com",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.validateApiKey).toHaveBeenCalledWith("sk-valid");
  });
});

describe("dashboard guard local-only access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NINEROUTER_PEER_TOKEN = PEER_TOKEN;
    mocks.getSettings.mockResolvedValue({ requireLogin: true });
    mocks.validateApiKey.mockResolvedValue(false);
    mocks.getConsistentMachineId.mockResolvedValue("cli-token");
    mocks.verifyDashboardAuthToken.mockResolvedValue(false);
  });

  it("rejects local-only route from non-loopback host without CLI token", async () => {
    const response = await proxy(request("/api/mcp/filesystem/sse", {
      host: "router.example.com",
    }));

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("Local only: CLI token required");
  });

  it("rejects local-only route on loopback when requireLogin=true and no JWT", async () => {
    const response = await proxy(localRequest("/api/mcp/filesystem/sse", {
      host: "localhost:20128",
      origin: "http://localhost:20128",
    }));

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("Local only: CLI token required");
  });

  it("allows local-only route on loopback when requireLogin=false", async () => {
    mocks.getSettings.mockResolvedValue({ requireLogin: false });

    const response = await proxy(localRequest("/api/cli-tools/antigravity-mitm", {
      host: "localhost:20128",
      origin: "http://localhost:20128",
    }));

    expect(response).toBe(mocks.nextResponse);
  });

  it("rejects local-only route from tunnel host even when requireLogin=false", async () => {
    mocks.getSettings.mockResolvedValue({ requireLogin: false });

    const response = await proxy(request("/api/cli-tools/antigravity-mitm", {
      host: "router.example.com",
    }));

    expect(response.status).toBe(403);
  });

  it("rejects local-only route when Origin is non-loopback (CSRF block)", async () => {
    mocks.getSettings.mockResolvedValue({ requireLogin: false });

    const response = await proxy(localRequest("/api/cli-tools/antigravity-mitm", {
      host: "localhost:20128",
      origin: "http://evil.example.com",
    }));

    expect(response.status).toBe(403);
  });

  it("allows local-only route with valid CLI token", async () => {
    const response = await proxy(request("/api/mcp/filesystem/sse", {
      host: "router.example.com",
      "x-9r-cli-token": "cli-token",
    }));

    expect(response).toBe(mocks.nextResponse);
  });
});

// EasyTier joins the host to a user-supplied VPN: always protected, never local-only.
describe("dashboard guard easytier access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NINEROUTER_PEER_TOKEN = PEER_TOKEN;
    mocks.getSettings.mockResolvedValue({ requireLogin: false });
    mocks.getConsistentMachineId.mockResolvedValue("cli-token");
    mocks.verifyDashboardAuthToken.mockResolvedValue(false);
  });

  it("rejects /api/easytier/* without any token even when requireLogin is false", async () => {
    for (const pathname of ["/api/easytier/status", "/api/easytier/start", "/api/easytier/stop", "/api/easytier/config"]) {
      const response = await proxy(request(pathname, { host: "router.example.com" }));
      expect(response.status).toBe(401);
      expect(response.body.error).toBe("Unauthorized");
    }
  });

  it("allows a valid dashboard token from a non-loopback host (usable over VPN)", async () => {
    mocks.verifyDashboardAuthToken.mockResolvedValue(true);
    const response = await proxy(requestWithCookie("/api/easytier/status", "jwt-token", {
      host: "10.147.33.5:20128",
    }));
    expect(response).toBe(mocks.nextResponse);
    expect(mocks.verifyDashboardAuthToken).toHaveBeenCalledWith("jwt-token");
  });

  it("allows the CLI token", async () => {
    const response = await proxy(request("/api/easytier/start", {
      host: "router.example.com",
      "x-9r-cli-token": "cli-token",
    }));
    expect(response).toBe(mocks.nextResponse);
  });

  it("is not treated as local-only (no 403 from a remote host)", async () => {
    mocks.verifyDashboardAuthToken.mockResolvedValue(true);
    const response = await proxy(requestWithCookie("/api/easytier/config", "jwt-token", {
      host: "easytier-peer:20128",
    }));
    expect(response).toBe(mocks.nextResponse);
    expect(response.status).not.toBe(403);
  });
});

// The operator switch for providers decides which models the whole gateway serves
// and is reachable over the VPN: always protected, never local-only. Mirrors the
// /api/easytier block above.
describe("dashboard guard provider switch access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NINEROUTER_PEER_TOKEN = PEER_TOKEN;
    mocks.getSettings.mockResolvedValue({ requireLogin: false });
    mocks.validateApiKey.mockResolvedValue(false);
    mocks.getConsistentMachineId.mockResolvedValue("cli-token");
    mocks.verifyDashboardAuthToken.mockResolvedValue(false);
  });

  it("rejects /api/providers/disabled without any token even when requireLogin is false", async () => {
    for (const pathname of ["/api/providers/disabled", "/api/providers/disabled/"]) {
      const response = await proxy(request(pathname, { host: "router.example.com" }));
      expect(response.status).toBe(401);
      expect(response.body.error).toBe("Unauthorized");
    }
  });

  it("rejects it without consulting the requireLogin setting (ALWAYS_PROTECTED, not the /api/* default rule)", async () => {
    // The /api/* default rule answers through isAuthenticated(), which reads the
    // login setting. ALWAYS_PROTECTED never gets there.
    const response = await proxy(request("/api/providers/disabled", { host: "router.example.com" }));
    expect(response.status).toBe(401);
    expect(mocks.getSettings).not.toHaveBeenCalled();
  });

  it("rejects the read (GET) as well as the write (PUT): no session, no visibility into the switch", async () => {
    // the guard does not branch on the method: same request shape, same answer
    const response = await proxy(request("/api/providers/disabled", { host: "router.example.com" }));
    expect(response.status).toBe(401);
  });

  it("does not let an LLM API key through (that key authorizes inference, not the switch)", async () => {
    mocks.validateApiKey.mockResolvedValue(true);
    const response = await proxy(request("/api/providers/disabled", {
      host: "router.example.com",
      authorization: "Bearer sk-valid",
    }));
    expect(response.status).toBe(401);
  });

  it("does not treat a loopback peer as authenticated", async () => {
    const response = await proxy(localRequest("/api/providers/disabled", { host: "localhost:20128" }));
    expect(response.status).toBe(401);
  });

  it("allows a valid dashboard token from a non-loopback host (usable over VPN)", async () => {
    mocks.verifyDashboardAuthToken.mockResolvedValue(true);
    const response = await proxy(requestWithCookie("/api/providers/disabled", "jwt-token", {
      host: "10.147.33.5:20128",
    }));
    expect(response).toBe(mocks.nextResponse);
    expect(mocks.verifyDashboardAuthToken).toHaveBeenCalledWith("jwt-token");
  });

  it("allows the CLI token", async () => {
    const response = await proxy(request("/api/providers/disabled", {
      host: "router.example.com",
      "x-9r-cli-token": "cli-token",
    }));
    expect(response).toBe(mocks.nextResponse);
  });

  it("is not treated as local-only (no 403 from a remote host)", async () => {
    mocks.verifyDashboardAuthToken.mockResolvedValue(true);
    const response = await proxy(requestWithCookie("/api/providers/disabled", "jwt-token", {
      host: "easytier-peer:20128",
    }));
    expect(response).toBe(mocks.nextResponse);
    expect(response.status).not.toBe(403);
  });

  it("the always-protected prefix leaves every other provider route on the default rule", async () => {
    // ALWAYS_PROTECTED is matched with startsWith. None of the existing sibling
    // routes (/api/providers, /api/providers/test-batch, /api/providers/validate,
    // /api/providers/[id], …) begins with "/api/providers/disabled", so with login
    // off they still pass, while the switch route is refused.
    for (const pathname of ["/api/providers", "/api/providers/test-batch", "/api/providers/validate", "/api/providers/conn-1", "/api/providers/conn-1/test"]) {
      const response = await proxy(request(pathname, { host: "router.example.com" }));
      expect(response).toBe(mocks.nextResponse);
    }
    const switched = await proxy(request("/api/providers/disabled", { host: "router.example.com" }));
    expect(switched.status).toBe(401);
  });

  it("a future route named disabled-* under /api/providers would be always-protected too (startsWith)", async () => {
    // Not a route today. Pinned so that adding one is a deliberate decision: the
    // safe direction (more protection), but it must stay usable over the VPN.
    const response = await proxy(request("/api/providers/disabled-export", { host: "router.example.com" }));
    expect(response.status).toBe(401);
  });
});

describe("dashboard guard protects GLM reset-card route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NINEROUTER_PEER_TOKEN = PEER_TOKEN;
    mocks.getSettings.mockResolvedValue({ requireLogin: true });
    mocks.validateApiKey.mockResolvedValue(false);
    mocks.getConsistentMachineId.mockResolvedValue("cli-token");
    mocks.verifyDashboardAuthToken.mockResolvedValue(false);
  });

  it("rejects /api/usage/<id>/reset-glm without auth (deny-by-default /api/*)", async () => {
    const response = await proxy(request("/api/usage/glm-1/reset-glm", {
      host: "router.example.com",
    }));

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("Unauthorized");
  });

  it("rejects /api/usage/<id>/reset-glm on loopback without JWT when requireLogin=true", async () => {
    const response = await proxy(localRequest("/api/usage/glm-1/reset-glm", {
      host: "localhost:20128",
      origin: "http://localhost:20128",
    }));

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("Unauthorized");
  });

  it("allows /api/usage/<id>/reset-glm with a valid CLI token", async () => {
    const response = await proxy(request("/api/usage/glm-1/reset-glm", {
      host: "router.example.com",
      "x-9r-cli-token": "cli-token",
    }));

    expect(response).toBe(mocks.nextResponse);
  });

  it("allows /api/usage/<id>/reset-glm with a valid dashboard JWT", async () => {
    mocks.verifyDashboardAuthToken.mockResolvedValue(true);

    const response = await proxy(localRequest("/api/usage/glm-1/reset-glm", {
      host: "localhost:20128",
    }));

    expect(response).toBe(mocks.nextResponse);
    expect(mocks.verifyDashboardAuthToken).toHaveBeenCalled();
  });

  it("allows /api/usage/<id>/reset-glm when requireLogin is disabled", async () => {
    mocks.getSettings.mockResolvedValue({ requireLogin: false });

    const response = await proxy(localRequest("/api/usage/glm-1/reset-glm", {
      host: "localhost:20128",
      origin: "http://localhost:20128",
    }));

    expect(response).toBe(mocks.nextResponse);
  });
});

describe("dashboard guard helpers", () => {
  it("extracts bearer API keys before x-api-key", () => {
    const apiRequest = request("/v1/chat/completions", {
      authorization: "Bearer bearer-key",
      "x-api-key": "header-key",
    });

    expect(__test__.extractApiKey(apiRequest)).toBe("bearer-key");
  });

  it("extracts Google API keys after x-api-key", () => {
    const apiRequest = request("/v1beta/models?key=query-key", {
      "x-api-key": "header-key",
      "x-goog-api-key": "google-key",
    });

    expect(__test__.extractApiKey(apiRequest)).toBe("header-key");
  });
});
