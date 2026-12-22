# 律枢统一架构

律枢只有一套产品界面、一套 Qoder Agent Runtime Adapter、一套律师 Skills、MCP 与 Agent Contract。Electron 是推荐的演示宿主，本机浏览器版复用同一套业务实现。

```text
Electron
业务界面 → Preload → IPC → Electron Main
                         ↓
                 Qoder Agent SDK Runtime
                         ↓
          SQLite CRM / 律师 Skills / 5 个 MCP / 审批
                         ↓
                 Agent Contract v1 事件流

本机浏览器
同一业务界面 → 同源 HTTP / NDJSON → Vite 本机服务
                                      ↓
                              同一套 Runtime 与能力
```

`http://127.0.0.1:3001` 由 Vite 的同源服务承载完整 HTTP/NDJSON 契约，会真实执行 Qoder Agent，不使用回答回放。

## 公共边界

1. 页面不读取环境变量、Webhook Token、MCP Token 或本机文件权限。
2. Agent 状态统一返回 `protocolVersion / configured / connected / runtime / runtimeKind / transport / capabilities`。
3. 每次运行统一发送 `agent_context → agent_event* → result | error`；文本增量使用 `message.delta`。
4. Electron 传输为 `electron-ipc`，本机网页为 `web-local-http`，两者最终都调用 `lib/agent/qoder-runtime.mjs` 和 `lib/agent/legal-mcp.mjs`。
5. 分析会话只能读取；文书写入必须由律师明确批准，并开启独立 drafting 会话。
6. 钉钉属于真实外发，必须再次确认；Webhook 仅保存在本机服务端环境中。
7. 访问密钥只在 Electron 主进程或本机 Node.js 服务中使用，不回传页面，不进入 Prompt、下载文件或 Git。
8. Qoder SDK Local Runtime 指 SDK 会话由当前宿主进程管理；模型推理仍需访问 Qoder 服务，不代表离线模型。

## 目录职责

```text
app/                              共用业务界面与浏览器桥
electron/                         Electron IPC 宿主
lib/agent/qoder-runtime.mjs       共用 Qoder Agent SDK Adapter
lib/agent/legal-mcp.mjs           5 个律师 MCP 与工具权限
lib/agent/local-api.mjs           本机网页同源业务接口
lib/agent/web-runtime-service.mjs 网页端并发、取消、审批与外发边界
lib/agent/workspace-store.mjs     本机 SQLite CRM
.qoder/skills/                    5 套律师工作方法（含全所工作检索）
```

## 数据策略

- Electron 与 3001 本机网页使用 SQLite，修改会持久化。
- 两个宿主共享相同的 CRM schema、Agent Contract、Skills、MCP、审批门和演示数据。
- 正式律所落地时可把演示 Store 替换为律所 API、数据库或远程 MCP，界面、Agent Contract 与审批边界保持不变。
