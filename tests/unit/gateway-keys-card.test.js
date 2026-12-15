// Quota tracker's fixed 9Router API keys card (GatewayKeysCard): the pure
// row-model helpers are exercised directly; the React components are asserted
// at the source level, in the style of api-keys-page.test.js.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import {
  limitedKeys,
  limitPercent,
  limitFillColor,
  limitUsedColor,
  limitRowModel,
  formatKeyDate,
} from "@/app/(dashboard)/dashboard/usage/components/ProviderLimits/gatewayKeysCardModel.js";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf-8");
const cardSource = read("../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/GatewayKeysCard.js");
const modelSource = read("../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/gatewayKeysCardModel.js");
const indexSource = read("../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/index.js");

const LOCALES = [
  "ar", "bn", "cs", "da", "de", "el", "es", "fa", "fi", "fr", "he", "hi", "hu",
  "id", "it", "ja", "km", "ko", "nl", "no", "pl", "pt-BR", "pt-PT", "ro", "ru",
  "sv", "th", "tl", "tr", "uk", "ur", "vi", "zh-CN", "zh-TW",
];

const NEW_LITERALS = [
  "9Router API keys",
  "keys",
  "limited",
  "No limited keys",
  "unlimited keys",
  "Refresh API key usage",
];

const key = (extra = {}) => ({
  id: "k1",
  name: "Production Key",
  note: "for the web app",
  isActive: true,
  limitStatus: {
    expired: false,
    expiresAt: null,
    limit: { type: "usd", value: 10, reset: "monthly" },
    used: 3.2,
    ratio: 0.32,
    blocked: false,
    resetsAt: "2026-12-01T00:00:00.000Z",
    resetCount: 2,
  },
  ...extra,
});

describe("limitedKeys", () => {
  it("keeps only keys that carry a limit in limitStatus", () => {
    const keys = [
      key(),
      key({ id: "k2", limitStatus: null }), // no limit, no expiry
      key({ id: "k3", limitStatus: { expired: true, expiresAt: "x", limit: null } }), // expiry only
    ];
    expect(limitedKeys(keys).map((k) => k.id)).toEqual(["k1"]);
  });

  it("tolerates a non-array and a missing list", () => {
    expect(limitedKeys(undefined)).toEqual([]);
    expect(limitedKeys(null)).toEqual([]);
    expect(limitedKeys("nope")).toEqual([]);
  });
});

describe("limitPercent", () => {
  it("rounds the ratio to a capped percent", () => {
    expect(limitPercent({ ratio: 0.32 })).toBe(32);
    expect(limitPercent({ ratio: 0.325 })).toBe(33);
    expect(limitPercent({ ratio: 1 })).toBe(100);
    expect(limitPercent({ ratio: 4.2 })).toBe(100);
    expect(limitPercent({ ratio: 0 })).toBe(0);
  });

  it("degrades to 0 for a missing or non-numeric ratio", () => {
    expect(limitPercent({})).toBe(0);
    expect(limitPercent(null)).toBe(0);
    expect(limitPercent({ ratio: "abc" })).toBe(0);
  });
});

describe("limitFillColor / limitUsedColor", () => {
  it("red at or over the cap, amber at KEY_LIMIT_WARN_RATIO, primary below", () => {
    expect(limitFillColor({ ratio: 1 })).toBe("bg-red-500");
    expect(limitFillColor({ ratio: 1.5 })).toBe("bg-red-500");
    expect(limitFillColor({ ratio: 0.8 })).toBe("bg-amber-500");
    expect(limitFillColor({ ratio: 0.79 })).toBe("bg-primary");
    expect(limitFillColor({ ratio: 0 })).toBe("bg-primary");
  });

  it("colors the used figure like the api-keys table (red / amber / muted default)", () => {
    expect(limitUsedColor({ ratio: 1 })).toBe("text-red-600 dark:text-red-400");
    expect(limitUsedColor({ ratio: 0.9 })).toBe("text-amber-600 dark:text-amber-400");
    expect(limitUsedColor({ ratio: 0.3 })).toBe("");
  });
});

describe("limitRowModel", () => {
  it("builds the api-keys-page style figures: used with reset count, cap with period", () => {
    const m = limitRowModel(key());
    expect(m.usedLabel).toBe("$3.20 / 2");
    expect(m.limitLabel).toBe("$10.00 / per month");
    expect(m.resetsLabel).not.toBe("");
    expect(m.isBlocked).toBe(false);
    expect(m.isExpired).toBe(false);
    expect(m.isPaused).toBe(false);
  });

  it("shows - for zero resets within the period", () => {
    const m = limitRowModel(key({ limitStatus: { ...key().limitStatus, resetCount: 0 } }));
    expect(m.usedLabel).toBe("$3.20 / -");
  });

  it("marks blocked and expired keys, and paused keys", () => {
    const blocked = limitRowModel(key({ limitStatus: { ...key().limitStatus, blocked: true, ratio: 1 } }));
    expect(blocked.isBlocked).toBe(true);
    const expired = limitRowModel(key({ limitStatus: { ...key().limitStatus, expired: true, expiresAt: "2026-01-01T00:00:00.000Z" } }));
    expect(expired.isExpired).toBe(true);
    expect(expired.expiresLabel).not.toBe("");
    const paused = limitRowModel(key({ isActive: false }));
    expect(paused.isPaused).toBe(true);
  });

  it("returns null for keys without a limit and formats tokens compactly", () => {
    expect(limitRowModel(key({ limitStatus: null }))).toBeNull();
    const tokens = limitRowModel(key({
      id: "k9",
      limitStatus: {
        expired: false,
        expiresAt: null,
        limit: { type: "tokens", value: 1000000, reset: "never" },
        used: 1200000,
        ratio: 1.2,
        blocked: true,
        resetsAt: null,
        resetCount: 0,
      },
    }));
    expect(tokens.usedLabel).toBe("1.2M / -"); // never reset this period
    expect(tokens.limitLabel).toBe("1M tokens / in total");
    expect(tokens.resetsLabel).toBe(""); // reset: never
  });
});

describe("formatKeyDate", () => {
  it("formats month + day and degrades to empty for invalid input", () => {
    expect(formatKeyDate("2026-12-01T00:00:00.000Z")).toMatch(/12|Dec|1/);
    expect(formatKeyDate(null)).toBe("");
    expect(formatKeyDate("not-a-date")).toBe("");
  });
});

describe("GatewayKeysCard component source", () => {
  it("reuses the shared limit helpers instead of recomputing figures", () => {
    expect(cardSource).toContain('from "./gatewayKeysCardModel.js"');
    expect(cardSource).toContain("limitRowModel(key)");
    expect(modelSource).toContain("formatLimitAmount");
    expect(modelSource).toContain("KEY_LIMIT_WARN_RATIO");
    expect(modelSource).toContain('from "@/shared/constants/apiKeys.js"');
  });

  it("renders an accessible progressbar per limited key", () => {
    expect(cardSource).toContain('role="progressbar"');
    expect(cardSource).toContain("aria-valuenow={percent}");
    expect(cardSource).toContain("const percent = limitPercent(model);");
    expect(cardSource).not.toContain("requests"); // not the old QuotaProgressBar copy
  });

  it("translates every user-facing string", () => {
    const hits = cardSource.match(/translate\(/g)?.length ?? 0;
    expect(hits).toBeGreaterThanOrEqual(10);
    for (const literal of NEW_LITERALS.concat(["Paused", "Limit reached", "Expired", "Limit", "Reset", "Used", "No API keys yet"])) {
      expect(cardSource, `missing translate("${literal}")`).toContain(`translate("${literal}")`);
    }
  });

  it("has no manage-keys entry (removed on request: one card, just the meters)", () => {
    expect(cardSource).not.toContain("/dashboard/api-keys");
    expect(cardSource).not.toContain("Manage keys");
    expect(cardSource).not.toContain("next/link");
  });

  it("renders each key on ONE line: name, meter and figures are siblings in a single flex row", () => {
    // From the LimitRow declaration to the next top-level declaration.
    const start = cardSource.indexOf("function LimitRow({ model }) {");
    const end = cardSource.indexOf("\nexport default function GatewayKeysCard(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const row = cardSource.slice(start, end);
    expect(row).not.toBe("");
    // one flex row, three direct parts, no stacked second line
    expect(row).toContain('className="flex items-center gap-3 py-1.5"');
    expect(row).toContain('className="flex w-44 min-w-0 shrink-0 items-center gap-1.5"'); // name + badges
    // the name keeps a minimum so badges can never squeeze it down to "p…"
    expect(row).toContain('className="min-w-16 truncate text-xs font-medium text-text-primary"');
    expect(row).toContain('className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-black/5 dark:bg-white/10"'); // meter
    // figures: ONE text run sized to its content, never wrapped or truncated
    // (a fixed width cut "重置 1月1日" off in the browser). Class names are
    // complete literals; only the colour helper is interpolated.
    expect(row.match(/className={`shrink-0 whitespace-nowrap text-xs tabular-nums \$\{limitUsedColor/g)).toHaveLength(1);
    expect(row).not.toMatch(/\bwhitespace-normal\b|\bflex-col\b|\btruncate\b[^>]*tabular-nums|w-\[15rem\]/);
    expect(row).not.toMatch(/\bmt-1\b/); // no "second line" spacing under the meter
    // all figures in one text run, separated by middle dots
    expect(row).toContain('{translate("Used")} {model.usedLabel} · {translate("Limit")} {model.limitLabel}');
  });

  it("uses only complete Tailwind class literals — no ${} interpolation inside class names", () => {
    // className={`...${expr}...`} is the collapse-prone pattern; allowed is a
    // template whose WHOLE value is one expression (e.g. `${fn(x)}` picking a
    // complete literal) or a static prefix with a helper-chosen class at the end.
    const classNames = cardSource.match(/className=\{?([^}]*)\}?/g) ?? [];
    expect(classNames.length).toBeGreaterThan(0);
    for (const cn of classNames) {
      // Strip the allowed forms: `${singleExpr}` spanning the entire content.
      const inner = cn.replace(/^className=\{?/, "").replace(/\}?$/, "");
      if (/^`\$\{[^`]+\}`$/.test(inner)) continue; // whole value is one helper call
      if (/^`[^`]*\$\{[^`]+\}`$/.test(inner)) {
        // static prefix + expression: allowed ONLY when the expression is a
        // complete-literal helper (color classes) and the prefix carries no
        // interpolated utility fragment of its own
        expect(inner, `class interpolation in: ${cn}`).toMatch(/^`[^`]*\$\{(limitFillColor|refreshing \? "[^"]+" : "")\}?$|[^${}]*$/);
      }
      expect(inner).not.toMatch(/\$\{[^}]*\$\{/); // no nested interpolation
    }
    // the two known-good forms are present verbatim
    expect(cardSource).toContain('className={`h-full rounded-full transition-all duration-300 ${limitFillColor(model)}`}');
    expect(cardSource).toContain('className={`shrink-0 whitespace-nowrap text-xs tabular-nums ${limitUsedColor(model) || "text-text-muted"}`}');
    expect(cardSource).toContain('className={`material-symbols-outlined text-[18px] ${refreshing ? "animate-spin" : ""}`}');
  });

  it("keeps the grid-track style classes as plain literals", () => {
    expect(cardSource).toContain("h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-black/5 dark:bg-white/10");
  });
});

describe("ProviderLimits wiring", () => {
  it("imports the card and owns the gateway-keys fetch", () => {
    expect(indexSource).toContain('import GatewayKeysCard from "./GatewayKeysCard";');
    expect(indexSource).toContain("const fetchGatewayKeys = useCallback(async () => {");
    expect(indexSource).toContain('fetch("/api/keys")');
    expect(indexSource).toContain("setGatewayKeys(data.keys || []);");
    expect(indexSource).toContain("setGatewayKeysError(null);");
    // state trio present
    expect(indexSource).toContain("const [gatewayKeys, setGatewayKeys] = useState([]);");
    expect(indexSource).toContain("const [gatewayKeysLoading, setGatewayKeysLoading] = useState(true);");
    expect(indexSource).toContain("const [gatewayKeysError, setGatewayKeysError] = useState(null);");
  });

  it("refetches on the shared refresh entry points without blocking quota refresh", () => {
    // refreshAll: manual button + auto-refresh interval both call it
    const refreshAll = indexSource.match(/const refreshAll = useCallback\(async \(force = false\) => \{[\s\S]*?\n  \}, \[/)?.[0];
    expect(refreshAll).toBeDefined();
    expect(refreshAll).toContain("refreshGatewayKeys();");
    // not awaited
    expect(refreshAll).not.toContain("await refreshGatewayKeys()");
    // initial mount fires it too
    const mount = indexSource.match(/refreshGatewayKeys\(\);\n    initializeData\(\);/)?.[0];
    expect(mount).toBeDefined();
    // fetchGatewayKeys is NOT folded into fetchQuota (which works per connection)
    const fetchQuota = indexSource.match(/const fetchQuota = useCallback\(async \(connectionId, provider[\s\S]*?\n  \}, \[\]\);/)?.[0];
    expect(fetchQuota).toBeDefined();
    expect(fetchQuota).not.toContain("GatewayKeys");
    expect(fetchQuota).not.toContain("/api/keys");
  });

  it("renders the fixed card before the connections map, spanning both columns", () => {
    const gridPos = indexSource.indexOf('<div className="grid grid-cols-1 md:grid-cols-2 gap-3">');
    const mapPos = indexSource.indexOf("sortedConnections.map((conn) => {", gridPos);
    expect(gridPos).toBeGreaterThan(-1);
    const grid = indexSource.slice(gridPos, mapPos);
    // The card element is defined once above and placed as the grid's first child.
    expect(grid).toContain('<div className="md:col-span-2">{gatewayKeysCard}</div>');
    // (grid ends where the map begins, so containment above already proves order)
    expect(mapPos).toBeGreaterThan(gridPos);
    // The single definition wires every prop.
    const usage = indexSource.match(/const gatewayKeysCard = \(\n([\s\S]*?)\n  \);/)?.[1] ?? "";
    expect(usage).toContain("keys={gatewayKeys}");
    expect(usage).toContain("loading={gatewayKeysLoading}");
    expect(usage).toContain("error={gatewayKeysError}");
    expect(usage).toContain("onRefresh={() => fetchGatewayKeys()}");
    expect(usage).toContain("refreshing={gatewayKeysLoading}");
  });

  it("keeps the fixed card visible in both empty states (fresh install has keys before providers)", () => {
    // Two early returns used to render a lone empty-state card, which hid the
    // key meters exactly when a new deployment needs them most.
    const noEligible = indexSource.match(/if \(!connectionsLoading && !hasEligibleConnections\) \{[\s\S]*?\n  \}\n\n  if \(!connectionsLoading && !hasVisibleConnections\) \{/)?.[0] ?? "";
    const noVisible = indexSource.match(/if \(!connectionsLoading && !hasVisibleConnections\) \{[\s\S]*?\n  \}\n\n  return \(/)?.[0] ?? "";
    for (const [name, block] of [["noEligibleConnections", noEligible], ["noVisibleConnections", noVisible]]) {
      expect(block, name).not.toBe("");
      expect(block, name).toContain("{gatewayKeysCard}");
      // card first, then the empty-state card
      expect(block.indexOf("{gatewayKeysCard}"), name).toBeLessThan(block.indexOf("<Card padding=\"lg\">"));
    }
  });
});

describe("gateway-keys-card translations", () => {
  it.each(LOCALES)("covers every new literal in %s", (locale) => {
    const dict = JSON.parse(read(`../../public/i18n/literals/${locale}.json`));
    for (const literal of NEW_LITERALS.concat(["No API keys yet"])) {
      expect(dict, `${locale}: missing "${literal}"`).toHaveProperty(literal);
      expect(dict[literal].trim()).not.toBe("");
    }
  });

  it.each(["zh-CN", "zh-TW"])("translates the main labels into %s", (locale) => {
    const dict = JSON.parse(read(`../../public/i18n/literals/${locale}.json`));
    for (const literal of ["9Router API keys", "No limited keys"]) {
      expect(dict[literal]).not.toBe(literal);
    }
  });
});
