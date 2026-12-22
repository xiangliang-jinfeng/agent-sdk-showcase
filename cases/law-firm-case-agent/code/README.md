# 律枢 · 律所案管与律师 Agent

基于 Qoder Agent SDK 的律所案管 CRM + 律师 Agent Demo。推荐直接运行 Electron 桌面版，完整体验案管 CRM、律师 Skills、MCP、人工审批和结果下载。

![律枢律师 Agent 全所工作台](./docs/images/lvshu-workspace-overview.png)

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

如果不使用本机 Qoder 登录，也可以复制 `.env.example` 为不会提交的 `.env.local`，填写 `QODER_PERSONAL_ACCESS_TOKEN`。

## 怎么用

1. 在“今日工作”右侧点击“我接下来一周有哪些需要做的事情？”，展示跨案件检索。
2. 输入一段记得事实但记不清名称的案件描述，让 Agent 找到对应案件。
3. 打开 `LS-2026-0813 · 华辰科技诉远景供应链`，发送“完成立案前核查，并列出补证清单”。
4. 开启 Agent 日志，查看 Qoder 会话、Skills、MCP 和工具调用过程。
5. 核对金额差异、签收人身份和催款回执，再由律师批准生成《民事起诉状》和《证据目录》。
6. 下载 MD、DOCX 或 PDF；需要发送钉钉时，首次点击会提示配置群机器人 Webhook。

## 可选：运行浏览器版

```bash
npm run dev
```

打开 [http://127.0.0.1:3001/](http://127.0.0.1:3001/)。浏览器版与 Electron 使用同一套界面和业务能力。

详细实现见 [ARCHITECTURE.md](./ARCHITECTURE.md)，现场讲解稿见 [DEMO.md](./DEMO.md)。演示数据中的企业、人员、地址、账号和交易均为虚构。
