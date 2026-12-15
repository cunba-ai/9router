import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
import {
  getGlmUsage,
  fetchGlmResetCards,
  parseGlmResetCardExpireTime,
} from "../../open-sse/services/usage/glm.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const CHINA_QUOTA_URL = "https://open.bigmodel.cn/api/monitor/usage/quota/limit";
const INTL_QUOTA_URL = "https://api.z.ai/api/monitor/usage/quota/limit";

const SAMPLE_USAGE = {
  code: 200,
  msg: "Operation successful",
  data: {
    limits: [
      {
        type: "CREDIT_LIMIT",
        unit: 3,
        number: 5,
        percentage: 25,
        nextResetTime: 1787905548392,
      },
    ],
    level: "lite",
  },
  success: true,
};

const FUTURE_EXPIRE = "2099-12-22 23:59:20";
const PAST_EXPIRE = "2020-12-09 03:00:20";

function listBody(fiveHour, week = []) {
  return {
    code: 200,
    msg: "操作成功",
    success: true,
    data: {
      customerId: 123,
      targetType: "PERSONAL",
      organizationId: null,
      projectId: null,
      lastFiveHourResetTime: null,
      lastWeekResetTime: null,
      fiveHourResets: fiveHour,
      weekResets: week,
    },
  };
}

describe("parseGlmResetCardExpireTime", () => {
  it("parses naive datetime as China Standard Time (UTC+8), not UTC", () => {
    // Live card granted 2026-12-16 01:18 Beijing with a 2h validity carried
    // expireTime "2026-12-16 03:18:14". Reading it as UTC kept the card
    // "valid" for 8 extra hours; it is 03:18 Beijing = 19:18 UTC the day before.
    expect(parseGlmResetCardExpireTime("2026-12-16 03:18:14")).toBe(
      "2026-12-15T19:18:14.000Z",
    );
    expect(parseGlmResetCardExpireTime("2026-12-09 03:00:20")).toBe(
      "2026-12-08T19:00:20.000Z",
    );
  });

  it("does not depend on the process timezone", () => {
    const previous = process.env.TZ;
    try {
      for (const tz of ["UTC", "America/New_York", "Asia/Shanghai"]) {
        process.env.TZ = tz;
        expect(parseGlmResetCardExpireTime("2026-12-16 03:18:14"), tz).toBe(
          "2026-12-15T19:18:14.000Z",
        );
      }
    } finally {
      if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
    }
  });

  it("keeps values that already carry their own offset or are epoch ms", () => {
    expect(parseGlmResetCardExpireTime("2026-12-16T03:18:14+08:00")).toBe("2026-12-15T19:18:14.000Z");
    expect(parseGlmResetCardExpireTime("2026-12-15T19:18:14.000Z")).toBe("2026-12-15T19:18:14.000Z");
  });

  it("returns null for garbage strings", () => {
    expect(parseGlmResetCardExpireTime("not-a-date")).toBeNull();
    expect(parseGlmResetCardExpireTime("")).toBeNull();
    expect(parseGlmResetCardExpireTime(null)).toBeNull();
    expect(parseGlmResetCardExpireTime(42)).toBeNull();
  });
});

describe("getGlmUsage reset cards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns resetCards with correct shapes for glm-cn (china base)", async () => {
    proxyAwareFetch.mockImplementation((url) => {
      if (url === CHINA_QUOTA_URL) return Promise.resolve(jsonResponse(SAMPLE_USAGE));
      if (url === `${new URL(CHINA_QUOTA_URL).origin}/api/biz/customer-package-reset/list?targetType=PERSONAL`) {
        return Promise.resolve(jsonResponse(listBody([
          { recordId: 3253125, grantType: "DIRECT", expireTime: FUTURE_EXPIRE, available: true },
          { recordId: 3253126, grantType: "DIRECT", expireTime: PAST_EXPIRE, available: false },
        ], [
          { recordId: 9001, grantType: "GLOBAL", expireTime: FUTURE_EXPIRE, available: true },
        ])));
      }
      return Promise.reject(new Error(`unexpected url ${url}`));
    });

    const usage = await getGlmUsage("glm-key", "glm-cn", null);

    expect(usage.message).toBeUndefined();
    expect(usage.plan).toBe("Lite");
    expect(usage.quotas["Session (5h)"]).toBeDefined();
    expect(usage.resetCards).toEqual({
      fiveHour: [
        { recordId: 3253125, grantType: "DIRECT", expireTime: "2099-12-22T15:59:20.000Z", available: true },
        { recordId: 3253126, grantType: "DIRECT", expireTime: "2020-12-08T19:00:20.000Z", available: false },
      ],
      week: [
        { recordId: 9001, grantType: "GLOBAL", expireTime: "2099-12-22T15:59:20.000Z", available: true },
      ],
    });
    expect(proxyAwareFetch).toHaveBeenCalledTimes(2);
    const authHeaders = proxyAwareFetch.mock.calls.map(([, init]) => init.headers.Authorization);
    expect(authHeaders).toEqual(["Bearer glm-key", "Bearer glm-key"]);
  });

  it("hits api.z.ai for international glm", async () => {
    proxyAwareFetch.mockImplementation((url) => {
      if (url === INTL_QUOTA_URL) return Promise.resolve(jsonResponse(SAMPLE_USAGE));
      if (String(url).startsWith("https://api.z.ai/api/biz/customer-package-reset/list")) {
        return Promise.resolve(jsonResponse(listBody([])));
      }
      return Promise.reject(new Error(`unexpected url ${url}`));
    });

    const usage = await getGlmUsage("glm-key", "glm", null);
    expect(usage.plan).toBe("Lite");
    expect(usage.resetCards).toEqual({ fiveHour: [], week: [] });
  });

  it("keeps quotas usable when the card list request rejects", async () => {
    proxyAwareFetch.mockImplementation((url) => {
      if (url === CHINA_QUOTA_URL) return Promise.resolve(jsonResponse(SAMPLE_USAGE));
      if (String(url).includes("customer-package-reset/list")) {
        return Promise.reject(new Error("network down"));
      }
      return Promise.reject(new Error(`unexpected url ${url}`));
    });

    const usage = await getGlmUsage("glm-key", "glm-cn", null);
    expect(usage.plan).toBe("Lite");
    expect(usage.quotas["Session (5h)"]).toBeDefined();
    expect(usage.resetCards).toBeUndefined();
  });

  it("drops resetCards when list returns a business error (code != 200)", async () => {
    proxyAwareFetch.mockImplementation((url) => {
      if (url === CHINA_QUOTA_URL) return Promise.resolve(jsonResponse(SAMPLE_USAGE));
      if (String(url).includes("customer-package-reset/list")) {
        return Promise.resolve(jsonResponse({ code: 1001, msg: "no auth", success: false }));
      }
      return Promise.reject(new Error(`unexpected url ${url}`));
    });

    const usage = await getGlmUsage("glm-key", "glm-cn", null);
    expect(usage.plan).toBe("Lite");
    expect(usage.resetCards).toBeUndefined();
  });

  it("expires cards whose expireTime has passed (boundary: equal to now)", async () => {
    proxyAwareFetch.mockResolvedValue(
      jsonResponse(listBody([
        { recordId: 1, grantType: "DIRECT", expireTime: "2026-12-15 12:00:00", available: true },
        { recordId: 2, grantType: "DIRECT", expireTime: "2026-12-15 12:00:01", available: true },
        { recordId: 3, grantType: "DIRECT", expireTime: "garbage", available: true },
        { recordId: 4, grantType: "DIRECT", expireTime: PAST_EXPIRE, available: false },
      ])),
    );

    // expireTime is Beijing time: "2026-12-15 12:00:00" == 2026-12-15T04:00:00Z.
    const now = Date.parse("2026-12-15T04:00:00.000Z");
    const spy = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const cards = await fetchGlmResetCards("glm-key", CHINA_QUOTA_URL, null);
      const byId = Object.fromEntries(cards.fiveHour.map((c) => [c.recordId, c]));
      // expire == now -> expired (not usable); "12:00:00" Beijing is 04:00Z
      expect(byId[1]).toEqual({ recordId: 1, grantType: "DIRECT", expireTime: "2026-12-15T04:00:00.000Z", available: false });
      // one second in the future -> still available
      expect(byId[2].available).toBe(true);
      // unparseable expireTime -> null + API flag passthrough
      expect(byId[3]).toEqual({ recordId: 3, grantType: "DIRECT", expireTime: null, available: true });
      // API already says unavailable
      expect(byId[4].available).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// POST /api/usage/[connectionId]/reset-glm route
// ---------------------------------------------------------------------------

const routeMocks = vi.hoisted(() => ({
  getProviderConnectionById: vi.fn(),
  resolveConnectionProxyConfig: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getProviderConnectionById: routeMocks.getProviderConnectionById,
}));

vi.mock("@/lib/network/connectionProxy", () => ({
  resolveConnectionProxyConfig: routeMocks.resolveConnectionProxyConfig,
}));

vi.mock("open-sse/index.js", () => ({}));

const GLM_CONNECTION = {
  id: "glm-1",
  provider: "glm-cn",
  authType: "api_key",
  apiKey: "sk-glm-secret",
  providerSpecificData: {},
};

function glmRouteRequest(body) {
  return new Request("http://localhost/api/usage/glm-1/reset-glm", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

async function importGlmResetRoute() {
  return import("@/app/api/usage/[connectionId]/reset-glm/route.js");
}

describe("POST /api/usage/[connectionId]/reset-glm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.resolveConnectionProxyConfig.mockResolvedValue({
      connectionProxyEnabled: false,
      connectionProxyUrl: "",
      connectionNoProxy: "",
      vercelRelayUrl: "",
    });
    proxyAwareFetch.mockReset();
  });

  it("rejects non-GLM providers with 404", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue({
      id: "c1",
      provider: "claude",
      authType: "oauth",
      accessToken: "tok",
    });

    const { POST } = await importGlmResetRoute();
    const res = await POST(glmRouteRequest({ resetType: "FIVE_HOUR", recordId: 1, grantType: "DIRECT" }), {
      params: Promise.resolve({ connectionId: "c1" }),
    });
    expect(res.status).toBe(404);
  });

  it("validates resetType/recordId/grantType before touching upstream", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue(GLM_CONNECTION);
    const { POST } = await importGlmResetRoute();

    const bad = [
      { resetType: "MONTH", recordId: 1, grantType: "DIRECT" },
      { resetType: "FIVE_HOUR", recordId: 0, grantType: "DIRECT" },
      { resetType: "FIVE_HOUR", recordId: 1.5, grantType: "DIRECT" },
      { resetType: "FIVE_HOUR", recordId: 1, grantType: "" },
      { resetType: "FIVE_HOUR", recordId: 1, grantType: "x".repeat(64) },
    ];
    for (const body of bad) {
      const res = await POST(glmRouteRequest(body), { params: Promise.resolve({ connectionId: "glm-1" }) });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(proxyAwareFetch).not.toHaveBeenCalled();
  });

  it("returns 400 and never calls /use when recordId is missing from the bucket", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue(GLM_CONNECTION);
    proxyAwareFetch.mockImplementation((url) => {
      if (String(url).includes("/use")) {
        return Promise.reject(new Error("/use must not be called"));
      }
      return Promise.resolve(
        jsonResponse(listBody([
          { recordId: 3253125, grantType: "DIRECT", expireTime: FUTURE_EXPIRE, available: true },
        ])),
      );
    });

    const { POST } = await importGlmResetRoute();
    const res = await POST(
      glmRouteRequest({ resetType: "FIVE_HOUR", recordId: 999999, grantType: "DIRECT" }),
      { params: Promise.resolve({ connectionId: "glm-1" }) },
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBeTruthy();
  });

  it("returns 400 when the matched card is already unavailable", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue(GLM_CONNECTION);
    proxyAwareFetch.mockResolvedValue(
      jsonResponse(listBody([
        { recordId: 3253125, grantType: "DIRECT", expireTime: PAST_EXPIRE, available: false },
      ])),
    );

    const { POST } = await importGlmResetRoute();
    const res = await POST(
      glmRouteRequest({ resetType: "FIVE_HOUR", recordId: 3253125, grantType: "DIRECT" }),
      { params: Promise.resolve({ connectionId: "glm-1" }) },
    );
    expect(res.status).toBe(400);
    expect(proxyAwareFetch).toHaveBeenCalledTimes(1);
    expect(proxyAwareFetch.mock.calls[0][0]).toContain("customer-package-reset/list");
  });

  it("verifies the card, then calls /use with grantType, UUID requestId and resetType", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue(GLM_CONNECTION);
    proxyAwareFetch.mockImplementation((url, init) => {
      if (String(url).includes("/use")) {
        expect(init.method).toBe("POST");
        const sent = JSON.parse(init.body);
        expect(sent).toEqual({
          targetType: "PERSONAL",
          resetType: "FIVE_HOUR",
          recordId: 3253125,
          grantType: "DIRECT",
          requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
        });
        return Promise.resolve(jsonResponse({ code: 200, msg: "Operation successful", data: 3253125, success: true }));
      }
      expect(String(url)).toBe(
        "https://open.bigmodel.cn/api/biz/customer-package-reset/list?targetType=PERSONAL",
      );
      expect(init.headers.Authorization).toBe("Bearer sk-glm-secret");
      return Promise.resolve(
        jsonResponse(listBody([
          { recordId: 3253125, grantType: "DIRECT", expireTime: FUTURE_EXPIRE, available: true },
        ])),
      );
    });

    const { POST } = await importGlmResetRoute();
    const res = await POST(
      glmRouteRequest({ resetType: "FIVE_HOUR", recordId: 3253125, grantType: "DIRECT" }),
      { params: Promise.resolve({ connectionId: "glm-1" }) },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(proxyAwareFetch).toHaveBeenCalledTimes(2);
    const useUrl = proxyAwareFetch.mock.calls[1][0];
    expect(useUrl).toBe("https://open.bigmodel.cn/api/biz/customer-package-reset/use");
  });

  it("maps WEEK resetType to the week bucket and passes through upstream grantType", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue(GLM_CONNECTION);
    proxyAwareFetch.mockImplementation((url, init) => {
      if (String(url).includes("/use")) {
        const sent = JSON.parse(init.body);
        expect(sent.resetType).toBe("WEEK");
        expect(sent.grantType).toBe("GLOBAL");
        expect(sent.recordId).toBe(9001);
        return Promise.resolve(jsonResponse({ code: 200, msg: "Operation successful", data: 9001, success: true }));
      }
      return Promise.resolve(
        jsonResponse(listBody([], [
          { recordId: 9001, grantType: "GLOBAL", expireTime: FUTURE_EXPIRE, available: true },
        ])),
      );
    });

    const { POST } = await importGlmResetRoute();
    const res = await POST(
      glmRouteRequest({ resetType: "WEEK", recordId: 9001, grantType: "DIRECT" }),
      { params: Promise.resolve({ connectionId: "glm-1" }) },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  it("returns success:false without leaking the key when upstream rejects", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue(GLM_CONNECTION);
    proxyAwareFetch.mockImplementation((url) => {
      if (String(url).includes("/use")) {
        return Promise.resolve(
          jsonResponse({ code: 403, msg: "The specified reset attempt is unavailable", success: false }),
        );
      }
      return Promise.resolve(
        jsonResponse(listBody([
          { recordId: 3253125, grantType: "DIRECT", expireTime: FUTURE_EXPIRE, available: true },
        ])),
      );
    });

    const { POST } = await importGlmResetRoute();
    const res = await POST(
      glmRouteRequest({ resetType: "FIVE_HOUR", recordId: 3253125, grantType: "DIRECT" }),
      { params: Promise.resolve({ connectionId: "glm-1" }) },
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(JSON.stringify(body)).not.toContain("sk-glm-secret");
  });

  it("returns 502 for upstream auth failures (code 1001)", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue(GLM_CONNECTION);
    proxyAwareFetch.mockImplementation((url) => {
      if (String(url).includes("/use")) {
        return Promise.resolve(jsonResponse({ code: 1001, msg: "无权限", success: false }));
      }
      return Promise.resolve(
        jsonResponse(listBody([
          { recordId: 3253125, grantType: "DIRECT", expireTime: FUTURE_EXPIRE, available: true },
        ])),
      );
    });

    const { POST } = await importGlmResetRoute();
    const res = await POST(
      glmRouteRequest({ resetType: "FIVE_HOUR", recordId: 3253125, grantType: "DIRECT" }),
      { params: Promise.resolve({ connectionId: "glm-1" }) },
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(JSON.stringify(body)).not.toContain("sk-glm-secret");
  });

  it("returns 502 when the list cross-check itself fails", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue(GLM_CONNECTION);
    proxyAwareFetch.mockRejectedValue(new Error("list endpoint down"));

    const { POST } = await importGlmResetRoute();
    const res = await POST(
      glmRouteRequest({ resetType: "FIVE_HOUR", recordId: 3253125, grantType: "DIRECT" }),
      { params: Promise.resolve({ connectionId: "glm-1" }) },
    );
    expect(res.status).toBe(502);
    expect(proxyAwareFetch).toHaveBeenCalledTimes(1);
  });

  it("returns 400 when the connection has no API key", async () => {
    routeMocks.getProviderConnectionById.mockResolvedValue({
      id: "glm-2",
      provider: "glm",
      authType: "api_key",
      apiKey: "",
      accessToken: null,
      providerSpecificData: {},
    });

    const { POST } = await importGlmResetRoute();
    const res = await POST(
      glmRouteRequest({ resetType: "FIVE_HOUR", recordId: 1, grantType: "DIRECT" }),
      { params: Promise.resolve({ connectionId: "glm-2" }) },
    );
    expect(res.status).toBe(400);
    expect(proxyAwareFetch).not.toHaveBeenCalled();
  });
});
