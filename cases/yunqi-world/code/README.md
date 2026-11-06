# 云栖世界本地演示

这个快照包含大屏网页、任务接口、Qoder Agent SDK Worker、地块创作 Skill 和演示所需的白模地图。

## 启动

使用 Node.js 22 或更新版本。在本目录运行：

```sh
npm ci --prefix worker
node dev/start.mjs --port 8790 --mode demo --no-browser
```

打开 [本地大屏](http://127.0.0.1:8790/)，选一块空闲街区并提交创意，等作品回到画卷。演示模式用着色的白模裁片验证任务流程，无需模型凭证。按 Ctrl+C 停止服务，本地画卷随进程退出清空。

## 运行 AI 模式

先登录 Qoder CLI，并在本机环境配置 `DASHSCOPE_API_KEY`。如需指定百炼地域或模型，可设置 `DASHSCOPE_API_HOST` 和 `DASHSCOPE_IMAGE_MODEL`。停止演示进程，再运行：

```sh
node dev/start.mjs --port 8790 --mode ai --no-browser
```

AI 模式会调用 Qoder Agent SDK 和百炼图像编辑服务，调用按相应账户计费。

## 看代码

- [Worker](worker/src/cli.mjs) 负责领取任务、裁切白模、回传图片。
- [SDK 会话](worker/src/paint.mjs) 组装观众输入、地块 Skill 和单一渲染工具。
- [百炼适配器](worker/src/bailian.mjs) 负责图生图请求和图片校验。
- [任务接口](functions/handler.mjs) 负责地块占用、任务状态和作品读取。

快照用空修补清单启动新画卷。运行时生成的本地令牌和任务产物由 Git 忽略。
