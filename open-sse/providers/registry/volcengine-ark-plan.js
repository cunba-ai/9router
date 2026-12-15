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
      text: "火山引擎 Ark Token Plan 订阅（api/plan 网关）。仅支持 Token Plan key；与编码网关（api/coding，volcengine-ark）的 key 不通用，互为 401。按量付费 key 请改用自定义 OpenAI 兼容节点。余量查询：可在添加连接时填写云厂商 AK/SK，或在配额卡片补填；未填时回退运行环境 .env（VOLCENGINE_ACCESS_KEY_ID / VOLCENGINE_ACCESS_SECRET_KEY，火山引擎 IAM AccessKey，需 Ark 读权限），Token Plan key 本身无法查询余量。",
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
  // 余量查询走火山引擎 OpenTOP 签名（IAM AK/SK），与推理用的 Token Plan key 无关，
  // 凭据按连接独立保存于 providerSpecificData；未填时回退运行环境 .env。字段键必须
  // 与 services/usage/volcengineArkPlan.js 读取的 providerSpecificData 键逐字一致
  // （注意密钥键是 accessSecretKey，不是 accessKeySecret）。
  usageCredential: {
    title: "余量查询凭据",
    prompt: "余量查询需要火山引擎 IAM AccessKey（需 Ark 读权限），与推理用的 Token Plan key 无关。可在此按连接填写；未填时回退运行环境 .env（VOLCENGINE_ACCESS_KEY_ID / VOLCENGINE_ACCESS_SECRET_KEY）。",
    fields: [
      {
        key: "accessKeyId",
        label: "AccessKey ID",
        placeholder: "AKLT...",
        secret: false,
        required: true,
      },
      {
        key: "accessSecretKey",
        label: "Secret Access Key",
        placeholder: "火山引擎 IAM Secret Access Key",
        secret: true,
        required: true,
      },
    ],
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
      // The plan gateway's Anthropic lane lives at /api/plan/v1/messages (NOT
      // /api/plan/anthropic/... like TokenHub) and authenticates with the same
      // Bearer header as the OpenAI lane - x-api-key answers 401 here (live-probed).
      baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v1/messages",
      headers: { ...CLAUDE_API_HEADERS },
      auth: { combined: true, header: "Authorization", scheme: "bearer", anthropicVersion: true },
      thinkingFormat: "claude-adaptive",
    },
  ],
  // Official Agent Plan model catalog (plan console page, 2026-12-14). The plan
  // gateway has NO model-list endpoint (GET /api/plan/v3/models answers 401 even
  // to a valid plan key), so this list is pinned from the console page; the
  // coding gateway serves a different set and must not be copied here.
  models: [
    { id: "Doubao-Seed-2.1-pro", name: "Doubao Seed 2.1 Pro" },
    { id: "Doubao-Seed-Evolving", name: "Doubao Seed Evolving" },
    { id: "Doubao-Seed-2.1-lite", name: "Doubao Seed 2.1 Lite" },
    { id: "Doubao-Seed-2.0-mini", name: "Doubao Seed 2.0 Mini" },
    { id: "Kimi-K3.1-Pro", name: "Kimi K3.1 Pro" },
    { id: "MiniMax-M4", name: "MiniMax M4" },
    { id: "Kimi-K2.8-Preview", name: "Kimi K2.8 Preview" },
    { id: "DeepSeek-V4.1-Flash", name: "DeepSeek V4.1 Flash" },
    { id: "DeepSeek-V4.1-Flash-Economy", name: "DeepSeek V4.1 Flash Economy" },
    { id: "DeepSeek-V4-Flash", name: "DeepSeek V4 Flash" },
    { id: "GLM-5.3", name: "GLM 5.3" },
    { id: "DeepSeek-V4-Pro", name: "DeepSeek V4 Pro" },
    { id: "GLM-5.3-Flash", name: "GLM 5.3 Flash" },
    { id: "GLM-5.4", name: "GLM 5.4" },
  ],
};
