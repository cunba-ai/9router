import { createHash, createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());

// Never hit the real Volcengine endpoints; each test scripts its own responses.
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: fetchMock,
}));

const ARK_URL = "https://ark.cn-beijing.volcengineapi.com/?Action=GetAFPUsage&Version=2024-01-01";
const ARK_HOST = "ark.cn-beijing.volcengineapi.com";

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const hmac = (key, text) => createHmac("sha256", key).update(text, "utf8").digest();

// RFC3986-strict escape, same rule the signer under test applies to the query.
const rfc3986 = (value) =>
  encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Documented GetAFPUsage payload (get-afp-usage-api): Quota/Used are strings of
// absolute AFP values, timestamps are epoch milliseconds.
const usagePayload = (overrides = {}) => ({
  PlanType: "Large",
  AFPFiveHour: { Quota: "100.0", Used: "22.5", ResetTime: 1778457600000, SubscribeTime: 1778436000000 },
  AFPDaily: { Quota: "300.0", Used: "10.0", ResetTime: 1778544000000 },
  AFPWeekly: { Quota: "500.0", Used: "150.0", ResetTime: 1779062400000 },
  AFPMonthly: { Quota: "2000.0", Used: "850.5", ResetTime: 1780525200000 },
  ...overrides,
});

const okResponse = (overrides = {}) =>
  jsonResponse({
    ResponseMetadata: { RequestId: "req-1" },
    Result: usagePayload(overrides),
  });

const loadFetcher = async () => {
  vi.resetModules();
  return (await import("../../open-sse/services/usage/volcengineArkPlan.js")).getVolcengineArkPlanUsage;
};

// Independent Volcengine V4 recompute from the values that went on the wire —
// the query is RFC3986-escaped and sorted, the canonical header block carries
// one \n per header and is followed by an empty line before SignedHeaders.
const recomputeSignature = ({ secretKey, xDate, body }) => {
  const dateStamp = xDate.slice(0, 8);
  const query = [...new URL(ARK_URL).searchParams.entries()]
    .map(([k, v]) => `${rfc3986(k)}=${rfc3986(v)}`)
    .sort()
    .join("&");
  const canonicalRequest = [
    "POST",
    "/",
    query,
    `host:${ARK_HOST}\nx-content-sha256:${sha256(body)}\nx-date:${xDate}\n`,
    "host;x-content-sha256;x-date",
    sha256(body),
  ].join("\n");
  const stringToSign = [
    "HMAC-SHA256",
    xDate,
    `${dateStamp}/cn-beijing/ark/request`,
    sha256(canonicalRequest),
  ].join("\n");
  const kDate = hmac(secretKey, dateStamp);
  const kRegion = hmac(kDate, "cn-beijing");
  const kService = hmac(kRegion, "ark");
  const kSigning = hmac(kService, "request");
  return createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
};

describe("Volcengine Ark Plan usage", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.unstubAllEnvs();
    vi.stubEnv("VOLCENGINE_ACCESS_KEY_ID", "AKtest");
    vi.stubEnv("VOLCENGINE_ACCESS_SECRET_KEY", "sk-test");
  });

  it("is dispatched by provider id with the connection credentials and proxy", async () => {
    fetchMock.mockResolvedValueOnce(okResponse());
    const proxyOptions = { proxyUrl: "http://proxy:8080" };
    vi.resetModules();
    const { getUsageForProvider } = await import("../../open-sse/services/usage.js");

    const usage = await getUsageForProvider(
      {
        provider: "volcengine-ark-plan",
        providerSpecificData: { accessKeyId: "AKconn", accessSecretKey: "conn-secret" },
      },
      proxyOptions,
    );

    expect(usage.plan).toBe("Volcengine Ark Token Plan");
    expect(usage.quotas["5小时配额"]).toBeDefined();
    expect(fetchMock.mock.calls[0][1].headers.authorization).toMatch(/^HMAC-SHA256 Credential=AKconn\//);
    expect(fetchMock.mock.calls[0][2]).toEqual(proxyOptions);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks for IAM Access Keys instead of calling out when none is configured", async () => {
    const savedId = process.env.VOLCENGINE_ACCESS_KEY_ID;
    const savedSk = process.env.VOLCENGINE_ACCESS_SECRET_KEY;
    vi.unstubAllEnvs();
    delete process.env.VOLCENGINE_ACCESS_KEY_ID;
    delete process.env.VOLCENGINE_ACCESS_SECRET_KEY;
    try {
      const getVolcengineArkPlanUsage = await loadFetcher();

      const usage = await getVolcengineArkPlanUsage();

      expect(usage.plan).toBe("Volcengine Ark Token Plan");
      expect(usage.message).toBe(
        "余量查询需要火山引擎 Access Key（IAM，需方舟只读权限）：配置 VOLCENGINE_ACCESS_KEY_ID / VOLCENGINE_ACCESS_SECRET_KEY 或连接级 accessKeyId / accessSecretKey。推理用的 ARK API Key 查不了余量。",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      if (savedId !== undefined) process.env.VOLCENGINE_ACCESS_KEY_ID = savedId;
      if (savedSk !== undefined) process.env.VOLCENGINE_ACCESS_SECRET_KEY = savedSk;
    }
  });

  it("signs the Volcengine V4 request exactly per the official scheme", async () => {
    fetchMock.mockResolvedValueOnce(okResponse());
    const getVolcengineArkPlanUsage = await loadFetcher();

    await getVolcengineArkPlanUsage();

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(ARK_URL);
    expect(options.method).toBe("POST");
    expect(options.body).toBe("{}");
    // `host` participates in the signature but is never sent (forbidden header).
    expect(options.headers).not.toHaveProperty("host");
    expect(options.headers["content-type"]).toBe("application/json");
    expect(options.headers["x-content-sha256"]).toBe(sha256("{}"));
    expect(options.headers["x-date"]).toMatch(/^\d{8}T\d{6}Z$/);

    const xDate = options.headers["x-date"];
    const match =
      /^HMAC-SHA256 Credential=AKtest\/(\d{8})\/cn-beijing\/ark\/request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(
        options.headers.authorization,
      );
    expect(match).not.toBeNull();
    const [, credDate, signedHeaders, signature] = match;
    expect(credDate).toBe(xDate.slice(0, 8));
    expect(signedHeaders).toBe("host;x-content-sha256;x-date");
    expect(signature).toBe(recomputeSignature({ secretKey: "sk-test", xDate, body: options.body }));
  });

  it("maps the documented windows into 5h/weekly/monthly cards and omits AFPDaily", async () => {
    fetchMock.mockResolvedValueOnce(okResponse());
    const getVolcengineArkPlanUsage = await loadFetcher();

    const usage = await getVolcengineArkPlanUsage();

    expect(usage.message).toBeUndefined();
    expect(Object.keys(usage.quotas)).toEqual(["5小时配额", "本周配额", "本月配额"]);
    expect(usage.quotas["5小时配额"]).toMatchObject({
      used: 22.5,
      total: 100,
      remainingPercentage: 78,
      recurring: true,
      neverExpires: false,
      unlimited: false,
    });
    expect(usage.quotas["5小时配额"].name).toContain("剩余 77.5 / 100 AFP");
    expect(usage.quotas["本周配额"]).toMatchObject({ used: 150, total: 500, remainingPercentage: 70 });
    expect(usage.quotas["本月配额"].name).toContain("剩余 1,149.5 / 2,000 AFP");
    // ResetTime arrives in epoch milliseconds and must surface as an ISO instant.
    expect(usage.quotas["5小时配额"].resetAt).toBe(new Date(1778457600000).toISOString());
  });

  it("skips a Quota=0 window silently instead of rendering a 0% card", async () => {
    fetchMock.mockResolvedValueOnce(
      okResponse({ AFPWeekly: { Quota: "0", Used: "0", ResetTime: 1779062400000 } }),
    );
    const getVolcengineArkPlanUsage = await loadFetcher();

    const usage = await getVolcengineArkPlanUsage();

    expect(Object.keys(usage.quotas)).toEqual(["5小时配额", "本月配额"]);
    expect(usage.quotas["本周配额"]).toBeUndefined();
  });

  it("parses a percent-only window and a seconds ResetTimestamp defensively", async () => {
    fetchMock.mockResolvedValueOnce(
      okResponse({
        AFPFiveHour: { Percent: 45, ResetTimestamp: 1778457600 },
        AFPWeekly: { Quota: "0", Used: "0" },
        AFPMonthly: { Quota: "0", Used: "0" },
      }),
    );
    const getVolcengineArkPlanUsage = await loadFetcher();

    const usage = await getVolcengineArkPlanUsage();

    expect(Object.keys(usage.quotas)).toEqual(["5小时配额"]);
    expect(usage.quotas["5小时配额"]).toMatchObject({ used: 45, total: 100, remainingPercentage: 55 });
    expect(usage.quotas["5小时配额"].name).toContain("已用 45%");
    // ResetTimestamp arrives in seconds and must convert to the same instant as ms.
    expect(usage.quotas["5小时配额"].resetAt).toBe(new Date(1778457600000).toISOString());
  });

  it("surfaces ResponseMetadata errors with code and truncated message", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ResponseMetadata: {
          RequestId: "req-err",
          Error: { Code: "InvalidAuthorization", Message: "SignatureDoesNotMatch ".repeat(30) + "(end)" },
        },
      }),
    );
    const getVolcengineArkPlanUsage = await loadFetcher();

    const usage = await getVolcengineArkPlanUsage();

    expect(usage.message).toContain("余量接口返回错误: InvalidAuthorization - ");
    // The upstream message must be truncated, not passed through whole.
    expect(usage.message).not.toContain("(end)");
    expect(usage.message.length).toBeLessThanOrEqual(
      "余量接口返回错误: InvalidAuthorization - ".length + 150,
    );
  });

  it("reports non-JSON bodies with their status", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>oops</html>", { status: 502 }));
    const getVolcengineArkPlanUsage = await loadFetcher();

    const usage = await getVolcengineArkPlanUsage();

    expect(usage.message).toContain("余量接口返回非 JSON (502)");
    expect(usage.message).toContain("oops");
  });

  it("reports network failures with their cause chain", async () => {
    fetchMock.mockRejectedValueOnce(
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND ark.cn-beijing.volcengineapi.com"), {
          code: "ENOTFOUND",
        }),
      }),
    );
    const getVolcengineArkPlanUsage = await loadFetcher();

    const usage = await getVolcengineArkPlanUsage();

    expect(usage.message).toBe(
      "火山引擎 Ark usage error: fetch failed <- ENOTFOUND: getaddrinfo ENOTFOUND ark.cn-beijing.volcengineapi.com",
    );
  });

  it("prefers providerSpecificData over the env credentials, padding included", async () => {
    fetchMock.mockResolvedValueOnce(okResponse());
    const getVolcengineArkPlanUsage = await loadFetcher();

    await getVolcengineArkPlanUsage({ accessKeyId: "AKconn", accessSecretKey: "conn-secret==" });

    const headers = fetchMock.mock.calls[0][1].headers;
    expect(headers.authorization).toContain("Credential=AKconn/");
    // The secret is used verbatim — trimming the "==" padding would change the signature.
    const signature = /Signature=([0-9a-f]{64})$/.exec(headers.authorization)[1];
    expect(signature).toBe(
      recomputeSignature({ secretKey: "conn-secret==", xDate: headers["x-date"], body: "{}" }),
    );
  });
});
