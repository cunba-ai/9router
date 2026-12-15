// "Reset usage" on an API key: the marker semantics in
// getApiKeyPeriodUsage, the /v1 limit gate letting a reset key through, the
// POST /api/keys/[id]/reset-usage route, and the dashboard row button.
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
  const { getAdapter } = await import("@/lib/db/driver.js");
  await db.initDb();
  return { db, adapter: await getAdapter() };
}

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-reset-usage-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

async function seedKeyAndUsage({ reset, costRows }) {
  const { db, adapter } = await boot();
  const created = await db.createApiKey("metered", "machine-test");
  if (reset) await db.updateApiKey(created.id, { limit: { type: "cost", value: 10, reset } });
  for (const { cost, daysAgo, ts } of costRows) {
    adapter.run(
      `INSERT INTO usageHistory(timestamp, provider, model, apiKey, promptTokens, completionTokens, cost) VALUES(?, ?, ?, ?, ?, ?, ?)`,
      [ts || new Date(Date.now() - (daysAgo ?? 0) * 86_400_000).toISOString(), "openai", "gpt-test", created.key, 100, 50, cost]
    );
  }
  const fresh = await db.getApiKeyById(created.id);
  return { db, adapter, created, fresh };
}

describe("getApiKeyPeriodUsage — usageResetAt marker", () => {
  it("monthly period: a marker inside the period wins over the period start", async () => {
    // Two rows inside the calendar month: one before the marker, one after.
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const mid = new Date(monthStart.getTime() + 86_400_000); // day 2 of month
    const { db, fresh } = await seedKeyAndUsage({
      reset: "monthly",
      costRows: [
        { cost: 4, ts: monthStart.toISOString() },
        { cost: 6, ts: mid.toISOString() },
      ],
    });
    const marker = new Date(mid.getTime() + 60_000); // after both rows
    const usage = await db.getApiKeyPeriodUsage(fresh.key, "monthly", now, marker.toISOString());
    expect(usage).toEqual({ cost: 0, tokens: 0 });
    // ...and exactly one row counts when the marker sits before the last row.
    const usage2 = await db.getApiKeyPeriodUsage(fresh.key, "monthly", now, mid.toISOString());
    expect(usage2.cost).toBe(6);
  });

  it("marker after now → usage 0 (start clamped to now)", async () => {
    // Row strictly in the past: a row stamped in the same millisecond as the
    // clamp's "now" would be included by the >= boundary (correct behaviour).
    const { db, fresh } = await seedKeyAndUsage({
      reset: "monthly",
      costRows: [{ cost: 5, ts: new Date(Date.now() - 1000).toISOString() }],
    });
    const future = new Date(Date.now() + 3_600_000);
    const usage = await db.getApiKeyPeriodUsage(fresh.key, "monthly", new Date(), future.toISOString());
    expect(usage).toEqual({ cost: 0, tokens: 0 });
  });

  it("no marker → plain period start is used (existing behaviour)", async () => {
    const { db, fresh } = await seedKeyAndUsage({
      reset: "monthly",
      costRows: [{ cost: 7, daysAgo: 1 }, { cost: 30, daysAgo: 40 }],
    });
    const usage = await db.getApiKeyPeriodUsage(fresh.key, "monthly");
    expect(usage.cost).toBe(7);
  });

  it("reset never + marker → marker alone is the start", async () => {
    const old = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const recent = new Date(Date.now() - 60_000).toISOString();
    const { db, fresh } = await seedKeyAndUsage({
      reset: null, // limit removed → rowToKey limit null; pass "never" explicitly
      costRows: [{ cost: 3, ts: old }, { cost: 9, ts: recent }],
    });
    // Marker after the old row, before the recent one.
    const marker = new Date(Date.now() - 3_600_000).toISOString();
    const usage = await db.getApiKeyPeriodUsage(fresh.key, "never", new Date(), marker);
    expect(usage.cost).toBe(9);
    // Without the marker ("never" has no period start) everything counts.
    const total = await db.getApiKeyPeriodUsage(fresh.key, "never");
    expect(total.cost).toBe(12);
  });

  it("resetApiKeyUsage stamps the marker and rowToKey exposes usageResetAt", async () => {
    const { db, created } = await seedKeyAndUsage({ reset: null, costRows: [] });
    expect((await db.getApiKeyById(created.id)).usageResetAt).toBeNull();
    const stamped = await db.resetApiKeyUsage(created.id);
    expect(stamped).toBeTruthy();
    expect(new Date(stamped).getTime()).toBeGreaterThan(Date.now() - 60_000);
    const after = await db.getApiKeyById(created.id);
    expect(after.usageResetAt).toBe(stamped);
  });
});

describe("the /v1 limit gate lets a reset key through", () => {
  it("a key over its limit is blocked; after a reset the same request passes", async () => {
    const { db, fresh } = await seedKeyAndUsage({
      reset: "monthly",
      costRows: [{ cost: 12 }], // over the 10 USD limit
    });

    const { checkKeyLimits } = await import("@/sse/services/keyAccess.js");
    const record = await db.getApiKeyByKey(fresh.key);
    expect(record.limit).toEqual({ type: "cost", value: 10, reset: "monthly" });

    const blocked = await checkKeyLimits(record);
    expect(blocked).toBeTruthy();
    expect(blocked.status).toBe(429);

    const stamped = await db.resetApiKeyUsage(fresh.id);
    const after = await db.getApiKeyByKey(fresh.key);
    expect(after.usageResetAt).toBe(stamped);
    const allowed = await checkKeyLimits(after);
    expect(allowed).toBeNull();

    // The dashboard meter reads 0 for the same period as well.
    const usage = await db.getApiKeyPeriodUsage(after.key, after.limit.reset, new Date(), after.usageResetAt);
    expect(usage).toEqual({ cost: 0, tokens: 0 });
  });
});

const jsonMock = vi.fn((body, init) => ({ status: init?.status || 200, body }));

describe("POST /api/keys/[id]/reset-usage route", () => {
  async function importRoute() {
    vi.resetModules();
    vi.doMock("next/server", () => ({ NextResponse: { json: jsonMock } }));
    const mod = await import("@/app/api/keys/[id]/route.js");
    return mod;
  }

  it("stamps usageResetAt and returns the updated limitStatus (shape of GET /api/keys)", async () => {
    const { db, created, fresh } = await seedKeyAndUsage({
      reset: "monthly",
      costRows: [{ cost: 12 }],
    });
    const route = await importRoute();
    const res = await route.resetUsageHandler({}, { params: Promise.resolve({ id: created.id }) });
    const body = res.body;
    expect(res.status).toBe(200);
    expect(body.limitStatus).toBeTruthy();
    expect(body.limitStatus.limit).toEqual({ type: "cost", value: 10, reset: "monthly" });
    expect(body.limitStatus.used).toBe(0);
    expect(body.limitStatus.blocked).toBe(false);
    expect(body.limitStatus.ratio).toBe(0);
    expect(body.limitStatus.resetsAt).toBeTruthy();
    expect(body.limitStatus.expired).toBe(false);

    // Persistence: the row carries the marker the route stamped.
    const stamped = (await db.getApiKeyById(created.id)).usageResetAt;
    expect(stamped).toBeTruthy();
    expect(stamped).not.toBe(fresh.usageResetAt || null);
  });

  it("404s for an unknown key id", async () => {
    await boot();
    const route = await importRoute();
    const res = await route.resetUsageHandler({}, { params: Promise.resolve({ id: "nope" }) });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Key not found");
  });

  it("the route is a normal /api/keys child, behind the dashboard guard", async () => {
    const guardSource = fs.readFileSync(new URL("../../src/dashboardGuard.js", import.meta.url), "utf-8");
    // /api/keys is a protected API path and /api/* is deny-by-default; the
    // reset route needs no allow-list entry, so none may be added for it.
    expect(guardSource).toContain('"/api/keys"');
    expect(guardSource).not.toContain("/api/keys/") && expect(guardSource).not.toContain("reset-usage");
    const routeSource = fs.readFileSync(new URL("../../src/app/api/keys/[id]/route.js", import.meta.url), "utf-8");
    expect(routeSource).toContain("resetUsageHandler");
    const mount = fs.readFileSync(new URL("../../src/app/api/keys/[id]/reset-usage/route.js", import.meta.url), "utf-8");
    expect(mount).toContain('export { resetUsageHandler as POST }');
  });
});

describe("dashboard row button (source assertions)", () => {
  const clientSource = fs.readFileSync(
    new URL("../../src/app/(dashboard)/dashboard/api-keys/ApiKeysPageClient.js", import.meta.url),
    "utf-8"
  );

  it("the button exists only when the key has a limit, with icon, label and title", () => {
    const row = clientSource.match(/function ApiKeyRow\([\s\S]*?\n}\n\nexport default/)?.[0];
    expect(row).toBeDefined();
    expect(row).toContain("key.limit && (");
    expect(row).toContain(">restart_alt</span>");
    expect(row).toContain('aria-label={`${translate("Reset usage")} ${key.name}`}');
    expect(row).toContain('title={translate("Reset usage")}');
    expect(row).toContain("onResetUsage(key)");
  });

  it("confirm dialog + POST to the reset endpoint + row limitStatus update", () => {
    const handler = clientSource.match(/const handleResetUsageKey = \(key\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(handler).toBeDefined();
    expect(handler).toContain('title: "Reset usage"');
    expect(handler).toContain("subject: key.name");
    expect(handler).toContain("Usage for this key is counted from now on. Past requests stay in the usage history.");
    expect(handler).toContain('fetch(`/api/keys/${key.id}/reset-usage`, { method: "POST" })');
    expect(handler).toContain("limitStatus: data.limitStatus");
    // wired into both layouts
    expect(clientSource.match(/onResetUsage={handleResetUsageKey}/g)?.length).toBe(2);
  });
});

describe("schema migration", () => {
  it("a v2-era DB (no usageResetAt column) upgrades in place and keeps rows", async () => {
    // Simulate a DB written before this feature: apiKeys without the
    // usageResetAt column, stamped schemaVersion 1, so the migration chain
    // re-runs on boot.
    fs.mkdirSync(path.join(tempDir, "db"), { recursive: true });
    const Database = (await import("better-sqlite3")).default;
    const legacy = new Database(path.join(tempDir, "db", "data.sqlite"));
    legacy.exec(`CREATE TABLE _meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    legacy.exec(`INSERT INTO _meta(key, value) VALUES ('schemaVersion', '1'), ('backupSchemaVersion', '1')`);
    legacy.exec(`CREATE TABLE apiKeys (id TEXT PRIMARY KEY, key TEXT UNIQUE NOT NULL, name TEXT, machineId TEXT, isActive INTEGER DEFAULT 1, createdAt TEXT NOT NULL)`);
    legacy.prepare(`INSERT INTO apiKeys(id, key, name, machineId, isActive, createdAt) VALUES (?, ?, ?, ?, ?, ?)`)
      .run("k1", "sk-legacy", "Default Key", "m", 1, "2026-09-01T00:00:00.000Z");
    legacy.close();

    const { db, adapter } = await boot();
    const cols = adapter.all(`PRAGMA table_info(apiKeys)`).map((c) => c.name);
    expect(cols).toContain("usageResetAt");
    const keys = await db.getApiKeys();
    expect(keys).toHaveLength(1);
    expect(keys[0].usageResetAt).toBeNull();
    const { latestVersion } = await import("@/lib/db/migrations/index.js");
    const row = adapter.get(`SELECT value FROM _meta WHERE key='schemaVersion'`);
    expect(parseInt(row.value, 10)).toBe(latestVersion());
  });
});
