# Qogo · 把 Qoder Agent 装进 Go 原生桌面工作台

- 行业：通用
- 客户类型：做成自己的产品
- 阶段：可演示
- 用到的 SDK 能力：无头集成、会话管理、权限回调
- 客户：无，Qoder 自研工作台
- 代码：见同目录 [code/](code/)
- 找谁问：见仓库维护者
- 更新：2026-11-07

> 开发者在桌面应用里开项目、开聊天，Agent 按 SDK 的进程传输跑在底下：回复流式进窗口，工具调用先问人，改了什么直接看 diff，终端里开过的会话也能接着用。

## 客户的活是什么

想把 Agent 做成自己产品（桌面工作台、行业客户端）的团队，卡住的地方通常不在模型，而在「壳」：一个聊天窗口要接住流式的 Markdown 和工具步骤，要在工具真正执行前拦下来问人，要把 CLI 里开过的会话和终端里的历史接上，还要让人一眼看到 Agent 改了哪几个文件。套一层 Electron 去包 CLI 是最省事的做法，但 webview、Node 和一套前端构建也跟着进来，包体大、启动慢，原生能力还隔着一层。

Qogo 是 Qoder 自己把这件事做了一遍：一个开发者一天里在几个项目、十几个会话之间切换，每个会话都是和 Agent 的一轮长对话，产物是改过的代码。

## 用 SDK 搭了什么

- **输入**：一个项目文件夹，加上聊天框里的一句话，可以带图片、`@` 项目里的文件、`/` 触发的命令
- **Agent 自己做的事**：每个聊天对应一个 `qodercli` 进程，按 Agent SDK 的进程传输方式启动；用户的回合、控制请求写进去，CLI 的流式事件按到达顺序回给 UI，同一进程贯穿整个聊天，后续回合不用重新起
- **产出**：Markdown 流式渲染（标题、表格、代码高亮）、工具步骤折叠成行（命令、文件读取、编辑的 diff、输出）、Agent 的 task list、项目相对 HEAD 的改动
- **交回人工**：工具授权卡（允许一次 / 本会话 / 始终）、`AskUserQuestion` 的选项、plan mode 的计划待批准；用户在卡片上选完，Agent 才继续

## 用到了哪些 SDK 能力

- **无头集成**：按 SDK 进程传输的命令行起 qodercli——`--print --input-format stream-json --output-format stream-json --include-partial-messages --permission-prompt-tool stdio`，双向一行一个 JSON 对象。用户消息和 `initialize` / `interrupt` / `set_model` / `set_permission_mode` 这些控制请求带 `request_id` 发进去，CLI 用 `control_response` 回；CLI 那边的 `stream_event` 增量先到，整块消息后到，`result` 收尾一轮
- **会话管理**：新聊天用 `--session-id`，继续用 `--resume`；`~/.qoder/projects/<slug>/<id>.jsonl` 里的历史自己读，标题按 qodercli 的规则取，所以在终端里 `qodercli` 开过的会话在 Qogo 里能接着聊，模型和权限模式按聊天切换
- **权限回调**：CLI 发来 `can_use_tool` 时先挂住，等用户在卡片上选；允许或拒绝以 `allow` / `deny` 回，选「始终」时把请求里的 `updatedPermissions` 一起带回去。`AskUserQuestion` 走同一条通道，用户的选择作为调用的输入还回去

## 现在什么状态

macOS 上日常在用，项目、会话、流式、权限、终端和 Changes 都跑通；Linux 和 Windows 能编译，没有细测。代码还在改，仓库地址是活的。

## 边界与备注

- 依赖登录好的 `qodercli`：从登录 shell 的 `PATH` 里找，找不到再看 `~/.qoder/bin`，也可以在设置里指定路径
- 不用 webview 也不用 Node：界面是 MyGo 在 GPU 上画的，终端用 Ghostty 的模拟器，产物是一个 Go 二进制
- 只做工作台，不加自定义工具、提示词和子 Agent；Agent 能干什么仍由 qodercli 的内置工具和 Skills 决定，Qogo 负责把过程接住、把决定交给人
- 讲给客户时值得强调的一点：SDK 的协议集中在一个包里，换一种语言重写客户端只要对着事件和控制请求来，跟 UI 技术栈无关
