"use client";

// Read-only limit state for one API key row: a status badge (next to the name)
// for "limit reached" / "expired", shown in the row footer.
import PropTypes from "prop-types";
import { translate } from "@/i18n/runtime";
import { formatLimitAmount } from "@/shared/utils/keyLimits.js";

export function KeyLimitBadge({ status }) {
  if (!status?.expired && !status?.blocked) return null;
  return (
    <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-600 dark:text-red-400">
      {status.expired ? translate("Expired") : translate("Limit reached")}
    </span>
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
  resetCount: PropTypes.number,
});
KeyLimitBadge.propTypes = { status: statusShape };
