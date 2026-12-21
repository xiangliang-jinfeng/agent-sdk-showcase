# 初始场景课（八课）能力清单

八课合计覆盖 Quick Start、流式输出、工具与权限、Hooks、MCP、会话管理、BYOK、控制与中断八类能力。
每课验证标准：dev 或打包态端到端执行通过，检查器可见其消息、代码注解与执行行为一致。

| # | 课程（场景 id） | 能力类别 | 覆盖的 SDK API | 端到端验证 |
|---|---|---|---|---|
| 1 | 快速上手（`quick-start`） | Quick Start | `startDaemon()`、`accessToken()`、`query()`、`resume` | [x] 两步骤查询 + 续接（真实凭据 e2e 通过） |
| 2 | 流式输出（`streaming`） | 流式输出 | `query()`、`includePartialMessages`、`stream_event`（text_delta） | [x] 增量统计步骤（真实凭据 e2e 通过） |
| 3 | 工具与权限（`tools-permissions`） | 工具与权限 | `tool()`、`createSdkMcpServer()`、`options.mcpServers`、`options.canUseTool` 三模式 | [x] 自动批准/允许列表/逐次询问（批准+拒绝）四步（真实凭据 e2e 通过） |
| 4 | Hooks（`hooks`） | Hooks | `options.hooks`、`PreToolUse`、`HookCallback`、`permissionDecision` | [x] 拦截拒绝 + 放行两步（真实凭据 e2e 通过） |
| 5 | MCP（`mcp`） | MCP | `createSdkMcpServer()`、`tool()`、`options.mcpServers` | [x] add/multiply 两次工具调用（真实凭据 e2e 通过） |
| 6 | 会话管理（`session-management`） | 会话管理 | `listSessions()`、`getSessionMessages()`、`forkSession()`、`query.rewind()` | [x] 建立/枚举/历史/fork 续问/回退五步（真实凭据 e2e 通过） |
| 7 | BYOK（`byok`） | BYOK | `daemon.getModels()`、`daemon.getByokConfig()`、`daemon.validateByokModel()` | [x] 目录/提供商/校验三步（真实凭据 e2e 通过） |
| 8 | 控制与中断（`control-interrupt`） | Steering / 中断 / 停止任务 | `query.setModel()`、`query.interrupt()`、`options.abortController` | [x] 建立会话/换模型（含验证轮）/中断/停止四步（真实凭据 e2e 通过） |

说明：

- 表格「端到端验证」的 `[x]` 表示结构验证（定义加载、模块注册、注解 token 与代码一致、播放 UI 可见）与
  真实查询链路 e2e 均已通过。真实凭据 e2e 由 `tests/e2e/lessons.e2e.test.ts` 承担
  （`npm run test:e2e`）：经 `qodercliAuth()` 借用本机 CLI 登录态（真实账号），逐课执行全部步骤，
  并在检查器 NDJSON 中断言关键行为——流式 `text_delta` 增量、工具调用往返与三模式审批、hooks 决策、
  fork/rewind 结果、setModel 验证轮、api_key 不落日志等。
- 八课定义文件位于 `apps/sdk-demo-app/scenarios/`，由 `scenario-loader` 统一校验；
  能力清单由 `tests/unit/lessons.test.ts` 断言（每类能力至少一课覆盖、八个场景全部可加载）。
