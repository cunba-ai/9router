// 腾讯云 TokenHub Token Plan（个人版）— subscription keys on tokenhub.tencentmaas.com.
// OpenAI lane /plan/v3 + Anthropic lane /plan/anthropic (same layout as the
// Bailian/QwenCloud token-plan hosts). Only Token Plan subscription keys work
// here: pay-as-you-go TokenHub keys (tokenhub.tencentmaas.com/v1) belong to a
// custom OpenAI-compatible node. 通用 (common) and Hy plans share one sk-tp- key
// and one base URL; the Model ID decides which plan is billed.
//
// `uiAlias` is only a display badge: the dashboard advertises models as
// `<uiAlias>/<model>`, but prefix resolution (ALIAS_TO_PROVIDER_ID) maps only
// id / alias / aliases. The uiAlias must therefore also appear in `aliases`
// (same as bailian\u2019s "bl") — otherwise `<uiAlias>/<model>` requests reach the
// executor with the bare uiAlias, miss PROVIDERS, and fall back to openai.
// "th" is taken by tokenharbor, so the badge is "thub".
// Quota polling: features.usage + services/usage/tencentTokenhub.js (Tencent
// Cloud API DescribeTokenPlanPersonalPackage on tokenhub.tencentcloudapi.com —
// the sk-tp- key itself cannot read quota).
import { CLAUDE_API_HEADERS } from "../shared.js";

export default {
  id: "tencent-tokenhub",
  priority: 120,
  alias: "tencent-tokenhub",
  aliases: [
    "tokenhub",
    "tencent-plan",
    "thub",
  ],
  uiAlias: "thub",
  display: {
    name: "Tencent Cloud TokenHub Token Plan",
    icon: "cloud",
    color: "#0052D9",
    textIcon: "TH",
    website: "https://console.cloud.tencent.com/lkeap/tokenhub",
    notice: {
      text: "腾讯云 TokenHub Token Plan 个人版订阅（tokenhub.tencentmaas.com，通用 / Hy 两个套餐共用一把 sk-tp- key）。仅支持 Token Plan 套餐 key；按量付费 key 请改用自定义 OpenAI 兼容节点（tokenhub.tencentmaas.com/v1）。余量查询：可在添加连接时填写云厂商密钥，或在配额卡片补填；未填时回退运行环境 .env（TENCENT_SECRET_ID / TENCENT_SECRET_KEY，腾讯云 API 密钥，需 tokenhub 读权限），sk-tp- key 本身无法查询余量。",
      apiKeyUrl: "https://console.cloud.tencent.com/lkeap/tokenhub",
    },
  },
  category: "apikey",
  authType: "apikey",
  authModes: [
    "apikey",
  ],
  features: {
    usage: true,
    usageApikey: true,
  },
  // 余量查询走腾讯云 API 签名（DescribeTokenPlanPersonalPackage），与推理用的
  // sk-tp- key 无关，凭据按连接独立保存于 providerSpecificData；未填时回退运行
  // 环境 .env。字段键必须与 services/usage/tencentTokenhub.js 读取的
  // providerSpecificData 键逐字一致。
  usageCredential: {
    title: "余量查询凭据",
    prompt: "余量查询需要腾讯云 API 密钥（需 tokenhub 读权限），与推理用的 sk-tp- key 无关。可在此按连接填写；未填时回退运行环境 .env（TENCENT_SECRET_ID / TENCENT_SECRET_KEY）。",
    fields: [
      {
        key: "secretId",
        label: "Secret ID",
        placeholder: "AKID...",
        secret: false,
        required: true,
      },
      {
        key: "secretKey",
        label: "Secret Key",
        placeholder: "腾讯云 API 密钥 SecretKey",
        secret: true,
        required: true,
      },
    ],
  },
  transport: {
    baseUrl: "https://tokenhub.tencentmaas.com/plan/v3/chat/completions",
    validateUrl: "https://tokenhub.tencentmaas.com/plan/v3/models",
    quirks: { preserveCacheControl: true },
  },
  transports: [
    {
      format: "openai",
      baseUrl: "https://tokenhub.tencentmaas.com/plan/v3/chat/completions",
      auth: { combined: true, header: "Authorization", scheme: "bearer" },
    },
    {
      format: "claude",
      baseUrl: "https://tokenhub.tencentmaas.com/plan/anthropic/v1/messages",
      headers: { ...CLAUDE_API_HEADERS },
      auth: { combined: true, header: "x-api-key", scheme: "raw", anthropicVersion: true },
      thinkingFormat: "claude-adaptive",
    },
  ],
  // Model IDs are the ones the official plan docs list for the two personal
  // series as of 2026-12 (cloud.tencent.com/document/product/1823/130060).
  // Ids already announced offline are left out; custom models via providerAlias
  // cover anything the platform rotates in later.
  models: [
    { id: "tc-code-latest", name: "Auto" },
    { id: "glm-5.4", name: "GLM 5.4" },
    { id: "glm-5.3", name: "GLM 5.3" },
    { id: "glm-5.3-flash", name: "GLM 5.3 Flash" },
    { id: "glm-5.2", name: "GLM 5.2" },
    { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
    { id: "kimi-k3", name: "Kimi K3" },
    { id: "minimax-m4", name: "MiniMax M4" },
    { id: "minimax-m3.1-flash", name: "MiniMax M3.1 Flash" },
    { id: "minimax-m3", name: "MiniMax M3" },
    { id: "mimo-v2.6-flash", name: "MiMo V2.6 Flash" },
    { id: "deepseek-v4.1-flash-1017", name: "DeepSeek V4.1 Flash 1017" },
    { id: "deepseek-v4-pro-0813", name: "DeepSeek V4 Pro 0813" },
    { id: "step-5", name: "Step 5" },
    { id: "hy4", name: "Hy 4" },
    { id: "hy4-flash", name: "Hy 4 Flash" },
    { id: "hy3", name: "Hy 3" },
    { id: "hy3-preview", name: "Hy 3 Preview" },
    { id: "hy3-202608", name: "Hy 3 202608" },
  ],
};
