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

<!--
  项目自有条目请追加在 ## Requirements 末尾，格式同上：
  ### Requirement: <名称> + SHALL 语句 + #### Scenario: + WHEN/THEN 列表
-->
