# Hotel AI Workspace · Agent SDK 架构

本项目直接使用 Qoder Agent SDK 的内置 Worker Runtime。推荐使用 Electron 桌面版，也支持通过本机浏览器运行同一套能力。

```text
业务界面
  ├─ Browser → Next.js Route Handler → NDJSON
  └─ Electron → Preload Agent Client → IPC
                         ↓
              酒店资源适配器 / 权限边界
                         ↓
          Qoder Agent SDK query() + WorkerTransport
                         ↓
        SDK init / stream_event / assistant / result
                         ↓
                 Agent Contract v1
                         ↓
          运行轨迹、回答、用量、人工确认
```

## 安全边界

1. Agent SDK 默认复用本机 `qodercli login` 状态；也可以由服务端或 Electron 主进程读取 `QODER_PERSONAL_ACCESS_TOKEN`。
2. 浏览器只调用 `/api/agent/status`、`/api/agent/resources` 和 `/api/agent/run`，不会获得访问密钥。
3. 状态接口只检查认证方式、SDK 包与内置 Worker 是否完整，不通过额外管理 API 读取账号资源。
4. 每次运行先由服务端检索最小业务上下文，再交给 Agent SDK；页面不能自行扩大数据权限。
5. SDK 配置 `tools: []`、`permissionMode: "dontAsk"`，不会向模型暴露文件、Shell、搜索或写入工具。
6. 对客发送、权益承诺、房态、价格、补偿、付款、第三方预订和业务系统写入必须保留人工确认。
7. 桌面安装包继续排除 `.env*`、访问密钥与本机认证文件。

## Agent Contract v1

页面不依赖 SDK 原始消息格式。Runtime Adapter 统一输出：

```text
agent_context
  → agent_event(run.started / sdk.session / run.ready / message.delta / sdk.status ...)
  → result | error
```

公共状态字段：

- `runtime`: `qoder-agent-sdk`
- `runtimeKind`: `sdk`
- `transport`: `worker`
- `capabilities`: streaming、human approval 等；当前宿主未开放 SDK 工具写入

`sdk.session` 来自 SDK 的 `system/init`，携带本次 Session ID、模型、Runtime 版本与 Worker 传输标识。`message.delta` 来自 `stream_event` 的 `text_delta`；最终 `result` 携带 SDK 耗时、轮次、模型、Credits 与用量。

## Session 策略

- 一次用户提问创建一个独立 SDK Session，便于在产品界面审阅每次模型运行。
- `persistSession: false` 让会话保持临时状态，不写入本地可恢复会话记录。
- 连续协作所需的最近对话由宿主显式加入下一轮上下文。
- 页面只展示最近一次运行的 Session ID，不把 Session 当作业务系统权限凭据。
- 浏览器通过 `AbortController` 取消 NDJSON 请求，Electron 通过受限 IPC 取消同一个 Runtime 任务；两者最终都会中止 SDK 查询。

## 数据资源

当前四个资源适配器为：酒店业务队列、PMS 宾客档案、酒店运营知识库、Agent 技能库。它们全部读取合成 Demo 数据，并按当前问题筛选后加入 Agent SDK 上下文。

这里刻意区分两件事：

- SDK Worker、Session、流式消息和模型回答是真实能力。
- 酒店数据连接当前是服务端 Demo Adapter，不应声称已经接入真实 PMS、CRM 或 SDK MCP。

未来接入线上数据时，可以把 Adapter 替换为受控 API 或 SDK MCP Server；页面和 Agent Contract 不需要改写。

## Runtime 配置

`lib/agent/agent-sdk-runtime.mjs` 只使用 SDK 公共接口：

- `qodercliAuth()`：默认复用本机 `qodercli login` 登录状态。
- `accessTokenFromEnv()`：存在服务端 PAT 时从环境变量读取，作为替代认证方式。
- `query()`：创建一次实际 Agent 查询。
- `WorkerTransport.default`：运行安装包自带 Worker Runtime。
- `includePartialMessages: true`：接收可实时展示的文字增量。
- `persistSession: false`：不保留可恢复会话。
- `tools: []`：禁止模型调用本地或外部工具。

没有额外 HTTP 管理 API、事件流兼容补丁或远端会话 Console 依赖。

## 目录职责

```text
app/page.tsx                      产品界面与 Agent SDK 运行可视化
app/agent-client.ts               Browser HTTP 与 Electron IPC 双通道
app/api/agent/*                   服务端状态、资源与流式任务接口
lib/agent/contract.mjs            公共事件协议
lib/agent/protocol.mjs            Agent SDK Runtime Profile
lib/agent/agent-sdk-runtime.mjs   SDK 生命周期与消息归一化
lib/agent/resources.ts            资源选择与上下文组装
electron/                         可选桌面宿主
tests/                            协议、Runtime 与打包安全测试
```
