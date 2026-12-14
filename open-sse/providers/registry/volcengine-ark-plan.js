// Volcengine Ark Token Plan — plan-gateway keys on ark.cn-beijing.volces.com/api/plan.
// Serves the same model families as the coding gateway (volcengine-ark), but the
// key types are NOT interchangeable: a plan key is rejected on /api/coding and a
// coding key is rejected here (401). Same layout as volcengine-ark/byteplus.
//
// `uiAlias` is only a display badge: the dashboard advertises models as
// `<uiAlias>/<model>`, but prefix resolution (ALIAS_TO_PROVIDER_ID) maps only
// id / alias / aliases. The uiAlias must therefore also appear in `aliases`
// (same as bailian's "bl") — otherwise `<uiAlias>/<model>` requests reach the
// executor with the bare uiAlias, miss PROVIDERS, and fall back to openai.
import { CLAUDE_API_HEADERS } from "../shared.js";

export default {
  id: "volcengine-ark-plan",
  priority: 271,
  alias: "volcengine-ark-plan",
  aliases: [
    "arkp",
    "ark-plan",
    "volcengine-plan",
  ],
  uiAlias: "arkp",
  display: {
    name: "Volcengine Ark Token Plan",
    icon: "cloud",
    color: "#1664FF",
    textIcon: "ARP",
    website: "https://www.volcengine.com/product/ark",
    notice: {
      text: "火山引擎 Ark Token Plan 订阅（api/plan 网关）。仅支持 Token Plan key；与编码网关（api/coding，volcengine-ark）的 key 不通用，互为 401。按量付费 key 请改用自定义 OpenAI 兼容节点。",
      apiKeyUrl: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    },
  },
  category: "apikey",
  authType: "apikey",
  authModes: [
    "apikey",
  ],
  // Quota polling: features.usage + services/usage/volcengineArkPlan.js
  // (Volcengine OpenTOP GetAFPUsage, signed with IAM AK/SK — the plan's
  // ARK API key itself cannot read quota).
  features: {
    usage: true,
    usageApikey: true,
  },
  transport: {
    baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions",
    validateUrl: "https://ark.cn-beijing.volces.com/api/plan/v3/models",
    quirks: { preserveCacheControl: true },
  },
  transports: [
    {
      format: "openai",
      baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions",
      auth: { combined: true, header: "Authorization", scheme: "bearer" },
    },
    {
      format: "claude",
      baseUrl: "https://ark.cn-beijing.volces.com/api/plan/anthropic/v1/messages",
      headers: { ...CLAUDE_API_HEADERS },
      auth: { combined: true, header: "x-api-key", scheme: "raw", anthropicVersion: true },
      thinkingFormat: "claude-adaptive",
    },
  ],
  // The plan gateway has NO model-list endpoint (GET /api/plan/v3/models answers
  // 401 even with a valid plan key), so this list is the live-probed supported set
  // (2026-12-14, each id POSTed to the plan chat endpoint with a real plan key).
  // It is intentionally NOT ark.models: the coding gateway serves a different set
  // (GLM-5.1 / MiniMax-M2.7 / Doubao-Seed-2.0-* are UnsupportedModel here).
  models: [
    { id: "doubao-seed-evolving", name: "Doubao Seed Evolving" },
    { id: "doubao-seed-2.1-pro", name: "Doubao Seed 2.1 Pro" },
    { id: "doubao-seed-2.1-lite", name: "Doubao Seed 2.1 Lite" },
    { id: "DeepSeek-V4-Flash", name: "DeepSeek V4 Flash" },
    { id: "DeepSeek-V4-Pro", name: "DeepSeek V4 Pro" },
    { id: "Kimi-K2.6", name: "Kimi K2.6" },
  ],
};
