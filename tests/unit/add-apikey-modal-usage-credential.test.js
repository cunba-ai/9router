// AddApiKeyModal × registry usageCredential: per-connection quota credentials
// (cloud AK/SK) must be editable in the add-connection dialog, merged into
// providerSpecificData with only filled keys, and rendered as password inputs
// when declared secret. Node-environment source assertions, in the style of
// api-keys-page.test.js.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

import { AI_PROVIDERS } from "../../src/shared/constants/providers.js";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf-8");
const source = read("../../src/app/(dashboard)/dashboard/providers/[id]/AddApiKeyModal.js");

const TOKEN_PLAN_PROVIDERS = ["bailian", "tencent-tokenhub", "volcengine-ark-plan"];

describe("AddApiKeyModal usage credential wiring", () => {
  it("reads usageCredential off AI_PROVIDERS, not off a hardcoded provider list", () => {
    expect(source).toMatch(/const usageCredential = AI_PROVIDERS\?\.\[provider\]\?\.usageCredential \|\| null/);
    for (const id of TOKEN_PLAN_PROVIDERS) {
      // Registry + passthrough keep the fields reachable from the modal.
      expect(AI_PROVIDERS[id]?.usageCredential).toBeDefined();
    }
  });

  it("renders declared fields through the shared UsageCredentialFields component", () => {
    expect(source).toMatch(/import UsageCredentialFields from "@\/shared\/components\/UsageCredentialFields"/);
    expect(source).toMatch(/<UsageCredentialFields/);
    expect(source).toMatch(/values=\{usageCredData\}/);
    // password rendering for secret fields lives in the shared component
    const shared = read("../../src/shared/components/UsageCredentialFields.js");
    expect(shared).toMatch(/type=\{field\.secret \? "password" : "text"\}/);
    expect(shared).toMatch(/autoComplete="off"/);
    expect(shared).toMatch(/spellCheck=\{false\}/);
  });

  it("shows the credential title and prompt so users know what the fields are for", () => {
    expect(source).toMatch(/\{usageCredential\.title\}/);
    expect(source).toMatch(/\{usageCredential\.prompt\}/);
  });

  it("clears usageCredData on the open edge only (parent refreshes must not wipe input)", () => {
    expect(source).toMatch(/const wasOpenRef = useRef\(false\);/);
    expect(source).toMatch(/if \(isOpen && !wasOpenRef\.current\) \{/);
    expect(source).toMatch(/setUsageCredData\(\s*Object\.fromEntries/);
    // the clearing effect must NOT depend on existingNamesKey/providerName
    const edgeEffect =
      source.match(/const wasOpenRef[\s\S]*?\}, \[isOpen, usageCredential\]\);/)?.[0] || "";
    expect(edgeEffect).toBeTruthy();
    expect(edgeEffect).not.toMatch(/existingNamesKey/);
  });
  it("rejects a half-filled credential (would mix connection key with .env fallback)", () => {
    expect(source).toMatch(/const usageCredentialComplete = /);
    expect(source).toMatch(/if \(!usageCredentialComplete\(\)\) return;/);
  });

  it("merges filled keys into buildProviderSpecificData and nothing when all blank", () => {
    expect(source).toMatch(/const usageFields = \{\};/);
    expect(source).toMatch(/if \(value\) usageFields\[field\.key\] = value;/);
    expect(source).toMatch(/if \(!base\) return Object\.keys\(usageFields\)\.length \? usageFields : undefined;/);
    expect(source).toMatch(/return Object\.keys\(usageFields\)\.length \? \{ \.\.\.base, \.\.\.usageFields \} : base;/);
  });

  it("leaves bulk mode untouched (bulk lines never carry per-row AK/SK)", () => {
    // Scope to the bulk handler body only — usageCredData legitimately appears
    // elsewhere in the file.
    const bulkHandler = source.match(/const handleBulkSubmit = async \(\) => \{[\s\S]*?\n  \};/)?.[0] || "";
    expect(bulkHandler).toBeTruthy();
    expect(bulkHandler).not.toMatch(/usageCredData/);
  });

});
