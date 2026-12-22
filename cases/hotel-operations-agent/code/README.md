# Hotel AI Workspace · 酒店运营 Agent

基于 Qoder Agent SDK 的酒店当值工作中心 + 酒店运营 Agent Demo。推荐直接运行 Electron 桌面版，完整体验酒店业务、宾客管理、运营知识、Agent 工作流、人工确认和结果下载。

![Hotel AI Workspace 酒店运营 Agent 工作台](./docs/images/hotel-ai-workspace-overview.png)

## 推荐：运行 Electron 版

需要 Node.js 22.13 或更高版本，并先完成 Qoder 登录：

```bash
qodercli login
```

然后安装依赖并启动桌面应用：

```bash
npm install
npm run desktop:dev
```

如果不使用本机 Qoder 登录，也可以复制 `.env.example` 为不会提交的 `.env.local`，填写 `QODER_PERSONAL_ACCESS_TOKEN`。登录凭据只在本机 Runtime 或 Electron 主进程使用，不会进入页面、下载结果或 Git。

## 怎么用

1. 在“工作中心”查看今天最需要当值经理判断和协调的酒店业务。
2. 打开“陈婉宁女士抵店准备”，查看当前业务、宾客信息、跨部门事项与人工确认边界。
3. 在右侧智能助手点击“抵店准备”或直接询问风险，运行真实 Agent SDK 任务。
4. 开启 Agent 日志，查看 SDK Session、授权数据、Worker Runtime、实际模型、耗时、轮次和 Credits。
5. 继续要求 Agent 分配前厅与客房任务，或生成中英双语欢迎卡草稿；任何权益、房态和对客发送仍由员工确认。
6. 切换到“宾客管理”“知识中心”和“Agent 中心”，展示同一个助手如何按当前界面读取最小必要上下文。

## 可选：运行浏览器版

```bash
npm run dev
```

打开 [http://localhost:3002/](http://localhost:3002/)（也可以使用 [http://127.0.0.1:3002/](http://127.0.0.1:3002/)）。浏览器版与 Electron 使用同一套界面、Agent Contract 和 Qoder Agent SDK Worker Runtime。

浏览器版也可以安装为 Chrome 桌面应用：打开页面后点击左下角“安装桌面应用”，或使用地址栏中的安装按钮。

详细实现见 [ARCHITECTURE.md](./ARCHITECTURE.md)，现场讲解稿见 [DEMO.md](./DEMO.md)，产品与真实性边界见 [DEMO_BRIEF.md](./DEMO_BRIEF.md)。演示数据中的酒店、宾客、会员、制度和业务记录均为虚构。
