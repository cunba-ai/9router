import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderConnectionById: vi.fn(),
  updateProviderConnection: vi.fn(),
  resolveConnectionProxyConfig: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json(body, init = {}) {
      return new Response(JSON.stringify(body), {
        status: init.status || 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  },
}));

// testUtils pulls in src/lib/network/connectionProxy.js, which reads proxy pools
// through @/models — keep it away from the real DB layer.
vi.mock("@/models", () => ({
  getProxyPoolById: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getProviderConnectionById: mocks.getProviderConnectionById,
  updateProviderConnection: mocks.updateProviderConnection,
}));

vi.mock("@/lib/network/connectionProxy", () => ({
  resolveConnectionProxyConfig: mocks.resolveConnectionProxyConfig,
}));

vi.mock("@/lib/network/proxyTest", () => ({
  testProxyUrl: vi.fn(),
}));

const { testSingleConnection } = await import("../../src/app/api/providers/[id]/test/testUtils.js");

const MODELS_URL = "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/models";

const makeResponse = (status) => new Response(JSON.stringify({ status }), {
  status,
  headers: { "Content-Type": "application/json" },
});

describe("Bailian Token Plan connection test", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
    mocks.resolveConnectionProxyConfig.mockResolvedValue({});
    mocks.updateProviderConnection.mockResolvedValue(undefined);
    mocks.getProviderConnectionById.mockResolvedValue({
      id: "bailian-connection",
      provider: "bailian",
      authType: "apikey",
      apiKey: "sk-plan",
      providerSpecificData: {},
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("probes the compatible-mode model list with the plan key", async () => {
    global.fetch.mockResolvedValue(makeResponse(200));

    const result = await testSingleConnection("bailian-connection");

    expect(result.valid).toBe(true);
    expect(result.error).toBeNull();
    expect(global.fetch).toHaveBeenCalledWith(
      MODELS_URL,
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer sk-plan" }),
      }),
    );
    expect(mocks.updateProviderConnection).toHaveBeenCalledWith(
      "bailian-connection",
      expect.objectContaining({ testStatus: "active", lastError: null }),
    );
  });

  it("marks a rejected plan key as invalid", async () => {
    global.fetch.mockResolvedValue(makeResponse(401));

    const result = await testSingleConnection("bailian-connection");

    expect(result.valid).toBe(false);
    expect(result.error).toBe("Invalid API key");
    expect(mocks.updateProviderConnection).toHaveBeenCalledWith(
      "bailian-connection",
      expect.objectContaining({ testStatus: "error" }),
    );
  });

  it("reports upstream failures with their status", async () => {
    global.fetch.mockResolvedValue(makeResponse(500));

    const result = await testSingleConnection("bailian-connection");

    expect(result.valid).toBe(false);
    expect(result.error).toBe("Plan model list error (500)");
  });
});
