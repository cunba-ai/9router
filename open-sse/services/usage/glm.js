/**
 * GLM Coding Plan usage (international + China regions)
 */

import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { U } from "./shared.js";

// GLM quota endpoints (region-aware) — url from registry transport.usage.
// Exported so callers (the reset-card route) reuse the same source of truth.
export const GLM_QUOTA_URLS = {
  international: U("glm").url,
  china: U("glm-cn").url,
};

// Reset-card ("报销卡"/额重置卡) endpoints, derived from the quota URL origin.
// These are system A cards (granted by bigmodel.cn / z.ai, usable with the API
// key); system B (zcode client idle 2h cards) lives on a separate control plane
// and is intentionally not touched here.
const GLM_RESET_CARD_PATH = "/api/biz/customer-package-reset";

function resetCardUrls(quotaUrl) {
  const origin = new URL(quotaUrl).origin;
  return {
    list: `${origin}${GLM_RESET_CARD_PATH}/list?targetType=PERSONAL`,
    use: `${origin}${GLM_RESET_CARD_PATH}/use`,
  };
}

/**
 * GLM's API is China Standard Time: an expireTime of "2026-12-16 03:18:14"
 * expires at 03:18 in Beijing (UTC+8), verified against the live API on
 * 2026-12-15 (a 2h card granted at 01:18 carried 03:18:14). Parsing it as
 * UTC showed the card valid for 8 extra hours. The offset is explicit, not
 * the process TZ, so the result is the same whatever the container is set to.
 * Returns an ISO string, or null when unparseable.
 */
export function parseGlmResetCardExpireTime(value) {
  if (typeof value !== "string") return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    const parsed = new Date(`${value.replace(" ", "T")}+08:00`);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
  }
  // Anything else (ISO with an offset, epoch ms) is already unambiguous.
  const explicit = new Date(value);
  return Number.isFinite(explicit.getTime()) ? explicit.toISOString() : null;
}

function normalizeResetCard(card, nowMs) {
  if (!card || typeof card !== "object") return null;
  const recordId = Number(card.recordId);
  if (!Number.isFinite(recordId)) return null;
  const expireTime = parseGlmResetCardExpireTime(card.expireTime);
  const expired = expireTime !== null && new Date(expireTime).getTime() <= nowMs;
  return {
    recordId,
    grantType: typeof card.grantType === "string" ? card.grantType : "",
    expireTime,
    // The API flag alone is not enough: expired cards still report up with
    // available:true in some payloads, so an elapsed expiry forces false.
    available: card.available === true && !expired,
  };
}

function normalizeResetCardList(cards, nowMs) {
  if (!Array.isArray(cards)) return [];
  return cards.map((c) => normalizeResetCard(c, nowMs)).filter(Boolean);
}

/**
 * Fetch GLM reset cards (5h + weekly buckets). Never throws: any failure is
 * reported as null so the usage/quotas read is unaffected.
 */
export async function fetchGlmResetCards(apiKey, quotaUrl, proxyOptions = null) {
  const { list } = resetCardUrls(quotaUrl);
  try {
    const response = await proxyAwareFetch(
      list,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      },
      proxyOptions,
    );
    if (!response.ok) return null;
    const json = await response.json();
    if (!json || json.code !== 200 || json.success !== true || !json.data) return null;
    const nowMs = Date.now();
    return {
      fiveHour: normalizeResetCardList(json.data.fiveHourResets, nowMs),
      week: normalizeResetCardList(json.data.weekResets, nowMs),
    };
  } catch (error) {
    console.warn(`[GLM] reset-card list fetch failed: ${error.message}`);
    return null;
  }
}

/**
 * Use one reset card. Returns { ok, data?, status?, error? } — caller maps to
 * HTTP. This consumes the card irreversibly upstream.
 */
export async function consumeGlmResetCard(apiKey, quotaUrl, { resetType, recordId, grantType }, proxyOptions = null) {
  const { use } = resetCardUrls(quotaUrl);
  let response;
  try {
    response = await proxyAwareFetch(
      use,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          targetType: "PERSONAL",
          resetType,
          recordId,
          grantType,
          requestId: crypto.randomUUID(),
        }),
      },
      proxyOptions,
    );
  } catch (error) {
    return { ok: false, status: 502, error: `GLM reset-card request failed: ${error.message}` };
  }

  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }

  if (response.ok && json && json.code === 200 && json.success === true) {
    return { ok: true };
  }

  const upstreamCode = Number(json?.code);
  const message = (typeof json?.msg === "string" && json.msg.trim()) || `upstream code ${json?.code ?? response.status}`;
  // 401/1001 are auth-class upstream failures (bad/expired key) — 502 keeps
  // the dashboard error generic without leaking the key.
  const status = upstreamCode === 401 || upstreamCode === 1001 || response.status === 401
    ? 502
    : upstreamCode === 404 || upstreamCode === 400 || upstreamCode === 403 || upstreamCode === 429 || response.status === 400
      ? 400
      : 502;
  return { ok: false, status, error: message };
}

/**
 * Parse the GLM quota API response — shared by pasted API keys and
 * OAuth-minted coding-plan keys (both hit the same monitor endpoint).
 * Supports both TOKENS_LIMIT and CREDIT_LIMIT and dynamic intervals (e.g. session 5h, weekly 7d).
 */
export function parseGlmQuotaResponse(json) {
  const data = json?.data && typeof json.data === "object" ? json.data : {};
  const limits = Array.isArray(data.limits) ? data.limits : [];
  const quotas = {};

  for (const limit of limits) {
    // 1. Accept both TOKENS_LIMIT and CREDIT_LIMIT from GLM API
    if (!limit || (limit.type !== "TOKENS_LIMIT" && limit.type !== "CREDIT_LIMIT")) continue;
    const usedPercent = Number(limit.percentage) || 0;
    const resetMs = Number(limit.nextResetTime) || 0;
    const remaining = Math.max(0, 100 - usedPercent);

    // 2. Map key dynamically based on type and period (unit) to avoid overwriting
    let key = "session";
    if (limit.unit === 3) {
      key = `Session (${limit.number}h)`;
    } else if (limit.unit === 6) {
      key = "Weekly (7d)";
    } else if (limit.type === "TOKENS_LIMIT") {
      key = "Tokens";
    } else {
      key = `Limit (${limit.number})`;
    }

    quotas[key] = {
      used: usedPercent,
      total: 100,
      remaining,
      remainingPercentage: remaining,
      resetAt: resetMs > 0 ? new Date(resetMs).toISOString() : null,
      unlimited: false,
    };
  }

  const levelRaw = typeof data.level === "string" ? data.level : "";
  const plan = levelRaw
    ? levelRaw.charAt(0).toUpperCase() + levelRaw.slice(1).toLowerCase()
    : "Unknown";

  return { plan, quotas };
}

/**
 * GLM Coding Plan usage (international + China regions)
 */
export async function getGlmUsage(apiKey, provider, proxyOptions = null) {
  if (!apiKey) {
    return { message: "GLM API key not available." };
  }

  const region = provider === "glm-cn" ? "china" : "international";
  const quotaUrl = GLM_QUOTA_URLS[region];

  // Usage and reset cards run in parallel; a card-list failure must never
  // affect the quota display, so its result stays null on any error.
  const [usageResult, cardsResult] = await Promise.allSettled([
    (async () => {
      const response = await proxyAwareFetch(
        quotaUrl,
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
          },
        },
        proxyOptions,
      );

      if (!response.ok) {
        if (response.status === 401) {
          return { message: "GLM API key invalid or expired." };
        }
        return { message: `GLM quota API error (${response.status}).` };
      }

      const json = await response.json();
      const { plan, quotas } = parseGlmQuotaResponse(json);
      return { plan, quotas };
    })(),
    fetchGlmResetCards(apiKey, quotaUrl, proxyOptions),
  ]);

  let usage;
  if (usageResult.status === "fulfilled") {
    usage = usageResult.value;
  } else {
    usage = { message: `GLM error: ${usageResult.reason?.message || "unknown error"}` };
  }

  if (usage.message || usageResult.status === "rejected") return usage;

  // Attach reset cards only when both the usage read and the card read succeeded.
  if (cardsResult.status === "fulfilled" && cardsResult.value) {
    usage.resetCards = cardsResult.value;
  }
  return usage;
}
