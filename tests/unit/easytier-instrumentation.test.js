import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  initConsoleLogCapture: vi.fn(),
  installCatalogSource: vi.fn(),
  installCustomCapsSource: vi.fn(),
  startModelCatalogSync: vi.fn(),
  restoreOnBoot: vi.fn(),
  shutdown: vi.fn(),
  getEasytierManager: vi.fn(),
}));

vi.mock("@/lib/consoleLogBuffer", () => ({ initConsoleLogCapture: mocks.initConsoleLogCapture }));
vi.mock("open-sse/providers/catalogOverride.js", () => ({ installCatalogSource: mocks.installCatalogSource }));
vi.mock("open-sse/providers/customCapsOverride.js", () => ({ installCustomCapsSource: mocks.installCustomCapsSource }));
vi.mock("@/lib/modelCatalog/sync.js", () => ({ startModelCatalogSync: mocks.startModelCatalogSync }));
vi.mock("@/lib/easytier", () => ({ getEasytierManager: mocks.getEasytierManager }));

mocks.getEasytierManager.mockImplementation(() => ({ restoreOnBoot: mocks.restoreOnBoot, shutdown: mocks.shutdown }));

const { register } = await import("../../src/instrumentation.js");

describe("EasyTier boot restore wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_RUNTIME = "nodejs";
    mocks.restoreOnBoot.mockResolvedValue(undefined);
    mocks.shutdown.mockReset();
  });

  afterEach(() => {
    delete process.env.NEXT_RUNTIME;
  });

  it("restores an enabled network when the server registers under the nodejs runtime", async () => {
    await register();

    expect(mocks.restoreOnBoot).toHaveBeenCalledTimes(1);
    // the other server-start hooks still ran
    expect(mocks.initConsoleLogCapture).toHaveBeenCalledTimes(1);
    expect(mocks.installCatalogSource).toHaveBeenCalledTimes(1);
    expect(mocks.installCustomCapsSource).toHaveBeenCalledTimes(1);
    expect(mocks.startModelCatalogSync).toHaveBeenCalledTimes(1);
  });

  it("does not restore on a non-nodejs runtime", async () => {
    process.env.NEXT_RUNTIME = "edge";

    await register();

    expect(mocks.restoreOnBoot).not.toHaveBeenCalled();
    expect(mocks.initConsoleLogCapture).not.toHaveBeenCalled();
  });

  it("keeps the restore call inside the nodejs branch of the hook source", () => {
    // Source-level pin: the wiring must live in instrumentation.js's nodejs
    // branch (process boot), not in a page-render-driven module alone.
    const source = fs.readFileSync(new URL("../../src/instrumentation.js", import.meta.url), "utf8");
    const branchStart = source.indexOf('process.env.NEXT_RUNTIME === "nodejs"');
    expect(branchStart).toBeGreaterThan(-1);
    expect(source.indexOf("restoreOnBoot")).toBeGreaterThan(branchStart);
    const branch = source.slice(branchStart);
    expect(branch.includes('await import("@/lib/easytier")')).toBe(true);
    expect(branch.includes("getEasytierManager().restoreOnBoot()")).toBe(true);
    // the child is stopped from the exit event (Next's own SIGTERM handler
    // registered first ends in process.exit(), so later cleanups never run)
    expect(branch.includes('process.once("exit"')).toBe(true);
    expect(branch.includes("shutdown()")).toBe(true);
  });

  it("registers an exit hook that shuts the EasyTier child down once", async () => {
    const onceSpy = vi.spyOn(process, "once");
    try {
      await register();

      const exitListeners = onceSpy.mock.calls
        .filter(([event]) => event === "exit")
        .map(([, listener]) => listener);
      expect(exitListeners.length).toBe(1); // register() is the only registrant in this window
      expect(mocks.shutdown).not.toHaveBeenCalled();

      exitListeners[0]();
      expect(mocks.shutdown).toHaveBeenCalledTimes(1);
      expect(mocks.getEasytierManager).toHaveBeenCalledTimes(2); // restore call + exit hook
    } finally {
      onceSpy.mockRestore();
    }
  });

  it("swallows a throwing shutdown inside the exit listener", async () => {
    mocks.shutdown.mockImplementation(() => { throw new Error("kill failed"); });
    const onceSpy = vi.spyOn(process, "once");
    try {
      await register();

      const exitListeners = onceSpy.mock.calls
        .filter(([event]) => event === "exit")
        .map(([, listener]) => listener);
      expect(exitListeners.length).toBe(1);
      expect(() => exitListeners[0]()).not.toThrow();
    } finally {
      onceSpy.mockRestore();
    }
  });
});
