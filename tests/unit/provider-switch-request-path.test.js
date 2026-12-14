// Operator switch on the request path: a request aimed at a switched-off
// provider is refused with 404 BEFORE any credential is selected and before any
// upstream call, for every handler family. The real handlers and the real model
// resolution (src/sse/services/model.js) run; auth.js, the *Core engines and
// fetch are doubles so the test can assert they were never reached.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  getSettings: vi.fn(),
  handleChatCore: vi.fn(),
  handleEmbeddingsCore: vi.fn(),
  handleImageGenerationCore: vi.fn(),
  handleTtsCore: vi.fn(),
  handleSttCore: vi.fn(),
  handleVideoProxyCore: vi.fn(),
  handleSearchCore: vi.fn(),
  handleFetchCore: vi.fn(),
  handleSystemoneCore: vi.fn(),
  handleComboChat: vi.fn(),
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: false })),
  clearAccountError: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  getModelAliases: async () => ({}),
  getComboByName: async () => null,
  getProviderNodes: async () => [],
  getCombos: async () => [],
  getProviderConnections: async () => [],
  getProviderConnectionById: async () => null,
  getCustomModels: async () => [],
}));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  markAccountUnavailable: mocks.markAccountUnavailable,
  clearAccountError: mocks.clearAccountError,
  extractApiKey: (request) => {
    const a = request.headers.get("Authorization");
    return a?.startsWith("Bearer ") ? a.slice(7) : request.headers.get("x-api-key");
  },
  isValidApiKey: async () => true,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: async (_p, c) => c,
  updateProviderCredentials: vi.fn(),
}));
vi.mock("@/sse/services/keyAccess.js", () => ({
  getKeyAccessContext: async () => null,
  enforceKeyAccess: async () => null,
  enforceKeyAccessResolved: async () => null,
  enforceKeyAccessProvider: async () => null,
  filterAdapterModels: async (_c, augmented) => augmented,
  filterModelsListForKey: async (_c, list) => list,
}));
// The real smart router is exercised below ("fails open"); chat.js only reaches it
// through handleComboChat, which is a double that never calls resolveSmartChoice.
vi.mock("@/sse/services/antigravityQuota.js", () => ({ handleAntigravityQuotaError: vi.fn(), clearAntigravityStrikes: vi.fn() }));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.handleChatCore }));
vi.mock("open-sse/handlers/embeddingsCore.js", () => ({ handleEmbeddingsCore: mocks.handleEmbeddingsCore }));
vi.mock("open-sse/handlers/imageGenerationCore.js", () => ({ handleImageGenerationCore: mocks.handleImageGenerationCore }));
vi.mock("open-sse/handlers/imageProviders/index.js", () => ({ getImageAdapter: () => null }));
vi.mock("open-sse/handlers/ttsCore.js", () => ({ handleTtsCore: mocks.handleTtsCore }));
vi.mock("open-sse/handlers/sttCore.js", () => ({ handleSttCore: mocks.handleSttCore }));
vi.mock("open-sse/handlers/videoCore.js", () => ({
  handleVideoProxyCore: mocks.handleVideoProxyCore,
  getVideoConfig: (provider) => (provider === "xai" || provider === "veoaifree-web" ? { enabled: true } : null),
  sanitizeSecrets: (text) => text,
}));
vi.mock("open-sse/handlers/search/index.js", () => ({ handleSearchCore: mocks.handleSearchCore }));
vi.mock("open-sse/handlers/fetch/index.js", () => ({ handleFetchCore: mocks.handleFetchCore }));
vi.mock("open-sse/handlers/systemoneCore.js", () => ({
  handleSystemoneCore: mocks.handleSystemoneCore,
  validateSystemonePayload: () => null,
}));
vi.mock("open-sse/services/combo.js", async (importOriginal) => ({
  ...await importOriginal(),
  handleComboChat: mocks.handleComboChat,
}));
vi.mock("@/shared/utils/ssrfGuard.js", () => ({ assertPublicUrlResolved: async () => {} }));
vi.mock("@/lib/pxpipe/loader.js", () => ({ getTransform: async () => null }));
vi.mock("@/lib/pxpipe/events.js", () => ({ appendPxpipeEvent: vi.fn() }));
vi.mock("@/lib/headroom/detect", () => ({ DEFAULT_HEADROOM_URL: "http://localhost:8787" }));

const { handleChat } = await import("../../src/sse/handlers/chat.js");
const { handleEmbeddings } = await import("../../src/sse/handlers/embeddings.js");
const { handleImageGeneration } = await import("../../src/sse/handlers/imageGeneration.js");
const { handleTts } = await import("../../src/sse/handlers/tts.js");
const { handleStt } = await import("../../src/sse/handlers/stt.js");
const { handleVideoCreate, handleVideoGet } = await import("../../src/sse/handlers/videoGeneration.js");
const { handleSearch } = await import("../../src/sse/handlers/search.js");
const { handleFetch } = await import("../../src/sse/handlers/fetch.js");
const { handleSystemone } = await import("../../src/sse/handlers/systemone.js");
const geminiRoute = await import("../../src/app/api/v1beta/models/[...path]/route.js");
const { resolveSmartChoice } = await import("../../src/sse/services/systemoneRouter.js");
const routerModule = await import("../../src/sse/services/systemoneRouter.js");

const enc = new TextEncoder();
const sse = () => new Response(new ReadableStream({
  start(c) { c.enqueue(enc.encode('data: {"id":"x","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}\n\ndata: [DONE]\n\n')); c.close(); },
}), { status: 200, headers: { "Content-Type": "text/event-stream" } });
const ok = () => ({ success: true, response: new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }) });
const CRED = { connectionId: "conn-1", connectionName: "mock", apiKey: "k", providerSpecificData: {} };
const msg = (id) => `Provider "${id}" is disabled by the operator`;

const setSwitch = (...ids) => {
  mocks.getSettings.mockResolvedValue({ requireApiKey: false, disabledProviders: ids });
  // The real credential selection returns a marker for a switched-off provider
  // instead of credentials. Mirror that, so handlers which rely on the marker
  // (they have no lookup-free branch) are exercised the same way as in production.
  mocks.getProviderCredentials.mockImplementation(async (provider) => (
    ids.includes(provider) ? { disabledProvider: true, provider } : CRED
  ));
};

const post = (path, body) => new Request(`http://localhost${path}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
const sttRequest = (model) => {
  const fd = new FormData();
  fd.set("model", model);
  fd.set("file", new Blob([new Uint8Array(4)], { type: "audio/wav" }), "a.wav");
  return new Request("http://localhost/v1/audio/transcriptions", { method: "POST", body: fd });
};

const originalFetch = global.fetch;
beforeEach(() => {
  vi.clearAllMocks();
  global.fetch = vi.fn();
  setSwitch([]);
  mocks.getProviderCredentials.mockResolvedValue(CRED);
  mocks.handleChatCore.mockResolvedValue({ success: true, response: sse() });
  for (const m of [mocks.handleEmbeddingsCore, mocks.handleTtsCore, mocks.handleSttCore, mocks.handleVideoProxyCore,
    mocks.handleSearchCore, mocks.handleSystemoneCore]) m.mockResolvedValue(ok());
  mocks.handleImageGenerationCore.mockResolvedValue({ success: true, response: new Response("img", { status: 200 }) });
  mocks.handleFetchCore.mockResolvedValue({ success: true, data: { markdown: "x" } });
  mocks.handleComboChat.mockImplementation(async ({ handleSingleModel, models }) => handleSingleModel({}, models[0]));
});
afterEach(() => { global.fetch = originalFetch; });

// Which provider each handler targets, and how to call it. `model` is written
// the way a client writes it (alias prefix where one exists).
const FAMILIES = [
  { name: "chat", provider: "opencode", model: "oc/muse-spark-1.2-contributor-free",
    call: (m) => handleChat(post("/v1/chat/completions", { model: m, stream: true, messages: [{ role: "user", content: "hi" }] })) },
  { name: "embeddings", provider: "openai", model: "openai/text-embedding-3-small",
    call: (m) => handleEmbeddings(post("/v1/embeddings", { model: m, input: "x" })) },
  { name: "image", provider: "openai", model: "openai/dall-e-3",
    call: (m) => handleImageGeneration(post("/v1/images/generations", { model: m, prompt: "x" })) },
  { name: "tts", provider: "openai", model: "openai/tts-1",
    call: (m) => handleTts(post("/v1/audio/speech", { model: m, input: "x" })) },
  { name: "stt", provider: "openai", model: "openai/whisper-1",
    call: (m) => handleStt(sttRequest(m)) },
  { name: "video", provider: "xai", model: "xai/grok-imagine-video",
    call: (m) => handleVideoCreate(post("/v1/videos/generations", { model: m, prompt: "x" }), "generations") },
  { name: "systemone", provider: "opencode", model: "oc/jev-1.13-free",
    call: (m) => handleSystemone(post("/v1/systemone", { model: m, state: {}, questions: { q: "?" } })) },
  { name: "search", provider: "tavily", model: "tavily",
    call: (m) => handleSearch(post("/v1/search", { model: m, query: "x" })) },
  { name: "fetch", provider: "tavily", model: "tavily",
    call: (m) => handleFetch(post("/v1/web/fetch", { model: m, url: "https://example.com" })) },
];
const CORE_OF = {
  chat: "handleChatCore", embeddings: "handleEmbeddingsCore", image: "handleImageGenerationCore", tts: "handleTtsCore",
  stt: "handleSttCore", video: "handleVideoProxyCore", systemone: "handleSystemoneCore", search: "handleSearchCore", fetch: "handleFetchCore",
};
// Families refused in the handler itself, BEFORE getProviderCredentials is ever
// entered. Each of these handlers reads the settings before the switch check, so
// it derives the switched-off set from that read and refuses without a lookup.
// Chat is the exception: a chat request is refused inside handleSingleModelChat's
// credential selection (the marker below), so the lookup is entered there — the
// handler itself must not refuse, because the requested model may be a combo
// whose members live on other providers.
const REFUSED_IN_HANDLER = new Set(["embeddings", "image", "tts", "stt", "video", "systemone", "search", "fetch"]);

describe.each(FAMILIES)("$name handler", ({ name, provider, model, call }) => {
  it("serves the request when the provider is enabled", async () => {
    const res = await call(model);
    expect(res.status).toBe(200);
    expect(mocks[CORE_OF[name]]).toHaveBeenCalled();
  });

  it("refuses with 404 and the exact message when the provider is switched off", async () => {
    setSwitch(provider);
    const res = await call(model);
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe(msg(provider));
  });

  it("selects no credentials and makes no upstream call when switched off", async () => {
    setSwitch(provider);
    await call(model);
    if (REFUSED_IN_HANDLER.has(name)) {
      expect(mocks.getProviderCredentials).not.toHaveBeenCalled();
    } else {
      // chat: the lookup is entered, and the set reaches it through `options`
      expect(mocks.getProviderCredentials).toHaveBeenCalled();
      for (const callArgs of mocks.getProviderCredentials.mock.calls) {
        expect(callArgs[3]?.disabledProviders).toEqual([provider]);
      }
    }
    // Whatever was asked of credential selection, it returned no credential:
    // the engine never ran and no network request left the process.
    expect(mocks[CORE_OF[name]]).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    // nothing was locked: the provider's connections stay as they were
    expect(mocks.markAccountUnavailable).not.toHaveBeenCalled();
    expect(mocks.clearAccountError).not.toHaveBeenCalled();
  });

  it("is not affected when a different provider is switched off", async () => {
    setSwitch("gemini-cli");
    const res = await call(model);
    expect(res.status).toBe(200);
  });

  it("reads the settings once per request (the switch reuses that read)", async () => {
    mocks.getSettings.mockClear();
    await call(model);
    if (REFUSED_IN_HANDLER.has(name)) {
      // exactly the one read the handler made for its own settings, before the check
      expect(mocks.getSettings).toHaveBeenCalledTimes(1);
    } else {
      // chat: the handler's read + handleSingleModelChat's read for the engine call
      expect(mocks.getSettings).toHaveBeenCalledTimes(2);
    }
  });
});

describe("chat: the check runs on the final modelInfo.provider", () => {
  const chat = (model) => handleChat(post("/v1/chat/completions", { model, stream: true, messages: [{ role: "user", content: "hi" }] }));

  it("resolves a model alias to its provider before the check", async () => {
    // "gpt-build" style aliases come from the alias map; a bare id infers its
    // provider from the name (gpt-* -> openai).
    setSwitch("openai");
    const res = await chat("gpt-4o");
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe(msg("openai"));
    expect(mocks.handleChatCore).not.toHaveBeenCalled();
    expect(mocks.markAccountUnavailable).not.toHaveBeenCalled();
  });

  it("checks the provider a client alias points at, by canonical id", async () => {
    setSwitch("opencode");
    const res = await chat("oc/muse-spark-1.2-contributor-free");
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe(msg("opencode"));
  });

  it("a switched-off provider does not refuse a bare model owned by another provider", async () => {
    setSwitch("openai");
    // claude-* infers provider "anthropic", which is not switched off
    const res = await chat("claude-sonnet-4-5");
    expect(res.status).toBe(200);
  });
});

describe("chat: credentialed provider on the provider's own id", () => {
  it("returns the specific message, not the generic no-credentials one", async () => {
    setSwitch("anthropic");
    const res = await handleChat(post("/v1/chat/completions", { model: "anthropic/claude-sonnet-4-5", stream: true, messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(404);
    const text = (await res.json()).error.message;
    expect(text).toBe(msg("anthropic"));
    expect(text).not.toContain("No active credentials");
    expect(mocks.handleChatCore).not.toHaveBeenCalled();
  });
});

describe("systemone router (smart choice): fails open", () => {
  it("under test is the real module, not a mock that returns null on its own", () => {
    expect(vi.isMockFunction(routerModule.resolveSmartChoice)).toBe(false);
    // sanity: with no prompt there is nothing to classify, and it returns null
    // for that reason — so a null result below is only meaningful together
    // with the "no credential selected" assertion.
  });
  it("returns null instead of calling the router model's provider when it is switched off", async () => {
    setSwitch("opencode");
    const result = await resolveSmartChoice({
      body: { messages: [{ role: "user", content: "pick one" }] },
      models: ["openai/gpt-4o", "gemini/gemini-2.5-pro"],
      log: { debug: vi.fn(), warn: vi.fn(), info: vi.fn() },
    });
    expect(result).toBeNull();
    // The default router model is oc/jev-1.13-free. Credential selection is
    // entered, but it returns the switch marker, so the router evaluates nothing
    // and sends nothing upstream.
    expect(mocks.getProviderCredentials).toHaveBeenCalledTimes(1);
    expect(mocks.getProviderCredentials.mock.calls[0][0]).toBe("opencode");
    expect(mocks.handleSystemoneCore).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    // The same call with opencode enabled DOES reach the router, which proves the
    // null above came from the switch and not from an empty prompt.
    setSwitch([]);
    await resolveSmartChoice({
      body: { messages: [{ role: "user", content: "pick one" }] },
      models: ["openai/gpt-4o", "gemini/gemini-2.5-pro"],
      log: { debug: vi.fn(), warn: vi.fn(), info: vi.fn() },
    });
    // second call (the control) went on to evaluate the router
    expect(mocks.getProviderCredentials).toHaveBeenCalledTimes(2);
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(1);
  });

  it("fails open for a configured router model on a switched-off provider", async () => {
    setSwitch("gemini");
    const result = await resolveSmartChoice({
      body: { messages: [{ role: "user", content: "pick one" }] },
      models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-5"],
      routerModel: "gemini/gemini-2.5-pro",
      log: { debug: vi.fn(), warn: vi.fn(), info: vi.fn() },
    });
    expect(result).toBeNull();
    expect(mocks.handleSystemoneCore).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();

    // control: the same call with gemini enabled goes on to evaluate
    setSwitch([]);
    await resolveSmartChoice({
      body: { messages: [{ role: "user", content: "pick one" }] },
      models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-5"],
      routerModel: "gemini/gemini-2.5-pro",
      log: { debug: vi.fn(), warn: vi.fn(), info: vi.fn() },
    });
    expect(mocks.getProviderCredentials).toHaveBeenCalledTimes(2);
    expect(mocks.getProviderCredentials.mock.calls[1][0]).toBe("gemini");
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(1);
  });

  it("still evaluates when the router provider is enabled", async () => {
    mocks.handleSystemoneCore.mockResolvedValue({
      success: true,
      response: new Response(JSON.stringify({ answers: { route: { choice: "openai/gpt-4o", confidence: 0.9 } } }), { status: 200, headers: { "Content-Type": "application/json" } }),
    });
    const result = await resolveSmartChoice({
      body: { messages: [{ role: "user", content: "pick one" }] },
      models: ["openai/gpt-4o", "anthropic/claude-sonnet-4-5"],
      routerModel: "gemini/gemini-2.5-pro",
      log: { debug: vi.fn(), warn: vi.fn(), info: vi.fn() },
    });
    // resolveSmartChoice never throws: a swallowed error also reads as `null`, so
    // surface the reason when the expected decision does not come back.
    if (!result) {
      const reasons = mocks.handleSystemoneCore.mock.calls.length === 0
        ? ["handleSystemoneCore was never called"]
        : [];
      throw new Error(`smart router returned null; ${reasons.join("; ") || "see warn log"}`);
    }
    expect(result.choice).toBe("openai/gpt-4o");
    expect(mocks.getProviderCredentials).toHaveBeenCalledTimes(1);
    expect(mocks.getProviderCredentials.mock.calls[0][0]).toBe("gemini");
  });
});

describe("video poll (GET): provider comes from a connection id", () => {
  const get = (headers = {}) => handleVideoGet(new Request("http://localhost/v1/videos/req-1", { headers }), "req-1");

  it("refuses when the pinned connection's provider is switched off", async () => {
    setSwitch("xai");
    const res = await get({ "x-connection-id": "conn-1" });
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe(msg("xai"));
    expect(mocks.getProviderCredentials).not.toHaveBeenCalled();
  });

  it("refuses the default video provider when it is switched off", async () => {
    setSwitch("xai");
    const res = await get();
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe(msg("xai"));
    expect(mocks.handleVideoProxyCore).not.toHaveBeenCalled();
  });

  it("refuses an explicitly requested provider that is switched off", async () => {
    setSwitch("xai");
    const res = await handleVideoGet(new Request("http://localhost/v1/videos/req-1?provider=xai"), "req-1");
    expect(res.status).toBe(404);
  });

  it("polls as before when the provider is enabled", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(mocks.handleVideoProxyCore).toHaveBeenCalled();
  });
});

describe("gemini native TTS route (calls getProviderCredentials directly)", () => {
  const native = () => geminiRoute.POST(
    new Request("http://localhost/v1beta/models/gemini-2.5-flash-preview-tts:generateContent", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: "x" }] }], generationConfig: { responseModalities: ["AUDIO"] } }),
    }),
    { params: Promise.resolve({ path: ["gemini-2.5-flash-preview-tts:generateContent"] }) },
  );

  it("refuses with 404 when gemini is switched off, without selecting credentials or calling upstream", async () => {
    setSwitch("gemini");
    const res = await native();
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe(msg("gemini"));
    // The route is refused by the marker credential selection returns; it must
    // not forward the request with that marker used as an API key.
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mocks.markAccountUnavailable).not.toHaveBeenCalled();
  });

  it("proceeds when gemini is enabled: credentials are selected and the request goes upstream", async () => {
    mocks.getProviderCredentials.mockResolvedValue({ ...CRED, apiKey: "gemini-key" });
    const upstream = new Response(JSON.stringify({ candidates: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    global.fetch = vi.fn(async () => upstream);
    const res = await native();
    expect(mocks.getProviderCredentials).toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    // the selected API key is what reaches the upstream, as the Gemini header
    const [url, init] = global.fetch.mock.calls[0];
    expect(String(url)).toContain("generativelanguage.googleapis.com");
    expect(init.headers["x-goog-api-key"]).toBe("gemini-key");
    expect(res.status).toBe(200);
  });

  it("returns 404, not the route's own 503 no-credentials envelope", async () => {
    setSwitch("gemini");
    const res = await native();
    expect(res.status).toBe(404);
    expect(res.status).not.toBe(503);
  });
});

describe("noAuth providers: refused on the branch that never asks for credentials", () => {
  // These providers are served without any credential lookup, so the check must
  // sit in the handler itself.
  const NOAUTH = [
    { name: "image", provider: "sdwebui", model: "sdwebui/sd", call: (m) => handleImageGeneration(post("/v1/images/generations", { model: m, prompt: "x" })), core: "handleImageGenerationCore" },
    { name: "search", provider: "searxng", model: "searxng", call: (m) => handleSearch(post("/v1/search", { model: m, query: "x" })), core: "handleSearchCore" },
  ];

  it.each(NOAUTH)("$name: $provider is refused without an upstream call", async ({ provider, model, call, core }) => {
    setSwitch(provider);
    const res = await call(model);
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe(msg(provider));
    expect(mocks.getProviderCredentials).not.toHaveBeenCalled();
    expect(mocks[core]).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each(NOAUTH)("$name: $provider is served when enabled, with no credential lookup", async ({ model, call, core }) => {
    const res = await call(model);
    expect(res.status).not.toBe(404);
    expect(mocks[core]).toHaveBeenCalled();
    expect(mocks.getProviderCredentials).not.toHaveBeenCalled();
  });

  it("an unknown search provider is still a 400, not a disabled-provider 404", async () => {
    setSwitch("searxng");
    const res = await handleSearch(post("/v1/search", { model: "not-a-provider", query: "x" }));
    expect(res.status).toBe(400);
  });
});
