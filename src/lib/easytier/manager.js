import { spawn, execFile, execSync } from "child_process";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { buildLaunchArgs, buildChildEnv, validateConfig, VALIDATION_MESSAGES } from "./config.js";
import { resolveEasytierBinaries } from "./binaries.js";
import { loadConfig, saveConfig, toPublicConfig } from "./store.js";
import { createLineRing, redactLine } from "./redact.js";
import { parseCliJson, normalizeNode, normalizePeers, normalizeRoutes } from "./status.js";

const LOG_TAIL_CAPACITY = 40;
const READY_POLL_INTERVAL_MS = 500;
const READY_TIMEOUT_MS = 20000;
const STOP_TERM_GRACE_MS = 5000;
const STOP_KILL_GRACE_MS = 1000;
const CLI_TIMEOUT_MS = 3000;
const CLI_MAX_BUFFER = 4 * 1024 * 1024;
const OUTPUT_BUFFER_CAP = 64 * 1024; // pending partial line, tail-kept
const DEFAULT_RPC_PORT = 15888;
const RPC_PORT_SCAN_COUNT = 20; // 15888..15907: one per a dozen concurrent installs
const SERVICE_PORT = Number(process.env.PORT) || 20128;

const ERROR_MESSAGES = {
  not_installed: "EasyTier is not installed on this host.",
  invalid_config: "EasyTier config is invalid.",
  start_failed: "Failed to start easytier-core.",
  permission_denied: "easytier-core could not be executed (EPERM). The process needs permission to create a TUN device.",
  start_timeout: "easytier-core did not become ready in time.",
  exited: "easytier-core exited unexpectedly.",
  rpc_unavailable: "EasyTier RPC portal is not reachable.",
  stop_failed: "Failed to stop easytier-core.",
};

// Container without cap_add NET_ADMIN: executing a binary that carries file
// capabilities fails at exec time with EPERM — the most common real-world failure.
const EPERM_MESSAGE = ERROR_MESSAGES.permission_denied;

export class EasytierError extends Error {
  constructor(code, fields = null, message) {
    super(message || ERROR_MESSAGES[code] || code);
    this.name = "EasytierError";
    this.code = code;
    if (fields) this.fields = fields;
  }
}

// Survive Next.js hot reload — every route bundle must share one instance.
const globalRef = globalThis;

export function getEasytierManager() {
  if (!globalRef.__easytierManager) {
    globalRef.__easytierManager = new EasytierManager();
  }
  return globalRef.__easytierManager;
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

async function findFreeRpcPort() {
  const configured = Number(process.env.EASYTIER_RPC_PORT);
  const firstPort = Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_RPC_PORT;
  for (let port = firstPort; port < firstPort + RPC_PORT_SCAN_COUNT; port++) {
    if (await isPortFree(port)) return port;
  }
  throw new EasytierError("start_failed", null, "No free RPC portal port in the configured range.");
}

// The RPC portal carries no auth (it returns the full config incl. secret), so
// an orphan from a crashed previous run must die before we reuse the port —
// but only when the PID really is an easytier-core (PID reuse protection).
function orphanOwnsPid(pid) {
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    return cmdline.includes("easytier-core");
  } catch { /* /proc unavailable (macOS/Windows) or process gone */ }
  try {
    const command = execSync(`ps -p ${pid} -o command=`, { timeout: 2000, windowsHide: true }).toString();
    return command.includes("easytier-core");
  } catch { /* neither works on this platform → skip the kill */ }
  return false;
}

// Validate user input against the stored config and merge both into the config
// to run with: an omitted password keeps the stored one.
function validateAndMergeConfig(input, stored) {
  const result = validateConfig(input, { hasStoredSecret: Boolean(stored?.networkSecret) });
  if (!result.ok) throw new EasytierError("invalid_config", result.fields);
  return {
    ...(stored || {}),
    peers: result.value.peers,
    networkName: result.value.networkName,
    networkSecret: result.value.networkSecret || stored?.networkSecret || "",
    hostname: result.value.hostname,
    ipv4: result.value.ipv4,
  };
}

export class EasytierManager {
  constructor() {
    this.state = "stopped"; // stopped | starting | running | error
    this.revision = 0;
    this.errorCode = null;
    this.errorMessage = null;
    this.logTail = createLineRing(LOG_TAIL_CAPACITY);
    this.startedAt = null;
    this.child = null;
    this.childCliPath = null;
    this.rpcPort = null;
    this.cwd = null;
    this.stopping = false;
    this.secrets = [];
    this.pendingOutput = "";
    this.readinessTimer = null;
    this.statusInFlight = null;
    this.startPromise = null;
    // Bumped by every stop(): a start whose generation went stale must abort
    // instead of spawning past a stop the user already issued.
    this.stopGeneration = 0;
    this.restorePromise = null;
  }

  clearError() {
    this.errorCode = null;
    this.errorMessage = null;
  }

  // All state transitions go through here: the revision counter dates each
  // status produced (the route only serves cached statuses whose revision
  // still matches), so any transition invalidates the cache without the
  // mutating routes having to know about it.
  setState(next) {
    if (this.state !== next) this.revision += 1;
    this.state = next;
  }

  getRevision() {
    return this.revision;
  }

  getState() {
    return this.state;
  }

  clearReadinessTimer() {
    if (this.readinessTimer) {
      clearTimeout(this.readinessTimer);
      this.readinessTimer = null;
    }
  }

  removeCwd() {
    if (!this.cwd) return;
    try { fs.rmSync(this.cwd, { recursive: true, force: true }); } catch { /* best effort */ }
    this.cwd = null;
  }

  persistDisabled() {
    const stored = loadConfig();
    if (!stored) return;
    saveConfig({ ...stored, enabled: false, pid: null, rpcPort: null });
  }

  // Child output is held raw only until the newline arrives, so a secret split
  // across read chunks is still redacted once its line is complete. The buffer
  // is tail-capped so a newline-less stream cannot grow without limit.
  handleChildOutput(chunk) {
    this.pendingOutput += String(chunk);
    if (this.pendingOutput.length > OUTPUT_BUFFER_CAP) {
      this.pendingOutput = this.pendingOutput.slice(-OUTPUT_BUFFER_CAP);
    }
    let newlineAt = this.pendingOutput.indexOf("\n");
    while (newlineAt !== -1) {
      const line = this.pendingOutput.slice(0, newlineAt).replace(/\r$/, "");
      this.pendingOutput = this.pendingOutput.slice(newlineAt + 1);
      this.logTail.push(redactLine(line, this.secrets));
      newlineAt = this.pendingOutput.indexOf("\n");
    }
  }

  flushChildOutput() {
    if (!this.pendingOutput) return;
    this.logTail.push(redactLine(this.pendingOutput, this.secrets));
    this.pendingOutput = "";
  }

  runCli(subcommand) {
    const cliPath = this.childCliPath;
    const rpcPort = this.rpcPort;
    return new Promise((resolve, reject) => {
      // Global options BEFORE the subcommand. Minimal env: the CLI only needs PATH.
      execFile(cliPath, ["-p", `127.0.0.1:${rpcPort}`, "-o", "json", subcommand], {
        timeout: CLI_TIMEOUT_MS,
        maxBuffer: CLI_MAX_BUFFER,
        windowsHide: true,
        env: { PATH: process.env.PATH || "" },
      }, (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout));
      });
    });
  }

  isNodeQueryReady(stdout) {
    const parsed = parseCliJson(stdout);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    return parsed.peer_id !== undefined && parsed.peer_id !== null;
  }

  scheduleReadinessCheck(child) {
    const spawnedAt = this.startedAt;
    const attempt = async () => {
      this.readinessTimer = null;
      if (this.child !== child || this.state !== "starting") return;
      let ready = false;
      try {
        ready = this.isNodeQueryReady(await this.runCli("node"));
      } catch { /* CLI not up yet — keep polling */ }
      if (this.child !== child || this.state !== "starting") return;
      if (ready) {
        this.setState("running");
        console.log("[EasyTier] running");
        return;
      }
      if (Date.now() - spawnedAt >= READY_TIMEOUT_MS) {
        this.setState("error");
        this.errorCode = "start_timeout";
        this.errorMessage = "easytier-core did not report ready within 20s";
        console.log("[EasyTier] start timeout");
        this.killChild(child);
        return;
      }
      this.readinessTimer = setTimeout(attempt, READY_POLL_INTERVAL_MS);
      if (this.readinessTimer.unref) this.readinessTimer.unref();
    };
    this.readinessTimer = setTimeout(attempt, READY_POLL_INTERVAL_MS);
    if (this.readinessTimer.unref) this.readinessTimer.unref();
  }

  killChild(child, graceMs = STOP_TERM_GRACE_MS) {
    let exited = false;
    const onExit = () => { exited = true; };
    child.once("exit", onExit);
    try { child.kill("SIGTERM"); } catch { /* ignore */ }
    const fallback = setTimeout(() => {
      if (!exited) { try { child.kill("SIGKILL"); } catch { /* ignore */ } }
    }, graceMs);
    if (fallback.unref) fallback.unref();
  }

  async waitForExit(child, timeoutMs) {
    if (!child) return true;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.removeListener("exit", onExit);
        resolve(false);
      }, timeoutMs);
      const onExit = () => {
        clearTimeout(timer);
        resolve(true);
      };
      child.once("exit", onExit);
    });
  }

  async start(input) {
    const binaries = resolveEasytierBinaries();
    if (!binaries?.core || !binaries?.cli) throw new EasytierError("not_installed");
    if (this.state === "starting" || this.state === "running") return this.getStatus();
    // Single-flight: concurrent callers (double click, retry, restore-on-boot)
    // must await the same spawn — a second spawn would leak an untracked child
    // holding the TUN device and a relay connection nobody can stop.
    if (this.startPromise) return this.startPromise;
    this.startPromise = this._start(input, binaries).finally(() => { this.startPromise = null; });
    return this.startPromise;
  }

  // One spawn attempt — only reachable through the single-flight start(), which
  // has already resolved and checked the binaries.
  async _start(input, binaries) {
    const generation = this.stopGeneration;
    const stored = loadConfig();
    // An empty body means "start with the stored config" (optional-body contract).
    const hasInput = input !== undefined && input !== null && typeof input === "object"
      && !Array.isArray(input) && Object.keys(input).length > 0;
    let effective = stored;
    if (hasInput) effective = validateAndMergeConfig(input, stored);
    else if (!stored) {
      throw new EasytierError("invalid_config", {
        peers: VALIDATION_MESSAGES.peersRequired,
        networkName: VALIDATION_MESSAGES.networkNameRequired,
        networkSecret: VALIDATION_MESSAGES.networkSecretRequired,
      });
    }

    const rpcPort = await findFreeRpcPort();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "9r-easytier-"));
    const env = buildChildEnv(effective, process.env.PATH || "");

    this.clearReadinessTimer();
    this.setState("starting");
    this.clearError();
    this.logTail.reset();
    this.pendingOutput = "";
    this.rpcPort = rpcPort;
    this.cwd = cwd;
    this.childCliPath = binaries.cli;
    this.startedAt = Date.now();
    this.stopping = false;
    this.secrets = [effective.networkSecret].filter(Boolean);

    // A stop() issued while this start path awaited (port probe) must win:
    // never spawn past it, and leave the persisted config disabled so the next
    // boot does not restore a network the user already stopped.
    if (this.stopGeneration !== generation) {
      return this.markStopped("[EasyTier] start aborted (stopped while starting)");
    }

    // PID + port are bookkeeping for orphan cleanup on the next boot.
    saveConfig({ ...effective, enabled: true, pid: null, rpcPort });

    console.log(`[EasyTier] starting (rpcPort=${rpcPort}, peers=${effective.peers.length})`);
    let child;
    try {
      // Secret rides in ET_* env only — never in argv (visible via ps).
      child = spawn(binaries.core, buildLaunchArgs(effective, rpcPort), {
        cwd,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        detached: false,
      });
    } catch (error) {
      this.childCliPath = null;
      this.rpcPort = null;
      this.removeCwd();
      this.startedAt = null;
      this.setState("error");
      if (error.code === "EPERM") {
        this.errorCode = "permission_denied";
        this.errorMessage = EPERM_MESSAGE;
        throw new EasytierError("permission_denied", null, EPERM_MESSAGE);
      }
      this.errorCode = "start_failed";
      this.errorMessage = redactLine(`failed to spawn easytier-core: ${error.message}`, this.secrets);
      throw new EasytierError("start_failed", null, this.errorMessage);
    }
    this.child = child;
    saveConfig({ ...effective, enabled: true, pid: child.pid, rpcPort });

    child.stdout.on("data", (chunk) => this.handleChildOutput(chunk));
    child.stderr.on("data", (chunk) => this.handleChildOutput(chunk));

    child.on("error", (error) => {
      if (this.child !== child || this.state !== "starting") return;
      this.child = null;
      this.clearReadinessTimer();
      this.flushChildOutput();
      this.setState("error");
      if (error.code === "EPERM") {
        this.errorCode = "permission_denied";
        this.errorMessage = EPERM_MESSAGE;
      } else {
        this.errorCode = "start_failed";
        this.errorMessage = redactLine(`failed to start easytier-core: ${error.message}`, this.secrets);
      }
      this.removeCwd();
      console.log(`[EasyTier] start failed: ${this.errorMessage}`);
    });

    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.clearReadinessTimer();
      this.flushChildOutput();
      this.removeCwd();
      this.startedAt = null;
      this.childCliPath = null;
      if (this.stopping || this.state === "error") {
        // Deliberate stop or readiness-timeout kill — the stop()/timeout path owns the state.
        if (this.stopping) this.setState("stopped");
        return;
      }
      this.setState("error");
      this.errorCode = "exited";
      this.errorMessage = `easytier-core exited (code ${code}, signal ${signal})`;
      console.log(`[EasyTier] exited (code=${code} signal=${signal})`);
    });

    // Not awaited: start() resolves with state "starting" and the status API
    // keeps polling until the readiness probe flips it to "running".
    this.scheduleReadinessCheck(child);

    return this.getStatus();
  }

  async stop() {
    // Any stop issued from here on supersedes a start still in flight.
    this.stopGeneration += 1;
    this.clearReadinessTimer();
    const child = this.child;
    if (child) {
      this.stopping = true;
      // Listener first: the exit event may fire before kill() returns.
      const exitPromise = this.waitForExit(child, STOP_TERM_GRACE_MS);
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      const exitedGracefully = await exitPromise;
      if (!exitedGracefully) {
        // Listener first here too: a killed child emits "exit" synchronously.
        const killPromise = this.waitForExit(child, STOP_KILL_GRACE_MS);
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
        await killPromise;
      }
    }
    if (this.child === child) this.child = null;
    this.clearReadinessTimer();
    return this.markStopped("[EasyTier] stopped");
  }

  // Shared tail of stop() and the start-abort path: runtime fields cleared, state
  // stopped, persisted config disabled so the next boot does not restore it.
  markStopped(logLine) {
    this.stopping = false;
    this.startedAt = null;
    this.rpcPort = null;
    this.childCliPath = null;
    this.removeCwd();
    this.setState("stopped");
    this.clearError();
    this.persistDisabled();
    console.log(logLine);
    return this.getStatus();
  }

  // For process-exit hooks only: synchronous best-effort kill. Leaves `enabled`
  // untouched so the network is restored on the next boot.
  shutdown() {
    this.clearReadinessTimer();
    const child = this.child;
    this.child = null;
    this.setState("stopped");
    this.clearError();
    this.startedAt = null;
    this.childCliPath = null;
    try { this.removeCwd(); } catch { /* best effort */ }
    if (!child) return;
    console.log("[EasyTier] shutdown");
    // SIGKILL fallback in case shutdown() is called without an immediate process.exit().
    this.killChild(child, STOP_KILL_GRACE_MS);
  }

  async applyConfig(input) {
    const stored = loadConfig();
    const merged = validateAndMergeConfig(input, stored);
    const wasActive = this.state === "running" || this.state === "starting";
    saveConfig({ ...merged, enabled: stored?.enabled === true || wasActive });
    // The saved config is part of every status: date it too, so a save that
    // triggers no transition (network inactive) still invalidates cached ones.
    this.revision += 1;
    if (!wasActive) return this.getStatus();
    await this.stop();
    return this.start();
  }

  async getStatus() {
    if (!this.statusInFlight) {
      this.statusInFlight = this.buildStatus().finally(() => { this.statusInFlight = null; });
    }
    return this.statusInFlight;
  }

  // The status snapshot was built before the CLI queries ran: copy the live
  // lifecycle fields over it, so a transition during the queries is reflected.
  resyncLifecycle(status) {
    status.state = this.state;
    status.revision = this.revision;
    status.errorCode = this.errorCode;
    status.error = this.errorMessage;
  }

  // No lifecycle error to report: the running child simply could not be queried.
  degradeToRpcUnavailable(status) {
    if (status.errorCode) return;
    status.errorCode = "rpc_unavailable";
    status.error = ERROR_MESSAGES.rpc_unavailable;
  }

  async buildStatus() {
    const revisionAtStart = this.revision;
    const stored = loadConfig();
    const binaries = resolveEasytierBinaries();
    const installed = Boolean(binaries?.core && binaries?.cli);
    const status = {
      state: installed ? this.state : "unavailable",
      revision: revisionAtStart,
      errorCode: this.errorCode,
      error: this.errorMessage,
      logTail: this.logTail.lines(),
      startedAt: this.startedAt,
      servicePort: SERVICE_PORT,
      config: stored ? toPublicConfig(stored) : null,
      node: null,
      peers: null,
      routes: null,
    };
    if (!installed) {
      status.errorCode = "not_installed";
      status.error = status.error || "EasyTier binaries not found on this host.";
      return status;
    }
    if (this.state !== "running" || !this.child) return status;

    let nodeRaw;
    let peerRaw;
    let routeRaw;
    try {
      [nodeRaw, peerRaw, routeRaw] = await Promise.all([
        this.runCli("node"),
        this.runCli("peer"),
        this.runCli("route"),
      ]);
    } catch {
      // Queries failed — degrade to rpc_unavailable, but never clobber an
      // error the exit handler recorded while the queries were in flight.
      this.resyncLifecycle(status);
      this.degradeToRpcUnavailable(status);
      return status;
    }
    // The child may have died while the CLI queries were in flight: the exit
    // handler owns that error — surface it instead of rpc_unavailable. The
    // revision is the final one, so a later GET can be validated against it.
    this.resyncLifecycle(status);
    if (!this.child) {
      this.degradeToRpcUnavailable(status);
      return status;
    }
    if (!this.isNodeQueryReady(nodeRaw)) {
      status.errorCode = "rpc_unavailable";
      status.error = ERROR_MESSAGES.rpc_unavailable;
      return status;
    }
    status.node = normalizeNode(parseCliJson(nodeRaw));
    status.peers = normalizePeers(parseCliJson(peerRaw));
    status.routes = normalizeRoutes(parseCliJson(routeRaw));
    return status;
  }

  // Single-shot per manager instance: trigger points multiply (the
  // instrumentation.js boot hook, the initializeApp fallback, dev hot reloads),
  // and after a successful start `stored.pid` is the LIVE child's pid — a
  // second invocation would SIGTERM the running network. Memoising the promise
  // turns every repeat into a no-op.
  restoreOnBoot() {
    if (!this.restorePromise) {
      this.restorePromise = this._restoreOnBoot();
    }
    return this.restorePromise;
  }

  async _restoreOnBoot() {
    const stored = loadConfig();
    if (!stored) return;
    // `stored.pid` is orphan bookkeeping only while we hold no child ourselves;
    // once we do, it is our own live child and must never be signalled.
    if (!this.child && stored.pid && orphanOwnsPid(stored.pid)) {
      console.log(`[EasyTier] killing orphan easytier-core (pid=${stored.pid})`);
      try { process.kill(stored.pid, "SIGTERM"); } catch { /* already gone */ }
      const fallback = setTimeout(() => {
        try { process.kill(stored.pid, "SIGKILL"); } catch { /* already gone */ }
      }, STOP_KILL_GRACE_MS);
      if (fallback.unref) fallback.unref();
    }
    if (stored.enabled !== true) return;
    console.log("[EasyTier] was enabled, restoring on boot");
    await this.start();
  }
}
