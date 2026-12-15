// Pure row-model helpers for the GatewayKeysCard (quota tracker's fixed
// 9Router API keys card). Kept JSX-free and browser-free so vitest can import
// and exercise them directly in the node environment.
import { translate } from "@/i18n/runtime";
import { KEY_LIMIT_RESETS, KEY_LIMIT_WARN_RATIO } from "@/shared/constants/apiKeys.js";
import { formatLimitAmount } from "@/shared/utils/keyLimits.js";

/** The keys that actually carry a usage limit (the only rows shown). */
export function limitedKeys(keys) {
  return (Array.isArray(keys) ? keys : []).filter((k) => k?.limitStatus?.limit);
}

/** "12月1日" style short date, shared by reset / expiry figures. */
export function formatKeyDate(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Percent for the meter, capped at 100. */
export function limitPercent(status) {
  const ratio = Number(status?.ratio);
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(100, Math.round(ratio * 100));
}

/** Fill color of the meter: red at/over the cap, amber at the warn ratio, primary below. */
export function limitFillColor(status) {
  const ratio = Number(status?.ratio);
  if (Number.isFinite(ratio) && ratio >= 1) return "bg-red-500";
  if (Number.isFinite(ratio) && ratio >= KEY_LIMIT_WARN_RATIO) return "bg-amber-500";
  return "bg-primary";
}

/** Text color of the used figure, aligned with the api-keys table semantics. */
export function limitUsedColor(status) {
  const ratio = Number(status?.ratio);
  if (Number.isFinite(ratio) && ratio >= 1) return "text-red-600 dark:text-red-400";
  if (Number.isFinite(ratio) && ratio >= KEY_LIMIT_WARN_RATIO) return "text-amber-600 dark:text-amber-400";
  return "";
}

/**
 * Plain-data row model for one limited key: the exact strings the card row
 * renders, so the figures are testable without mounting React.
 */
export function limitRowModel(key) {
  const status = key?.limitStatus;
  if (!status?.limit) return null;
  const { limit, used, ratio, resetsAt, resetCount, blocked, expired } = status;
  const period = KEY_LIMIT_RESETS.find((r) => r.value === limit.reset)?.per || "";
  return {
    id: key.id,
    name: key.name || "",
    note: key.note || "",
    isPaused: key.isActive === false,
    isBlocked: blocked === true,
    isExpired: expired === true,
    usedLabel: `${formatLimitAmount(limit.type, used, { unit: false })} / ${resetCount > 0 ? resetCount : "-"}`,
    limitLabel: `${formatLimitAmount(limit.type, limit.value)}${period ? ` / ${translate(period)}` : ""}`,
    period,
    resetsLabel: resetsAt ? formatKeyDate(resetsAt) : "",
    expiresLabel: status.expiresAt ? formatKeyDate(status.expiresAt) : "",
    ratio,
  };
}
