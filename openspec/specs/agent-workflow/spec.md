# agent-workflow Specification

<!--
  本文件是 openspec/specs/agent-workflow/spec.md 的团队基线模板，
  由 miaosoft-zcode-plugin 的 agent-workflow 技能维护。
  项目可在 ## Requirements 末尾追加自己的条目（追加约束可以，放宽不行）。
  格式遵循 OpenSpec 约定：## Purpose + ## Requirements，每条 Requirement 带 SHALL 语句，
  且至少一个 #### Scenario:（WHEN/THEN 列表）。
-->

## Purpose

规定 AI 代理在本仓库实施变更的工作流：分支策略、提交粒度、实施方式、
前置调研、代码审核、验收标准与决策记录。任何 AI 代理开工前必须读本规范；
本规范是项目内工作流问题的最终裁决依据。

## Requirements

### Requirement: 开工前读取规范
任何 AI 代理在开始本项目的开发工作前 SHALL 读取本规范。

#### Scenario: 会话开始首个任务
- **WHEN** AI 代理在本项目开始第一个开发任务
- **THEN** 先读取 `openspec/specs/agent-workflow/spec.md` 再动手实施

### Requirement: 批次分支策略
每一个批次 SHALL 从主干（`master`；若仓库默认主干为 `main`，则以 `main` 为准）创建一个特性分支，批次内的所有提交都落在这个分支上，不得直接在主干上开发。

#### Scenario: 开始一个新批次
- **WHEN** 一个批次的开发工作开始
- **THEN** 从主干最新状态切出 `feat/<批次名>` 特性分支，并切换到该分支工作

### Requirement: 会话工作区隔离（worktree）
每个会话 SHALL 在本会话专属的 git worktree 中工作：开工即 `git worktree add` 从主干挂载，在其中切特性分支并完成全部实施与提交；不得在可能被其他会话（AI / 人工）共用的主工作区中切分支或提交。特性分支 push（或合入主干）后 SHALL 立即 `git worktree remove` 清理本会话 worktree，不留残留。

#### Scenario: 多会话并行开发
- **WHEN** 同一仓库可能存在多个并行会话（其他 AI 代理或人工）
- **THEN** 本会话开工即建立独立 worktree 并在其中工作，主工作区的分支位置与未提交改动保持原样

#### Scenario: 共享工作区出现他人 WIP
- **WHEN** 当前工作区中存在不属于本任务的改动或未跟踪文件
- **THEN** 停止任何整仓暂存（`git add -A` / `git add .`），只以显式文件清单暂存本任务文件，并向用户提示存在并行会话

#### Scenario: 分支推送之后
- **WHEN** 本会话的特性分支已 push（或已合入主干）
- **THEN** 立即 `git worktree remove` 清理本会话 worktree，不残留废弃目录

### Requirement: 单任务单提交
每个任务 SHALL 对应恰好一个 commit，一个 commit 不得混合多个不相关任务的逻辑；提交信息由 `/commit` 按 Conventional Commits 生成。

#### Scenario: 完成一个任务
- **WHEN** 一个任务的改动通过验收线
- **THEN** 用 `/commit` 生成提交信息并提交，commit 只包含该任务的改动

#### Scenario: 改动混合了多个任务
- **WHEN** 待提交的改动包含多个不相关任务的逻辑
- **THEN** 先拆分为多个 commit，再逐个提交

#### Scenario: 暂存本任务文件
- **WHEN** 为提交暂存改动
- **THEN** 使用显式文件清单（`git add <files>`），不得 `git add -A` / `git add .` 整仓暂存——未跟踪与已修改文件可能属于并行会话的 WIP

### Requirement: 专家代理实施
涉及多文件或复杂逻辑的实施 SHALL 由专家子代理携带完整任务说明整体完成，不得逐文件手工修补。

#### Scenario: 多文件功能实现
- **WHEN** 一个任务需要修改三个以上文件，或涉及不熟悉的实现模式
- **THEN** 派出一个子代理一次性完成整个任务的实施，而不是主代理逐文件编辑

### Requirement: 子专家代码完整单测覆盖
专家子代理产出的实施代码 SHALL 附带完整单元测试，覆盖正常路径、边界条件与异常分支；单元测试 SHALL 随该任务的 commit 一同提交。缺失对应单测的子专家产出视为任务未完成，不得通过验收。

#### Scenario: 派出专家子代理实施
- **WHEN** 一个任务由专家子代理完成实施
- **THEN** 产出包含覆盖正常/边界/异常路径的完整单元测试，随任务 commit 一同提交并计入验收

#### Scenario: 子专家产出缺少单测
- **WHEN** 子专家完成的代码没有完整单元测试覆盖
- **THEN** 视为任务未完成，要求补齐测试并重新走验收线

### Requirement: 未知领域先调研
对不熟悉的技术领域，代理 SHALL 先启动只读调研代理收集事实，再决定实施方案。

#### Scenario: 遇到不熟悉的依赖或平台
- **WHEN** 任务涉及代理不熟悉的库、平台或协议
- **THEN** 先派只读调研代理产出事实摘要，基于事实设计实施方案

### Requirement: 缺陷根修止损
同一缺陷的第 2 次修复仍未收敛（症状未消除或验收未通过）时，代理 SHALL 停止继续打补丁，先派只读调研代理完成根因分析并产出事实摘要，再基于根因实施修复。

#### Scenario: 第二次修复仍未收敛
- **WHEN** 同一缺陷的第二次修复后问题仍然存在或验收不通过
- **THEN** 停止直接修补，派只读调研代理产出根因事实摘要，基于根因重新设计修复

### Requirement: 提交前简化审核
每个任务的代码改动 SHALL 在提交前完成 `/simplify` 审核并应用修复；未完成 `/simplify` 的任务不得提交 commit。纯文档改动豁免。

#### Scenario: 任务验收通过
- **WHEN** 任务的 check / test / lint 全部通过
- **THEN** 运行 `/simplify` 审核本任务改动并应用修复，完成后再提交

#### Scenario: 未审核就想提交
- **WHEN** 准备 `/commit` 时本任务改动尚未经过 `/simplify`
- **THEN** 先停下执行 `/simplify` 并应用修复，再回到提交流程

### Requirement: 验收线
一个任务 SHALL 仅在 check 零错误、测试全绿、lint 通过三项全部满足时视为完成；项目未配置的检查项视为跳过。

#### Scenario: 运行验收检查
- **WHEN** 实施完成，运行项目的 check / test / lint 命令
- **THEN** 已配置的检查项全部通过才允许提交；任一失败则继续修复

### Requirement: 定案实时入册
实施过程中产生的每一个定案 SHALL 在定案当时写入本规范，并随当前任务的 commit 一同提交，不得留到批次收尾补记。

#### Scenario: 产生技术定案
- **WHEN** 实施中确定了技术选型、接口约定或取舍
- **THEN** 立即在本规范中记录该定案并随当前任务提交

### Requirement: 新增供应商的前缀解析
在 `open-sse/providers/registry/` 新增供应商时，其 `uiAlias` SHALL 同时写入 `aliases`，并 SHALL 附带断言 `resolveProviderAlias` 解析结果的单测。

前缀解析（`ALIAS_TO_PROVIDER_ID`）只收录 `id` / `alias` / `aliases`，不收录 `uiAlias`；而面板以 `<uiAlias>/<model>` 的形式展示模型。`uiAlias` 缺席 `aliases` 时，带前缀的请求会以裸别名进入 executor，查不到供应商后静默回退到 openai。

#### Scenario: 注册带 uiAlias 的供应商
- **WHEN** 新增的注册表条目设置了 `uiAlias`
- **THEN** 同一取值出现在 `aliases` 中，且单测对 `id` / `alias` / `uiAlias` / `aliases` 的每一项断言 `resolveProviderAlias` 解析到该供应商

### Requirement: 上游请求的网络路径
供应商的余量/探测请求 SHALL 经 `proxyAwareFetch`（或 `open-sse/services/usage/shared.js` 的 `fetchWithTimeout`）发出；SHALL NOT 为单个供应商引入 DNS/IP 缓存、直连缓存 IP 或改用全局 `fetch` 的回退路径——这些路径会绕过连接级代理设置。

#### Scenario: 上游解析或连接失败
- **WHEN** 余量查询的上游请求抛出网络错误
- **THEN** 返回带 cause 链的错误消息，交由调用方按既定刷新周期重试

### Requirement: EasyTier 子进程的安全边界
EasyTier（easytier-core）子进程 SHALL 满足以下安全边界：RPC 门户仅绑定 127.0.0.1（RPC 无鉴权，`easytier-cli node` 会回传含密钥的完整配置）；网络密钥 SHALL 经子进程环境变量（ET_NETWORK_NAME / ET_NETWORK_SECRET / ET_PEERS）传递，SHALL NOT 出现在 argv（`ps` 可见）；子进程环境变量 SHALL 为最小集合（PATH 与 ET_*），SHALL NOT 继承 9router 的 process.env；子进程输出写入 logTail / 日志前 SHALL 经密钥脱敏；状态接口 SHALL 只挑选安全字段，SHALL NOT 透传 `node.config` 原文或其他含密钥的原始 CLI 输出。errorCode 取值限于 not_installed / invalid_config / start_failed / permission_denied / start_timeout / exited / rpc_unavailable / stop_failed。enabled 网络的启动恢复 SHALL 在服务进程启动时触发（`src/instrumentation.js` 的 nodejs 分支，Next.js 服务启动钩子），SHALL NOT 依赖首次渲染面板页面（经 VPN 直连的 API-only 服务器不会渲染页面）；`initializeApp` 中的调用保留为兜底，`restoreOnBoot` SHALL 对同一管理器实例单次生效（存档 pid 在子进程存活后就是活子进程，二次触发会误杀运行中的网络）。跨 bundle 身份：Next.js 按入口分别打包服务端代码（instrumentation 与各 route 是不同的模块实例），本包内跨路由边界的错误 SHALL NOT 用 `instanceof` 判型，SHALL 用结构化判别（`name === "EasytierError"` 且 `code` 为字符串）。停止清理 SHALL 挂在进程 `exit` 事件上并在 `src/instrumentation.js` 注册：Next 自带的 SIGTERM 处理器注册在前并终结于 `process.exit()`，后注册的页面级清理钩子不会执行，而 `exit` 钩子在任何 `process.exit` 路径上都同步运行（本包 SHALL NOT 自行注册 SIGTERM/SIGINT 监听器，避免改变无其他处理器环境下的默认终止行为）。

#### Scenario: 拼装启动参数与子进程环境
- **WHEN** manager 启动 easytier-core
- **THEN** `--rpc-portal` 绑定 127.0.0.1，密钥只存在于子进程环境变量，argv 与状态响应均不含密钥，环境变量不含 JWT_SECRET 等宿主密钥

#### Scenario: 服务重启后的网络恢复
- **WHEN** 服务器进程启动且存档配置 enabled=true
- **THEN** `src/instrumentation.js` 在 nodejs 分支触发 `restoreOnBoot()`，无需渲染任何面板页面；instrumentation 与 initializeApp 兜底的重复触发是幂等的，且管理器已持有存活子进程时跳过孤儿清理

#### Scenario: 子进程输出包含密钥
- **WHEN** easytier-core 的 stdout/stderr 输出中出现网络密钥或 TOML 的 network_secret 配置行
- **THEN** 写入环形缓冲（logTail，最多 40 行）前已被替换为 `***`

#### Scenario: 容器缺少 NET_ADMIN 导致无法执行
- **WHEN** spawn easytier-core 抛出 `error.code === "EPERM"`（二进制带 file capabilities 但容器未加 `cap_add NET_ADMIN`）
- **THEN** 状态置为 `error` 且 `errorCode` 为 `permission_denied`，消息固定提示需要创建 TUN 设备的权限；其余 spawn 错误仍为 `start_failed`

### Requirement: EasyTier 接口的鉴权归类
`/api/easytier` SHALL 加入 `dashboardGuard.js` 的 `ALWAYS_PROTECTED`，SHALL NOT 加入 `LOCAL_ONLY_PATHS`（节点需经 VPN 访问本路由功能，接口必须可经 VPN 调用）；变更类接口（start / stop / config）SHALL 在携带请求体时要求 `Content-Type: application/json`，否则以 415 拒绝，防止跨源表单 CSRF。

#### Scenario: 未登录但 requireLogin=false
- **WHEN** 未携带仪表盘 JWT 与 CLI token 的请求访问 `/api/easytier/*`
- **THEN** 返回 401，即使 `requireLogin === false`

#### Scenario: 经 VPN 的合法会话
- **WHEN** 来自非环回地址的请求携带有效仪表盘 JWT 或 CLI token
- **THEN** 放行（不做 local-only 限制）

### Requirement: EasyTier 节点形态与中继地址规范化
EasyTier 节点 SHALL 以 `--no-listener` + `--disable-upnp` 启动（已验证：经共享中继仍可被任意成员访问），IP 采用 `--dhcp` 或静态 `--ipv4`；日志级别固定 `--console-log-level warn --file-log-level off`（INFO 会打印含密钥的完整 TOML 配置）。用户提交的中继地址 SHALL 规范化为 scheme 加 host 加端口的统一形式：缺协议头时补 `tcp://`；端口必填（1–65535）；合法 scheme 为 tcp/udp/ws/wss/wg/quic；丢弃路径/查询/哈希，大小写不敏感去重，最多 16 条。

#### Scenario: 提交缺协议头的中继地址
- **WHEN** 用户提交 `relay.example.com:1100`
- **THEN** 规范化为 `tcp://relay.example.com:1100` 后保存并下发

#### Scenario: 提交缺端口或非法 scheme 的地址
- **WHEN** 用户提交 `tcp://host`（无端口）或 `ftp://host:1100`
- **THEN** 校验失败并返回统一的地址格式错误消息

### Requirement: 内置供应商的运行时开关
操作员 SHALL 可以在仪表盘关闭任意内置供应商。开关状态 SHALL 存于设置数据的 `disabledProviders`（规范化供应商 id 的字符串数组），SHALL NOT 新建 kv scope（kv 的其余 scope 不在 `exportDb`/`importDb` 的备份范围内，设置数据在）。判定 SHALL 经共享函数 `isProviderDisabled(providerId)` 并以**规范化后的供应商 id** 为准，SHALL NOT 以别名为准（`parseModel` 与 `resolveProviderId` 使用两套不同的别名表）；读取 SHALL 做防御性处理（非字符串数组一律视为"无关闭"），SHALL NOT 抛异常。开关接口 SHALL 为 `PUT /api/providers/disabled`（请求体 `{ provider, disabled }`），SHALL 加入 `dashboardGuard.js` 的 `ALWAYS_PROTECTED`（`/api/*` 的默认拒绝仅在开启登录时生效：`isAuthenticated` 在 `requireLogin === false` 时恒为真；谁能关闭供应商属运维决策，关闭即对全体使用者拒绝服务，故即使免登录也必须携带仪表盘会话或 CLI token），携带请求体时 SHALL 要求 `Content-Type: application/json`。

关闭的语义 SHALL 为"不再为该供应商提供推理服务，也不产生发往它的后台流量"：
- 请求入口 SHALL 在选择凭据之前拒绝：覆盖 `selectProviderCredentials`（`src/sse/services/auth.js`，凭据选择的唯一汇聚点）以及绕过它的免密钥分支（图片 / 语音合成 / 语音识别 / 视频 / 搜索 / 抓取各 handler 的 noAuth 分支）与直接调用 `resolveProviderId` 的 handler（search / fetch）；判定 SHALL 位于 `fallbackToClaudeOAuth` 改写之后（以最终的 `modelInfo.provider` 为准）。拒绝结果 SHALL NOT 用 `null` 表达"已关闭"：`null` 的既有含义是"未配置连接"，search / fetch 遇到 `null` 会转去借用凭据兜底供应商的密钥（`credentialFallback`），已关闭的供应商绝不能走到那一步。
- 拒绝 SHALL 返回 HTTP 404 与消息 `Provider "<id>" is disabled by the operator`，SHALL NOT 使用 403（403 在 `ERROR_TYPES` 中对应 `permission_error` / `insufficient_quota`，会把客户端引向"找密钥 / 换套餐"的错误方向；404 与"无可用凭据"的既有语义一致——该模型只是不被提供）。注：组合故障转移 `checkFallbackError` 对 403 与 404 的分类相同（均为 `shouldFallback`），二者在这一点上无差别；已关闭供应商的连接不会被冷却，是因为拒绝发生在凭据选择之前、账号循环从不执行，与状态码取值无关。
- 模型列表（`/v1/models`、`/v1/models/info`、`/v1beta/models`、`/api/models`）SHALL 过滤掉已关闭供应商的模型，**包括指向它的自定义模型**（`customModels` 按 `providerAlias` 归属）。
- 能力适配与智能选路的硬编码默认模型（`capacityAdapter.js` 的 `oc/mimo-v2.6-flash-free`、`systemoneRouter.js` 的 `oc/jev-1.13-free`）指向已关闭供应商时 SHALL 跳过，避免每次请求多一跳必然失败的尝试。
- 批量测试（`test-batch`）、后台令牌刷新、配额自动探测 SHALL 跳过已关闭的供应商。
- 运维手动触发的单连接测试 SHALL 保留（关闭后仍需验证密钥有效性，属运维操作而非服务）。

界面：SHALL 复用提供商列表卡片既有的"禁用提供商"开关，SHALL NOT 新增控件或文案。该开关 SHALL 对有连接的供应商显示（保持既有语义：批量改连接 `isActive`），并额外对无连接的内置免密钥（`noAuth`）供应商显示，此时它写入供应商开关（`PUT /api/providers/disabled`）；自定义兼容节点无连接时 SHALL NOT 显示该开关。供应商已被运营开关关闭时，该开关 SHALL 写运营开关（而非连接 `isActive`），使有连接的供应商同样可以重新启用。

#### Scenario: 关闭免密钥的免费供应商
- **WHEN** 操作员关闭 `opencode`，随后客户端请求 `oc/deepseek-v4.1-flash-free`
- **THEN** 返回 404 与 `Provider "opencode" is disabled by the operator`，不选择凭据、不向 opencode.ai 发出请求

#### Scenario: 以别名操作开关
- **WHEN** 操作员以别名 `oc` 调用开关接口关闭供应商
- **THEN** 设置中保存规范化 id `opencode`，`oc/…` 与 `opencode/…` 两种写法的请求均被拒绝

#### Scenario: 已关闭供应商的模型与自定义模型
- **WHEN** `opencode` 已关闭，且 `customModels` 中存在 `providerAlias: "oc"` 的自定义模型
- **THEN** `/v1/models`、`/api/models` 与仪表盘模型选择器均不列出该供应商的任何模型（含该自定义模型）

#### Scenario: 组合中含已关闭供应商的成员
- **WHEN** 组合包含已关闭供应商的成员与未关闭供应商的成员
- **THEN** 已关闭成员被跳过，请求由未关闭成员处理，已关闭供应商的连接不被标记为不可用

#### Scenario: 默认能力适配模型指向已关闭供应商
- **WHEN** 请求需要视觉能力且请求的模型不具备，而默认适配模型 `oc/mimo-v2.6-flash-free` 的供应商已关闭
- **THEN** 不把该适配模型加入候选，请求按其余候选处理

#### Scenario: 未登录访问开关接口
- **WHEN** 未携带仪表盘 JWT 与 CLI token 的请求访问 `GET` 或 `PUT /api/providers/disabled`
- **THEN** 返回 401，即使 `requireLogin === false`

#### Scenario: 携带会话访问开关接口
- **WHEN** 来自非环回地址的请求携带有效仪表盘 JWT 或 CLI token
- **THEN** 放行（接口需经 VPN 可用，不做 local-only 限制）

#### Scenario: 开关接口收到非 JSON 请求体
- **WHEN** 请求携带请求体但 `Content-Type` 不是 `application/json`
- **THEN** 返回 415，开关状态不变


### Requirement: 腾讯云 TokenHub Token Plan 供应商
`open-sse/providers/registry/tencent-tokenhub.js` SHALL 注册腾讯云 TokenHub Token Plan 个人版（id `tencent-tokenhub`）：OpenAI 通道 `https://tokenhub.tencentmaas.com/plan/v3/chat/completions`，Anthropic 通道 `https://tokenhub.tencentmaas.com/plan/anthropic/v1/messages`，连接测试探测 `GET /plan/v3/models`（valid = `res.ok`）。推理只接受套餐订阅 key（sk-tp-）；按量付费 key 属于自定义 OpenAI 兼容节点。sk-tp- key 不能查询余量：余量 SHALL 通过腾讯云标准云 API `DescribeTokenPlanPersonalPackage`（tokenhub.tencentcloudapi.com，Version 2026-03-22，Region ap-guangzhou，TC3-HMAC-SHA256 签名）以 `ProductType=personal`（通用）与 `personal-hunyuan`（Hy）各查询一次，凭证取 `TENCENT_SECRET_ID` / `TENCENT_SECRET_KEY`（env 或 providerSpecificData 覆盖）；未购买系列按缺失处理，不得让另一系列报错。

#### Scenario: sk-tp- key 推理、云 API 查余量
- **WHEN** 连接使用 sk-tp- key 发起对话，或轮询余量
- **THEN** 推理走 /plan/v3（OpenAI）或 /plan/anthropic（Claude）通道；余量查询以云 API 密钥 TC3 签名调用 DescribeTokenPlanPersonalPackage，不把 sk-tp- key 发往 tokenhub.tencentcloudapi.com

#### Scenario: 单系列未购买
- **WHEN** 账号只持有通用套餐（ProductType=personal-hunyuan 返回 unpurchased 等非生效状态）
- **THEN** 只生成通用套餐的配额卡片，整体查询不报错

#### Scenario: 未配置云 API 密钥
- **WHEN** 运行环境与 providerSpecificData 均无 TENCENT_SECRET_ID / TENCENT_SECRET_KEY
- **THEN** 余量接口返回提示消息（要求配置云 API 密钥），不发起网络请求

### Requirement: 火山引擎 Ark Token Plan 供应商
`open-sse/providers/registry/volcengine-ark-plan.js` SHALL 注册火山引擎 Ark Token Plan（id `volcengine-ark-plan`）：OpenAI 通道 `https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions`，Anthropic 通道 `https://ark.cn-beijing.volces.com/api/plan/anthropic/v1/messages`，模型列表经 models 路由抓取 `/api/plan/v3/models`，连接测试按 ark/byteplus 规则（valid = 状态码不在 {401, 403}）探测网关。Plan 网关的 key 与编码网关（api/coding，volcengine-ark）不通用，双向 401。余量查询：features.usage + services/usage/volcengineArkPlan.js 对控制面 `POST https://ark.cn-beijing.volcengineapi.com/?Action=GetAFPUsage&Version=2024-01-01` 以火山引擎 V4（HMAC-SHA256）签名调用，仅支持 IAM Access Key 鉴权（VOLCENGINE_ACCESS_KEY_ID / VOLCENGINE_ACCESS_SECRET_KEY 或连接级 accessKeyId / accessSecretKey）——推理用的 ARK API Key 无法读取余量。返回 PlanType 与 AFPFiveHour / AFPDaily / AFPWeekly / AFPMonthly 四个滚动窗口（Quota/Used 为 AFP 绝对值字符串，时间戳为 epoch 毫秒）；Quota=0 表示该窗口不适用（静默跳过，不渲染 0% 卡片）；与 Ark 控制台及参考实现一致，仅展示 5 小时 / 本周 / 本月窗口，AFPDaily（视觉/语音模型的独立日额度线）不展示。

#### Scenario: 错误网关的 key
- **WHEN** 用 api/coding 的 key 访问 plan 网关（或反向）
- **THEN** 连接测试返回 401 判为无效 key，提示 Invalid API key

#### Scenario: 模型列表抓取
- **WHEN** 用户在连接上刷新模型列表
- **THEN** models 路由调用 createOpenAIModelsConfig(/api/plan/v3/models) 抓取，静态注册表列表仅作兜底

#### Scenario: AK/SK 查余量、窗口语义
- **WHEN** 轮询 volcengine-ark-plan 余量
- **THEN** 以 IAM AK/SK V4 签名调用 GetAFPUsage（SK 可能以 base64 padding "==" 结尾，须整体读取）；生成 5 小时 / 本周 / 本月三张卡片，Quota=0 的窗口跳过，AFPDaily 不生成卡片；未配置 AK/SK 时返回提示消息且不发起请求（ARK API Key 查不了余量）


### Requirement: API 密钥独立管理页
API 密钥管理 SHALL 作为独立菜单页 `/dashboard/api-keys`（导航项 "API Keys"，位于 "Endpoint" 之后）存在，端点页 SHALL 不再管理密钥：`EndpointPageClient` SHALL 移除密钥卡片、新建/编辑密钥弹窗以及全部密钥专用的状态、处理函数与导入（`keys`、`visibleKeys`、`showAddModal`、`newKey*`、`createError`、`editKey`/`editName`/`editNote`/`editLimits`/`editError`、`handleCreateKey`、`handleDeleteKey`、`handleToggleKey`、`handleUpdateKeyAccess`、`handleEditKey`、`handleSaveKeyEdit`、`toggleKeyVisibility`、`fetchKeys` 等），SHALL 保留端点卡片、本地/隧道/Tailscale/EasyTier 行与隧道安全告警。"Require API key" 开关与其安全告警 SHALL 随密钥管理迁移到密钥页：状态行 SHALL 随开关状态变化（开启显示保护提示、关闭显示暴露提示），远程主机且开关关闭时 SHALL 显示既有的 `SecurityWarning`。新建密钥 SHALL 单步完成（名称 + 备注 + 限额字段同屏），成功后 SHALL 自动在列表中显示新密钥明文（POST 返回的 `id` 加入显示集合）并以通知反馈，SHALL NOT 再弹出"仅此一次"复制弹窗。列表 SHALL 提供按名称或备注的大小写不敏感搜索与状态筛选（全部/启用/暂停/受限，带实时计数，筛选逻辑 SHALL 为可单测的纯函数 `filterApiKeys`）；行操作（编辑、暂停/恢复、删除）与显示/复制 SHALL 恒可见（SHALL NOT 依赖悬停显示）；暂停、删除、限制访问 SHALL 沿用既有确认弹窗模式。新增用户可见文案 SHALL 进入全部 34 个字典（zh-CN/zh-TW 为真实中文）。

#### Scenario: 端点页不再出现密钥管理
- **WHEN** 用户打开 `/dashboard/endpoint`
- **THEN** 页面仅包含端点卡片（本地/隧道/Tailscale/EasyTier）与安全告警，无密钥列表、无新建/编辑密钥弹窗；侧边栏显示 "Endpoint" 与独立的 "API Keys" 两项

#### Scenario: 单步创建并自动显示新密钥
- **WHEN** 用户在 `/dashboard/api-keys` 填写名称（与可选备注、限额）并创建
- **THEN** 请求为一次 `POST /api/keys`（携带 `name` 与 `note`），成功后弹窗关闭、列表刷新，新密钥在列表中立即以明文显示并可复制，同时弹出成功通知

#### Scenario: 搜索与状态筛选
- **WHEN** 用户输入关键词并选择 "Paused" 筛选
- **THEN** 列表仅显示名称或备注包含该关键词（大小写不敏感）且 `isActive === false` 的密钥；无匹配时显示"无匹配"空态（区别于完全无密钥的空态）

#### Scenario: 恒可见的行操作与确认
- **WHEN** 用户查看任意密钥行（宽屏表格或窄屏卡片）
- **THEN** 显示/复制、编辑、暂停/恢复开关与删除按钮均直接可见（不依赖 hover）；暂停与删除分别弹出确认框，限制访问复用既有确认流程

### Requirement: 重置密钥用量
API 密钥管理页 SHALL 为设置了限额的密钥提供"重置用量"操作：行操作区（仅当 `key.limit` 存在时）显示 `restart_alt` 图标按钮（aria-label 与 title 均含可翻译的 "Reset usage" 与密钥名），点击后沿用既有确认弹窗模式（标题 "Reset usage"，subject 为密钥名，文案 "Usage for this key is counted from now on. Past requests stay in the usage history."），确认后 `POST /api/keys/[id]/reset-usage`。重置 SHALL 以标记实现：`apiKeys` 表新增可空的 `usageResetAt` 列（新版本化迁移，不改动旧迁移；`SCHEMA_VERSION` 同步 +1），`resetApiKeyUsage(id)` 只盖时间戳，SHALL NOT 删除任何 usageHistory 记录；`getApiKeyPeriodUsage` 的有效起算点 SHALL 取"周期起点"与 `usageResetAt` 中较晚者（标记在未来时按现在起算，用量为 0；reset 为 never 时仅以标记为起点）；所有计算密钥已用量的调用方（GET /api/keys 的 limitStatus 与 /v1 的限额闸口 `checkKeyLimits`）SHALL 传入该标记，重置后闸口立即放行。路由 SHALL 返回与 GET /api/keys 每行相同结构的 limitStatus，且与其他 /api/keys 路由一样处于 dashboard 鉴权（/api/* 默认拒绝）之后。新增用户可见文案 SHALL 进入全部 34 个字典（zh-CN/zh-TW 为真实中文）。

#### Scenario: 超限密钥重置后立即恢复
- **WHEN** 一个密钥本月已用超过其限额（/v1 返回 429），用户在密钥页点击"重置用量"并确认
- **THEN** 路由盖下 `usageResetAt = now` 并返回 `used: 0`、`blocked: false` 的 limitStatus；同一密钥的下一次 /v1 请求不再被限额闸口拦截；usageHistory 中的历史记录原样保留

#### Scenario: 按钮仅在设有限额时出现
- **WHEN** 用户查看密钥行操作区
- **THEN** 仅有 `limit` 的密钥显示重置按钮；无限额密钥不显示；点击后先弹确认框，确认才发起 POST 并用响应中的 limitStatus 原地更新该行用量条（无需整页刷新）

#### Scenario: 标记晚于周期起点时按标记起算
- **WHEN** 密钥限额为月度周期且 `usageResetAt` 位于本月内、晚于月初
- **THEN** 周期用量只统计时间戳晚于标记的记录；标记早于周期起点（如上月盖的标记）时按月初起算；reset 为 never 时仅以标记为起算点

### Requirement: 请求详情的请求者列
Usage → Details 标签页 SHALL 增加 "Requester" 列，紧随 "Model" 列之后（表头、单元格与加载/空态行的 colSpan 9→10）。请求者 SHALL 为请求时刻 API 密钥名称的快照（`buildRequestDetail` 增加 `apiKeyName: base.apiKeyName ?? null`），SHALL NOT 存储原始密钥；`open-sse/handlers/chatCore.js` 及其所有 detail 写入路径（nonStreamingHandler、streamingHandler 的初始与完成写入、sseToJsonHandler 的 ctx）SHALL 传入该名称。名称解析 SHALL 由 `apiKeysRepo.getApiKeyName(key)` 提供（按原始密钥做进程内缓存，TTL 约 60 秒，缓存 SHALL 有条目上限、永不无界增长；密钥未知或未发送时返回 null 并缓存未命中）。request-details API SHALL 在红action（删除 request/providerRequest/providerResponse/response 载荷）的同时保留 `apiKeyName` 元数据；单元格有值时以 font-medium、max-w-[160px] 截断并带完整 title 显示，为 null 时显示弱化的 "—"。新增文案 SHALL 进入全部 34 个字典（zh-CN "请求者"，zh-TW "請求者"）。

#### Scenario: 详情行显示请求者
- **WHEN** 一个携带有效 API 密钥的请求被记录到请求详情
- **THEN** Details 表的 Requester 列显示该密钥的名称快照（不是密钥本身，也不是 id）；无密钥（requireApiKey 关闭且未发送）或未知密钥的请求该列显示 "—"；API 响应中 request/response 等载荷仍为 `{ redacted: true }` 而 `apiKeyName` 正常返回

#### Scenario: 名称与密钥解耦
- **WHEN** 用户重命名或删除一个 API 密钥
- **THEN** 已存储的请求详情保留请求时刻的名称快照不变；解析器缓存约 60 秒后过期，新请求记录新名称；原始密钥永远不出现在 requestDetails 存储或 API 响应中

#### Scenario: 列位置与布局
- **WHEN** 用户打开 Usage → Details 标签页
- **THEN** Requester 表头紧随 Model 之后、Provider 之前；加载中与空态行 colSpan 为 10，覆盖全部列

### Requirement: 连接级配额查询凭据
token-plan 类供应商（bailian、tencent-tokenhub、volcengine-ark-plan）的余量查询凭据（云厂商 AK/SK，与推理用的 sk- key 无关）SHALL 按连接保存于该连接的 `providerSpecificData`，字段键 SHALL 与对应配额查询器（open-sse/services/usage/ 下 bailian.js / tencentTokenhub.js / volcengineArkPlan.js）读取的 `providerSpecificData` 键逐字一致（bailian：accessKeyId / accessKeySecret；tencent-tokenhub：secretId / secretKey；volcengine-ark-plan：accessKeyId / accessSecretKey）。凭据 SHALL 为 write-only：任何 GET 响应 SHALL NOT 回显已存值。供应商注册表 SHALL 以 `usageCredential` 声明该凭据（title、prompt、fields，secret 字段标 secret），声明经 `buildProviderEntry` 原样透传进 AI_PROVIDERS；添加连接弹窗（AddApiKeyModal）与配额卡片（ProviderLimits）SHALL 均提供填写入口（弹窗在 API Key 输入框下方渲染声明字段，仅并入已填写的键；卡片头部在声明存在时常驻"编辑凭据"按钮，复用 UsageCredentialModal，空值保留已存值）。未填写时查询器 SHALL 回退部署环境 .env（BAILIAN_ACCESS_KEY_ID / BAILIAN_ACCESS_KEY_SECRET、TENCENT_SECRET_ID / TENCENT_SECRET_KEY、VOLCENGINE_ACCESS_KEY_ID / VOLCENGINE_ACCESS_SECRET_KEY）。

#### Scenario: 两个连接分属两个云账号时各自显示自己的配额
- **WHEN** 同一供应商（如 bailian）配置两个连接，连接 A 的 providerSpecificData 存有云账号 A 的 AK/SK，连接 B 存有云账号 B 的 AK/SK
- **THEN** 配额查询器分别用各自连接的 AK/SK 签名查询，两张配额卡片显示各自云账号的余量，不再共用 .env 里全局一份凭据

#### Scenario: 声明字段键与查询器读取键保持一致
- **WHEN** 注册表 usageCredential.fields 的键集合与查询器源码中 `providerSpecificData?.<key>` 读取的键集合被回归测试比对
- **THEN** 三个供应商两集合均相等；键不匹配（会静默回退 .env、使按连接凭据失效）时测试失败

#### Scenario: 未填凭据回退部署环境 .env
- **WHEN** 一个连接的 providerSpecificData 中未存配额查询凭据（添加时留空、卡片未补填）
- **THEN** 查询器回退对应 .env 变量；两者皆缺时配额卡片返回引导文案与"补填凭据"空态而非报错

### Requirement: API 密钥表格的列定义与密钥弹窗
API 密钥管理页（宽屏表格）SHALL 采用 8 列网格：Name | Key | Limit（上限）| Reset（重置）| Used（已用）| Access | Created | Actions，表头行与数据行 SHALL 使用同一 ROW_GRID、同样的 `items-center` 对齐（表头 `py-2.5`、数据行 `py-3`），除名称单元格（可含备注与徽标）外各数据单元格 SHALL 为单行 `whitespace-nowrap`。密钥列 SHALL 只显示短形式（原始密钥前 3 字符 + 末 4 字符，如 `sk-9f2a`），SHALL NOT 在表格行内展示完整密钥，SHALL NOT 提供行内复制按钮；行内眼睛按钮 SHALL 打开共享 `Modal` 弹窗（标题含可翻译的 "Show API key" 与密钥名，正文以等宽 `select-all break-all` 显示完整原始密钥，提供「复制」与「关闭」按钮）——这是用户查看明文密钥的唯一入口；创建成功 SHALL NOT 自动弹出该弹窗。原 Status 列 SHALL 拆分为：上限（限额数值与周期，无限额显示 translate("Unlimited")）、重置（下一次自动重置日期，reset 为 never 或无限额显示「—」，到期日红字提示保留在上限单元格内）、已用（`本周期已用量 / 本周期内重置次数`，本周期未重置显示 `-`，已用达上限红色、达 `KEY_LIMIT_WARN_RATIO` 琥珀色）；原 KeyLimitMeter 进度条 SHALL 移除，KeyLimitBadge 与 Paused 徽标 SHALL 移到名称单元格。重置次数 SHALL 随"重置用量"按周期累计：`apiKeys` 表新增 `usageResetCount INTEGER DEFAULT 0` 与 `usageResetPeriodKey TEXT`（新版本化迁移；`SCHEMA_VERSION` 同步 +1），`resetApiKeyUsage` 写入标记时按周期键（`limitPeriodBounds(reset, now).start.toISOString()`，reset 为 never 时恒为字符串 `"never"`）累计；`keyLimitStatus` SHALL 仅当存储的周期键等于当前周期键时输出 `resetCount = usageResetCount`，否则输出 0（进入新周期自动归零，无需定时任务）；/v1 限额闸口 `checkKeyLimits` 行为 SHALL NOT 改变。新增文案 SHALL 进入全部 34 个字典（zh-CN/zh-TW：「上限」「重置」「已用」，"Reset" 复用既有条目）。

#### Scenario: 表格只露短形式，明文只在弹窗
- **WHEN** 用户查看任意密钥行并点击密钥旁的眼睛按钮
- **THEN** 表格中只出现 `sk-` + 末 4 位的短形式，没有行内复制按钮；弹窗显示完整原始密钥并可用「复制」按钮复制，「关闭」关闭弹窗；创建新密钥后不自动弹窗，只有成功通知

#### Scenario: 三列数字替代进度条
- **WHEN** 一个密钥设了每月 $10 上限、本周期已用 $3.20 且重置过 2 次；另一个密钥无限额
- **THEN** 前者上限列显示 `$10.00 / 每月`、重置列显示下次重置日期、已用列显示 `$3.20 / 2`（达 80% 转琥珀、达 100% 转红）；后者三列显示「无限 / — / 无限」；两种布局都不再渲染 KeyLimitMeter 进度条

#### Scenario: 重置次数跨周期自动归零
- **WHEN** 一个密钥在本周期重置 2 次（usageResetCount = 2、periodKey 为本周期起点）后日历进入下一周期
- **THEN** 无需任何定时任务，GET /api/keys 返回的 limitStatus.resetCount 即为 0；用户在新周期内再次重置后计数从 1 重新累计；reset 为 never 的密钥计数持续累计且周期键恒为 `"never"`

### Requirement: GLM 重置卡的展示与手动使用
GLM（`glm` / `glm-cn`，仅体系 A：bigmodel.cn / z.ai 发放、API key 可操作的控制面）的额度跟踪 SHALL 在用量查询时顺带查询重置卡列表（与用量请求并行），且重置卡查询失败 SHALL NOT 影响额度展示（失败时结果置空/缺省）。卡片经 `/api/usage/[connectionId]` 原样透传给前端；手动使用一张重置卡 SHALL 走独立路由（`POST /api/usage/[connectionId]/reset-glm`），服务端 SHALL 先调 list 接口核对该卡确实在对应桶里且可用（available 且未过期）才调用上游 /use，`grantType` SHALL 从 list 原样带回；使用是**不可逆消耗**，前端 SHALL 先经确认弹窗（说明类型、不可逆、当前已用百分比），成功后强制刷新额度。卡片过期判定：`expireTime`（无时区）按 UTC 解析，早于等于当前时间即视为不可用，无论接口 `available` 取值。该路由位于 `/api/*` 下，受仪表盘鉴权 deny-by-default 规则保护（测试锁定）。

#### Scenario: 卡查询失败不影响额度
- **WHEN** 重置卡 list 请求网络失败或返回业务错误（code != 200）
- **THEN** 用量响应仍包含 plan 与 quotas，响应中不含 resetCards（或为 null），前端额度表格照常渲染

#### Scenario: 服务端核对拦截失效卡
- **WHEN** 客户端提交的 recordId 不在 list 对应桶中、或已用/已过期
- **THEN** 路由返回 400 且不调用上游 /use

#### Scenario: 确认后成功使用
- **WHEN** 用户在确认弹窗中确认使用某类型重置卡
- **THEN** 前端选取该类型中最早到期的可用卡，POST reset-glm（带 resetType / recordId / grantType），服务端核对通过后调 /use（requestId 为 UUID），成功返回 `{ success: true }` 并强制刷新额度

### Requirement: 配额跟踪器的固定 9Router API 密钥卡片
配额跟踪器页面（`ProviderLimits`）SHALL 在连接卡片网格的第一个位置渲染一张固定的「9Router API 密钥」卡片（`GatewayKeysCard`，`md:col-span-2` 跨两列），其位置 SHALL NOT 受 provider 筛选、账号筛选、「即将过期优先」排序或分页影响。卡片数据 SHALL 来自 `GET /api/keys` 返回的 `limitStatus`（只展示 `limitStatus.limit` 存在的密钥），SHALL 在页面首次加载时拉取一次，并 SHALL 在与连接额度相同的统一刷新入口（`refreshAll`：手动刷新按钮 + 自动刷新定时器）重新拉取，且该拉取 SHALL NOT 阻塞（不 `await`）、SHALL NOT 并入按连接工作的 `fetchQuota`。每行展示：密钥名（带 Paused / Limit reached / Expired 徽标）、`role="progressbar"` 进度条（`ratio >= 1` 红、`>= KEY_LIMIT_WARN_RATIO` 琥珀、否则主色）、「已用 数值 / 本周期重置次数（0 显示 -）」、「上限 数值 / 周期 · 重置日期 · 有效期至」；空态分支 SHALL 覆盖无密钥（含跳转 `/dashboard/api-keys` 的「管理密钥」入口）与全部无限额两种，底部 SHALL 常驻「管理密钥」链接。所有 Tailwind 类名 SHALL 为完整字符串字面量（不得在类名字符串内 `${}` 插值）；新增文案 SHALL 进入全部 34 个字典（zh-CN/zh-TW 中文，只追加不重排），并附 `tests/unit/gateway-keys-card.test.js`（纯函数行为测试 + 源码断言）。

#### Scenario: 固定卡片不受筛选与分页影响
- **WHEN** 用户切换 provider 筛选、账号筛选、开启 expiring-first 或翻到第 2 页
- **THEN** 「9Router API 密钥」卡片仍渲染在网格第一个位置、跨两列，内容不变

#### Scenario: 随统一刷新更新
- **WHEN** 用户点击「刷新全部」按钮或自动刷新定时器触发 `refreshAll`
- **THEN** 密钥数据与连接额度同批重新拉取（不互相阻塞），卡片上的已用/进度条随之更新；页面首次加载也拉取一次

#### Scenario: 有限额密钥的行内展示
- **WHEN** 一个密钥设了每月 $10 上限、本周期已用 $3.20 且重置过 2 次；另一个密钥无限额；第三个密钥超限
- **THEN** 卡片副标题汇总「N 个密钥 · M 个有限额」；有限额行显示已用 `$3.20 / 2`、上限 `$10.00 / 每月`、下次重置日期与进度条（32%），超限行带红色「已达限额」徽标且进度条红色；无限额密钥不出现在列表中，仅计入「个密钥无限制」汇总

### Requirement: 配额跟踪器的全屏模式
配额跟踪器页面（`ProviderLimits`）SHALL 在「自动刷新」按钮与「刷新全部」按钮之间渲染一个全屏切换按钮（仅当 `document.fullscreenEnabled` 时渲染，带 `aria-pressed`，图标 `fullscreen` / `fullscreen_exit`，文案 `Fullscreen` / `Exit fullscreen`，小屏只显示图标）。点击 SHALL 请求浏览器全屏（`document.documentElement.requestFullscreen()`，拒绝时静默）并派发 `quota-fullscreen-change` 事件；`DashboardLayout` SHALL 同时监听该事件与浏览器 `fullscreenchange`，全屏期间 SHALL 隐藏桌面侧边栏并放开内容的 `max-w-7xl` 居中限制（卡片网格铺满宽屏）。两处监听 SHALL 以 `document.fullscreenElement` 为准同步状态，事件声明与 DOM 实际状态不一致时以 DOM 为准，避免「已退出全屏但侧边栏仍隐藏」的卡死。退出路径 SHALL 覆盖：再次点击按钮、浏览器 Esc、离开 `/dashboard/quota` 路由（`ProviderLimits` 卸载时退出浏览器全屏并派发 `{active:false}`，`DashboardLayout` 在非配额路由重置状态）；退出后布局 SHALL 完全恢复（侧边栏与居中限制回来）。新增文案 SHALL 进入全部 34 个字典（zh-CN/zh-TW 中文，只追加不重排），并附 `tests/unit/quota-fullscreen.test.js`（纯函数 + 源码断言）。

#### Scenario: 进入并退出全屏
- **WHEN** 用户点击全屏按钮进入全屏，再点击一次退出
- **THEN** 浏览器进入全屏，桌面侧边栏隐藏、内容占满宽度；再次点击后退出浏览器全屏，侧边栏与居中限制恢复原样

#### Scenario: 浏览器层面退出
- **WHEN** 用户在全屏中按 Esc（浏览器触发 `fullscreenchange`）
- **THEN** 按钮状态、`DashboardLayout` 的侧边栏与内容宽度全部恢复，即使没有经过页面按钮

#### Scenario: 全屏中离开配额页面
- **WHEN** 用户在全屏状态下切换到其他路由
- **THEN** 浏览器全屏被退出、布局状态被重置，其他页面不会出现侧边栏被隐藏的残留

<!--
  项目自有条目请追加在 ## Requirements 末尾，格式同上：
  ### Requirement: <名称> + SHALL 语句 + #### Scenario: + WHEN/THEN 列表
-->
