
import { createHash, createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());

// Never hit the real Tencent endpoints; each test scripts its own responses.
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: fetchMock,
}));

const TC_URL = "https://tokenhub.tencentcloudapi.com/";
const TC_HOST = "tokenhub.tencentcloudapi.com";

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Documented DescribeTokenPlanPersonalPackage payload (cloud.tencent.com/document/product/1823/140967).
const packagePayload = (overrides = {}) => ({
  ProductType: "personal",
  PackageStatus: "active",
  ResourceId: "pre-tp-gz-personal-test",
  TotalCredits: "1000",
  TotalUsed: "326.13264",
  CycleCredits: "780",
  TotalCycles: 12,
  CurrentCycle: 3,
  RemainCycles: 9,
  StartTime: "2026-11-02 17:02:19",
  ExpireTime: "2027-03-15 10:30:00",
  PeriodEndDate: "2026-07-15",
  AutoRenewFlag: 0,
  ...overrides,
});

const loadFetcher = async () => {
  vi.resetModules();
  return (await import("../../open-sse/services/usage/tencentTokenhub.js")).getTencentTokenhubUsage;
};

describe("Tencent TokenHub usage", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.unstubAllEnvs();
    vi.stubEnv("TENCENT_SECRET_ID", "AKIDtest");
    vi.stubEnv("TENCENT_SECRET_KEY", "test-secret");
  });

  it("is dispatched by provider id with the connection credentials and proxy", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ Response: packagePayload() }))
      .mockResolvedValueOnce(jsonResponse({ Response: { PackageStatus: "unpurchased" } }));
    const proxyOptions = { proxyUrl: "http://proxy:8080" };
    vi.resetModules();
    const { getUsageForProvider } = await import("../../open-sse/services/usage.js");

    const usage = await getUsageForProvider(
      {
        provider: "tencent-tokenhub",
        providerSpecificData: { secretId: "AKIDconn", secretKey: "conn-secret" },
      },
      proxyOptions,
    );

    expect(usage.plan).toBe("腾讯云 TokenHub Token Plan");
    expect(usage.quotas["通用套餐配额"]).toBeDefined();
    expect(fetchMock.mock.calls[0][1].headers.authorization).toMatch(/^TC3-HMAC-SHA256 Credential=AKIDconn\//);
    expect(fetchMock.mock.calls[0][2]).toEqual(proxyOptions);
    expect(fetchMock.mock.calls[1][2]).toEqual(proxyOptions);
  });

  it("asks for cloud API keys instead of calling out when none is configured", async () => {
    vi.unstubAllEnvs();
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.plan).toBe("腾讯云 TokenHub Token Plan");
    expect(usage.message).toContain("TENCENT_SECRET_ID");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prefers providerSpecificData over the env credentials", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ Response: packagePayload() }));
    const getTencentTokenhubUsage = await loadFetcher();

    await getTencentTokenhubUsage({ secretId: "AKIDconn", secretKey: "conn-secret" });

    expect(fetchMock.mock.calls[0][1].headers.authorization).toContain("Credential=AKIDconn/");
  });

  it("signs the TC3-HMAC-SHA256 request exactly per the official spec", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ Response: packagePayload() }))
      .mockResolvedValueOnce(jsonResponse({ Response: { PackageStatus: "unpurchased" } }));
    const getTencentTokenhubUsage = await loadFetcher();

    await getTencentTokenhubUsage();

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(TC_URL);
    expect(options.method).toBe("POST");
    expect(options.headers).not.toHaveProperty("host");
    expect(options.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(options.headers["x-tc-action"]).toBe("DescribeTokenPlanPersonalPackage");
    expect(options.headers["x-tc-version"]).toBe("2026-03-22");
    expect(options.headers["x-tc-region"]).toBe("ap-guangzhou");
    expect(options.headers["x-tc-language"]).toBe("zh-CN");
    expect(options.headers["x-tc-timestamp"]).toMatch(/^\d+$/);
    expect(JSON.parse(options.body)).toEqual({ ProductType: "personal" });

    // Recompute the signature from the sent headers: every signed header must be
    // covered, including `host`, which is signed but never sent.
    const timestamp = options.headers["x-tc-timestamp"];
    const date = new Date(Number(timestamp) * 1000).toISOString().slice(0, 10);
    // Credential scope is date/service/tc3_request: region is NEVER part of it
    // (unlike AWS SigV4); it only travels in X-TC-Region.
    const match = /^TC3-HMAC-SHA256 Credential=AKIDtest\/([^/]+)\/tokenhub\/tc3_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(
      options.headers.authorization,
    );
    expect(match).not.toBeNull();
    const [, credDate, signedHeaders, signature] = match;
    expect(credDate).toBe(date);
    expect(options.headers["x-tc-region"]).toBe("ap-guangzhou");
    expect(signedHeaders).toBe("content-type;host;x-tc-action;x-tc-language;x-tc-region;x-tc-timestamp;x-tc-version");
    // Canonicalization lowercases header values too - the mixed-case action is
    // signed lowercase and sent as-is (official SDKs do the same).
    const values = { host: TC_HOST, ...options.headers };
    const canonicalRequest = [
      "POST",
      "/",
      "",
      signedHeaders.split(";").map((k) => `${k}:${String(values[k]).toLowerCase()}\n`).join(""),
      signedHeaders,
      sha256(options.body),
    ].join("\n");
    const stringToSign = [
      "TC3-HMAC-SHA256",
      timestamp,
      `${date}/tokenhub/tc3_request`,
      sha256(canonicalRequest),
    ].join("\n");
    const secretDate = createHmac("sha256", "TC3test-secret").update(date, "utf8").digest();
    const secretService = createHmac("sha256", secretDate).update("tokenhub", "utf8").digest();
    const secretSigning = createHmac("sha256", secretService).update("tc3_request", "utf8").digest();
    const expected = createHmac("sha256", secretSigning).update(stringToSign, "utf8").digest("hex");
    expect(signature).toBe(expected);
  });

  it("queries both series and maps the documented fields into quota cards", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ Response: packagePayload() }))
      .mockResolvedValueOnce(
        jsonResponse({
          Response: packagePayload({
            ProductType: "personal-hunyuan",
            TotalCredits: "9360",
            TotalUsed: "4680",
          }),
        }),
      );
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.message).toBeUndefined();
    expect(Object.keys(usage.quotas)).toEqual(["通用套餐配额", "Hy套餐配额"]);
    expect(usage.quotas["通用套餐配额"]).toMatchObject({
      used: 326.13264,
      total: 1000,
      remainingPercentage: 67,
    });
    expect(usage.quotas["Hy套餐配额"]).toMatchObject({
      used: 4680,
      total: 9360,
      remainingPercentage: 50,
    });
  });

  it("skips a series the account has not purchased without failing the other", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ Response: packagePayload() }))
      .mockResolvedValueOnce(jsonResponse({ Response: { PackageStatus: "unpurchased" } }));
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.quotas).toBeDefined();
    expect(Object.keys(usage.quotas)).toEqual(["通用套餐配额"]);
  });

  it("parses a synthetic undocumented payload defensively by key shape", async () => {
    // Unknown-but-quota-shaped fields must still produce a card instead of an error.
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ Response: { PackageStatus: "active", PlanTotal: 500, PlanUsed: 120, Note: "x" } }),
      )
      .mockResolvedValueOnce(jsonResponse({ Response: { PackageStatus: "unpurchased" } }));
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.quotas["通用套餐配额"]).toMatchObject({
      used: 120,
      total: 500,
      remainingPercentage: 76,
    });
    expect(usage.quotas["通用套餐配额"].name).toContain("PlanTotal");
  });

  it("lists the raw keys when nothing quota-shaped is present", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ Response: { PackageStatus: "active", Foo: 1, Bar: 2, RequestId: "r" } }))
      .mockResolvedValueOnce(jsonResponse({ Response: { PackageStatus: "unpurchased" } }));
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.quotas).toBeUndefined();
    expect(usage.message).toContain("Foo");
    expect(usage.message).toContain("Bar");
    expect(usage.message).not.toContain("RequestId");
  });

  it("reports an account without any active plan", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ Response: { PackageStatus: "unpurchased" } }))
      .mockResolvedValueOnce(jsonResponse({ Response: { PackageStatus: "unpurchased" } }));
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.quotas).toBeUndefined();
    expect(usage.message).toContain("未持有生效中的 Token Plan");
  });

  it("surfaces Tencent Cloud API errors with code and message", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { Response: { Error: { Code: "UnauthorizedOperation.UnauthorizedOperation", Message: "not authorized" } } },
        403,
      ),
    );
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.quotas).toBeUndefined();
    expect(usage.message).toContain("UnauthorizedOperation.UnauthorizedOperation: not authorized");
    // Per-series isolation: the second series is still queried before the
    // collected error is reported.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports non-JSON bodies with their status", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>oops</html>", { status: 502 }));
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.message).toContain("余量接口返回非 JSON (502)");
    expect(usage.message).toContain("oops");
  });

  it("reports network failures with their cause chain", async () => {
    fetchMock.mockRejectedValueOnce(
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND tokenhub.tencentcloudapi.com"), {
          code: "ENOTFOUND",
        }),
      }),
    );
    const getTencentTokenhubUsage = await loadFetcher();

    const usage = await getTencentTokenhubUsage();

    expect(usage.message).toBe(
      "余量接口请求失败: fetch failed <- ENOTFOUND: getaddrinfo ENOTFOUND tokenhub.tencentcloudapi.com",
    );
  });
});
