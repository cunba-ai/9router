import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  execFile: vi.fn(),
  execSync: vi.fn(),
  createServer: vi.fn(),
  resolveBinaries: vi.fn(),
}));

vi.mock("node:child_process", () => ({
  spawn: mocks.spawn,
  execFile: mocks.execFile,
  execSync: mocks.execSync,
}));

vi.mock("node:net", () => ({
  default: { createServer: mocks.createServer },
  createServer: mocks.createServer,
}));

vi.mock("../../src/lib/easytier/binaries.js", () => ({
  resolveEasytierBinaries: mocks.resolveBinaries,
}));

const BINARIES = { core: "/usr/bin/easytier-core", cli: "/usr/bin/easytier-cli" };
const SECRET = "topsecret-9r";
const INPUT = { peers: "relay.example.com:1100", networkName: "net", networkSecret: SECRET };
const NODE_JSON = { peer_id: 7, ipv4_addr: "10.147.33.2/24", hostname: "self-host", version: "2.6.4-8428a89d", config: "network_secret = 'x'" };
const PEER_JSON = [{ id: 1, hostname: "relay-a", ipv4: "10.147.33.1", cost: "p2p", lat_ms: "0.18", tunnel_proto: "tcp" }];
const ROUTE_JSON = [{ ipv4: "10.147.33.1/24", hostname: "relay-a", next_hop_hostname: "relay-a", path_len: 1, path_latency: 180 }];

// Fake easytier-core child: stdout/stderr streams + kill() that emits exit.
function makeChild(pid = 4321, { exitOnSignal = null } = {}) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.signals = [];
  child.kill = vi.fn((signal = "SIGTERM") => {
    child.signals.push(signal);
    child.killed = true;
    if (!exitOnSignal || exitOnSignal === signal) child.emit("exit", null, signal);
    return true;
  });
  return child;
}

function cliResponder({ node = NODE_JSON, peer = PEER_JSON, route = ROUTE_JSON, fail = false } = {}) {
  return (file, args, opts, cb) => {
    if (fail) {
      cb(new Error("rpc down"));
      return;
    }
    const sub = args[args.length - 1];
    cb(null, JSON.stringify(sub === "node" ? node : sub === "peer" ? peer : route));
  };
}

function freePortServer() {
  return {
    once() { /* no error */ },
    listen(_port, _host, cb) { if (cb) queueMicrotask(cb); },
    close(cb) { if (cb) queueMicrotask(cb); },
  };
}

describe("easytier manager", () => {
  let dataDir;
  let store;
  let managerMod;
  let manager;

  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-easytier-mgr-"));
    process.env.DATA_DIR = dataDir;
    delete globalThis.__easytierManager;
    vi.resetModules();
    store = await import("../../src/lib/easytier/store.js");
    managerMod = await import("../../src/lib/easytier/manager.js");
    manager = managerMod.getEasytierManager();
    vi.useFakeTimers();

    mocks.spawn.mockReset();
    mocks.execFile.mockReset();
    mocks.execSync.mockReset();
    mocks.createServer.mockReset();
    mocks.resolveBinaries.mockReset();
    mocks.resolveBinaries.mockReturnValue(BINARIES);
    mocks.createServer.mockImplementation(() => freePortServer());
    mocks.execSync.mockImplementation(() => { throw new Error("ps unavailable"); });
    mocks.execFile.mockImplementation(cliResponder());
    mocks.spawn.mockImplementation(() => makeChild());
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete process.env.DATA_DIR;
    delete process.env.PORT;
    delete process.env.EASYTIER_RPC_PORT;
    delete globalThis.__easytierManager;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  async function startRunning(input = INPUT) {
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(input);
    await vi.advanceTimersByTimeAsync(500);
    return child;
  }

  it("runs the happy path from starting to running", async () => {
    const status = await manager.start(INPUT);
    expect(status.state).toBe("starting");
    expect(status.startedAt).toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(500);

    const running = await manager.getStatus();
    expect(running.state).toBe("running");
    expect(running.errorCode).toBeNull();
    expect(running.node).toEqual({ peerId: "7", ipv4: "10.147.33.2", hostname: "self-host", version: "2.6.4-8428a89d" });
    expect(running.peers).toEqual([
      { peerId: "1", hostname: "relay-a", ipv4: "10.147.33.1", connection: "p2p", latencyMs: 0.18, tunnelProto: "tcp" },
    ]);
    expect(running.routes).toEqual([
      { hostname: "relay-a", ipv4: "10.147.33.1", nextHopHostname: "relay-a", pathLength: 1, pathLatencyMs: 0.18 },
    ]);
    expect(running.config).toEqual({
      peers: ["tcp://relay.example.com:1100"],
      networkName: "net",
      hasSecret: true,
      hostname: "",
      ipv4: "",
      enabled: true,
    });
  });

  it("spawns with loopback rpc portal and passes the secret via env only", async () => {
    await manager.start(INPUT);

    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    const [corePath, args, opts] = mocks.spawn.mock.calls[0];
    expect(corePath).toBe("/usr/bin/easytier-core");
    expect(args).toEqual([
      "--dhcp",
      "--no-listener",
      "--disable-upnp",
      "--rpc-portal", "127.0.0.1:15888",
      "--console-log-level", "warn",
      "--file-log-level", "off",
    ]);
    expect(args.join(" ").includes(SECRET)).toBe(false);
    expect(opts).toMatchObject({ stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: false });
    expect(opts.cwd.includes("9r-easytier-")).toBe(true);
    expect(Object.keys(opts.env).sort()).toEqual(["ET_NETWORK_NAME", "ET_NETWORK_SECRET", "ET_PEERS", "PATH"]);
    expect(opts.env.ET_NETWORK_SECRET).toBe(SECRET);
    expect(opts.env.ET_PEERS).toBe("tcp://relay.example.com:1100");

    // readiness probe: global options BEFORE the subcommand, minimal env
    await vi.advanceTimersByTimeAsync(500);
    expect(mocks.execFile).toHaveBeenCalledWith(
      "/usr/bin/easytier-cli",
      ["-p", "127.0.0.1:15888", "-o", "json", "node"],
      expect.objectContaining({ timeout: 3000, windowsHide: true, env: { PATH: expect.any(String) } }),
      expect.any(Function),
    );
    const stored = store.loadConfig();
    expect(stored.pid).toBe(4321);
    expect(stored.rpcPort).toBe(15888);
    expect(stored.enabled).toBe(true);
  });

  it("is idempotent while starting or running", async () => {
    mocks.spawn.mockReturnValue(makeChild());
    const first = await manager.start(INPUT);
    const second = await manager.start(INPUT);
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(second.state).toBe("starting");

    await vi.advanceTimersByTimeAsync(500);
    const third = await manager.start(INPUT);
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(third.state).toBe("running");
    expect(first.state).toBe("starting");
  });

  it("throws not_installed when the binaries are missing", async () => {
    mocks.resolveBinaries.mockReturnValue({ core: null, cli: null });
    await expect(manager.start(INPUT)).rejects.toMatchObject({ name: "EasytierError", code: "not_installed" });
    expect(mocks.spawn).not.toHaveBeenCalled();

    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: true });
    const status = await manager.getStatus();
    expect(status.state).toBe("unavailable");
    expect(status.errorCode).toBe("not_installed");
    expect(status.config).toEqual({
      peers: ["tcp://a:1"], networkName: "n", hasSecret: true, hostname: "", ipv4: "", enabled: true,
    });
  });

  it("rejects invalid input with per-field messages and leaves state unchanged", async () => {
    await expect(manager.start({ peers: "not a peer", networkName: "" })).rejects.toMatchObject({
      code: "invalid_config",
      fields: {
        peers: "Use addresses like tcp://host:port (port is required).",
        networkName: "Network name is required.",
        networkSecret: "Network password is required.",
      },
    });
    expect(manager.state).toBe("stopped");
    expect(mocks.spawn).not.toHaveBeenCalled();

    // empty secret with nothing stored → still rejected before spawn
    await expect(manager.start({ ...INPUT, networkSecret: "  " })).rejects.toMatchObject({
      code: "invalid_config",
      fields: { networkSecret: "Network password is required." },
    });
    expect(manager.state).toBe("stopped");
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("reuses the stored secret when the input omits it", async () => {
    store.saveConfig({ peers: ["tcp://a:1"], networkName: "old-net", networkSecret: "stored-secret", enabled: false });
    mocks.spawn.mockReturnValue(makeChild());

    await manager.start({ peers: "b.example.com:1100", networkName: "new-net" });

    const [corePath, args, opts] = mocks.spawn.mock.calls[0];
    expect(opts.env.ET_NETWORK_SECRET).toBe("stored-secret");
    expect(opts.env.ET_NETWORK_NAME).toBe("new-net");
    expect(args.join(" ").includes("stored-secret")).toBe(false);
    expect(corePath).toBe("/usr/bin/easytier-core");
  });

  it("marks error/exited with a redacted tail on fast exit", async () => {
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT);

    child.stderr.emit("data", Buffer.from(`toml config: network_secret = "${SECRET}"\n`));
    child.emit("exit", 1, null);

    const status = await manager.getStatus();
    expect(status.state).toBe("error");
    expect(status.errorCode).toBe("exited");
    expect(status.error).toBe("easytier-core exited (code 1, signal null)");
    expect(status.logTail).toContainEqual("toml config: network_secret = ***");
    expect(JSON.stringify(status).includes(SECRET)).toBe(false);
  });

  it("maps spawn EPERM to permission_denied with the TUN permission hint", async () => {
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT);

    const error = new Error("spawn easytier-core EPERM");
    error.code = "EPERM";
    child.emit("error", error);

    const status = await manager.getStatus();
    expect(status.state).toBe("error");
    expect(status.errorCode).toBe("permission_denied");
    expect(status.error).toBe("easytier-core could not be executed (EPERM). The process needs permission to create a TUN device.");
    expect(status.node).toBeNull();
  });

  it("kills the child with start_timeout when readiness never arrives", async () => {
    mocks.execFile.mockImplementation(cliResponder({ fail: true }));
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT);

    await vi.advanceTimersByTimeAsync(21000);

    expect(child.signals).toContain("SIGTERM");
    const status = await manager.getStatus();
    expect(status.state).toBe("error");
    expect(status.errorCode).toBe("start_timeout");
    expect(status.node).toBeNull();
  });

  it("stops with SIGTERM, escalating to SIGKILL when ignored", async () => {
    const child = makeChild(4321, { exitOnSignal: "SIGKILL" }); // ignores SIGTERM
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT);
    await vi.advanceTimersByTimeAsync(500);
    expect(store.loadConfig().pid).toBe(4321);

    const stopPromise = manager.stop();
    await vi.advanceTimersByTimeAsync(5000);
    await stopPromise;

    expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
    const status = await manager.getStatus();
    expect(status.state).toBe("stopped");
    expect(status.startedAt).toBeNull();
    const stored = store.loadConfig();
    expect(stored.enabled).toBe(false);
    expect(stored.pid).toBeNull();
  });

  it("stop is idempotent", async () => {
    await startRunning();
    const first = await manager.stop();
    expect(first.state).toBe("stopped");
    const second = await manager.stop();
    expect(second.state).toBe("stopped");
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });

  it("stop while starting kills the child and lands stopped", async () => {
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT);

    const stopPromise = manager.stop();
    await stopPromise;
    expect(child.signals).toEqual(["SIGTERM"]);

    // readiness timer must have been cleared — no start_timeout afterwards
    await vi.advanceTimersByTimeAsync(21000);
    const status = await manager.getStatus();
    expect(status.state).toBe("stopped");
    expect(status.errorCode).toBeNull();
  });

  it("a stop issued in the same tick as the start wins — nothing spawns", async () => {
    // Delayed port probe keeps the start inside its in-flight window.
    mocks.createServer.mockImplementation(() => ({
      once() { /* no error */ },
      listen(_port, _host, cb) { setTimeout(cb, 100); },
      close(cb) { if (cb) queueMicrotask(cb); },
    }));
    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: true });

    const startPromise = manager.start(INPUT);
    const stopPromise = manager.stop(); // same tick, before the probe resolved
    await vi.advanceTimersByTimeAsync(600);
    const [startStatus, stopStatus] = await Promise.all([startPromise, stopPromise]);

    expect(mocks.spawn).not.toHaveBeenCalled();
    expect(startStatus.state).toBe("stopped");
    expect(stopStatus.state).toBe("stopped");
    expect(manager.state).toBe("stopped");
    const stored = store.loadConfig();
    expect(stored.enabled).toBe(false);
    expect(stored.pid).toBeNull();
    expect(stored.rpcPort).toBeNull();
  });

  it("normal order still works: start, run, stop kills the child", async () => {
    const child = await startRunning();

    const status = await manager.stop();

    expect(child.signals).toEqual(["SIGTERM"]);
    expect(status.state).toBe("stopped");
    expect(status.startedAt).toBeNull();
    expect(store.loadConfig().enabled).toBe(false);
    expect(store.loadConfig().pid).toBeNull();
    // a fresh start afterwards is not blocked by the stale generation
    const second = makeChild();
    mocks.spawn.mockReturnValue(second);
    await manager.start(INPUT);
    expect(mocks.spawn).toHaveBeenCalledTimes(2);
    expect((await manager.getStatus()).state).toBe("starting");
  });

  it("reports rpc_unavailable when the CLI fails while the child is alive", async () => {
    await startRunning();

    mocks.execFile.mockImplementation(cliResponder({ fail: true }));
    const degraded = await manager.getStatus();
    expect(degraded.state).toBe("running");
    expect(degraded.errorCode).toBe("rpc_unavailable");
    expect(degraded.error).toBe("EasyTier RPC portal is not reachable.");
    expect(degraded.node).toBeNull();
    expect(degraded.peers).toBeNull();
    expect(degraded.routes).toBeNull();

    // recovers on the next poll
    mocks.execFile.mockImplementation(cliResponder());
    const recovered = await manager.getStatus();
    expect(recovered.errorCode).toBeNull();
    expect(recovered.node.peerId).toBe("7");
  });

  it("returns the full status shape with servicePort default", async () => {
    mocks.spawn.mockReturnValue(makeChild());
    const status = await manager.start(INPUT);
    expect(Object.keys(status).sort()).toEqual([
      "config", "error", "errorCode", "logTail", "node", "peers", "revision", "routes", "servicePort", "startedAt", "state",
    ]);
    expect(status.servicePort).toBe(20128);
    expect(status.logTail).toEqual([]);
    expect(status.node).toBeNull();
    expect(status.revision).toBe(1); // stopped → starting
  });

  it("reports servicePort from PORT", async () => {
    process.env.PORT = "20443";
    vi.resetModules();
    delete globalThis.__easytierManager;
    const fresh = (await import("../../src/lib/easytier/manager.js")).getEasytierManager();
    mocks.spawn.mockReturnValue(makeChild());
    const status = await fresh.start(INPUT);
    expect(status.servicePort).toBe(20443);
  });

  it("honors EASYTIER_RPC_PORT and scans upward when busy", async () => {
    process.env.EASYTIER_RPC_PORT = "16000";
    mocks.spawn.mockReturnValue(makeChild());
    await manager.start(INPUT);
    const args = mocks.spawn.mock.calls[0][1];
    expect(args[args.indexOf("--rpc-portal") + 1]).toBe("127.0.0.1:16000");
  });

  it("scans upward when the default RPC port is taken", async () => {
    mocks.createServer.mockImplementation(() => {
      const server = {
        once(event, cb) { if (event === "error") server.onError = cb; },
        listen(port, _host, cb) {
          if (port === 15888) server.onError(new Error("EADDRINUSE"));
          else if (cb) queueMicrotask(cb);
        },
        close(cb) { if (cb) queueMicrotask(cb); },
      };
      return server;
    });
    mocks.spawn.mockReturnValue(makeChild());
    await manager.start(INPUT);
    const args = mocks.spawn.mock.calls[0][1];
    expect(args[args.indexOf("--rpc-portal") + 1]).toBe("127.0.0.1:15889");
  });

  it("restoreOnBoot starts only when enabled", async () => {
    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: true });
    mocks.spawn.mockReturnValue(makeChild());
    await manager.restoreOnBoot();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect((await manager.getStatus()).state).toBe("starting");

    // disabled config → orphan cleanup only, no start
    vi.resetModules();
    delete globalThis.__easytierManager;
    store = await import("../../src/lib/easytier/store.js");
    manager = (await import("../../src/lib/easytier/manager.js")).getEasytierManager();
    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: false });
    await manager.restoreOnBoot();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });

  it("kills an orphan whose command line is easytier-core, skips foreign pids", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    // restoreOnBoot is single-shot per instance, so each scenario gets a fresh one.
    const freshManager = async () => {
      vi.resetModules();
      delete globalThis.__easytierManager;
      store = await import("../../src/lib/easytier/store.js");
      manager = (await import("../../src/lib/easytier/manager.js")).getEasytierManager();
    };

    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: false, pid: 99999999 });
    mocks.execSync.mockImplementation(() => Buffer.from("easytier-core --dhcp\n"));
    await manager.restoreOnBoot();
    expect(killSpy).toHaveBeenCalledWith(99999999, "SIGTERM");
    expect(mocks.spawn).not.toHaveBeenCalled();

    killSpy.mockClear();
    await freshManager();
    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: false, pid: 99999999 });
    mocks.execSync.mockImplementation(() => Buffer.from("cloudflared tunnel run\n"));
    await manager.restoreOnBoot();
    expect(killSpy).not.toHaveBeenCalled();
  });

  it("restoreOnBoot is single-shot: a second call never touches the running child", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: true });
    const firstChild = makeChild();
    mocks.spawn.mockReturnValue(firstChild);

    await manager.restoreOnBoot();
    await vi.advanceTimersByTimeAsync(500); // first child now running

    // second trigger (initializeApp fallback / hot reload) — must be a no-op
    await manager.restoreOnBoot();

    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(firstChild.signals).toEqual([]);
    expect(killSpy).not.toHaveBeenCalled();
  });

  it("skips the orphan check while the manager already holds a live child", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    await startRunning(); // manager holds a live child
    mocks.execSync.mockImplementation(() => Buffer.from("easytier-core --dhcp\n"));
    // stale store pid that would look like an orphan of a previous run
    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: true, pid: 99999999 });

    await manager.restoreOnBoot();

    expect(killSpy).not.toHaveBeenCalled();
    expect(mocks.spawn).toHaveBeenCalledTimes(1); // idempotent start, no second child
  });

  it("shutdown kills the child but keeps enabled for the next boot", async () => {
    const child = await startRunning();
    expect(store.loadConfig().enabled).toBe(true);

    manager.shutdown();

    expect(child.signals).toContain("SIGTERM");
    const status = await manager.getStatus();
    expect(status.state).toBe("stopped");
    expect(store.loadConfig().enabled).toBe(true);
    expect(store.loadConfig().pid).toBe(4321);
  });

  it("never lets the secret reach the server logs", async () => {
    const logs = [];
    console.log.mockImplementation((...parts) => logs.push(parts.map(String).join(" ")));
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT);
    child.stderr.emit("data", Buffer.from(`network_secret = "${SECRET}"\n`));
    child.emit("exit", 2, null);
    await manager.getStatus();
    expect(logs.join("\n").includes(SECRET)).toBe(false);
  });

  it("single-flights concurrent start calls into exactly one spawn", async () => {
    // Delayed port probe keeps the first start inside its in-flight window.
    mocks.createServer.mockImplementation(() => ({
      once() { /* no error */ },
      listen(_port, _host, cb) { setTimeout(cb, 100); },
      close(cb) { if (cb) queueMicrotask(cb); },
    }));
    const first = manager.start(INPUT);
    const second = manager.start(INPUT);
    const both = Promise.all([first, second]);
    await vi.advanceTimersByTimeAsync(600);
    const [statusA, statusB] = await both;
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(statusA).toBe(statusB);
    expect((await manager.getStatus()).state).toBe("running");
  });

  it("keeps the exited error when the child dies during CLI queries", async () => {
    const child = await startRunning();
    const revisionBefore = manager.getRevision();

    const releasers = [];
    mocks.execFile.mockImplementation((_file, _args, _opts, cb) => {
      releasers.push(() => cb(new Error("connection gone")));
    });
    const statusPromise = manager.getStatus();
    child.emit("exit", 1, null); // dies while the queries hang
    releasers.forEach((release) => release());

    const status = await statusPromise;
    expect(status.state).toBe("error");
    expect(status.errorCode).toBe("exited");
    expect(status.error).toBe("easytier-core exited (code 1, signal null)");
    // the status carries the FINAL revision, not the one captured pre-exit
    expect(status.revision).toBe(manager.getRevision());
    expect(status.revision).toBeGreaterThan(revisionBefore);
  });

  it("bumps the revision exactly once on each state transition", async () => {
    expect(manager.getState()).toBe("stopped");
    expect(manager.getRevision()).toBe(0);

    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT); // stopped → starting
    expect(manager.getState()).toBe("starting");
    expect(manager.getRevision()).toBe(1);

    await vi.advanceTimersByTimeAsync(500); // starting → running
    expect(manager.getState()).toBe("running");
    expect(manager.getRevision()).toBe(2);

    child.emit("exit", 1, null); // running → error/exited
    expect(manager.getState()).toBe("error");
    expect(manager.getRevision()).toBe(3);

    mocks.spawn.mockReturnValue(makeChild());
    await manager.start(INPUT); // error → starting
    expect(manager.getRevision()).toBe(4);
    await vi.advanceTimersByTimeAsync(500); // starting → running
    expect(manager.getRevision()).toBe(5);

    await manager.stop(); // running → stopped (exactly one bump for the transition)
    expect(manager.getState()).toBe("stopped");
    expect(manager.getRevision()).toBe(6);

    // idempotent stop: no transition, no bump
    await manager.stop();
    expect(manager.getRevision()).toBe(6);
  });

  it("bumps the revision on the start-timeout path", async () => {
    mocks.execFile.mockImplementation(cliResponder({ fail: true }));
    mocks.spawn.mockReturnValue(makeChild());
    const before = manager.getRevision();

    await manager.start(INPUT); // → starting
    await vi.advanceTimersByTimeAsync(21000); // → error/start_timeout

    expect(manager.getState()).toBe("error");
    expect(manager.getRevision()).toBe(before + 2);
  });

  it("bumps the revision on the start-abort path (stop wins)", async () => {
    // Delayed port probe keeps the start inside its in-flight window.
    mocks.createServer.mockImplementation(() => ({
      once() { /* no error */ },
      listen(_port, _host, cb) { setTimeout(cb, 100); },
      close(cb) { if (cb) queueMicrotask(cb); },
    }));
    store.saveConfig({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", enabled: true });

    const startPromise = manager.start(INPUT);
    const stopPromise = manager.stop();
    await vi.advanceTimersByTimeAsync(600);
    await Promise.all([startPromise, stopPromise]);

    expect(mocks.spawn).not.toHaveBeenCalled();
    expect(manager.getState()).toBe("stopped");
    expect(manager.getRevision()).toBeGreaterThanOrEqual(1); // starting + aborted-to-stopped
    const revisionAfter = manager.getRevision();
    await manager.stop();
    expect(manager.getRevision()).toBe(revisionAfter);
  });

  it("treats an empty input object as no input and uses the stored config", async () => {
    store.saveConfig({
      peers: ["tcp://stored.example.com:1100"],
      networkName: "stored-net",
      networkSecret: "stored-secret",
      enabled: false,
    });
    mocks.spawn.mockReturnValue(makeChild());
    await manager.start({});

    const [corePath, args, opts] = mocks.spawn.mock.calls[0];
    expect(corePath).toBe("/usr/bin/easytier-core");
    expect(opts.env.ET_NETWORK_NAME).toBe("stored-net");
    expect(opts.env.ET_PEERS).toBe("tcp://stored.example.com:1100");
    expect(args.join(" ").includes("stored-secret")).toBe(false);
  });

  it("caps the pending output buffer at 64 KiB", async () => {
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT);
    child.stdout.emit("data", Buffer.alloc(200 * 1024, "x"));
    expect(manager.pendingOutput.length).toBeLessThanOrEqual(64 * 1024);
  });

  it("applyConfig keeps enabled=true when the child already exited", async () => {
    const child = makeChild();
    mocks.spawn.mockReturnValue(child);
    await manager.start(INPUT);
    child.emit("exit", 1, null); // state → error

    await manager.applyConfig({ peers: "relay.example.com:1100", networkName: "net", networkSecret: SECRET });

    const stored = store.loadConfig();
    expect(stored.enabled).toBe(true);
    expect(stored.networkName).toBe("net");
    expect((await manager.getStatus()).state).toBe("error"); // not restarted
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });

  it("bumps the revision when the config is saved while the network is inactive", async () => {
    const before = manager.getRevision();

    await manager.applyConfig({ peers: "tcp://new.example.com:1100", networkName: "net", networkSecret: SECRET });

    expect(manager.getState()).toBe("stopped"); // no transition, nothing spawned
    expect(mocks.spawn).not.toHaveBeenCalled();
    expect(manager.getRevision()).toBe(before + 1);
    expect((await manager.getStatus()).config.peers).toEqual(["tcp://new.example.com:1100"]);
  });
});
