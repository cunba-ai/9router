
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

const CHAT_URL = "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions";

const makeResponse = (status) => new Response(JSON.stringify({ status }), {
  status,
  headers: { "Content-Type": "application/json" },
});

describe("Volcengine Ark Token Plan connection test", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
    mocks.resolveConnectionProxyConfig.mockResolvedValue({});
    mocks.updateProviderConnection.mockResolvedValue(undefined);
    mocks.getProviderConnectionById.mockResolvedValue({
      id: "ark-plan-connection",
      provider: "volcengine-ark-plan",
      authType: "apikey",
      apiKey: "ark-plan-key",
      providerSpecificData: {},
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("probes the plan chat endpoint with a one-token completion", async () => {
    global.fetch.mockResolvedValue(makeResponse(200));

    const result = await testSingleConnection("ark-plan-connection");

    expect(result.valid).toBe(true);
    expect(result.error).toBeNull();
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe(CHAT_URL);
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer ark-plan-key");
    // getDefaultModel resolves to the first entry of the live-probed plan list.
    expect(JSON.parse(options.body).model).toBe("doubao-seed-evolving");
    expect(mocks.updateProviderConnection).toHaveBeenCalledWith(
      "ark-plan-connection",
      expect.objectContaining({ testStatus: "active", lastError: null }),
    );
  });

  it("marks a wrong-gateway key as invalid", async () => {
    // The plan gateway answers 401 for coding-gateway keys — the ark/byteplus
    // status rule must treat that as an invalid key, not an upstream error.
    global.fetch.mockResolvedValue(makeResponse(401));

    const result = await testSingleConnection("ark-plan-connection");

    expect(result.valid).toBe(false);
    expect(result.error).toBe("Invalid API key");
  });

  it("treats non-auth upstream errors as valid reachability", async () => {
    global.fetch.mockResolvedValue(makeResponse(429));

    const result = await testSingleConnection("ark-plan-connection");

    expect(result.valid).toBe(true);
  });
});
