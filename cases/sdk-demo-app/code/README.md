# Qoder Agent SDK 桌面演示台（sdk-demo-app）

基于 [`@qoder-ai/qoder-agent-sdk`](https://docs.qoder.com/zh/cli/sdk)（锁定 1.0.62）构建的 Electron 桌面演示应用，用于日常教学与对外宣讲：在一个应用里交互式演示 SDK 的查询、流式输出、工具注册与审批、Hooks、进程内 MCP、会话管理、BYOK 与控制面 API，并内置扩展（Skills / Plugins / MCP 配置）管理与市场。

三块主界面：

- **工作台**：真实凭据驱动的多轮会话，流式渲染、工具调用条目、逐次工具审批（30 秒超时默认拒绝）、模型切换、会话恢复/回退/中断。
- **场景**：八课剧本化课程，逐步讲解 + 真实执行，每步附示例代码与 API 注解，支持手动/自动播放、失败重试。
- **检查器**：SDK 原始消息时间线（类型/方向/API 来源标注、过滤、步骤关联）、NDJSON 落盘与导出；PAT 等敏感字段在 tap 层统一脱敏。

## 环境要求

- macOS（arm64/x64）、Node.js ≥ 20（验证于 Node 24）
- `npm install` 会执行 SDK postinstall，从网络下载 bundled CLI（约 190MB）到 `node_modules/@qoder-ai/qoder-agent-sdk/dist/_bundled`；离线环境可用 `QODER_SKIP_DOWNLOAD=1 npm install` 跳过（此时应用仍可安装，但 daemon 启动会因缺少 CLI 失败，需本机另有 qodercli 或显式配置路径）。

## 安装与运行（开发态）

```bash
cd cases/sdk-demo-app/code   # 本目录
npm install
npm run dev                  # 启动 Electron 开发态
npm run dev -- -- --remote-debugging-port=9222   # 附带 CDP 端口，供 Playwright 探针/自动化
```

常用脚本：

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | electron-vite 开发态（主进程热重启、渲染进程 HMR） |
| `npm run build` | 编译 main/preload/renderer 到 `out/` |
| `npm test` | vitest 单测（服务层、注册表、场景引擎等） |
| `npm run typecheck` | main + renderer 两侧 TS 类型检查 |
| `npm run test:e2e` | 八课真实凭据端到端（借用本机 CLI 登录态） |
| `npm run dist` | 打包 macOS dmg + zip（见「打包与分发」） |
| `npm run dist:dir` | 仅产出未压缩 .app（快速冒烟用） |

## 认证配置

工作台「认证设置」支持两种凭据：

- **PAT（access token）**：保存为别名，用于日常演示；
- **服务账号（service account key）**：服务账号形态演示。

安全边界：

- 凭据保存时经 Electron `safeStorage` 加密写入 `userData/credentials.enc`（0600）；渲染进程只看到别名与种类，永不见明文；
- 凭据仅随 `startDaemon()` 传给 SDK，绝不写入消息检查器、NDJSON 日志或导出文件（tap 层对 PAT/authorization 字段脱敏）；
- 凭据无效或解密失败时，界面给出明确错误，不静默回退。

## 八课清单与预计配额消耗

场景目录内置八课（定义于 `scenarios/`，能力清单见 `scenarios/CAPABILITIES.md`），全部使用真实凭据端到端执行。以下为按默认模型粗估的单次完整播放 token 消耗（课程提示都很短，随模型与复述风格浮动；`byok` 课不发起 LLM 查询）：

| # | 课程 | 步骤数 | 粗估消耗 |
| --- | --- | --- | --- |
| 1 | 快速上手（quick-start） | 2（查询 + 续接） | ~1k |
| 2 | 流式输出（streaming） | 2（流式统计） | ~1k |
| 3 | 工具与权限（tools-permissions） | 4（三模式 × 工具调用） | ~4k |
| 4 | Hooks（hooks） | 2（拦截 + 放行） | ~2k |
| 5 | MCP（mcp） | 2（add / multiply） | ~2k |
| 6 | 会话管理（session-management） | 5（建立/枚举/历史/fork/回退） | ~6k |
| 7 | BYOK（byok） | 3（目录/提供商/校验） | 校验 API 调用，无 LLM 消耗 |
| 8 | 控制与中断（control-interrupt） | 4（换模型/中断/停止） | ~4k |

整套八课一遍约 20k tokens 量级；重复播放时工具与权限、Hooks 两课的截图效果最稳定。

## 投屏演示建议

- 窗口默认 1440×900、最小 1024×640；投屏时建议全屏前置，讲代码注解时展开右侧检查器，讲输出时折叠；
- 场景用「自动播放」（步间约 1.5 秒停顿）可无键盘演示；单步需要停留讲解时切「手动」；
- 工具与权限课先在检查器里提前勾选 `canUseTool` 类型过滤，审批请求事件（含 mcp_call 包装下的真实工具名）会实时高亮；
- 结束前用检查器「导出」落一份 NDJSON，可当场打开给听众看原始消息结构（已脱敏）。

## 自定义场景指南

场景是数据驱动 JSON：应用启动时加载内置 `scenarios/` 与用户目录 `userData/scenarios/`，新增定义无需改代码；`tests/unit/scenario-loader.test.ts` 断言了校验规则。

```jsonc
{
  "id": "my-demo",              // 唯一，目录内重复 id 报错
  "title": "我的演示",
  "goal": "教学目的",
  "apis": ["query()"],           // 覆盖的 SDK API 清单
  "steps": [
    {
      "id": "step-1",
      "title": "第一步",
      "narration": "讲解文案",
      "module": "run-query-step", // 必须是内置步骤模块名
      "params": { "prompt": "……", "summary": "……" },
      "maxTurns": 3,              // 步级轮次预算
      "code": "// 展示的代码片段",
      "annotations": [ { "token": "query(", "text": "注解说明" } ]
    }
  ]
}
```

要点：

- `module` 只能引用应用内置的步骤模块（`src/main/sdk/scenario/modules/` 注册表）：`run-query-step`、`streaming-step`、`tools-permission-step`、`hooks-demo-step`、`mcp-calculator-step`、`session-management-step`、`byok-step`、`control-interrupt-step`；场景文件内的代码片段只做展示，不被执行（安全边界）；
- 课程执行在隔离会话 + 沙箱目录 `userData/demo-sandbox/<scenario-id>/` 中进行，逐次询问路径下未预置裁决的工具调用立即拒绝（剧本化演示确定性跑完；工作台则为 30 秒超时询问）；
- 注解 token 要求与代码片段匹配，`npm test` 中有对应断言。

## 打包与分发

```bash
npm run dist        # electron-builder：release/ 下产出 dmg + zip
npm run dist:pkg    # 在 arm64 产物上再出 pkg 安装包（桌面快捷方式；安装完成即清除应用隔离属性）
```

- 配置见 `electron-builder.yml`：无 Developer ID 证书，`mac.identity: "-"` 对 `.app` 做 ad-hoc 完整签名（含 `_CodeSignature/CodeResources` 封签）；不可设为 `null`——那样只剩链接器给主二进制的裸 ad-hoc 签名，经浏览器下载带隔离属性后 Gatekeeper 会报「已损坏」且只能本机重新签名才能用；不做公证，dmg/zip 形态首次启动未获放行时在「系统设置 → 隐私与安全性 → 仍要打开」；
- SDK bundled CLI（约 190MB）经 `extraResources` 解包拷贝到 `Contents/Resources/_bundled`（asar 内二进制无法 spawn），并从 asar 中剔除避免体积翻倍；打包态 daemon 启动时显式传入该路径；
- 场景与市场定义分别拷贝到 `Resources/scenarios` 与 `Resources/marketplace`；
- 冒烟：`npm run dist:dir` 后直接运行 `release/mac-arm64/Qoder SDK Demo.app`，验证窗口、daemon 就绪与 IPC 桥（`SDK_DEMO_IPC_PROBE=1` 启动可在 stdout 看到 `{"pong":"pong","nodeLeak":false}`）。

## 数据与安全

- 应用数据全部位于 `~/Library/Application Support/sdk-demo-app/`：`credentials.enc`（加密凭据）、`logs/*.ndjson`（消息检查器数据，PAT 已脱敏）、`demo-sandbox/`（场景沙箱）、`mcp-config.json`（MCP 配置，密钥字段加密存储）；
- 市场仅分发随应用内置的可信商品（`marketplace/catalog.json`），安装落点为 plugin 安装 API、用户级 SKILL.md 复制与本地 MCP 配置库；
- 审批与决策安全默认：逐次询问 30 秒无响应自动拒绝；查询中断时未决审批立即以拒绝结案。