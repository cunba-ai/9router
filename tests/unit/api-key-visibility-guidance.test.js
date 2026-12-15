import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const oldGuidance = "This is the only time you will see this key. Store it securely.";
const guidance = "Store this key securely. You can view or copy it later from the API Keys list.";
const source = readFileSync(
  new URL("../../src/app/(dashboard)/dashboard/api-keys/ApiKeysPageClient.js", import.meta.url),
  "utf-8"
);

describe("API key visibility guidance source verification", () => {
  it("creates a key without a one-time modal and without auto-revealing it", () => {
    // The redesign removed the "API Key Created" modal. The key is persisted, so
    // the user explicitly asked NOT to auto-reveal it after creation either: the
    // only place the full key is shown is the reveal modal, opened on request.
    expect(source).not.toContain('title="API Key Created"');
    expect(source).not.toContain(oldGuidance);
    const create = source.match(/const handleCreateKey = async \(\) => \{[\s\S]*?\n  \};/)?.[0];
    expect(create).toBeDefined();
    expect(create).not.toContain("next.add(data.id)");
    expect(source).not.toContain("setVisibleKeys");
    expect(source).toContain('useNotificationStore.getState().success("API key created")');
  });

  it("shows the short key in the list and the full key only in the reveal modal", () => {
    // List: sk-xxxx + an eye button; no inline reveal/copy, no full key.
    expect(source).toContain("{shortKey(key.key)}");
    expect(source).not.toContain("maskKey(key.key)");
    expect(source).not.toContain("onToggleVisibility");
    expect(source).toContain("onClick={() => onReveal(key)}");
    // Modal: full key + copy + close.
    const modal = source.match(/\{\/\* Reveal modal[\s\S]*?<\/Modal>/)?.[0];
    expect(modal).toBeDefined();
    expect(modal).toContain("{revealKey.key}");
    expect(modal).toContain("copy(revealKey.key");
    // Both layouts (table + card) open the same modal.
    expect(source.match(/onReveal=\{setRevealKey\}/g)?.length).toBe(2);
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
