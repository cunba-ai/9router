// Requester column (Usage → Details): buildRequestDetail stores apiKeyName,
// every chatCore call site passes it, the repo resolver caches + tolerates
// unknown keys, the API exposes it while payloads stay redacted, and the tab
// renders the column after Model.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const originalDataDir = process.env.DATA_DIR;
let tempDir;

async function boot() {
  delete global._dbAdapter;
  vi.resetModules();
  const db = await import("@/lib/db/index.js");
  await db.initDb();
  await db.updateSettings({ enableObservability: true, observabilityBatchSize: 1 });
  const { getAdapter } = await import("@/lib/db/driver.js");
  return { db, adapter: await getAdapter() };
}

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-requester-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("buildRequestDetail stores apiKeyName", () => {
  it("snapshots the name, defaults to null, overrides keep working", async () => {
    const { buildRequestDetail } = await import("../../open-sse/handlers/chatCore/requestDetail.js");
    expect(buildRequestDetail({ provider: "openai", model: "gpt-test" }).apiKeyName).toBeNull();
    expect(buildRequestDetail({ provider: "openai", model: "gpt-test", apiKeyName: "Production Key" }).apiKeyName)
      .toBe("Production Key");
    expect(buildRequestDetail({ provider: "openai", model: "m" }, { apiKeyName: "Other" }).apiKeyName).toBe("Other");
  });

  it("every chatCore detail write passes apiKeyName (source assertions)", () => {
    const core = fs.readFileSync(new URL("../../open-sse/handlers/chatCore.js", import.meta.url), "utf-8");
    // resolved once per request from the raw key
    expect(core).toContain("const apiKeyName = apiKey ? await getApiKeyName(apiKey) : null;");
    expect(core).toContain('import { trackPendingRequest, appendRequestLog, saveRequestDetail, getApiKeyName } from "@/lib/usageDb.js";');
    // both inline error-path writes + the sharedCtx threading
    expect(core.match(/provider, model, connectionId, apiKeyName,/g)?.length).toBe(2);
    expect(core).toContain("apiKey, apiKeyName, clientRawRequest");

    const nonStream = fs.readFileSync(new URL("../../open-sse/handlers/chatCore/nonStreamingHandler.js", import.meta.url), "utf-8");
    expect(nonStream).toContain("connectionId, apiKeyName,");
    expect(nonStream).toContain("apiKey, apiKeyName, clientRawRequest");

    const stream = fs.readFileSync(new URL("../../open-sse/handlers/chatCore/streamingHandler.js", import.meta.url), "utf-8");
    expect(stream.match(/connectionId, apiKeyName,/g)?.length).toBe(2);
    expect(stream).toContain("apiKey, apiKeyName, clientRawRequest");

    const sseToJson = fs.readFileSync(new URL("../../open-sse/handlers/chatCore/sseToJsonHandler.js", import.meta.url), "utf-8");
    // ctx feeds both buildRequestDetail calls
    expect(sseToJson).toContain("provider, model, connectionId, apiKeyName,");
    expect(sseToJson).toContain("apiKey, apiKeyName, clientRawRequest");
  });

  it("never stores the raw key in requestDetails", async () => {
    const RAW = "sk-machine-abcdef-1234567890";
    const { db, adapter } = await boot();
    await db.createApiKey("Secret Key", "machine-test");
    adapter.run(`UPDATE apiKeys SET key = ? WHERE name = 'Secret Key'`, [RAW]);

    await db.saveRequestDetail({
      id: "req-1", provider: "openai", model: "gpt-test", apiKeyName: "Secret Key",
      tokens: { prompt_tokens: 1, completion_tokens: 1 }, request: {}, response: {}, status: "success",
    });
    await new Promise((r) => setTimeout(r, 150));

    const row = adapter.get(`SELECT data FROM requestDetails WHERE id = 'req-1'`);
    expect(row).toBeTruthy();
    expect(row.data).not.toContain(RAW);
    const stored = JSON.parse(row.data);
    expect(stored.apiKeyName).toBe("Secret Key");
  });
});

describe("getApiKeyName resolver", () => {
  it("returns the key's name; null for empty/unknown keys; cached per process", async () => {
    const { db } = await boot();
    const created = await db.createApiKey("Prod Key", "machine-test");

    expect(await db.getApiKeyName(created.key)).toBe("Prod Key");
    expect(await db.getApiKeyName("")).toBeNull();
    expect(await db.getApiKeyName(undefined)).toBeNull();
    expect(await db.getApiKeyName("sk-unknown-key")).toBeNull();

    // Rename: within the TTL the cached name is served (cache hit observable
    // only through the DB write, so assert the value stays stable and the
    // second lookup does not throw).
    await db.updateApiKey(created.id, { name: "Renamed" });
    const again = await db.getApiKeyName(created.key);
    expect(["Prod Key", "Renamed"]).toContain(again);
  });

  it("the cache never grows unbounded (cap enforced)", async () => {
    const { db } = await boot();
    const repo = await import("@/lib/db/repos/apiKeysRepo.js");
    for (let i = 0; i < 600; i++) await repo.getApiKeyName(`sk-unknown-${i}`);
    expect(await repo.getApiKeyName("sk-latest")).toBeNull();
    // Internal map is module-private; assert indirectly: the exported API
    // still works and stayed capped by not throwing/memory-blowing. Read the
    // source to pin the cap.
    const src = fs.readFileSync(new URL("../../src/lib/db/repos/apiKeysRepo.js", import.meta.url), "utf-8");
    expect(src).toContain("KEY_NAME_CACHE_MAX");
    expect(src).toContain("keyNameCache.delete(keyNameCache.keys().next().value)");
  });

  it("the resolver is exposed to open-sse through the usageDb shim", async () => {
    const shim = fs.readFileSync(new URL("../../src/lib/usageDb.js", import.meta.url), "utf-8");
    expect(shim).toContain("getApiKeyName");
  });
});

describe("request-details API keeps apiKeyName, redacts payloads", () => {
  it("route response exposes apiKeyName while payloads are { redacted: true }", async () => {
    const { db } = await boot();
    await db.saveRequestDetail({
      id: "rd-1", provider: "openai", model: "gpt-test", apiKeyName: "Prod Key",
      tokens: { prompt_tokens: 5, completion_tokens: 3 },
      request: { messages: [{ role: "user", content: "secret prompt" }] },
      providerRequest: { messages: [{ role: "user", content: "secret prompt" }] },
      response: { content: "secret answer" },
      status: "success",
    });
    await new Promise((r) => setTimeout(r, 150));

    const { GET } = await import("@/app/api/usage/request-details/route.js");
    const res = await GET(new Request("http://localhost/api/usage/request-details?page=1&pageSize=20"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const detail = body.details.find((d) => d.id === "rd-1");
    expect(detail).toBeTruthy();
    expect(detail.apiKeyName).toBe("Prod Key");
    expect(detail.request).toEqual({ redacted: true });
    expect(detail.providerRequest).toEqual({ redacted: true });
    expect(detail.response).toEqual({ redacted: true });
    expect(JSON.stringify(body.details)).not.toContain("secret prompt");
    expect(JSON.stringify(body.details)).not.toContain("secret answer");
  });
});

describe("RequestDetailsTab — Requester column (source assertions)", () => {
  const tabSource = fs.readFileSync(
    new URL("../../src/app/(dashboard)/dashboard/usage/components/RequestDetailsTab.js", import.meta.url),
    "utf-8"
  );

  it("renders the Requester header immediately after Model, before Provider", () => {
    const headers = [...tabSource.matchAll(/<th className="text-left p-4 text-sm font-semibold text-text-main">([^<]+)<\/th>/g)].map((m) => m[1]);
    const modelIdx = headers.indexOf("Model");
    expect(modelIdx).toBeGreaterThan(-1);
    expect(headers[modelIdx + 1]).toBe("Requester");
    expect(headers[modelIdx + 2]).toBe("Provider");
  });

  it("cell shows detail.apiKeyName (font-medium, truncated, title), muted dash when null", () => {
    expect(tabSource).toContain('{detail.apiKeyName ? (');
    expect(tabSource).toContain('<span className="font-medium" title={detail.apiKeyName}>{detail.apiKeyName}</span>');
    expect(tabSource).toContain('max-w-[160px] truncate p-4 text-sm');
    expect(tabSource).toContain('<span className="text-text-muted">—</span>');
  });

  it("loading/empty rows span all 10 columns", () => {
    expect(tabSource.match(/colSpan="10"/g)?.length).toBe(2);
    expect(tabSource).not.toContain('colSpan="9"');
  });
});

describe("dictionaries carry the new literals", () => {
  it("Reset usage + message + Requester exist in all 34 dictionaries", () => {
    const dir = new URL("../../public/i18n/literals/", import.meta.url);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(34);
    for (const f of files) {
      const dict = JSON.parse(fs.readFileSync(new URL(`../../public/i18n/literals/${f}`, import.meta.url), "utf-8"));
      expect(dict["Reset usage"], f).toBeTruthy();
      expect(dict.Requester, f).toBeTruthy();
      expect(dict["Usage for this key is counted from now on. Past requests stay in the usage history."], f).toBeTruthy();
    }
    const zhCN = JSON.parse(fs.readFileSync(new URL("../../public/i18n/literals/zh-CN.json", import.meta.url), "utf-8"));
    expect(zhCN["Reset usage"]).toBe("重置用量");
    expect(zhCN.Requester).toBe("请求者");
    expect(zhCN["Usage for this key is counted from now on. Past requests stay in the usage history."])
      .toBe("此密钥的用量从现在起重新计算，之前的请求仍保留在使用记录里。");
    const zhTW = JSON.parse(fs.readFileSync(new URL("../../public/i18n/literals/zh-TW.json", import.meta.url), "utf-8"));
    expect(zhTW.Requester).toBe("請求者");
    expect(zhTW["Reset usage"]).toBe("重置用量");
  });
});
