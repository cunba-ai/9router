/**
 * 腾讯云 TokenHub Token Plan（个人版）usage — Tencent Cloud API 3.0.
 *
 * The plan sk-tp- key only authorizes inference; quota lives on the standard
 * Tencent Cloud control-plane API:
 *
 *   POST https://tokenhub.tencentcloudapi.com/
 *   Action: DescribeTokenPlanPersonalPackage, Version: 2026-03-22
 *   Region: ap-guangzhou (cn site; the personal plan is mainland-only)
 *   Body: {"ProductType": "personal" | "personal-hunyuan"}
 *
 *   - ProductType "personal"          → 通用 Token Plan (common series)
 *   - ProductType "personal-hunyuan"  → Hy Token Plan (Hunyuan series)
 *
 * Both series share the same sk-tp- key, and the docs show one Package object
 * per call (status TotalCredits/TotalUsed/CycleCredits/cycle counters), so each
 * poll asks for the two product types and maps whichever answers with a plan
 * into its own quota card; a missing series must not fail the other.
 *
 * Signed TC3-HMAC-SHA256 per the official API 3.0 spec:
 *   CanonicalRequest  = POST\n/\n\n<canonical headers>\n<signed headers>\n<sha256(body)>
 *   StringToSign      = TC3-HMAC-SHA256\n<timestamp>\n<date>/<region>/tokenhub/tc3_request\n<sha256(CanonicalRequest)>
 *   SecretDate        = HMAC("TC3"+SecretKey, date) → SecretService = HMAC(SecretDate, "tokenhub")
 *                     → SecretSigning = HMAC(SecretService, "tc3_request")
 *
 * Credentials: TENCENT_SECRET_ID / TENCENT_SECRET_KEY in the deployment env
 * (or providerSpecificData.secretId/secretKey) — a cloud API key allowed to
 * call tokenhub:DescribeTokenPlanPersonalPackage. Never the sk-tp- plan key.
 */

import crypto from "crypto";
import { describeErrorChain, fetchWithTimeout, parseResetTime, toFiniteNumber } from "./shared.js";

const TC_HOST = "tokenhub.tencentcloudapi.com";
const TC_ENDPOINT = `https://${TC_HOST}/`;
const TC_SERVICE = "tokenhub";
const TC_REGION = "ap-guangzhou";
const TC_ACTION = "DescribeTokenPlanPersonalPackage";
const TC_VERSION = "2026-03-22";
// 通用 (common) series first: it is the plan most subscriptions hold.
const PRODUCT_TYPES = [
  ["personal", "通用套餐"],
  ["personal-hunyuan", "Hy套餐"],
];
const PLAN_NAME = "腾讯云 TokenHub Token Plan";

function sha256Hex(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function hmacBuffer(key, text) {
  return crypto.createHmac("sha256", key).update(text, "utf8").digest();
}

// Build the TC3-HMAC-SHA256 headers for a POST JSON call to the tokenhub
// endpoint. `host` participates in the signature; the caller strips it before
// sending (forbidden header, same as the bailian ACS3 path).
function signTc3Post({ secretId, secretKey, timestamp, body }) {
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const hashedPayload = sha256Hex(body);
  const headers = {
    host: TC_HOST,
    "content-type": "application/json; charset=utf-8",
    "x-tc-action": TC_ACTION,
    "x-tc-version": TC_VERSION,
    "x-tc-region": TC_REGION,
    "x-tc-timestamp": String(timestamp),
    "x-tc-language": "zh-CN",
  };
  const signedKeys = Object.keys(headers).sort();
  // Canonicalization lowercases both the keys and the values (Tencent API spec 3.0);
  // the real request keeps the mixed-case action — only the signed form is lowercased.
  const canonicalHeaders = signedKeys.map((k) => `${k}:${headers[k].toLowerCase()}\n`).join("");
  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    signedKeys.join(";"),
    hashedPayload,
  ].join("\n");
  const stringToSign = [
    "TC3-HMAC-SHA256",
    String(timestamp),
    // The credential scope carries date/service only — region is never part of it
    // (unlike AWS SigV4); it travels solely in X-TC-Region.
    `${date}/${TC_SERVICE}/tc3_request`,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const secretDate = hmacBuffer(`TC3${secretKey}`, date);
  const secretService = hmacBuffer(secretDate, TC_SERVICE);
  const secretSigning = hmacBuffer(secretService, "tc3_request");
  const signature = crypto.createHmac("sha256", secretSigning).update(stringToSign, "utf8").digest("hex");
  headers.authorization =
    `TC3-HMAC-SHA256 Credential=${secretId}/${date}/${TC_SERVICE}/tc3_request, ` +
    `SignedHeaders=${signedKeys.join(";")}, Signature=${signature}`;
  return headers;
}

async function fetchPackage(productType, secretId, secretKey, proxyOptions) {
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ ProductType: productType });
  const signed = signTc3Post({ secretId, secretKey, timestamp, body });
  // `host` takes part in the signature but is a forbidden request header.
  const { host: _host, ...headers } = signed;
  const response = await fetchWithTimeout(TC_ENDPOINT, { method: "POST", headers, body }, 15000, proxyOptions);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { response, json, text };
}

// ── Response parsing ────────────────────────────────────────────────────────

// The documented package fields (TotalCredits/TotalUsed/CycleCredits,
// ExpireTime, PackageStatus) are authoritative when present. The API is newer
// than its docs are complete, so unknown-but-quota-shaped fields are mapped
// defensively by walking the Response for (total, used) pairs rather than
// failing outright.
function readQuotaField(response, ...names) {
  for (const name of names) {
    const value = toFiniteNumber(response?.[name], NaN);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

function toQuotaFromDocumented(response, label) {
  const total = readQuotaField(response, "TotalCredits", "CycleCredits", "TotalQuota", "CycleQuota");
  if (total === null || total <= 0) return null;
  const usedRaw = readQuotaField(response, "TotalUsed", "SharedUsed", "ExclusiveUsed") ?? 0;
  const used = Math.min(total, Math.max(0, usedRaw));
  const remaining = total - used;
  return {
    name: `${label} · 剩余 ${remaining.toLocaleString("en-US", { maximumFractionDigits: 0 })} / ${total.toLocaleString("en-US", { maximumFractionDigits: 0 })} 积分`,
    used,
    total,
    remainingPercentage: Math.round((remaining / total) * 100),
    resetAt: parseResetTime(response?.ExpireTime ?? response?.PeriodEndDate),
    recurring: true,
    neverExpires: false,
    unlimited: false,
  };
}

// Fallback mapper: find the clearest numeric (total-ish, used-ish) pair anywhere
// in the response by key name. Returns null when nothing pair-shaped exists.
function toQuotaFromUnknownKeys(response, label) {
  const entries = Object.entries(response || {}).filter(([, v]) => Number.isFinite(toFiniteNumber(v, NaN)));
  // Cycle counters, timestamps and flags are not quota amounts (a payload of only
  // {TotalCycles, RemainCycles} must not become a "12 credits" card).
  const quotaish = ([k]) => /(total|quota|credit|limit)/i.test(k) && !/used/i.test(k) && !/cycle|time|flag|renew|status/i.test(k);
  const totalEntry = entries.find(quotaish);
  if (!totalEntry) return null;
  const usedEntry = entries.find(([k]) => /used/i.test(k));
  const total = toFiniteNumber(totalEntry[1], 0);
  if (total <= 0) return null;
  const used = usedEntry ? Math.min(total, Math.max(0, toFiniteNumber(usedEntry[1], 0))) : 0;
  const remaining = total - used;
  return {
    name: `${label} · 剩余 ${remaining.toLocaleString("en-US", { maximumFractionDigits: 0 })} / ${total.toLocaleString("en-US", { maximumFractionDigits: 0 })}（未识别字段 ${totalEntry[0]}/${usedEntry?.[0] ?? "-"}）`,
    used,
    total,
    remainingPercentage: Math.round((remaining / total) * 100),
    resetAt: null,
    recurring: true,
    neverExpires: false,
    unlimited: false,
  };
}

function unwrapResponse(json) {
  const payload = json?.Response;
  if (!payload || typeof payload !== "object") return null;
  const error = payload.Error;
  if (error) {
    const message = String(error.Message || error.Code || "unknown error").replace(/\s+/g, " ").slice(0, 150);
    return { error: `${error.Code || "APIError"}: ${message}` };
  }
  return { payload };
}

/**
 * @param {object|null} providerSpecificData - optional secretId/secretKey overrides
 * @param {object|null} proxyOptions
 */
export async function getTencentTokenhubUsage(providerSpecificData = null, proxyOptions = null) {
  const secretId = providerSpecificData?.secretId || process.env.TENCENT_SECRET_ID || "";
  const secretKey = providerSpecificData?.secretKey || process.env.TENCENT_SECRET_KEY || "";

  if (!secretId || !secretKey) {
    return {
      plan: PLAN_NAME,
      message:
        "余量查询需要腾讯云 API 密钥（需 tokenhub 读权限）：在运行环境配置 TENCENT_SECRET_ID 和 TENCENT_SECRET_KEY 后重启服务，或在连接的 providerSpecificData 中填 secretId / secretKey。Token Plan 的 sk-tp- key 只能用于推理，无法查询余量。",
    };
  }

  try {
    const quotas = {};
    const rawKeys = [];
    const seriesErrors = [];
    for (const [productType, label] of PRODUCT_TYPES) {
      // One series' failure must not discard the other series' already-fetched card:
      // collect per series, report the first error only if nothing was fetched.
      try {
        const { response, json, text } = await fetchPackage(productType, secretId, secretKey, proxyOptions);
        if (!json) {
          seriesErrors.push(`余量接口返回非 JSON (${response.status})${text ? `: ${text.replace(/\s+/g, " ").slice(0, 100)}` : ""}`);
          continue;
        }
        const unwrapped = unwrapResponse(json);
        if (!unwrapped) {
          seriesErrors.push("余量接口响应缺少 Response 字段。");
          continue;
        }
        if (unwrapped.error) {
          seriesErrors.push(`余量接口返回错误: ${unwrapped.error}`);
          continue;
        }
        const payload = unwrapped.payload;
        const status = String(payload.PackageStatus || "").toLowerCase();
        // A series the account has not purchased answers unpurchased/used_up etc.
        // — not an error, just no card for that series.
        const active = ["active", "processing"].includes(status) || !status;
        if (!active) continue;
        const quota =
          toQuotaFromDocumented(payload, label) ??
          toQuotaFromUnknownKeys(payload, label);
        if (quota) quotas[`${label}配额`] = quota;
        else rawKeys.push(...Object.keys(payload).filter((k) => k !== "RequestId"));
      } catch (error) {
        // A transport failure on one series leaves the other series' card intact.
        seriesErrors.push(`余量接口请求失败: ${describeErrorChain(error)}`);
      }
    }

    if (Object.keys(quotas).length > 0) {
      return { plan: PLAN_NAME, quotas };
    }
    if (seriesErrors.length > 0) {
      return { plan: PLAN_NAME, message: seriesErrors[0] };
    }
    if (rawKeys.length > 0) {
      return {
        plan: PLAN_NAME,
        message: `已连接余量接口，但未返回可识别的配额字段（顶层字段: ${[...new Set(rawKeys)].slice(0, 8).join(", ")}）。`,
      };
    }
    return {
      plan: PLAN_NAME,
      message: "已连接个人版余量接口，但该账号未持有生效中的 Token Plan（通用 / Hy 套餐均未购买）。",
    };
  } catch (error) {
    return { message: `腾讯云 TokenHub usage error: ${describeErrorChain(error)}` };
  }
}
