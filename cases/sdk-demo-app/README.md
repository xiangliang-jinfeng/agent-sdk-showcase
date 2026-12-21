# Qoder Agent SDK 桌面演示台 · 八课交互式教学与消息检查器

- 行业：通用
- 客户类型：做成自己的产品
- 阶段：可演示
- 用到的 SDK 能力：自定义工具、权限回调、Hooks、会话管理、服务账号、内置工具
- 客户：无，自研示例
- 代码：见同目录 code/
- 找谁问：xiangliang-jinfeng
- 更新：2026-12-21

> 讲师要给客户讲清 Agent SDK 能做什么：在桌面应用里按八课剧本逐场景真实执行、每步对照代码注解，工作台用真实凭据对话，检查器把每条 SDK 原始消息摊开，还能现场从内置市场装一个插件或 Skill。

## 客户的活是什么

日常对外宣讲 Qoder Agent SDK，之前靠 PPT 加提前录好的视频：现场不能交互验证，客户看不到代码、也看不到 SDK 运行时的真实行为，「SDK 能做什么、API 怎么用」只能停在静态讲解。讲师真正需要的是：一套能当场改、当场跑、当场把底层消息摊开来对账的桌面演示工具——既能像 QODER 一样真实对话、调用工具，又能按剧本逐课拆解每个 SDK 能力的 API 用法，还要顺手讲清楚 SDK 怎么接入插件 / Skill / MCP 扩展生态。

## 用 SDK 搭了什么

- **输入**：八课剧本化场景（`scenarios/*.json`，每步带示例代码与 API 注解），或工作台里一句提示词 + 凭据（PAT / 服务账号）与模型选择
- **Agent 自己做的事**：应用用 Electron 承载，主进程负责 SDK daemon 生命周期与查询执行，渲染进程承载界面。场景引擎按步骤驱动真实 SDK 会话——`startDaemon` → `query()` → 流式 `stream_event` → 工具调用 → 会话管理 / 控制与中断 / BYOK / 进程内 MCP；工作台则是真实多轮对话
- **产出**：流式渲染的回复、工具调用与审批条目、每一步的示例代码与 API 讲解、检查器里的 SDK 原始消息时间线（类型/方向/API 来源标注、过滤、步骤关联）与 NDJSON 导出；扩展管理与市场里可现场装/卸 plugin、skill、MCP 配置
- **交回人工**：工具调用逐次询问（30 秒无响应自动拒绝）；场景步骤失败可重试；计划/审批类调用在界面上等人裁决后才继续

## 用到了哪些 SDK 能力

- **自定义工具 + 内置工具**：`tool()` + `createSdkMcpServer` 注册自定义工具并挂在进程内 MCP 服务器上，和内置工具混用；演示工具调用回路与结果回传
- **权限回调**：`options.canUseTool` 三模式（自动批准 / 逐次询问 / 自动拒绝），工作台默认逐次询问、30 秒超时默认拒绝
- **Hooks**：`options.hooks` 注册 `PreToolUse` 拦截，放行或拒绝，每次拦截事件写入检查器时间线
- **会话管理**：`listSessions` / `getSessionMessages` / `forkSession` / `Query.rewind`，工作台支持会话列表、继续、回退、中断与恢复
- **服务账号**：认证配置同时支持 PAT 与服务账号形态，凭据经 Electron safeStorage 加密存在本机 userData，渲染进程只见别名
- **流式与控制面**：`includePartialMessages` 增量流；`setModel` 中途换模型、`Query.interrupt()` 打断、`options.abortController` 停止任务；`getModels` / `getByokConfig` / `validateByokConfig` 演示 BYOK 目录与校验
- **扩展生态**：Plugins 走 SDK 顶层校验/安装/卸载/启停 API；MCP 支持 stdio/sse/http 配置、连接状态与宿主驱动 OAuth；Skills 为文件级增删改 + `reloadSkills` 刷新

## 现在什么状态

可演示：八课场景（快速上手 / 流式输出 / 工具与权限 / Hooks / MCP / 会话管理 / BYOK / 控制与中断）+ 工作台 + 检查器 + 扩展管理与离线市场均跑通，219 项单测全绿；macOS arm64 产出 dmg / zip / pkg 安装包（pkg 带桌面快捷方式，应用 userData 与开发态隔离）。代码仍在迭代，这里放的是 2026-12-21 快照。

## 边界与备注

- **安全边界**：PAT 等敏感字段在 tap 层统一脱敏，不出现于检查器与导出日志；凭据经 safeStorage 加密落盘 `userData/credentials.enc`；场景沙箱目录 `userData/demo-sandbox/<scenario-id>/`，权限默认比工作台更严格；BYOK 的 api_key 只出现在调用参数中，不写日志/摘要
- **如实标注的 SDK 边界**：市场是应用自建的离线目录（SDK 无市场 API，商品随应用分发）；Skills 无 SDK 增删改 API，管理=文件系统操作 + `reloadSkills`，新落盘的 Skill 下次会话才进入清单；MCP 运行时变更分会话级（`q.mcp.configureServers()` / `reloadServers()`）与 daemon 级（`daemon.mcp.editServers()`）两套语义
- **平台**：只适配 macOS，安装包仅 arm64（SDK bundled `qodercli` 是 arm64 二进制）；未做 Developer ID 签名与公证（ad-hoc 整包签名），首次启动需在「系统设置 → 隐私与安全性 → 仍要打开」放行
- **运行前提**：`npm install` 会拉 SDK 并下载 bundled CLI（约 190MB，离线可 `QODER_SKIP_DOWNLOAD=1` 跳过）；演示者需持有 Qoder 账号认证（PAT 或服务账号）
- 讲给客户时可以直接说：这就是一个用 SDK 最短路径搭出完整 Agent 桌面产品的参照实现，从 daemon 生命周期、流式、审批到扩展生态的接法都在代码里
