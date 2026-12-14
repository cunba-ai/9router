/**
 * 火山引擎 Ark Token Plan usage — Volcengine OpenTOP control plane, GetAFPUsage.
 *
 *   POST https://ark.cn-beijing.volcengineapi.com/?Action=GetAFPUsage&Version=2024-01-01
 *
 * Auth: Volcengine V4 (HMAC-SHA256) with an IAM Access Key pair ONLY — the official
 * doc ("获取套餐 AFP 额度", get-afp-usage-api) states this endpoint supports Access Key
 * auth alone. The ARK API key issued for plan inference CANNOT read quota: quota lives
 * on the cloud control plane. Credentials come from the deployment env
 * (VOLCENGINE_ACCESS_KEY_ID / VOLCENGINE_ACCESS_SECRET_KEY) or the connection's
 * providerSpecificData (accessKeyId / accessSecretKey). The secret may end in "=="
 * (base64 padding) and is used verbatim — never split or trimmed.
 *
 * Signing: Volcengine V4 is SigV4-shaped but NOT compatible with our awsSigv4.js —
 * Action/Version travel in the query string and join the signature, the algorithm tag
 * is plain "HMAC-SHA256", the date header is x-date (YYYYMMDD'T'HHMMSS'Z'), the payload
 * hash header is x-content-sha256, and both the credential scope and the key chain end
 * in Volcengine's request terminator "request" (the counterpart of AWS's aws4_request):
 *
 *   CanonicalRequest = POST\n/\n<Action=..&Version=..>\n<canonical headers>\n<signed headers>\n<sha256(body)>
 *   StringToSign     = HMAC-SHA256\n<x-date>\n<date>/cn-beijing/ark/request\n<sha256(CanonicalRequest)>
 *   kSigning         = HMAC(HMAC(HMAC(HMAC(sk, date), region), "ark"), "request")
 *
 * SignedHeaders are exactly host;x-content-sha256;x-date. `host` participates in the
 * signature but is a forbidden request header and is stripped before sending (same as
 * the bailian ACS3 / tokenhub TC3 paths). This private signer follows the established
 * per-provider convention (tencentTokenhub.js signs TC3 privately too); awsSigv4.js
 * cannot be reused because it rejects query strings outright and hardcodes x-amz-date
 * plus the aws4_request terminator.
 *
 * Result windows: PlanType (Small/Medium/Large/Max) plus AFPFiveHour / AFPDaily /
 * AFPWeekly / AFPMonthly, each { Quota, Used } as strings of absolute AFP values
 * (numbers also accepted) and a reset timestamp in epoch MILLISECONDS (ResetTime;
 * defensively also accept a seconds ResetTimestamp or an RFC3339 string). Quota === 0
 * means the window does not apply to this plan — the window is skipped silently, NOT
 * rendered as a 0% card. AFPDaily only covers vision/audio models on a separate quota
 * line, and Ark's own console omits it as well (same choice as magpie's implementation),
 * so this fetcher surfaces 5-hour / weekly / monthly and drops Daily: a higher daily
 * number must not read as an error against the other windows. A window that reports
 * only a used percentage (no Quota) still produces a card from that percentage.
 */

import crypto from "crypto";
import { describeErrorChain, fetchWithTimeout, parseResetTime, toFiniteNumber } from "./shared.js";

const ARK_HOST = "ark.cn-beijing.volcengineapi.com";
const ARK_ENDPOINT = `https://${ARK_HOST}/?Action=GetAFPUsage&Version=2024-01-01`;
const ARK_REGION = "cn-beijing";
const ARK_SERVICE = "ark";
const ARK_ACTION = "GetAFPUsage";
const ARK_VERSION = "2024-01-01";
// The reference implementations all send an empty JSON object; x-content-sha256
// signs exactly this body.
const REQUEST_BODY = "{}";
const PLAN_NAME = "Volcengine Ark Token Plan";

// 5h/weekly/monthly only — AFPDaily is a separate vision/audio quota line the Ark
// console does not show either (see the header comment).
const WINDOWS = [
  ["AFPFiveHour", "5小时窗口", "5小时配额"],
  ["AFPWeekly", "本周窗口", "本周配额"],
  ["AFPMonthly", "本月窗口", "本月配额"],
];

const MISSING_CREDS_MESSAGE =
  "余量查询需要火山引擎 Access Key（IAM，需方舟只读权限）：配置 VOLCENGINE_ACCESS_KEY_ID / VOLCENGINE_ACCESS_SECRET_KEY 或连接级 accessKeyId / accessSecretKey。推理用的 ARK API Key 查不了余量。";

function sha256Hex(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function hmacBuffer(key, text) {
  return crypto.createHmac("sha256", key).update(text, "utf8").digest();
}

// RFC3986-strict percent-encoding: encodeURIComponent leaves !'()* unescaped,
// which the canonical query must escape anyway.
function rfc3986Escape(value) {
  return encodeURIComponent(String(value)).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

// Volcengine canonical query: RFC3986-escaped name=value pairs sorted by name.
function canonicalQuery(params) {
  return Object.keys(params)
    .sort()
    .map((key) => `${rfc3986Escape(key)}=${rfc3986Escape(params[key])}`)
    .join("&");
}

// Sign the GetAFPUsage POST and return the headers to send. `host` participates
// in the signature but is a forbidden request header: the caller strips it.
// `timestamp` (unix seconds) is injectable so tests can sign deterministically.
function signVolcengineV4Post({ accessKeyId, secretKey, timestamp, body }) {
  const xDate = new Date(timestamp * 1000)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const dateStamp = xDate.slice(0, 8);
  const payloadHash = sha256Hex(body);
  const headers = {
    host: ARK_HOST,
    "x-content-sha256": payloadHash,
    "x-date": xDate,
  };
  const signedKeys = Object.keys(headers).sort(); // host;x-content-sha256;x-date
  const canonicalHeaders = signedKeys.map((key) => `${key}:${headers[key]}\n`).join("");
  const canonicalRequest = [
    "POST",
    "/",
    canonicalQuery({ Action: ARK_ACTION, Version: ARK_VERSION }),
    canonicalHeaders,
    signedKeys.join(";"),
    payloadHash,
  ].join("\n");
  const credentialScope = `${dateStamp}/${ARK_REGION}/${ARK_SERVICE}/request`;
  const stringToSign = [
    "HMAC-SHA256",
    xDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const kDate = hmacBuffer(secretKey, dateStamp);
  const kRegion = hmacBuffer(kDate, ARK_REGION);
  const kService = hmacBuffer(kRegion, ARK_SERVICE);
  const kSigning = hmacBuffer(kService, "request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");
  headers.authorization =
    `HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedKeys.join(";")}, Signature=${signature}`;
  headers["content-type"] = "application/json";
  return headers;
}

// ── Response parsing ────────────────────────────────────────────────────────

// Floor to 2 decimals so a card never overstates the remaining AFP, then trim
// trailing zeros ("1000", "77.5", "1,149.5").
function formatAfp(value) {
  const floored = Math.floor(value * 100) / 100;
  return floored.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

// ResetTime is epoch milliseconds; some variants send a seconds ResetTimestamp
// or an RFC3339 string. parseResetTime normalises all three.
function resetTimeOf(windowObj) {
  return parseResetTime(windowObj?.ResetTime ?? windowObj?.ResetTimestamp);
}

// One quota card per rolling window. Quota/Used arrive as strings of absolute
// AFP values (numbers also accepted). Quota === 0 means the window does not
// apply — skipped silently, never rendered as a 0% card. A window that only
// reports a used percentage still produces a card from that percentage.
function toAfpCard(windowObj, label) {
  if (!windowObj || typeof windowObj !== "object") return null;
  const total = toFiniteNumber(windowObj.Quota, NaN);
  if (Number.isFinite(total)) {
    if (total <= 0) return null;
    const used = Math.min(total, Math.max(0, toFiniteNumber(windowObj.Used, 0)));
    const remaining = total - used;
    return {
      name: `${label} · 剩余 ${formatAfp(remaining)} / ${formatAfp(total)} AFP`,
      used,
      total,
      remainingPercentage: Math.round((remaining / total) * 100),
      resetAt: resetTimeOf(windowObj),
      recurring: true,
      neverExpires: false,
      unlimited: false,
    };
  }
  // Percent-only variant: no absolute quota, just how much of the window is spent.
  const percent = [windowObj.Percent, windowObj.UsedPercent, windowObj.Percentage]
    .map((value) => toFiniteNumber(value, NaN))
    .find((value) => Number.isFinite(value));
  if (!Number.isFinite(percent)) return null;
  const clamped = Math.min(100, Math.max(0, percent));
  return {
    name: `${label} · 已用 ${formatAfp(clamped)}%`,
    used: clamped,
    total: 100,
    remainingPercentage: Math.round(100 - clamped),
    resetAt: resetTimeOf(windowObj),
    recurring: true,
    neverExpires: false,
    unlimited: false,
  };
}

function truncate(text, max = 150) {
  return String(text).replace(/\s+/g, " ").slice(0, max);
}

/**
 * @param {object|null} providerSpecificData - optional accessKeyId/accessSecretKey overrides
 * @param {object|null} proxyOptions
 */
export async function getVolcengineArkPlanUsage(providerSpecificData = null, proxyOptions = null) {
  // The secret may end with "==" (base64 padding) — read it whole, never trim.
  const accessKeyId = providerSpecificData?.accessKeyId || process.env.VOLCENGINE_ACCESS_KEY_ID || "";
  const secretKey = providerSpecificData?.accessSecretKey || process.env.VOLCENGINE_ACCESS_SECRET_KEY || "";

  if (!accessKeyId || !secretKey) {
    return { plan: PLAN_NAME, message: MISSING_CREDS_MESSAGE };
  }

  try {
    const timestamp = Math.floor(Date.now() / 1000);
    const signed = signVolcengineV4Post({ accessKeyId, secretKey, timestamp, body: REQUEST_BODY });
    // `host` takes part in the signature but is a forbidden request header.
    const { host: _host, ...headers } = signed;
    const response = await fetchWithTimeout(
      ARK_ENDPOINT,
      { method: "POST", headers, body: REQUEST_BODY },
      15000,
      proxyOptions,
    );
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!json) {
      return {
        plan: PLAN_NAME,
        message: `余量接口返回非 JSON (${response.status})${text ? `: ${truncate(text, 100)}` : ""}`,
      };
    }
    const error = json.ResponseMetadata?.Error;
    if (error) {
      return {
        plan: PLAN_NAME,
        message: `余量接口返回错误: ${error.Code || "APIError"} - ${truncate(error.Message || "unknown error")}`,
      };
    }
    const result = json.Result;
    if (!result || typeof result !== "object") {
      return { plan: PLAN_NAME, message: "余量接口响应缺少 Result 字段。" };
    }
    const quotas = {};
    for (const [field, label, key] of WINDOWS) {
      const card = toAfpCard(result[field], label);
      if (card) quotas[key] = card;
    }
    if (Object.keys(quotas).length > 0) {
      return { plan: PLAN_NAME, quotas };
    }
    return {
      plan: PLAN_NAME,
      message: "已连接余量接口，但未返回生效的 AFP 配额窗口（Quota 为 0 表示该窗口不适用）。",
    };
  } catch (error) {
    return { message: `火山引擎 Ark usage error: ${describeErrorChain(error)}` };
  }
}
