import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Storage double: the settings blob the route reads and writes. `failWrites`
// simulates a database that rejects the write (storage failure).
const store = vi.hoisted(() => ({
  settings: {},
  failReads: false,
  failWrites: false,
  writes: [],
}));

const mocks = vi.hoisted(() => ({
  json: vi.fn((body, init) => ({ status: init?.status || 200, body })),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  updateSettingsWhere: vi.fn(),
}));

vi.mock("next/server", () => ({ NextResponse: { json: mocks.json } }));
vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  updateSettings: mocks.updateSettings,
  updateSettingsWhere: mocks.updateSettingsWhere,
}));

const { GET, PUT } = await import("../../src/app/api/providers/disabled/route.js");

function request(body, contentType) {
  return {
    headers: new Headers(contentType ? { "content-type": contentType } : {}),
    text: async () => (body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)),
  };
}
const jsonReq = (body) => request(body, "application/json");
// Accepts the usual spellings, e.g. "application/json; charset=utf-8".
const put = (req) => PUT(req);
const lastWrite = () => store.writes.at(-1); // the mocked transaction stores {disabledProviders: value}

beforeEach(() => {
  vi.clearAllMocks();
  store.settings = {};
  store.failReads = false;
  store.failWrites = false;
  store.writes = [];
  mocks.getSettings.mockImplementation(async () => {
    if (store.failReads) throw new Error("db read failed");
    return { ...store.settings };
  });
  mocks.updateSettings.mockImplementation(async (updates) => {
    if (store.failWrites) throw new Error("db write failed");
    store.writes.push(updates);
    store.settings = { ...store.settings, ...updates };
    return { ...store.settings };
  });
  // The route merges inside the settings transaction: (key, predicate) with the
  // predicate seeing the current value. The double mirrors that order.
  mocks.updateSettingsWhere.mockImplementation(async (key, predicate) => {
    if (store.failReads) throw new Error("db read failed"); // the read happens inside the transaction
    if (store.failWrites) throw new Error("db write failed");
    const current = { ...store.settings };
    const value = predicate(current[key]);
    store.writes.push({ [key]: value });
    store.settings = { ...current, [key]: value };
    return { ...store.settings };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/providers/disabled", () => {
  it("returns an empty list by default", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ disabled: [] });
  });

  it("returns the stored switched-off providers", async () => {
    store.settings = { disabledProviders: ["claude", "opencode"] };
    const response = await GET();
    expect(response.body).toEqual({ disabled: ["claude", "opencode"] });
  });

  it("returns only the ids — never other settings", async () => {
    store.settings = { disabledProviders: ["opencode"], oidcClientSecret: "s", samlCert: "c" };
    const response = await GET();
    expect(Object.keys(response.body)).toEqual(["disabled"]);
    expect(JSON.stringify(response.body)).not.toContain("oidcClientSecret");
  });

  it("treats a malformed setting as empty", async () => {
    store.settings = { disabledProviders: "opencode" };
    expect((await GET()).body).toEqual({ disabled: [] });
  });

  it("maps a storage failure to 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.failReads = true;
    const response = await GET();
    expect(response.status).toBe(500);
    expect(response.body.error).toBe("Failed to read disabled providers");
  });
});

describe("PUT /api/providers/disabled", () => {
  it("adds a provider and returns the list", async () => {
    const response = await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ disabled: ["opencode"] });
    expect(lastWrite()).toEqual({ disabledProviders: ["opencode"] });
  });

  it("removes a provider and keeps the others", async () => {
    store.settings = { disabledProviders: ["claude", "opencode"] };
    const response = await put(jsonReq({ provider: "opencode", disabled: false }));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ disabled: ["claude"] });
    expect(lastWrite()).toEqual({ disabledProviders: ["claude"] });
  });

  it("stores the canonical id whichever alias addresses the switch", async () => {
    for (const input of ["oc", "opencode", " opencode "]) {
      store.settings = {};
      const response = await put(jsonReq({ provider: input, disabled: true }));
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ disabled: ["opencode"] });
    }
  });

  it("the same alias and id address one switch (no duplicate entries)", async () => {
    await put(jsonReq({ provider: "oc", disabled: true }));
    const response = await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(response.body).toEqual({ disabled: ["opencode"] });
  });

  it("dedupes and sorts an existing messy list", async () => {
    store.settings = { disabledProviders: ["opencode", "claude", "opencode"] };
    const response = await put(jsonReq({ provider: "gemini", disabled: true }));
    expect(response.body).toEqual({ disabled: ["claude", "gemini", "opencode"] });
    expect(lastWrite()).toEqual({ disabledProviders: ["claude", "gemini", "opencode"] });
  });

  it("replaces a malformed stored value with a clean array", async () => {
    store.settings = { disabledProviders: "garbage" };
    const response = await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(response.status).toBe(200);
    expect(lastWrite()).toEqual({ disabledProviders: ["opencode"] });
  });

  it("is idempotent: disabling an already disabled provider changes nothing", async () => {
    store.settings = { disabledProviders: ["opencode"] };
    const response = await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(response.body).toEqual({ disabled: ["opencode"] });
  });

  it("enabling a provider that was never disabled is a no-op", async () => {
    const response = await put(jsonReq({ provider: "opencode", disabled: false }));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ disabled: [] });
  });

  it("rejects an unknown provider with 400 and the input echoed back", async () => {
    for (const input of ["not-a-provider", "openai-compatible-chat-1234", "__proto__", "constructor"]) {
      const response = await put(jsonReq({ provider: input, disabled: true }));
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: `Unknown provider: ${input}`, code: "unknown_provider" });
    }
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("does not treat inherited object keys as providers (own-property check)", async () => {
    for (const input of ["toString", "hasOwnProperty", "valueOf", "__proto__", "constructor"]) {
      const response = await put(jsonReq({ provider: input, disabled: true }));
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("unknown_provider");
    }
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("a valid id is still accepted after prototype-key attempts", async () => {
    await put(jsonReq({ provider: "toString", disabled: true }));
    const response = await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ disabled: ["opencode"] });
  });

  it.each([
    ["missing provider", { disabled: true }],
    ["blank provider", { provider: "   ", disabled: true }],
    ["non-string provider", { provider: 7, disabled: true }],
    ["missing disabled", { provider: "opencode" }],
    ["non-boolean disabled", { provider: "opencode", disabled: "true" }],
    ["null disabled", { provider: "opencode", disabled: null }],
    ["empty body", {}],
  ])("rejects an invalid body (%s) with 400 and writes nothing", async (_label, body) => {
    const response = await put(jsonReq(body));
    expect(response.status).toBe(400);
    expect(typeof response.body.error).toBe("string");
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("rejects an empty request (no body, no content type) with 400", async () => {
    const response = await put(request(undefined));
    expect(response.status).toBe(400);
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("rejects a body with a non-JSON content type with 415 and leaves the switch unchanged", async () => {
    for (const type of ["application/x-www-form-urlencoded", "text/plain", "multipart/form-data"]) {
      store.settings = { disabledProviders: ["claude"] };
      const response = await put(request("provider=opencode&disabled=true", type));
      expect(response.status).toBe(415);
      expect(response.body).toEqual({ error: "Content-Type must be application/json", code: "unsupported_media_type" });
      expect(store.settings).toEqual({ disabledProviders: ["claude"] });
    }
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("rejects a body with no content type at all with 415", async () => {
    const response = await put(request(JSON.stringify({ provider: "opencode", disabled: true })));
    expect(response.status).toBe(415);
    expect(response.body.code).toBe("unsupported_media_type");
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON with 400 invalid_json", async () => {
    const response = await put(request("{not json", "application/json"));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Invalid JSON body", code: "invalid_json" });
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("rejects a non-object JSON body with 400", async () => {
    for (const raw of ["[1,2]", '"opencode"', "42", "null", "true"]) {
      const response = await put(request(raw, "application/json"));
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("invalid_json");
    }
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("accepts application/json with a charset parameter", async () => {
    const response = await put(request({ provider: "opencode", disabled: true }, "application/json; charset=utf-8"));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ disabled: ["opencode"] });
  });

  it("maps a storage failure to 500 and persists nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.settings = { disabledProviders: ["claude"] };
    store.failWrites = true;
    const response = await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(response.status).toBe(500);
    expect(response.body.error).toBe("Failed to update disabled providers");
    // no partial state: the stored list is exactly what it was
    expect(store.settings).toEqual({ disabledProviders: ["claude"] });
    expect(store.writes).toEqual([]);
  });

  it("writes the whole array once (no partial update on a failed read)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.failReads = true;
    const response = await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(response.status).toBe(500);
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("keeps unrelated settings untouched by writing only disabledProviders", async () => {
    store.settings = { requireLogin: true, disabledProviders: ["claude"] };
    await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(Object.keys(lastWrite())).toEqual(["disabledProviders"]); // only this key is written
    expect(store.settings.requireLogin).toBe(true);
  });

  it("never returns settings other than the switched-off ids", async () => {
    store.settings = { disabledProviders: [], oidcClientSecret: "secret" };
    const response = await put(jsonReq({ provider: "opencode", disabled: true }));
    expect(Object.keys(response.body)).toEqual(["disabled"]);
  });
});
