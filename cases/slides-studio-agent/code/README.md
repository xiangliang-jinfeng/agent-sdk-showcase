# Qoder Slides Studio · Slides 素材库与组装工作台

基于 Qoder Agent SDK 的本地 Slides 素材库与组装工作台 Demo。推荐直接运行 Electron 桌面版，完整体验 PPTX / HTML 导入、逐页 HTML5 / SVG 重建、整套与单页检索打标、单页可视化编辑、Agent 编排组装和自包含 HTML 下载。所有素材只保存在本机。

![Qoder Slides Studio 素材库与组装台](./docs/images/slide-studio-overview.png)

## 推荐：运行 Electron 桌面版

需要 Node.js 22.13 或更高版本，并先完成 Qoder 登录：

```bash
qodercli login
```

然后安装依赖并启动桌面应用：

```bash
npm install
npm run desktop
```

桌面版使用原生 macOS 窗口、菜单、Dock 图标和 PPTX / HTML 文件关联，每次启动自动分配随机本机端口。首次启动会把现有项目素材库迁移到 `~/Library/Application Support/Qoder Slides Studio/workspace/`，之后源文件、预览与生成结果都从这里读取。

本机的 `.env.local`（从 `.env.example` 复制，不会提交）需要配置演示文稿运行时路径。Runner 默认复用本机 `qodercli` 登录，也可以在 `.env.local` 填写 `QODER_PERSONAL_ACCESS_TOKEN`。登录凭据只在本地 Runner 或 Electron 主进程使用，不会进入页面、下载结果或 Git。

打包分发使用：

```bash
# 生成可直接运行的 .app
npm run desktop:pack

# 生成 DMG 和 ZIP 分发包
npm run desktop:dist
```

产物位于 `release/`。当前构建使用本机签名进行本地安装；如要发给其他 Mac 用户，需要再配置 Apple Developer ID 签名与公证。

## 怎么用

1. 点击「导入 PPTX / HTML」。PPTX 会由 Agent 依次调用检查、结构化 HTML5 转换和无截图校验工具，重建为可搜索、可选择的真实文字和独立 HTML / SVG 元素；HTML 按 slide 标记、`section`/`article` 或整页建立索引。
2. 在素材库上方切换「整套 Slides」或「单张 Slide」，为单页设置行业、场景、听众标签并检索。
3. 打开任意单页进入可视化编辑：直接修改文字、字号和位置，或让 Agent 只基于当前页微调。

   ![单页可视化编辑](./docs/images/slide-studio-editor.png)

4. 在右侧组装台调整页面顺序、HTML 文件名、视觉风格和播放壳显示项。视觉风格可以保留原页视觉，也可以统一重组为 Qoder 默认风格：近黑背景、Qoder 绿、纵向网格、超大标题和扁平分隔系统。
5. 切换到 Agent 面板，让 Agent 规划页面顺序、调用默认风格转换工具，或根据网页研究新增页面。原样组装时 Agent 只接收页面 ID、标题和顺序；只有明确要求改文案并在界面确认后，才会把所选页面的必要文本交给 Agent 规划。

   ![Agent 编排与生成 HTML Slides](./docs/images/slide-studio-agent.png)

6. 查看结果预览并下载自包含 HTML。播放壳支持键盘 / 触控翻页、可搜索 overview、页码和进度条，这些组件都可在组装台配置；组装结果不再提供 PPTX 下载。

## 可选：运行浏览器版

```bash
npm run local
```

打开 [http://localhost:3000](http://localhost:3000)。`npm run local` 会同时启动网页界面和只监听 `127.0.0.1:4318` 的本地 Runner，与 Electron 使用同一套界面、结构化 PPTX → HTML5 转换和 Qoder Agent SDK 编排；素材库保存在项目的 `.slide-studio/`，该目录不会提交到 Git。

## 本地边界与验证

- PPTX、HTML 和图片不会上传；没有 Sites、Cloud Agents、D1、R2 或云端任务队列。
- PPTX 转换结果保留可搜索、可选择的真实文字；允许保留 PPTX 中原本存在的图片，但禁止生成整页截图作为 Slide。

```bash
npm test
```

测试会构建本地应用，并检查本地数据边界、Qoder Agent SDK 工具白名单、结构化 HTML5 转换、无截图校验、默认视觉风格、PPTX / HTML 导入、标签、HTML 播放壳和 HTML-only 导出链路。
