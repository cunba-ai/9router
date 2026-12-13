import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("easytier store", () => {
  let dataDir;
  let store;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-easytier-store-"));
    process.env.DATA_DIR = dataDir;
    vi.resetModules();
    store = null;
  });

  afterEach(async () => {
    delete process.env.DATA_DIR;
    fs.rmSync(dataDir, { recursive: true, force: true });
    vi.resetModules();
  });

  async function getStore() {
    if (!store) store = await import("../../src/lib/easytier/store.js");
    return store;
  }

  const CONFIG = {
    enabled: true,
    peers: ["tcp://relay.example.com:1100", "udp://backup.example.com:1100"],
    networkName: "my-net",
    networkSecret: "s3cret-value",
    hostname: "9router",
    ipv4: "10.147.33.9/24",
  };

  it("round-trips the stored config", async () => {
    const { saveConfig, loadConfig, CONFIG_FILE } = await getStore();
    saveConfig(CONFIG);
    expect(loadConfig()).toEqual({
      version: 1,
      enabled: true,
      peers: CONFIG.peers,
      networkName: "my-net",
      networkSecret: "s3cret-value",
      hostname: "9router",
      ipv4: "10.147.33.9/24",
      pid: null,
      rpcPort: null,
    });
    expect(CONFIG_FILE).toBe(path.join(dataDir, "easytier", "config.json"));
  });

  it("keeps pid and rpcPort bookkeeping", async () => {
    const { saveConfig, loadConfig } = await getStore();
    saveConfig({ ...CONFIG, pid: 4321, rpcPort: 15888 });
    expect(loadConfig().pid).toBe(4321);
    expect(loadConfig().rpcPort).toBe(15888);
    saveConfig({ ...CONFIG, pid: null, rpcPort: null, enabled: false });
    expect(loadConfig().pid).toBeNull();
    expect(loadConfig().rpcPort).toBeNull();
    expect(loadConfig().enabled).toBe(false);
  });

  it("never exposes the secret through toPublicConfig", async () => {
    const { saveConfig, loadConfig, toPublicConfig } = await getStore();
    saveConfig(CONFIG);
    const pub = toPublicConfig(loadConfig());
    expect(pub).toEqual({
      peers: CONFIG.peers,
      networkName: "my-net",
      hasSecret: true,
      hostname: "9router",
      ipv4: "10.147.33.9/24",
      enabled: true,
    });
    expect(Object.keys(pub)).not.toContain("networkSecret");
    expect(JSON.stringify(pub).includes("s3cret-value")).toBe(false);
  });

  it("reports hasSecret=false for a config without a secret", async () => {
    const { saveConfig, loadConfig, toPublicConfig } = await getStore();
    saveConfig({ peers: ["tcp://a:1"], networkName: "n" });
    expect(toPublicConfig(loadConfig()).hasSecret).toBe(false);
    expect(toPublicConfig(null).hasSecret).toBe(false);
    expect(toPublicConfig(null).enabled).toBe(false);
  });

  it("uses file mode 0o600 and dir mode 0o700 on POSIX", async () => {
    const { saveConfig, CONFIG_FILE, EASYTIER_DIR } = await getStore();
    saveConfig(CONFIG);
    if (process.platform === "win32") return; // modes are a POSIX concept
    expect(fs.statSync(EASYTIER_DIR).mode & 0o777).toBe(0o700);
    expect(fs.statSync(CONFIG_FILE).mode & 0o777).toBe(0o600);
  });

  it("tightens a pre-existing easytier directory to 0o700", async () => {
    const { saveConfig, EASYTIER_DIR } = await getStore();
    if (process.platform === "win32") return; // modes are a POSIX concept
    fs.mkdirSync(EASYTIER_DIR, { recursive: true, mode: 0o755 });
    fs.chmodSync(EASYTIER_DIR, 0o755);
    saveConfig(CONFIG);
    expect(fs.statSync(EASYTIER_DIR).mode & 0o777).toBe(0o700);
  });

  it("returns null for a missing config file", async () => {
    const { loadConfig } = await getStore();
    expect(loadConfig()).toBeNull();
  });

  it("returns null for a corrupt config file", async () => {
    const { loadConfig, EASYTIER_DIR } = await getStore();
    fs.mkdirSync(EASYTIER_DIR, { recursive: true });
    fs.writeFileSync(path.join(EASYTIER_DIR, "config.json"), "{ not json !");
    expect(loadConfig()).toBeNull();
    fs.writeFileSync(path.join(EASYTIER_DIR, "config.json"), "just a string");
    expect(loadConfig()).toBeNull();
    fs.writeFileSync(path.join(EASYTIER_DIR, "config.json"), "[1, 2]");
    expect(loadConfig()).toBeNull();
  });

  it("writes atomically and leaves no temp file behind", async () => {
    const { saveConfig, loadConfig, EASYTIER_DIR } = await getStore();
    saveConfig(CONFIG);
    saveConfig({ ...CONFIG, networkName: "renamed" });
    expect(fs.readdirSync(EASYTIER_DIR).sort()).toEqual(["config.json"]);
    expect(loadConfig().networkName).toBe("renamed");
  });
});
