// 阿里云百炼 Token Plan — subscription keys on token-plan.cn-beijing.maas.aliyuncs.com.
// OpenAI-compatible "compatible-mode" lane + Anthropic-compatible lane (same
// layout as QwenCloud/Alibaba token-plan hosts). Token-plan subscription keys
// only: pay-as-you-go Bailian keys (sk- on dashscope endpoints) belong to a
// custom OpenAI-compatible node instead.
//
// `uiAlias` is only a display badge: the dashboard advertises models as
// `<uiAlias>/<model>`, but prefix resolution (ALIAS_TO_PROVIDER_ID) maps only
// id / alias / aliases. The uiAlias must therefore also appear in `aliases`
// (same as qwencloud's "qc") — otherwise `<uiAlias>/<model>` requests reach the
// executor with the bare uiAlias, miss PROVIDERS, and fall back to openai.
// Quota polling: features.usage + services/usage/bailian.js (console gateway
// /tokenplan/personal/api/v2/usage).
import { CLAUDE_API_HEADERS } from "../shared.js";

export default {
  id: "bailian",
  priority: 119,
  alias: "bailian",
  aliases: [
    "bl",
    "dashscope",
    "ali-bailian",
    "qwen-bailian",
  ],
  uiAlias: "bl",
  display: {
    name: "阿里云百炼 Token Plan",
    icon: "cloud",
    color: "#FF6A00",
    textIcon: "BL",
    website: "https://bailian.console.aliyun.com",
    notice: {
      text: "阿里云百炼 Token Plan 订阅（token-plan.cn-beijing.maas.aliyuncs.com）。仅支持 Token Plan 订阅 key；按量付费 key 请改用自定义 OpenAI 兼容节点。余量查询：可在添加连接时填写云厂商 AK/SK，或在配额卡片补填；未填时回退部署环境 .env（BAILIAN_ACCESS_KEY_ID / BAILIAN_ACCESS_KEY_SECRET，阿里云 RAM AccessKey，需百炼读权限）。",
      apiKeyUrl: "https://bailian.console.aliyun.com/?apiKey=1",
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
  // 余量查询走 console 网关（RAM AccessKey 签名），与推理用的 sk- key 无关，凭据按
  // 连接独立保存于 providerSpecificData；未填时回退部署环境 .env。字段键必须与
  // services/usage/bailian.js 读取的 providerSpecificData 键逐字一致。
  usageCredential: {
    title: "余量查询凭据",
    prompt: "余量查询需要阿里云 RAM AccessKey（需百炼读权限），与推理用的 sk- key 无关。可在此按连接填写；未填时回退部署环境 .env（BAILIAN_ACCESS_KEY_ID / BAILIAN_ACCESS_KEY_SECRET）。",
    fields: [
      {
        key: "accessKeyId",
        label: "AccessKey ID",
        placeholder: "LTAI...",
        secret: false,
        required: true,
      },
      {
        key: "accessKeySecret",
        label: "AccessKey Secret",
        placeholder: "阿里云 RAM AccessKey Secret",
        secret: true,
        required: true,
      },
    ],
  },
  transport: {
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions",
    validateUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/models",
    quirks: { preserveCacheControl: true },
  },
  transports: [
    {
      format: "openai",
      baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions",
      auth: { combined: true, header: "Authorization", scheme: "bearer" },
    },
    {
      format: "claude",
      baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic/v1/messages",
      headers: { ...CLAUDE_API_HEADERS },
      auth: { combined: true, header: "x-api-key", scheme: "raw", anthropicVersion: true },
      thinkingFormat: "claude-adaptive",
    },
  ],
  models: [
    { id: "auto", name: "Auto" },
    { id: "qwen4-max", name: "Qwen4 Max" },
    { id: "qwen3.8-max", name: "Qwen3.8 Max" },
    { id: "qwen3.8-flash", name: "Qwen3.8 Flash" },
    { id: "qwen3.7-max", name: "Qwen3.7 Max" },
    { id: "qwen3.7-plus", name: "Qwen3.7 Plus" },
    { id: "qwen3.6-flash", name: "Qwen3.6 Flash" },
    { id: "glm-5.4", name: "GLM 5.4" },
    { id: "glm-5.3", name: "GLM 5.3" },
    { id: "glm-5.2", name: "GLM 5.2" },
    { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
    { id: "deepseek-v4-pro-0813", name: "DeepSeek V4 Pro 0813" },
    { id: "deepseek-v4-flash-0731", name: "DeepSeek V4 Flash 0731" },
    { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
    { id: "deepseek-v4.1-flash-1017", name: "DeepSeek V4.1 Flash 1017" },
    { id: "decision-model", name: "Decision Model" },
    { id: "decision-model-preview", name: "Decision Model Preview" },
  ],
};
