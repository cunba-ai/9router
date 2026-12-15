import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const oldGuidance = "This is the only time you will see this key. Store it securely.";
const guidance = "Store this key securely. You can view or copy it later from the API Keys list.";
const source = readFileSync(
  new URL("../../src/app/(dashboard)/dashboard/api-keys/ApiKeysPageClient.js", import.meta.url),
  "utf-8"
);

describe("API key visibility guidance source verification", () => {
  it("auto-reveals a newly created key in the list instead of a one-time modal", () => {
    // The redesign replaced the "API Key Created" modal with auto-reveal:
    // POST returns the new id and the page adds it to visibleKeys, so the
    // full key is shown (and copyable) right in the list.
    expect(source).not.toContain('title="API Key Created"');
    expect(source).not.toContain(oldGuidance);
    const create = source.match(/const handleCreateKey = async \(\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(create).toBeDefined();
    expect(create).toContain("next.add(data.id)");
    expect(source).toContain('useNotificationStore.getState().success("API key created")');
  });

  it("retains the list's reveal and copy controls", () => {
    expect(source).toContain("revealed ? key.key : maskKey(key.key)");
    expect(source).toContain("onClick={() => onToggleVisibility(key.id)}");
    expect(source).toContain("onClick={() => copy(key.key, key.id)}");
    // the page wires the row back to the shared visibility toggle
    expect(source).toContain("onToggleVisibility={toggleKeyVisibility}");
  });

  it.each(["fa", "id", "km", "pt-BR", "th", "zh-CN"])(
    "updates the existing %s translation without retaining the one-time claim",
    (locale) => {
      const translations = JSON.parse(readFileSync(
        new URL(`../../public/i18n/literals/${locale}.json`, import.meta.url),
        "utf-8"
      ));
      expect(translations).not.toHaveProperty(oldGuidance);
      expect(translations[guidance]).toEqual(expect.any(String));
      expect(translations[guidance].trim()).not.toBe("");
      expect(translations[guidance]).not.toBe(guidance);
    }
  );
});
