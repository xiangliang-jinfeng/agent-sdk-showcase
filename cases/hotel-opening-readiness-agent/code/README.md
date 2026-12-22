# AUREVIA · 新酒店开业智能门户

基于 Qoder Agent SDK 的新酒店开业管理门户 + 开业就绪 Agent Demo。推荐直接运行 Electron 桌面版，完整体验项目组合、产品部署、阶段检查、授权资源、实时 Agent、文档导出和钉钉分享。

![AUREVIA 新酒店开业智能门户](./docs/images/aurevia-opening-overview.png)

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

如果不使用本机 Qoder 登录，也可以复制 `.env.example` 为不会提交的 `.env.agent.local`，填写 `QODER_PERSONAL_ACCESS_TOKEN`。

## 怎么用

1. 在“全景概览”查看 42 个活跃开业项目、阶段分布、30 天开业窗口与本周介入清单。
2. 点击“重庆江北 Veya 酒店”，下钻 D-14、高风险、开业就绪联合验收及 Aurevia Studio 阻塞项。
3. 进入“产品部署”，在 8 家样例酒店 × 13 类技术产品矩阵中比较部署、验收、上线和阻塞状态。
4. 打开“检查清单”，查看五阶段 Scorecard、责任人、验收证据与需要人工确认的关键节点。
5. 在右侧运行“30 天内开业”或输入“汇总未来 30 天内开业的酒店，按风险和未完成阻塞项排序”。
6. 核对 Agent 读取的数据资源和执行步骤，再将结果下载为 Markdown、DOCX 或 PDF；需要发送钉钉时，在“智能体中心”配置群机器人。

## 可选：运行浏览器版

```bash
npm run dev
```

打开 [http://127.0.0.1:3004/](http://127.0.0.1:3004/)。浏览器版适合查看完整界面和合成业务数据；实时 Qoder Agent、本机安全配置与桌面保存能力请使用 Electron 版。

详细实现见 [ARCHITECTURE.md](./ARCHITECTURE.md)，现场讲解稿见 [DEMO.md](./DEMO.md)。演示中的酒店、人员、日期、产品状态和运营数据均为合成内容，不代表 AUREVIA 的真实系统或项目。
