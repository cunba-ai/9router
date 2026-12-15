"use client";

// Fixed "9Router API keys" card for the quota tracker page (ProviderLimits).
// Renders the gateway's own API keys (/api/keys) with their per-key limit
// meters. Pure display: fetching lives in ProviderLimits/index.js, which
// refetches on the same refresh cycle as the provider connection cards.
// Each key is ONE line (name | meter | figures); row strings come from the
// shared pure helpers in gatewayKeysCardModel.js.
// Every Tailwind class name is a COMPLETE string literal — interpolating any
// part of a class name produces a class with no CSS behind it (see the
// api-keys table collapse), so conditional styling always picks between whole
// literals via the helpers' returned classes.
import Card from "@/shared/components/Card";
import { translate } from "@/i18n/runtime";
import {
  limitedKeys,
  limitPercent,
  limitFillColor,
  limitUsedColor,
  limitRowModel,
} from "./gatewayKeysCardModel.js";

// One key, ONE line: name (+ badges) | meter | figures. No second line.
function LimitRow({ model }) {
  const percent = limitPercent(model);
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span
        className="flex w-32 min-w-0 shrink-0 items-center gap-1.5"
        title={model.note ? `${model.name} · ${model.note}` : model.name}
      >
        <span className="truncate text-xs font-medium text-text-primary">{model.name}</span>
        {model.isPaused && (
          <span className="shrink-0 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
            {translate("Paused")}
          </span>
        )}
        {model.isBlocked && (
          <span className="shrink-0 rounded-full bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-600 dark:text-red-400">
            {translate("Limit reached")}
          </span>
        )}
        {model.isExpired && (
          <span className="shrink-0 rounded-full bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-600 dark:text-red-400">
            {translate("Expired")}
          </span>
        )}
      </span>

      <div
        className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-black/5 dark:bg-white/10"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={model.name}
      >
        <div className={`h-full rounded-full transition-all duration-300 ${limitFillColor(model)}`} style={{ width: `${percent}%` }} />
      </div>

      <span
        className={`w-[15rem] shrink-0 truncate whitespace-nowrap text-xs tabular-nums ${limitUsedColor(model) || "text-text-muted"}`}
        title={`${translate("Used")} ${model.usedLabel} · ${translate("Limit")} ${model.limitLabel}${model.resetsLabel ? ` · ${translate("Reset")} ${model.resetsLabel}` : ""}${model.expiresLabel ? ` · ${translate("Expires")} ${model.expiresLabel}` : ""}`}
      >
        {translate("Used")} {model.usedLabel} · {translate("Limit")} {model.limitLabel}
        {model.resetsLabel ? ` · ${translate("Reset")} ${model.resetsLabel}` : ""}
        {model.expiresLabel ? ` · ${translate("Expires")} ${model.expiresLabel}` : ""}
      </span>
    </div>
  );
}

export default function GatewayKeysCard({ keys, loading, error, onRefresh, refreshing }) {
  const allKeys = Array.isArray(keys) ? keys : [];
  const limited = limitedKeys(allKeys);
  const unlimitedCount = allKeys.length - limited.length;
  const hasKeys = allKeys.length > 0;

  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            <span className="material-symbols-outlined text-[16px] text-primary">vpn_key</span>
            {translate("9Router API keys")}
          </h3>
          <p className="mt-0.5 truncate text-xs text-text-muted">
            {allKeys.length} {translate("keys")} · {limited.length} {translate("limited")}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label={translate("Refresh API key usage")}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-black/5 hover:text-text-primary disabled:opacity-50 dark:hover:bg-white/5"
        >
          <span className={`material-symbols-outlined text-[18px] ${refreshing ? "animate-spin" : ""}`}>refresh</span>
        </button>
      </div>

      {error ? (
        <div className="mt-2 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
          {error}
        </div>
      ) : loading ? (
        <div className="mt-3 space-y-2.5">
          <div className="h-2 w-1/3 rounded-full bg-black/5 dark:bg-white/10" />
          <div className="h-2 w-full rounded-full bg-black/5 dark:bg-white/10" />
          <div className="h-2 w-full rounded-full bg-black/5 dark:bg-white/10" />
        </div>
      ) : !hasKeys ? (
        <p className="mt-3 text-xs text-text-muted">{translate("No API keys yet")}</p>
      ) : limited.length === 0 ? (
        <p className="mt-3 text-xs text-text-muted">
          {translate("No limited keys")} · {unlimitedCount} {translate("unlimited keys")}
        </p>
      ) : (
        <div className="mt-2 divide-y divide-black/5 dark:divide-white/5">
          {limited.map((key) => {
            const model = limitRowModel(key);
            return model ? <LimitRow key={model.id} model={model} /> : null;
          })}
        </div>
      )}

    </Card>
  );
}
