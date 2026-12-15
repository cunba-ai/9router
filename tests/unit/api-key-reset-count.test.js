// Reset counter semantics on top of the "Reset usage" marker:
// resetApiKeyUsage counts resets per limit period; keyLimitStatus reports the
// count only while the stored period key still matches the current period.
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
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-reset-count-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

async function seedKey({ reset, type = "cost", value = 10 }) {
  const { db, adapter } = await boot();
  const created = await db.createApiKey("counted", "machine-test");
  if (reset) await db.updateApiKey(created.id, { limit: { type, value, reset } });
  const fresh = await db.getApiKeyById(created.id);
  return { db, adapter, created, fresh };
}

const currentPeriodKey = (reset, now = new Date()) => {
  const { start } = limitPeriodBounds(reset, now);
  return start ? start.toISOString() : "never";
};

import { keyLimitStatus, limitPeriodBounds } from "@/shared/utils/keyLimits.js";

describe("resetApiKeyUsage — per-period reset counter", () => {
  it("two resets in the same period → count 2, periodKey pinned to the period start", async () => {
    const { db, created } = await seedKey({ reset: "monthly" });
    await db.resetApiKeyUsage(created.id);
    await db.resetApiKeyUsage(created.id);
    const after = await db.getApiKeyById(created.id);
    expect(after.usageResetCount).toBe(2);
    expect(after.usageResetPeriodKey).toBe(currentPeriodKey("monthly"));
    expect(after.usageResetPeriodKey).not.toBe("never");
    expect(after.usageResetAt).toBeTruthy();
  });

  it("a fresh (never reset) key reads resetCount 0 via keyLimitStatus", async () => {
    const { db, fresh } = await seedKey({ reset: "monthly" });
    const status = keyLimitStatus(fresh, { cost: 3, tokens: 0 });
    expect(status.resetCount).toBe(0);
  });

  it("a stale periodKey (last reset in a previous period) reads resetCount 0", async () => {
    const { db, created } = await seedKey({ reset: "monthly" });
    await db.resetApiKeyUsage(created.id);
    expect((await db.getApiKeyById(created.id)).usageResetCount).toBe(1);
    // Roll the stored period key back to "last month" as the calendar would
    // when the period ticks over: the count must stop being trusted.
    const now = new Date();
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const adapter = (await import("@/lib/db/driver.js"));
    const a = await adapter.getAdapter();
    a.run(`UPDATE apiKeys SET usageResetPeriodKey = ? WHERE id = ?`, [limitPeriodBounds("monthly", lastMonth).start.toISOString(), created.id]);
    const status = keyLimitStatus(await db.getApiKeyById(created.id), { cost: 0, tokens: 0 });
    expect(status.resetCount).toBe(0);
    // ...and the fresh period starts counting at 1 on the next reset.
    await db.resetApiKeyUsage(created.id);
    const rolled = await db.getApiKeyById(created.id);
    expect(rolled.usageResetCount).toBe(1);
    expect(rolled.usageResetPeriodKey).toBe(currentPeriodKey("monthly"));
    expect(keyLimitStatus(rolled, { cost: 0, tokens: 0 }).resetCount).toBe(1);
  });

  it("reset=never: the count accumulates and the periodKey stays 'never'", async () => {
    const { db, created } = await seedKey({ reset: null }); // limit removed; reset treated as never
    // Re-attach a never-reset limit so the repo reads limitReset = never.
    await db.updateApiKey(created.id, { limit: { type: "tokens", value: 1000000, reset: "never" } });
    await db.resetApiKeyUsage(created.id);
    await db.resetApiKeyUsage(created.id);
    await db.resetApiKeyUsage(created.id);
    const after = await db.getApiKeyById(created.id);
    expect(after.usageResetCount).toBe(3);
    expect(after.usageResetPeriodKey).toBe("never");
    expect(keyLimitStatus(after, { cost: 0, tokens: 5 }).resetCount).toBe(3);
  });

  it("weekly periods count within their own period key", async () => {
    const { db, created } = await seedKey({ reset: "weekly" });
    await db.resetApiKeyUsage(created.id);
    const after = await db.getApiKeyById(created.id);
    expect(after.usageResetCount).toBe(1);
    expect(after.usageResetPeriodKey).toBe(currentPeriodKey("weekly"));
    expect(keyLimitStatus(after, { cost: 0, tokens: 0 }).resetCount).toBe(1);
  });

  it("changing the limit's reset period zeroes the count until the next reset", async () => {
    const { db, created } = await seedKey({ reset: "monthly" });
    await db.resetApiKeyUsage(created.id);
    expect((await db.getApiKeyById(created.id)).usageResetCount).toBe(1);
    // Editing the key from monthly to weekly opens a new period: the count
    // stamped under the old period key stops being trusted and reads 0.
    await db.updateApiKey(created.id, { limit: { type: "cost", value: 10, reset: "weekly" } });
    const now = new Date();
    const switched = await db.getApiKeyById(created.id);
    expect(keyLimitStatus(switched, { cost: 0, tokens: 0 }, now).resetCount).toBe(0);
    // The next reset starts counting at 1 within the weekly period.
    await db.resetApiKeyUsage(created.id);
    const after = await db.getApiKeyById(created.id);
    expect(after.usageResetCount).toBe(1);
    expect(after.usageResetPeriodKey).toBe(limitPeriodBounds("weekly", now).start.toISOString());
    expect(keyLimitStatus(after, { cost: 0, tokens: 0 }, now).resetCount).toBe(1);
  });

  it("the reset-usage route returns the count in limitStatus", async () => {
    const { db, created } = await seedKey({ reset: "monthly" });
    const jsonMock = (body, init) => ({ status: init?.status || 200, body });
    vi.resetModules();
    vi.doMock("next/server", () => ({ NextResponse: { json: jsonMock } }));
    const route = await import("@/app/api/keys/[id]/route.js");
    await route.resetUsageHandler({}, { params: Promise.resolve({ id: created.id }) });
    const res = await route.resetUsageHandler({}, { params: Promise.resolve({ id: created.id }) });
    expect(res.status).toBe(200);
    expect(res.body.limitStatus.resetCount).toBe(2);
  });

  it("unlimited keys get no limitStatus at all (nothing to count on)", async () => {
    const { db, fresh } = await seedKey({ reset: null });
    expect(keyLimitStatus(fresh, { cost: 0, tokens: 0 })).toBeNull();
  });
});

describe("migration 003 — usageResetCount / usageResetPeriodKey columns", () => {
  it("a v3-era DB (no reset-count columns) upgrades in place and keeps rows", async () => {
    // Simulate a DB from before this feature: apiKeys without the two new
    // columns, stamped schemaVersion 2, so the migration chain re-runs on boot.
    fs.mkdirSync(path.join(tempDir, "db"), { recursive: true });
    const Database = (await import("better-sqlite3")).default;
    const legacy = new Database(path.join(tempDir, "db", "data.sqlite"));
    legacy.exec(`CREATE TABLE _meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    legacy.exec(`INSERT INTO _meta(key, value) VALUES ('schemaVersion', '2'), ('backupSchemaVersion', '2')`);
    legacy.exec(`CREATE TABLE apiKeys (id TEXT PRIMARY KEY, key TEXT UNIQUE NOT NULL, name TEXT, machineId TEXT, isActive INTEGER DEFAULT 1, createdAt TEXT NOT NULL, usageResetAt TEXT)`);
    legacy.prepare(`INSERT INTO apiKeys(id, key, name, machineId, isActive, createdAt) VALUES (?, ?, ?, ?, ?, ?)`)
      .run("k1", "sk-legacy", "Default Key", "m", 1, "2026-09-01T00:00:00.000Z");
    legacy.close();

    const { db, adapter } = await boot();
    const cols = adapter.all(`PRAGMA table_info(apiKeys)`).map((c) => c.name);
    expect(cols).toContain("usageResetCount");
    expect(cols).toContain("usageResetPeriodKey");
    const keys = await db.getApiKeys();
    expect(keys).toHaveLength(1);
    expect(keys[0].usageResetCount).toBe(0);
    expect(keys[0].usageResetPeriodKey).toBeNull();
    const { latestVersion } = await import("@/lib/db/migrations/index.js");
    const row = adapter.get(`SELECT value FROM _meta WHERE key='schemaVersion'`);
    expect(parseInt(row.value, 10)).toBe(latestVersion());
    expect(latestVersion()).toBeGreaterThanOrEqual(3);
  });
});
