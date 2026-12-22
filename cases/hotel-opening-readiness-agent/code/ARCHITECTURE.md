# Qoder 定制产品 POC 统一架构

四个 POC 共享同一套 Agent 产品分层，并固定使用同一个部署基线：Qoder Agent SDK Local Runtime + Electron IPC。界面框架和业务能力可以不同，Runtime 与 Renderer 传输不再作为项目 Profile 分叉。

```text
业务界面
  → Electron Preload Agent Client
  → Electron IPC
  → Qoder Agent SDK Local Runtime Adapter
  → 业务上下文 / Skills / MCP / 受控工具
  → Agent Contract v1 流式事件
  → 可审阅的业务结果与产物
```

两套 Next.js 项目仍由本机应用服务提供页面和只读业务资源适配器，但 Qoder 查询、认证、取消和事件流都只在 Electron 主进程运行，不再暴露 HTTP Agent 接口。

## 必须保持一致的公共层

1. Renderer 不接触访问密钥、本机 Node 权限或未授权资源。
2. Electron Preload 只暴露 `agent.getStatus / run / cancel / onEvent` 等窄接口。
3. Runtime Adapter 在 Electron 主进程中负责 SDK 会话、取消、错误净化、工具权限和结果归一化。
4. `lib/agent/contract.mjs` 是公共协议源，版本为 `1.0`。
5. 状态统一返回 `protocolVersion / configured / connected / runtime / runtimeKind / transport / message / capabilities`，其中 Runtime 固定为 `qoder-agent-sdk-local`，传输固定为 `electron-ipc`。
6. 一次运行统一使用 `agent_context → agent_event* → result | error`。
7. 文本流统一使用 `agent_event` 的 `message.delta`；工具、Skill、MCP 和产物也通过 `agent_event` 扩展。
8. 高影响写入、外发、业务状态变更必须由宿主产品设置人工确认边界。
9. 每个项目统一提供 `npm test` 与 `npm run desktop:check`。
10. 桌面构建不得携带 `.env*`、访问密钥或本机认证文件。

## 四个产品实现

| 项目 | UI / Host | Runtime | 传输 | 业务扩展 | 主要产物 |
| --- | --- | --- | --- | --- | --- |
| `sdk-hotel-operations` | Next.js + Electron | SDK Local Runtime | Electron IPC | 酒店资源适配器 | 运营建议与沟通草稿 |
| `sdk-poc-hotel-opening` | Next.js + Electron | SDK Local Runtime | Electron IPC | 开业项目资源适配器 | 风险分析与行动建议 |
| `sdk-interior` | Vite + Electron | SDK Local Runtime | Electron IPC | 项目 MCP + ImageGen | 图片、版本谱系与项目纪要 |
| `sdk-law-firm` | Vite + Electron | SDK Local Runtime | Electron IPC | 律师 Skills + 法律 MCP | 分析、文书草稿与审计记录 |

Local Runtime 表示 SDK 会话由本机 Electron 主进程创建和管理，不使用 Cloud Agent API。Qoder 模型推理仍需要访问 Qoder 服务；“本地”不代表离线模型。

## 目录职责

```text
app/                         产品界面与交互
electron/                    桌面宿主、IPC Client 和安全边界
lib/agent/contract.mjs       四个项目一致的公共协议
lib/agent/protocol.mjs       Local Runtime + IPC 产品协议适配
lib/agent/*runtime*          Qoder Agent SDK Local Runtime Adapter
lib/agent/*resources*        资源检索与最小上下文组装
lib/agent/*mcp*              可选的业务 MCP 与权限策略
shared/                      可选的跨进程种子或共享数据
tests/                       协议、Runtime 与业务边界测试
```

## 产品扩展点

- 品牌、页面、导航和业务实体。
- 合成资源适配器、本机数据、远程 MCP、Skills 和 ImageGen。
- 工作流步骤、工具白名单、人工审批和产物归档方式。
- Next.js 或 Vite 等界面实现。

扩展点可以不同；Local Runtime、Electron IPC、公共协议、权限隔离、错误语义和验证入口不能由单个产品自行改写。
