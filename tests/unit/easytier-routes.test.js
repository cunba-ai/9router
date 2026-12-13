import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EasytierError } from "../../src/lib/easytier/manager.js";

const mocks = vi.hoisted(() => ({
  json: vi.fn((body, init) => ({ status: init?.status || 200, body })),
  getStatus: vi.fn(),
  getRevision: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  applyConfig: vi.fn(),
}));

vi.mock("next/server", () => ({
  NextResponse: { json: mocks.json },
}));

vi.mock("@/lib/easytier", () => ({
  getEasytierManager: () => ({
    getStatus: mocks.getStatus,
    getRevision: mocks.getRevision,
    start: mocks.start,
    stop: mocks.stop,
    applyConfig: mocks.applyConfig,
  }),
}));

const { GET } = await import("../../src/app/api/easytier/status/route.js");
const { POST: START_POST } = await import("../../src/app/api/easytier/start/route.js");
const { POST: STOP_POST } = await import("../../src/app/api/easytier/stop/route.js");
const { PUT } = await import("../../src/app/api/easytier/config/route.js");

const RUNNING = {
  state: "running",
  revision: 1,
  errorCode: null,
  error: null,
  logTail: ["[EasyTier] running"],
  startedAt: 1700000000000,
  servicePort: 20128,
  config: { peers: ["tcp://relay.example.com:1100"], networkName: "net", hasSecret: true, hostname: "", ipv4: "", enabled: true },
  node: { peerId: "7", ipv4: "10.147.33.2", hostname: "self-host", version: "2.6.4" },
  peers: [],
  routes: [],
};

function jsonRequest(body) {
  return {
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => (body === undefined ? "" : JSON.stringify(body)),
  };
}

function rawRequest(raw, contentType) {
  return {
    headers: new Headers(contentType ? { "content-type": contentType } : {}),
    text: async () => raw,
  };
}

describe("GET /api/easytier/status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRevision.mockReturnValue(1);
    global.__easytierStatusCache.value = null;
    global.__easytierStatusCache.fetchedAt = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the status object", async () => {
    mocks.getStatus.mockResolvedValue(RUNNING);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.body).toBe(RUNNING);
    expect(Object.keys(response.body).sort()).toEqual([
      "config", "error", "errorCode", "logTail", "node", "peers", "revision", "routes", "servicePort", "startedAt", "state",
    ]);
  });

  it("serves the 2s cache for repeated polls", async () => {
    vi.useFakeTimers();
    mocks.getStatus.mockResolvedValue(RUNNING);
    await GET();
    await GET();
    expect(mocks.getStatus).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2100);
    await GET();
    expect(mocks.getStatus).toHaveBeenCalledTimes(2);
  });

  it("does not serve the cached status when the manager revision changed", async () => {
    mocks.getStatus.mockResolvedValue(RUNNING); // revision 1
    await GET();

    // a mutation (start/stop/config/child exit) bumped the revision
    mocks.getRevision.mockReturnValue(2);
    mocks.getStatus.mockResolvedValue({ ...RUNNING, state: "stopped", revision: 2, node: null, startedAt: null });
    const response = await GET();

    expect(mocks.getStatus).toHaveBeenCalledTimes(2); // stale cache bypassed despite the TTL
    expect(response.body.state).toBe("stopped");
    expect(response.body.revision).toBe(2);
  });

  it("never caches the starting state", async () => {
    vi.useFakeTimers();
    mocks.getStatus.mockResolvedValue({ ...RUNNING, state: "starting", node: null });
    await GET();
    vi.advanceTimersByTime(50);
    await GET();
    expect(mocks.getStatus).toHaveBeenCalledTimes(2);
  });

  it("maps a manager crash to a 500", async () => {
    mocks.getStatus.mockRejectedValue(new Error("boom"));
    const response = await GET();
    expect(response.status).toBe(500);
    expect(response.body.error).toBe("boom");
  });
});

describe("POST /api/easytier/start", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts with the validated body and returns the status", async () => {
    mocks.start.mockResolvedValue(RUNNING);
    const body = { peers: "relay.example.com:1100", networkName: "net", networkSecret: "s" };
    const response = await START_POST(jsonRequest(body));
    expect(mocks.start).toHaveBeenCalledWith(body);
    expect(response.status).toBe(200);
    expect(response.body).toBe(RUNNING);
  });

  it("starts from the stored config when no body is sent", async () => {
    mocks.start.mockResolvedValue({ ...RUNNING, state: "starting" });
    const response = await START_POST(rawRequest(""));
    expect(mocks.start).toHaveBeenCalledWith({});
    expect(response.status).toBe(200);
    expect(response.body.state).toBe("starting");
  });

  it("maps invalid_config to 400 with fields", async () => {
    const error = new EasytierError("invalid_config", { networkName: "Network name is required." });
    mocks.start.mockRejectedValue(error);
    const response = await START_POST(jsonRequest({ networkName: "" }));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "EasyTier config is invalid.",
      code: "invalid_config",
      fields: { networkName: "Network name is required." },
    });
  });

  it("maps not_installed to 503", async () => {
    mocks.start.mockRejectedValue(new EasytierError("not_installed"));
    const response = await START_POST(jsonRequest(undefined));
    expect(response.status).toBe(503);
    expect(response.body.code).toBe("not_installed");
  });

  it("maps EasyTier lifecycle errors to 500 with their code", async () => {
    mocks.start.mockRejectedValue(new EasytierError("exited", null, "easytier-core exited (code 1, signal null)"));
    const response = await START_POST(jsonRequest(undefined));
    expect(response.status).toBe(500);
    expect(response.body.code).toBe("exited");
    expect(response.body.error).toBe("easytier-core exited (code 1, signal null)");
  });

  it("rejects a body without JSON content type with 415", async () => {
    const response = await START_POST(rawRequest("peers=x&networkName=n", "application/x-www-form-urlencoded"));
    expect(response.status).toBe(415);
    expect(response.body.code).toBe("unsupported_media_type");
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON with 400 invalid_json", async () => {
    const response = await START_POST(rawRequest("{not json", "application/json"));
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("invalid_json");
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("rejects a non-object JSON body with 400", async () => {
    const response = await START_POST(rawRequest("[1,2]", "application/json"));
    expect(response.status).toBe(400);
    expect(mocks.start).not.toHaveBeenCalled();
  });
});

describe("POST /api/easytier/stop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stops and returns the status without requiring a body", async () => {
    mocks.stop.mockResolvedValue({ ...RUNNING, state: "stopped", startedAt: null, node: null });
    const response = await STOP_POST(rawRequest(""));
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(response.body.state).toBe("stopped");
  });

  it("rejects a non-JSON body with 415 before stopping", async () => {
    const response = await STOP_POST(rawRequest("x=1", "text/plain"));
    expect(response.status).toBe(415);
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it("maps stop_failed to 500", async () => {
    mocks.stop.mockRejectedValue(new EasytierError("stop_failed"));
    const response = await STOP_POST(rawRequest(""));
    expect(response.status).toBe(500);
    expect(response.body.code).toBe("stop_failed");
  });
});

describe("PUT /api/easytier/config", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("applies the config and returns the status", async () => {
    mocks.applyConfig.mockResolvedValue(RUNNING);
    const body = { peers: "relay.example.com:1100", networkName: "net", networkSecret: "new-secret" };
    const response = await PUT(jsonRequest(body));
    expect(mocks.applyConfig).toHaveBeenCalledWith(body);
    expect(response.status).toBe(200);
  });

  it("maps invalid_config to 400 with fields", async () => {
    mocks.applyConfig.mockRejectedValue(new EasytierError("invalid_config", {
      peers: "Enter at least one relay server.",
      networkSecret: "Network password is required.",
    }));
    const response = await PUT(jsonRequest({ networkName: "net" }));
    expect(response.status).toBe(400);
    expect(response.body.fields).toEqual({
      peers: "Enter at least one relay server.",
      networkSecret: "Network password is required.",
    });
  });

  it("rejects invalid JSON with 400 invalid_json", async () => {
    const response = await PUT(rawRequest("nope", "application/json"));
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("invalid_json");
    expect(mocks.applyConfig).not.toHaveBeenCalled();
  });

  it("maps unexpected errors to a plain 500", async () => {
    mocks.applyConfig.mockRejectedValue(new Error("db down"));
    const response = await PUT(jsonRequest({}));
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "db down" });
  });
});
