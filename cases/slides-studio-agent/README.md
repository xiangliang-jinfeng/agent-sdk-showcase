# Slides 素材库与演示文稿组装 Agent

- 行业：通用
- 客户类型：做成自己的产品
- 阶段：可演示
- 用到的 SDK 能力：自定义工具、自定义提示词、会话管理、运行护栏、无头集成
- 客户：无，自研示例
- 代码：见同目录 [code/](code/)
- 找谁问：见仓库维护者
- 更新：2026-08-17

> 设计与售前团队导入 PPTX 或 HTML 后，Agent 将页面重建为可检索的结构化素材，并按任务检索、调整和组装成可下载的自包含 HTML Slides。

## 客户的活是什么

设计、售前和方案团队积累了大量 PPTX 与 HTML 演示材料。要做一套新方案时，通常需要逐份打开旧文件、寻找合适页面、复制内容、统一样式、调整顺序，再检查文字是否可编辑、页面是否完整以及播放方式是否一致。

难点在于既要复用已有视觉资产，又不能把每页简单截图后拼接。素材需要按整套和单页建立索引，文字与元素保持可搜索、可选择和可编辑；涉及页面正文或网页研究时，还要明确哪些内容可以交给 Agent。

## 用 SDK 搭了什么

- **输入**：用户导入的 PPTX 或 HTML、本机素材库中的页面 ID 与标签、组装顺序、目标视觉风格，以及用户给 Agent 的编辑或研究要求。
- **Agent 自己做的事**：调用受限工具检查 PPTX、转换为结构化 HTML5 并验证没有整页截图；检索所选素材，规划页面顺序，按需统一为 Qoder 视觉风格，并在明确要求时执行有限网页研究、增加页面或修改选中页面文本。
- **产出**：可按整套或单页检索的 Slides 素材库、可视化编辑后的页面，以及支持键盘和触控翻页、搜索概览、页码与进度条的自包含 HTML Slides。
- **交回人工**：把选中页面的正文发送给 Agent 前需要用户确认；删除整套素材、清除编辑、采用研究内容和下载最终结果都由用户在界面中决定。

## 用到了哪些 SDK 能力

- **自定义工具**：提供 PPTX 检查、结构化 HTML5 转换、无截图验证、素材选择、网页检索、风格转换、新增页面和局部文字修改等 MCP 工具。
- **自定义提示词**：要求 Agent 以工具返回的素材清单为准，输出保守且可执行的组装计划，并区分原样复用、统一风格和经确认的文案调整。
- **会话管理**：导入转换与组装任务分别建立 SDK Session，记录运行状态和 Session ID；任务支持取消并按不同工作流设置轮次与超时。
- **运行护栏**：仅开放当前工作流的工具白名单，禁用 Bash、文件读写、通用 WebFetch/WebSearch 和子 Agent；网页研究只能通过受限工具执行。
- **无头集成**：本地 Runner 与 Electron 主进程承载 Agent SDK 和文件处理，页面通过本机接口使用能力；桌面运行时隔离浏览器权限并限制网络请求。

## 现在什么状态

Electron 桌面版和本机浏览器版均已跑通，当前使用 `@qoder-ai/qoder-agent-sdk` 1.0.21 系列。PPTX/HTML 导入、结构化 HTML5 重建、整套与单页索引、标签检索、可视化编辑、Agent 组装、Qoder 风格转换、HTML 播放壳和 HTML-only 导出均已实现。

素材、预览、运行结果和配置默认保存在本机；项目不依赖 Sites、Cloud Agents、D1、R2 或云端任务队列。桌面安装包目前使用本机签名，面向其他 Mac 分发前仍需配置 Apple Developer ID 签名与公证。

## 怎么跑起来

推荐使用 Electron 桌面版。需要 Node.js 22.13 或更高版本，并已安装 Qoder CLI。

```bash
git clone https://github.com/xiangliang-jinfeng/agent-sdk-showcase.git
cd sdk-slides-studio
npm install
cp .env.example .env.local
qodercli login
npm run desktop
```

首次启动前，需要在不会提交的 `.env.local` 中配置本机演示文稿运行时。如果通过 Codex 桌面版准备环境，先让 Codex“加载工作区依赖”，再按下面的对应关系填写返回路径：

- `RUNTIME_NODE` ← `Node.js executable`。
- `RUNTIME_NODE_MODULES` ← `Node.js packages`。
- `RUNTIME_BIN_DIR` ← `Override binaries`。

这三个值必须使用当前机器上的真实路径；不要复制其他人的绝对路径。没有 Codex bundled runtime 时，需要提供包含演示文稿处理依赖的等价本机运行时。Runner 默认复用 `qodercli login`，也可以改用仅保存在 `.env.local` 中的 `QODER_PERSONAL_ACCESS_TOKEN`。

如果只想在浏览器查看界面和本机素材库，可以运行：

```bash
npm run local
```

然后打开 [http://localhost:3000](http://localhost:3000)。完整的 PPTX 转换与 Agent 编排仍需要上述运行时配置。验证项目可运行：

```bash
npm test
```

## 边界与备注

- 示例素材和演示内容为自研 Demo，不包含真实客户数据。
- PPTX 可以保留源文件中已有的图片，但转换结果禁止使用整页截图代替结构化 Slide。
- 只有用户明确要求修改文案并在界面确认后，选中页面的必要文本才会交给 Qoder Agent；PPTX、图片和其他页面继续留在本机。
- 网页研究必须由用户明确要求，并通过受限的搜索与页面读取工具执行；研究结果仍需用户核对。
- 当前组装结果只导出自包含 HTML，不提供 PPTX 导出。
- 源码继续在独立仓库维护，案例库只保留案例说明和代码链接。
