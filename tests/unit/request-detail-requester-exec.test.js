import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";

// EXECUTION test for the requester link: the real handleChatCore resolves the raw API key to
// the key's NAME (real getApiKeyName against a temp DB) and passes it to saveRequestDetail
// (real buildRequestDetail). The source-text assertions in request-detail-requester.test.js
// only prove the words "apiKeyName" appear at the call sites; this proves the value flows.
// No upstream network is needed: the detail is also written when the executor throws.
// The mock harness below mirrors tests/unit/minimax-transport-target-format.test.js, except
// that the two modules under test (requestDetail.js and the usageDb name resolver) are REAL.

const saved = vi.hoisted(() => ({ details: [] }));

const { executeMock } = vi.hoisted(() => ({
  executeMock: vi.fn(async () => {
    throw new Error("upstream unreachable (test)");
  }),
}));

vi.mock("../../open-sse/executors/index.js", () => ({
  getExecutor: vi.fn(() => ({
    execute: executeMock,
    refreshCredentials: vi.fn().mockResolvedValue(null),
  })),
}));

vi.mock("../../open-sse/translator/index.js", () => ({
  translateRequest: vi.fn((sourceFormat, targetFormat, model, body) => ({
    ...body,
    model,
    _translatedFrom: sourceFormat,
    _translatedTo: targetFormat,
  })),
}));

vi.mock("../../open-sse/handlers/chatCore/nonStreamingHandler.js", () => ({
  handleNonStreamingResponse: vi.fn(async () => ({ success: true })),
}));

vi.mock("../../open-sse/utils/requestLogger.js", () => ({
  createRequestLogger: vi.fn(async () => ({
    logClientRawRequest: vi.fn(),
    logRawRequest: vi.fn(),
    logTargetRequest: vi.fn(),
    logError: vi.fn(),
  })),
}));

vi.mock("../../open-sse/utils/clientDetector.js", () => ({
  detectClientTool: vi.fn(() => null),
  isNativePassthrough: vi.fn(() => false),
}));

vi.mock("../../open-sse/utils/bypassHandler.js", () => ({
  handleBypassRequest: vi.fn(() => null),
}));

vi.mock("../../open-sse/utils/streamHandler.js", () => ({
  createStreamController: vi.fn(() => ({
    signal: undefined,
    handleComplete: vi.fn(),
    handleError: vi.fn(),
  })),
}));

vi.mock("../../open-sse/services/tokenRefresh.js", () => ({
  refreshWithRetry: vi.fn(),
}));

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  default: vi.fn(),
  proxyAwareFetch: vi.fn(),
}));

vi.mock("../../open-sse/translator/formats/claude.js", () => ({
  normalizeClaudePassthrough: vi.fn(),
  anchorClaudeCache: vi.fn(),
}));

vi.mock("../../open-sse/utils/toolDeduper.js", () => ({
  dedupeTools: vi.fn((tools) => ({ tools, stripped: [] })),
}));

vi.mock("../../open-sse/rtk/caveman.js", () => ({ injectCaveman: vi.fn() }));
vi.mock("../../open-sse/rtk/ponytail.js", () => ({ injectPonytail: vi.fn() }));
vi.mock("../../open-sse/rtk/index.js", () => ({
  compressMessages: vi.fn(() => null),
  formatRtkLog: vi.fn(() => ""),
}));
vi.mock("../../open-sse/rtk/headroom.js", () => ({
  compressWithHeadroom: vi.fn(async () => null),
  formatHeadroomLog: vi.fn(() => ""),
  formatHeadroomSizeLog: vi.fn(() => ""),
  isHeadroomPhantomSavings: vi.fn(() => false),
}));
vi.mock("../../open-sse/rtk/pxpipe.js", () => ({
  compressWithPxpipe: vi.fn(async () => ({ body: null, summary: null })),
}));

vi.mock("../../open-sse/translator/concerns/prefetch.js", () => ({
  prefetchRemoteImages: vi.fn(async () => 0),
}));

// The two modules under test stay REAL (no mock):
//  - open-sse/handlers/chatCore/requestDetail.js (buildRequestDetail / extractRequestConfig)
//  - the usageDb name resolver (getApiKeyName) via @/lib/usageDb.js
vi.mock("@/lib/usageDb.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    saveRequestDetail: vi.fn((detail) => {
      saved.details.push(detail);
      return Promise.resolve();
    }),
    trackPendingRequest: vi.fn(),
    appendRequestLog: vi.fn(() => Promise.resolve()),
  };
});

const KEY_NAME = "zcode-laptop";
let created = null; // the key the product code generated: { id, key, name }

const ensureKey = async () => {
  if (created) return created;
  const { initDb } = await import("@/lib/db/index.js");
  await initDb();
  const { createApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
  created = await createApiKey(KEY_NAME, "machine-e2e");
  return created;
};

const makeOptions = (apiKey) => ({
  body: { model: "glm-5.4", messages: [{ role: "user", content: "hi" }] },
  modelInfo: { provider: "glm-cn", model: "glm-5.4" },
  credentials: { apiKey: "upstream-secret", providerSpecificData: {} },
  clientRawRequest: {
    endpoint: "/v1/chat/completions",
    body: { model: "glm-5.4", messages: [{ role: "user", content: "hi" }] },
    headers: { accept: "application/json" },
  },
  apiKey,
  connectionId: "conn-e2e",
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
});

const through = (p) =>
  p.catch((e) => {
    throw new Error("handleChatCore threw before writing a detail: " + (e?.stack || e));
  });

describe("requester link, executed end to end through the real handleChatCore", () => {
  beforeEach(() => {
    saved.details.length = 0;
    executeMock.mockClear();
  });

  it("a request carrying a known key stores that key's NAME on the detail, never the raw key", async () => {
    const k = await ensureKey();
    await through((await import("../../open-sse/handlers/chatCore.js")).handleChatCore(makeOptions(k.key)));
    expect(saved.details.length).toBeGreaterThan(0);
    for (const d of saved.details) {
      expect(d.apiKeyName).toBe(KEY_NAME);
      expect(JSON.stringify(d)).not.toContain(k.key);
    }
  });

  it("no key sent: the detail carries null", async () => {
    await ensureKey();
    await through((await import("../../open-sse/handlers/chatCore.js")).handleChatCore(makeOptions(null)));
    expect(saved.details.length).toBeGreaterThan(0);
    for (const d of saved.details) expect(d.apiKeyName).toBeNull();
  });

  it("an unknown key stores null rather than throwing or leaking the key", async () => {
    await ensureKey();
    const odd = "sk-not-a-real-key-zzzz";
    await through((await import("../../open-sse/handlers/chatCore.js")).handleChatCore(makeOptions(odd)));
    expect(saved.details.length).toBeGreaterThan(0);
    for (const d of saved.details) {
      expect(d.apiKeyName).toBeNull();
      expect(JSON.stringify(d)).not.toContain(odd);
    }
  });

  it("the stored object is the real buildRequestDetail shape (not a mocked pass-through)", async () => {
    const k = await ensureKey();
    await through((await import("../../open-sse/handlers/chatCore.js")).handleChatCore(makeOptions(k.key)));
    const d = saved.details[0];
    expect(d).toMatchObject({ provider: "glm-cn", model: "glm-5.4", connectionId: "conn-e2e", apiKeyName: KEY_NAME });
    expect(typeof d.timestamp).toBe("string");
    expect(d.latency).toHaveProperty("total");
    expect(d.tokens).toHaveProperty("prompt_tokens");
    // the field picker that persists details must keep the name
    const repo = fs.readFileSync(new URL("../../src/lib/db/repos/requestDetailsRepo.js", import.meta.url), "utf-8");
    expect(repo).toContain("apiKeyName: item.apiKeyName || null");
  });
});
