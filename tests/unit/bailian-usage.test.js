import { createHash, createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());

// Never hit the real Aliyun endpoints; each test scripts its own responses.
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: fetchMock,
}));

const TOKEN_URL = "https://modelstudio.cn-beijing.aliyuncs.com/modelstudio/cli/generateAccessToken";
const TOKEN_HOST = "modelstudio.cn-beijing.aliyuncs.com";
const TOKEN_PATH = "/modelstudio/cli/generateAccessToken";
const USAGE_API = "zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage";
const GATEWAY_URL =
  "https://bailian-cs.console.aliyun.com/cli/api.json?action=BroadScopeAspnGateway&product=sfm_bailian&api=" +
  encodeURIComponent(USAGE_API);
const MONTHLY_RESET_MS = Date.parse("2026-12-20T16:00:00.000Z");

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const tokenResponse = (token) => jsonResponse({ cliAccessToken: token });

// Console gateway body: success envelope + DataV2 double envelope around the per* fields.
const usageResponse = (data) =>
  jsonResponse({ data: { success: true, DataV2: { data: { data } } } });

const MONTHLY_CREDITS = {
  per1MonthPercentage: 0.2,
  per1MonthUsedCredits: 200,
  per1MonthTotalCredits: 1000,
  per1MonthResetTime: MONTHLY_RESET_MS / 1000,
};

// The console token is cached at module level, so every test starts from a fresh module.
const loadBailian = async () => {
  vi.resetModules();
  return (await import("../../open-sse/services/usage/bailian.js")).getBailianUsage;
};

describe("Bailian usage", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.unstubAllEnvs();
    vi.stubEnv("BAILIAN_ACCESS_KEY_ID", "test-ak");
    vi.stubEnv("BAILIAN_ACCESS_KEY_SECRET", "test-sk");
  });

  it("is dispatched by provider id with the connection's credentials and proxy", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(usageResponse(MONTHLY_CREDITS));
    const proxyOptions = { proxyUrl: "http://proxy:8080" };
    // Through the dispatcher once: this is the wiring between `bailian` and the fetcher.
    vi.resetModules();
    const { getUsageForProvider } = await import("../../open-sse/services/usage.js");

    const usage = await getUsageForProvider(
      {
        provider: "bailian",
        providerSpecificData: { accessKeyId: "ak-2", accessKeySecret: "sk-2" },
      },
      proxyOptions,
    );

    expect(usage.quotas["月度配额"]).toBeDefined();
    expect(fetchMock.mock.calls[0][1].headers.authorization).toMatch(/^ACS3-HMAC-SHA256 Credential=ak-2,/);
    expect(fetchMock.mock.calls[0][2]).toEqual(proxyOptions);
    expect(fetchMock.mock.calls[1][2]).toEqual(proxyOptions);
  });

  it("asks for a RAM AccessKey instead of calling out when none is configured", async () => {
    vi.unstubAllEnvs();
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.plan).toBe("阿里云百炼 Token Plan");
    expect(usage.message).toContain("BAILIAN_ACCESS_KEY_ID");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signs the console-token request with ACS3-HMAC-SHA256", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(usageResponse(MONTHLY_CREDITS));
    const getBailianUsage = await loadBailian();

    await getBailianUsage();

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(TOKEN_URL);
    expect(options.method).toBe("POST");
    expect(options.headers).not.toHaveProperty("host");
    expect(options.headers["x-acs-action"]).toBe("GenerateCLIAccessToken");
    expect(options.headers["x-acs-version"]).toBe("2026-02-10");
    expect(options.headers["x-acs-content-sha256"]).toBe(sha256(""));
    expect(options.headers["x-acs-date"]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    // Recompute the signature from the sent headers: every signed header must be
    // covered, including `host`, which is signed but never sent.
    const match = /Credential=test-ak,SignedHeaders=([^,]+),Signature=([0-9a-f]{64})$/.exec(
      options.headers.authorization,
    );
    expect(match).not.toBeNull();
    const [, signedHeaders, signature] = match;
    const values = { host: TOKEN_HOST, ...options.headers };
    const canonicalRequest = [
      "POST",
      TOKEN_PATH,
      "",
      signedHeaders.split(";").map((k) => `${k}:${values[k]}`).join("\n") + "\n",
      signedHeaders,
      sha256(""),
    ].join("\n");
    const expected = createHmac("sha256", "test-sk")
      .update(`ACS3-HMAC-SHA256\n${sha256(canonicalRequest)}`)
      .digest("hex");
    expect(signature).toBe(expected);
  });

  it("calls the personal-plan usage RPC with a bearer console token", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(usageResponse(MONTHLY_CREDITS));
    const proxyOptions = { proxyUrl: "http://proxy:8080" };
    const getBailianUsage = await loadBailian();

    await getBailianUsage(null, proxyOptions);

    const [url, options, passedProxy] = fetchMock.mock.calls[1];
    expect(url).toBe(GATEWAY_URL);
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer tok-1");
    expect(options.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    const form = new URLSearchParams(options.body);
    expect(form.get("region")).toBe("cn-beijing");
    expect(JSON.parse(form.get("params"))).toEqual({
      Api: USAGE_API,
      V: "1.0",
      Data: {
        cornerstoneParam: {
          protocol: "V2",
          console: "ONE_CONSOLE",
          productCode: "p_efm",
          switchUserType: 3,
          consoleSite: "BAILIAN_ALIYUN",
        },
      },
    });
    expect(passedProxy).toEqual(proxyOptions);
  });

  it("reads the plan windows as credit quotas, shortest window first", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(
        usageResponse({
          ...MONTHLY_CREDITS,
          per5HourPercentage: 0.5,
          per5HourUsedCredits: 250,
          per5HourTotalCredits: 500,
          per5HourResetTime: MONTHLY_RESET_MS - 3_600_000,
        }),
      );
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.message).toBeUndefined();
    expect(usage.plan).toBe("阿里云百炼 Token Plan");
    expect(Object.keys(usage.quotas)).toEqual(["5小时配额", "月度配额"]);
    expect(usage.quotas["5小时配额"]).toEqual({
      name: "5小时窗口 · 剩余 250 / 500 Credits",
      used: 250,
      total: 500,
      remainingPercentage: 50,
      resetAt: new Date(MONTHLY_RESET_MS - 3_600_000).toISOString(),
      recurring: true,
      neverExpires: false,
      unlimited: false,
    });
    expect(usage.quotas["月度配额"]).toEqual({
      name: "月度窗口 · 剩余 800 / 1,000 Credits",
      used: 200,
      total: 1000,
      remainingPercentage: 80,
      resetAt: "2026-12-20T16:00:00.000Z",
      recurring: true,
      neverExpires: false,
      unlimited: false,
    });
  });

  it("keeps used credits inside the plan total", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(usageResponse({ ...MONTHLY_CREDITS, per1MonthUsedCredits: 1200 }));
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.quotas["月度配额"]).toMatchObject({
      used: 1000,
      total: 1000,
      remainingPercentage: 0,
      name: "月度窗口 · 剩余 0 / 1,000 Credits",
    });
  });

  it("falls back to a percentage quota for windows without credit totals", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(usageResponse({ per1DayPercentage: 0.798 }));
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.quotas["1天配额"]).toEqual({
      name: "1天窗口 · 已用 80%",
      used: 80,
      total: 100,
      remainingPercentage: 20,
      resetAt: null,
      recurring: true,
      neverExpires: false,
      unlimited: false,
    });
  });

  it.each([
    ["a fully used plan", 1, 100, 0],
    ["an over-full reading", 1.2, 100, 0],
    ["a negative reading", -0.5, 0, 100],
  ])("clamps the percentage window for %s", async (_label, percentage, used, remaining) => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(usageResponse({ per1WeekPercentage: percentage }));
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.quotas["1周配额"]).toMatchObject({ used, remainingPercentage: remaining });
  });

  it("reuses the cached console token across polls", async () => {
    // A fresh Response per poll — a body can only be read once.
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockImplementation(async () => usageResponse(MONTHLY_CREDITS));
    const getBailianUsage = await loadBailian();

    await getBailianUsage();
    await getBailianUsage();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, GATEWAY_URL, GATEWAY_URL]);
  });

  it("mints the console token once for concurrent polls", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockImplementation(async () => usageResponse(MONTHLY_CREDITS));
    const getBailianUsage = await loadBailian();

    const [first, second] = await Promise.all([getBailianUsage(), getBailianUsage()]);

    expect(first.quotas["月度配额"]).toBeDefined();
    expect(second.quotas["月度配额"]).toBeDefined();
    expect(fetchMock.mock.calls.filter(([url]) => url === TOKEN_URL)).toHaveLength(1);
  });

  it("mints a new console token when the AccessKey changes", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(usageResponse(MONTHLY_CREDITS))
      .mockResolvedValueOnce(tokenResponse("tok-2"))
      .mockResolvedValueOnce(usageResponse(MONTHLY_CREDITS));
    const getBailianUsage = await loadBailian();

    await getBailianUsage();
    // A second connection with its own RAM key must not read the first account's plan.
    await getBailianUsage({ accessKeyId: "ak-2", accessKeySecret: "sk-2" });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, GATEWAY_URL, TOKEN_URL, GATEWAY_URL]);
    expect(fetchMock.mock.calls[2][1].headers.authorization).toMatch(/Credential=ak-2,/);
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBe("Bearer tok-2");
  });

  it("does not serve a failed console-token request to later polls", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(usageResponse(MONTHLY_CREDITS));
    const getBailianUsage = await loadBailian();

    const failed = await getBailianUsage();
    const recovered = await getBailianUsage();

    expect(failed.message).toBe("阿里云百炼 usage error: fetch failed");
    expect(recovered.quotas["月度配额"]).toBeDefined();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, TOKEN_URL, GATEWAY_URL]);
  });

  it("regenerates the console token once when the gateway rejects it", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(jsonResponse({ data: { success: false, errorCode: "NotLogined" } }, 401))
      .mockResolvedValueOnce(tokenResponse("tok-2"))
      .mockResolvedValueOnce(usageResponse(MONTHLY_CREDITS));
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.quotas["月度配额"]).toBeDefined();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, GATEWAY_URL, TOKEN_URL, GATEWAY_URL]);
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBe("Bearer tok-2");
  });

  it("reports a console credential that stays rejected", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(jsonResponse({ data: { success: false, errorCode: "NotLogined" } }, 401))
      .mockResolvedValueOnce(tokenResponse("tok-2"))
      .mockResolvedValueOnce(jsonResponse({ data: { success: false, errorCode: "NotLogined" } }, 401));
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.quotas).toBeUndefined();
    expect(usage.message).toContain("余量接口拒绝了控制台凭证 (NotLogined)");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("surfaces gateway business errors", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(jsonResponse({ data: { success: false, errorMsg: "plan not found" } }));
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.message).toBe("余量接口返回错误: plan not found");
  });

  it("reports non-JSON gateway bodies with their status", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(new Response("<html>oops</html>", { status: 502 }));
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.message).toContain("余量接口返回非 JSON (502)");
    expect(usage.message).toContain("oops");
  });

  it("reports a plan without quota windows", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("tok-1"))
      .mockResolvedValueOnce(
        // Malformed fields must not be read as zeros and shown as an empty plan.
        usageResponse({ per1MonthPercentage: null, per1MonthTotalCredits: "abc", per1MonthResetTime: true }),
      );
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.quotas).toBeUndefined();
    expect(usage.message).toContain("未返回配额窗口数据");
  });

  it("reports token-generation failures with the API answer", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ Code: "Forbidden.RAM", Message: "no permission" }, 403));
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.message).toContain("GenerateCLIAccessToken 失败 (403)");
    expect(usage.message).toContain("no permission");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports network failures with their cause chain", async () => {
    fetchMock.mockRejectedValueOnce(
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND modelstudio.cn-beijing.aliyuncs.com"), {
          code: "ENOTFOUND",
        }),
      }),
    );
    const getBailianUsage = await loadBailian();

    const usage = await getBailianUsage();

    expect(usage.message).toBe(
      "阿里云百炼 usage error: fetch failed <- ENOTFOUND: getaddrinfo ENOTFOUND modelstudio.cn-beijing.aliyuncs.com",
    );
  });
});
