"use client";

// Read-only limit state for one API key row: a status badge (next to the name)
// and a compact usage meter + expiry line (in the row footer).
import PropTypes from "prop-types";
import { KEY_LIMIT_RESETS, KEY_LIMIT_WARN_RATIO } from "@/shared/constants/apiKeys.js";
import { translate } from "@/i18n/runtime";
import { formatLimitAmount } from "@/shared/utils/keyLimits.js";

const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const fmtFullDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export function KeyLimitBadge({ status }) {
  if (!status?.expired && !status?.blocked) return null;
  return (
    <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-600 dark:text-red-400">
      {status.expired ? translate("Expired") : translate("Limit reached")}
    </span>
  );
}

export function KeyLimitMeter({ status }) {
  if (!status) return null;
  const { limit, used, ratio, resetsAt, expiresAt, expired } = status;
  const pct = limit ? Math.min(100, Math.round(ratio * 100)) : 0;
  const barColor = !limit ? "" : ratio >= 1 ? "bg-red-500" : ratio >= KEY_LIMIT_WARN_RATIO ? "bg-amber-500" : "bg-primary";
  const resetPeriod = limit && KEY_LIMIT_RESETS.find((r) => r.value === limit.reset)?.per;
  const resetLabel = limit && !resetsAt && resetPeriod;

  return (
    <>
      {limit && (
        <div
          className="flex min-w-0 flex-col gap-1 text-xs text-text-muted"
          title={`${formatLimitAmount(limit.type, used)} of ${formatLimitAmount(limit.type, limit.value)} used (${pct}%)`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <div
              role="progressbar"
              aria-label="Usage limit"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="h-1.5 w-14 min-w-6 shrink overflow-hidden rounded-full bg-black/5 dark:bg-white/10"
            >
              <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
            </div>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {formatLimitAmount(limit.type, used, { unit: false })} / {formatLimitAmount(limit.type, limit.value)}
            </span>
          </div>
          {resetsAt ? (
            <span className="truncate">{translate("Resets")} {fmtDate(resetsAt)}</span>
          ) : resetLabel ? (
            <span className="truncate">{translate(resetLabel)}</span>
          ) : null}
        </div>
      )}
      {expiresAt && (
        <span className={`text-xs ${expired ? "text-red-600 dark:text-red-400" : "text-text-muted"}`}>
          {expired ? translate("Expired") : translate("Expires")} {fmtFullDate(expiresAt)}
        </span>
      )}
    </>
  );
}

const statusShape = PropTypes.shape({
  expired: PropTypes.bool,
  blocked: PropTypes.bool,
  expiresAt: PropTypes.string,
  limit: PropTypes.shape({ type: PropTypes.string, value: PropTypes.number, reset: PropTypes.string }),
  used: PropTypes.number,
  ratio: PropTypes.number,
  resetsAt: PropTypes.string,
});
KeyLimitBadge.propTypes = { status: statusShape };
KeyLimitMeter.propTypes = { status: statusShape };
