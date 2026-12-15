import { beforeEach, describe, expect, it, vi } from "vitest";

// Execution test for POST /api/keys note persistence. The page-level tests only
// asserted the CLIENT sends a note; this pins the SERVER actually persisting it
// (the gap that let a note-less create ship).
const mocks = vi.hoisted(() => ({
  json: vi.fn((body, init) => ({ status: init?.status || 200, body })),
  createApiKey: vi.fn(),
  getApiKeys: vi.fn(async () => []),
  machineId: vi.fn(async () => "machine-test"),
  validateLimit: vi.fn(() => ({ ok: true, value: { limit: null, expiresAt: null } })),
}));

vi.mock("next/server", () => ({ NextResponse: { json: mocks.json } }));
vi.mock("@/lib/localDb", () => ({ createApiKey: mocks.createApiKey, getApiKeys: mocks.getApiKeys }));
vi.mock("@/lib/db/index.js", () => ({ getApiKeyPeriodUsage: vi.fn(async () => ({})) }));
vi.mock("@/shared/utils/machineId", () => ({ getConsistentMachineId: mocks.machineId }));
vi.mock("@/shared/utils/keyLimits.js", () => ({
  validateKeyLimitInput: mocks.validateLimit,
  keyLimitStatus: vi.fn(() => null),
  // The route validates name/note through the shared helpers; mirror their
  // contract (trim, empty -> null, bounds) on the mock's passthrough.
  validateKeyNameInput: vi.fn((name) => {
    if (typeof name !== "string" || !name.trim()) return { ok: false, error: "Name is required" };
    return { ok: true, value: name.trim() };
  }),
  validateKeyNoteInput: vi.fn((note) => {
    if (note === undefined || note === null) return { ok: true, value: null };
    if (typeof note !== "string") return { ok: false, error: "Note must be a string" };
    const trimmed = note.trim();
    if (trimmed.length > 500) return { ok: false, error: "Note must be 500 characters or fewer" };
    return { ok: true, value: trimmed || null };
  }),
}));

const { POST } = await import("../../src/app/api/keys/route.js");

const req = (body) => ({ json: async () => body });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.validateLimit.mockReturnValue({ ok: true, value: { limit: null, expiresAt: null } });
  mocks.createApiKey.mockImplementation(async (name, machineId, limits, note) => ({
    id: "id-1", key: "sk-test", name, note: note || null, machineId,
  }));
});

describe("POST /api/keys persists the note", () => {
  it("passes a trimmed note to createApiKey as the fourth argument", async () => {
    const res = await POST(req({ name: "prod", note: "  for the gateway  " }));
    expect(res.status).toBe(201);
    expect(mocks.createApiKey).toHaveBeenCalledTimes(1);
    const args = mocks.createApiKey.mock.calls[0];
    expect(args[0]).toBe("prod");
    expect(args[3]).toBe("for the gateway");
    expect(res.body).toMatchObject({ key: "sk-test", name: "prod", id: "id-1" });
  });

  it("defaults the note to null when omitted", async () => {
    await POST(req({ name: "prod" }));
    expect(mocks.createApiKey.mock.calls[0][3]).toBeNull();
  });

  it("normalizes an empty note to null", async () => {
    await POST(req({ name: "prod", note: "   " }));
    expect(mocks.createApiKey.mock.calls[0][3]).toBeNull();
  });

  it("rejects a non-string note with 400 and does not create", async () => {
    const res = await POST(req({ name: "prod", note: 42 }));
    expect(res.status).toBe(400);
    expect(mocks.createApiKey).not.toHaveBeenCalled();
  });

  it("rejects an over-long note with 400 and does not create", async () => {
    const res = await POST(req({ name: "prod", note: "x".repeat(5000) }));
    expect(res.status).toBe(400);
    expect(mocks.createApiKey).not.toHaveBeenCalled();
  });
});
