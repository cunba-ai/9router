// Regression lock for per-connection usage (quota) credentials: the registry
// `usageCredential.fields` keys MUST match, verbatim, the keys the quota
// fetcher reads off `providerSpecificData`. A mismatch fails silently — the
// fetcher falls back to the deployment .env and every connection ends up
// querying the same cloud account (the exact bug this branch fixes).
// UI wiring is asserted at the source level, in the style of
// api-keys-page.test.js.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

import REGISTRY from "../../open-sse/providers/registry/index.js";
import { AI_PROVIDERS } from "../../src/shared/constants/providers.js";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf-8");

// provider id -> { registry, fetcher source }
const PROVIDERS_UNDER_TEST = {
  bailian: {
    registry: "../../open-sse/providers/registry/bailian.js",
    fetcher: "../../open-sse/services/usage/bailian.js",
  },
  "tencent-tokenhub": {
    registry: "../../open-sse/providers/registry/tencent-tokenhub.js",
    fetcher: "../../open-sse/services/usage/tencentTokenhub.js",
  },
  "volcengine-ark-plan": {
    registry: "../../open-sse/providers/registry/volcengine-ark-plan.js",
    fetcher: "../../open-sse/services/usage/volcengineArkPlan.js",
  },
};

// Keys the fetcher actually reads off providerSpecificData, extracted from the
// source so the test cannot drift from the implementation.
const fetcherReadKeys = (source) => {
  const keys = new Set();
  for (const match of source.matchAll(/providerSpecificData\?\.(\w+)/g)) {
    keys.add(match[1]);
  }
  return keys;
};

const declaredKeys = (credential) => (credential?.fields || []).map((f) => f.key);

describe("usageCredential declarations match the quota fetchers", () => {
  for (const [providerId, paths] of Object.entries(PROVIDERS_UNDER_TEST)) {
    describe(providerId, () => {
      const registryEntry = REGISTRY.find((e) => e.id === providerId);
      const credential = registryEntry?.usageCredential;
      const fetcherSource = read(paths.fetcher);

      it("declares usageCredential with at least one field", () => {
        expect(registryEntry).toBeDefined();
        expect(credential).toBeDefined();
        expect(credential.title).toBeTruthy();
        expect(credential.prompt).toBeTruthy();
        expect(declaredKeys(credential).length).toBeGreaterThan(0);
      });

      it("declares field keys identical to the fetcher's providerSpecificData reads", () => {
        expect(new Set(declaredKeys(credential))).toEqual(fetcherReadKeys(fetcherSource));
      });

      it("marks every field required, with exactly one secret field", () => {
        const fields = registryEntry.usageCredential.fields;
        for (const field of fields) {
          expect(field.required, `${field.key} should be required`).toBe(true);
        }
        // Exactly one secret-bearing field: the SK of the pair, so the UI
        // renders a password input for it.
        const secretFields = fields.filter((f) => f.secret);
        expect(secretFields.length).toBe(1);
      });

      it("reaches AI_PROVIDERS unchanged (buildProviderEntry must not rename keys)", () => {
        expect(AI_PROVIDERS[providerId]).toBeDefined();
        expect(AI_PROVIDERS[providerId].usageCredential).toEqual(credential);
        expect(declaredKeys(AI_PROVIDERS[providerId].usageCredential)).toEqual(declaredKeys(credential));
      });
    });
  }

  it("keeps the opendesign-go sample declaration intact (no regressions)", () => {
    const entry = REGISTRY.find((e) => e.id === "opendesign-go");
    expect(entry?.usageCredential?.fields?.map((f) => f.key)).toEqual([
      "opendesignControlKey",
      "opendesignWorkspaceId",
    ]);
  });
});
