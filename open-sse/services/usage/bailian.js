/**
 * 阿里云百炼 Token Plan（个人版）usage — bailian console gateway personal usage API.
 *
 * The token-plan sk- key only authorizes inference, and the team-plan stats API
 * (GetSubscriptionStats) does not cover personal plans. The personal-plan quota
 * lives on the bailian console gateway, whose auth chain (mirrors the official
 * modelstudio CLI) is:
 *
 *   1. POST https://modelstudio.cn-beijing.aliyuncs.com/modelstudio/cli/generateAccessToken
 *      ACS3-HMAC-SHA256-signed with a RAM AccessKey → { cliAccessToken }
 *   2. POST https://bailian-cs.console.aliyun.com/cli/api.json?action=BroadScopeAspnGateway
 *      Bearer cliAccessToken, RPC api: zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage
 *      → per{N}{Unit}{Percentage|UsedCredits|TotalCredits|ResetTime} fields
 *      (Percentage is a used fraction: 0.798 = 79.8% used)
 *
 * The console token is cached in memory (shared across concurrent polls, keyed by the
 * AccessKey) and minted again once when the gateway rejects it.
 *
 * Credentials: BAILIAN_ACCESS_KEY_ID / BAILIAN_ACCESS_KEY_SECRET in the deployment
 * env (or providerSpecificData) — a RAM key allowed to call
 * modelstudio:GenerateCLIAccessToken.
 */

import crypto from "crypto";
import { fetchWithTimeout, parseResetTime, toFiniteNumber } from "./shared.js";

const MS_HOST = "https://modelstudio.cn-beijing.aliyuncs.com";
const TOKEN_PATH = "/modelstudio/cli/generateAccessToken";
const USAGE_API = "zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage";
const GATEWAY_URL =
  "https://bailian-cs.console.aliyun.com/cli/api.json?action=BroadScopeAspnGateway&product=sfm_bailian&api=" +
  encodeURIComponent(USAGE_API);
const PLAN_NAME = "阿里云百炼 Token Plan";

const WINDOW_FIELD_PATTERN = /^per(\d+)(Hour|Day|Week|Month)(Percentage|UsedCredits|TotalCredits|ResetTime)$/;
const UNIT_ZH = { Hour: "小时", Day: "天", Week: "周", Month: "月" };
const UNIT_HOURS = { Hour: 1, Day: 24, Week: 24 * 7, Month: 24 * 30 };

// Module-level state: the in-flight (then resolved) console-token request, keyed by
// the AccessKey that minted it — concurrent polls share it, a key switch mints anew.
let tokenRequest = null;

function sha256Hex(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function hmacHex(secret, text) {
  return crypto.createHmac("sha256", secret).update(text).digest("hex");
}

function formatCredits(n) {
  return (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

// ACS3-HMAC-SHA256 request signing for Alibaba Cloud POP-style RPC endpoints.
function signAcsPost({ accessKeyId, accessKeySecret, host, pathname, action, version, body }) {
  const hashedBody = sha256Hex(body);
  const headers = {
    host,
    "content-type": "application/json",
    "x-acs-action": action,
    "x-acs-version": version,
    "x-acs-date": new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    "x-acs-signature-nonce": crypto.randomUUID(),
    "x-acs-content-sha256": hashedBody,
  };
  const signedKeys = Object.keys(headers).sort();
  const canonicalHeaders = signedKeys.map((k) => `${k}:${headers[k]}`).join("\n") + "\n";
  const canonicalRequest = [
    "POST",
    pathname,
    "",
    canonicalHeaders,
    signedKeys.join(";"),
    hashedBody,
  ].join("\n");
  const stringToSign = `ACS3-HMAC-SHA256\n${sha256Hex(canonicalRequest)}`;
  const signature = hmacHex(accessKeySecret, stringToSign);
  headers.authorization = `ACS3-HMAC-SHA256 Credential=${accessKeyId},SignedHeaders=${signedKeys.join(";")},Signature=${signature}`;
  return headers;
}

async function generateConsoleToken(accessKeyId, accessKeySecret, proxyOptions) {
  const signed = signAcsPost({
    accessKeyId,
    accessKeySecret,
    host: MS_HOST.replace(/^https:\/\//, ""),
    pathname: TOKEN_PATH,
    action: "GenerateCLIAccessToken",
    version: "2026-02-10",
    body: "",
  });
  // `host` takes part in the signature but is a forbidden request header.
  const { host: _host, ...headers } = signed;
  const response = await fetchWithTimeout(`${MS_HOST}${TOKEN_PATH}`, { method: "POST", headers }, 10000, proxyOptions);
  const text = await response.text();
  const data = parseJson(text);
  const token = typeof data?.cliAccessToken === "string" ? data.cliAccessToken.trim() : "";
  if (!token) {
    throw new Error(
      `GenerateCLIAccessToken 失败 (${response.status})${text ? `: ${text.replace(/\s+/g, " ").slice(0, 120)}` : ""}`,
    );
  }
  return token;
}

async function getConsoleToken(accessKeyId, accessKeySecret, proxyOptions) {
  if (tokenRequest?.accessKeyId !== accessKeyId) {
    const promise = generateConsoleToken(accessKeyId, accessKeySecret, proxyOptions);
    // A failed mint must not be served to later polls.
    promise.catch(() => {
      if (tokenRequest?.promise === promise) tokenRequest = null;
    });
    tokenRequest = { accessKeyId, promise };
  }
  return tokenRequest.promise;
}

function fetchPlanUsage(token, proxyOptions) {
  const params = JSON.stringify({
    Api: USAGE_API,
    V: "1.0",
    Data: {
      cornerstoneParam: {
        protocol: "V2",
        console: "ONE_CONSOLE",
        productCode: "p_efm",
        switchUserType: 3,
        consoleSite: "BAILIAN_ALIYUN",
      },
    },
  });
  return fetchWithTimeout(
    GATEWAY_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "*/*",
      },
      body: new URLSearchParams({ params, region: "cn-beijing" }).toString(),
    },
    15000,
    proxyOptions,
  );
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function getErrorCode(json) {
  return String(json?.data?.errorCode ?? "");
}

function isTokenRejected(response, json) {
  return response.status === 401 || /NotLogined|InvalidAccessKey|expired/i.test(getErrorCode(json));
}

// "fetch failed" alone hides whether the DNS, TCP or TLS stage broke, and on which
// host — surface the undici cause chain instead.
function describeErrorChain(error) {
  const chain = [];
  let node = error;
  while (node && chain.length < 4) {
    chain.push(`${node.code ? `${node.code}: ` : ""}${node.message}`);
    node = node.cause;
  }
  return chain.join(" <- ");
}

// ── Response parsing ────────────────────────────────────────────────────────

// Mirror the CLI's DataV2 double-envelope unwrapping.
function unwrapConsole(json) {
  const data = json?.data;
  if (!data) return json ?? {};
  const dataV2 = data.DataV2;
  if (dataV2) {
    const inner = dataV2.data;
    return inner?.data ?? inner ?? dataV2;
  }
  return data.data ?? data;
}

/** Discover windows from the per* fields actually present, shortest window first. */
function readWindows(response) {
  const windows = new Map();
  for (const [field, value] of Object.entries(response || {})) {
    const match = WINDOW_FIELD_PATTERN.exec(field);
    if (!match) continue;
    const numberValue = toFiniteNumber(value, NaN);
    if (!Number.isFinite(numberValue)) continue;

    const [, rawCount, unit, kind] = match;
    const key = `per${rawCount}${unit}`;
    const count = Number(rawCount);
    const window = windows.get(key) ?? {
      count,
      unit,
      label: count === 1 && unit === "Month" ? "月度" : `${count}${UNIT_ZH[unit]}`,
      usedCredits: 0,
      totalCredits: 0,
    };
    if (kind === "Percentage") window.percentage = numberValue;
    else if (kind === "UsedCredits") window.usedCredits = numberValue;
    else if (kind === "TotalCredits") window.totalCredits = numberValue;
    else window.resetTime = numberValue;
    windows.set(key, window);
  }
  return [...windows.values()].sort(
    (left, right) => left.count * UNIT_HOURS[left.unit] - right.count * UNIT_HOURS[right.unit],
  );
}

// Percentage is a used fraction (0.798 = 79.8% used), clamped to a sane 0–100%.
function toUsedPercent(percentage) {
  return Math.min(100, Math.max(0, Math.round(percentage * 100)));
}

function toQuota({ label, percentage, usedCredits, totalCredits, resetTime }) {
  const resetAt = parseResetTime(resetTime);
  const base = { resetAt, recurring: true, neverExpires: false, unlimited: false };

  if (totalCredits > 0) {
    // Absolute Credits fields are authoritative when present.
    const used = Math.min(totalCredits, Math.max(0, usedCredits));
    const remaining = totalCredits - used;
    return {
      name: `${label}窗口 · 剩余 ${formatCredits(remaining)} / ${formatCredits(totalCredits)} Credits`,
      used,
      total: totalCredits,
      remainingPercentage: Math.round((remaining / totalCredits) * 100),
      ...base,
    };
  }
  if (percentage === undefined) return null;
  const used = toUsedPercent(percentage);
  return {
    name: `${label}窗口 · 已用 ${used}%`,
    used,
    total: 100,
    remainingPercentage: 100 - used,
    ...base,
  };
}

/**
 * @param {object|null} providerSpecificData - optional accessKeyId/accessKeySecret overrides
 * @param {object|null} proxyOptions
 */
export async function getBailianUsage(providerSpecificData = null, proxyOptions = null) {
  const accessKeyId = providerSpecificData?.accessKeyId || process.env.BAILIAN_ACCESS_KEY_ID || "";
  const accessKeySecret =
    providerSpecificData?.accessKeySecret || process.env.BAILIAN_ACCESS_KEY_SECRET || "";

  if (!accessKeyId || !accessKeySecret) {
    return {
      plan: PLAN_NAME,
      message:
        "余量查询需要阿里云 RAM AccessKey（需有百炼读权限）：在运行环境配置 BAILIAN_ACCESS_KEY_ID 和 BAILIAN_ACCESS_KEY_SECRET 后重启服务。Token Plan 的 sk- key 只能用于推理，无法查询余量。",
    };
  }

  try {
    let response;
    let text = "";
    let json = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getConsoleToken(accessKeyId, accessKeySecret, proxyOptions);
      response = await fetchPlanUsage(token, proxyOptions);
      text = await response.text();
      json = parseJson(text);
      if (!isTokenRejected(response, json)) break;
      // Console token expired or revoked → mint a fresh one and retry once.
      tokenRequest = null;
    }

    const errorCode = getErrorCode(json);
    if (isTokenRejected(response, json)) {
      return {
        plan: PLAN_NAME,
        message: `余量接口拒绝了控制台凭证 (${errorCode || response.status})，请检查 RAM AccessKey 的百炼权限。`,
      };
    }
    if (json?.data?.success === false) {
      const serviceMessage = (typeof json.data.errorMsg === "string" && json.data.errorMsg) || errorCode;
      return { plan: PLAN_NAME, message: `余量接口返回错误: ${serviceMessage.slice(0, 150)}` };
    }
    if (!json) {
      return {
        plan: PLAN_NAME,
        message: `余量接口返回非 JSON (${response.status})${text ? `: ${text.replace(/\s+/g, " ").slice(0, 100)}` : ""}`,
      };
    }

    const quotas = {};
    for (const window of readWindows(unwrapConsole(json))) {
      const quota = toQuota(window);
      if (quota) quotas[`${window.label}配额`] = quota;
    }
    if (Object.keys(quotas).length === 0) {
      return {
        plan: PLAN_NAME,
        message: "已连接个人版余量接口，但未返回配额窗口数据（可能该账号无 Token Plan 订阅）。",
      };
    }
    return { plan: PLAN_NAME, quotas };
  } catch (error) {
    return { message: `阿里云百炼 usage error: ${describeErrorChain(error)}` };
  }
}
