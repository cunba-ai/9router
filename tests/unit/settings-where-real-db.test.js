// Real database, no mocks on the data layer: updateSettingsWhere must be reachable through every
// re-export layer the application uses (@/lib/localDb -> @/lib/db/index.js -> settingsRepo) and must
// really merge inside one transaction.
//
// Why this file exists: the route tests mock @/lib/localDb, so a name missing from the middle
// re-export layer, or a ReferenceError inside the function, passes every mocked test and only
// fails in the production build (the container end-to-end run returned 500).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const originalDataDir = process.env.DATA_DIR;
let tempDir;
let localDb;
let db;

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-settings-where-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  // Both modules are loaded fresh and through their real files; nothing is mocked here.
  localDb = await import("@/lib/localDb");
  db = await import("@/lib/db/index.js");
  await db.initDb();
});

afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("updateSettingsWhere — real data layer, no mocks", () => {
  it("is exported by every layer the application imports from", () => {
    expect(typeof localDb.updateSettingsWhere).toBe("function");
    expect(typeof db.updateSettingsWhere).toBe("function");
  });

  it("the predicate sees the stored value and its result is what gets stored", async () => {
    await db.updateSettings({ disabledProviders: ["opencode"] });
    const saved = await localDb.updateSettingsWhere("disabledProviders", (current) => {
      expect(current).toEqual(["opencode"]);
      return [...current, "claude"].sort();
    });
    expect(saved.disabledProviders).toEqual(["claude", "opencode"]);
    expect((await db.getSettings()).disabledProviders).toEqual(["claude", "opencode"]);
  });

  it("leaves every other setting untouched", async () => {
    await db.updateSettings({ requireLogin: false, requireApiKey: false, disabledProviders: [] });
    await localDb.updateSettingsWhere("disabledProviders", () => ["opencode"]);
    const settings = await db.getSettings();
    expect(settings.requireLogin).toBe(false);
    expect(settings.requireApiKey).toBe(false);
    expect(settings.disabledProviders).toEqual(["opencode"]);
  });

  it("a predicate that throws persists nothing", async () => {
    await db.updateSettings({ disabledProviders: ["opencode"] });
    await expect(
      localDb.updateSettingsWhere("disabledProviders", () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect((await db.getSettings()).disabledProviders).toEqual(["opencode"]);
  });

  it("many parallel calls, each adding one provider → none is lost", async () => {
    await db.updateSettings({ disabledProviders: [] });
    const providers = ["opencode", "claude", "codex", "gemini", "kiro", "cursor", "grok-cli", "qwen-code"];
    await Promise.all(
      providers.map((id) =>
        localDb.updateSettingsWhere("disabledProviders", (current) => [...current, id].sort()),
      ),
    );
    expect((await db.getSettings()).disabledProviders).toEqual([...providers].sort());
  });

  it("two operators switching different providers at the same time → both switches stick", async () => {
    // The race the switch API exists for: a plain read-then-write would let the
    // second write overwrite the first (one provider silently back on).
    await db.updateSettings({ disabledProviders: [] });
    await Promise.all([
      localDb.updateSettingsWhere("disabledProviders", (c) => [...c, "opencode"]),
      localDb.updateSettingsWhere("disabledProviders", (c) => [...c, "claude"]),
    ]);
    // Order follows whichever transaction ran first; both switches must be there.
    expect((await db.getSettings()).disabledProviders.sort()).toEqual(["claude", "opencode"]);
  });
});
