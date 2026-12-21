# Qoder Agent SDK 案例库

客户不知道 Agent SDK 能做什么，光讲讲不出效果。这个仓库把大家手上基于 Agent SDK 做的东西集中起来，按统一格式写清楚，需要给客户举例子的时候直接来这儿翻。

**欢迎所有人往里加。**不限行业、不限完成度——只是个构想也可以写，它至少说明这个行业有这类需求。

## 怎么加一个案例

**不用提 MR，不用等审核，直接推到 master。**

每个案例一个文件夹。复制模板文件夹，改个英文短名：

```bash
cp -R TEMPLATE cases/order-triage
```

然后：

1. 填 `cases/order-triage/README.md`，照着里面的提示写，填完把 `<!-- 提示：… -->` 注释删掉
2. 有代码的话放进 `cases/order-triage/code/`，见下面「案例带代码怎么放」
3. `git add cases/order-triage && git commit && git push`

就这样。**下面那张汇总表不用你管**——你只新建自己文件夹里的文件，不碰任何别人也在改的文件，所以永远不会有冲突，也不会 push 被拒。

参照 [cases/retail-order-triage](cases/retail-order-triage/)，那是一份填好的样例。

写的时候只要记住一件事：**客户看完，能想到自己公司里某段具体的活。** 写「智能化转型」没人有感觉，写「客服查一单要跨四个系统」客户立刻点头。

发现别人的案例写错了、过期了，直接改，也不用问。这是个共建的库，不是谁的私有目录。

## 案例汇总

这张表是脚本生成的，贡献案例时不用管它。缺行了谁看到都可以补：`node scripts/update-table.mjs`。

<!-- 表格开始 -->

共 8 个案例。这张表由 `node scripts/update-table.mjs` 生成，不要手改。

| 案例 | 行业 | 客户类型 | 阶段 | 一句话 | 找谁问 |
| --- | --- | --- | --- | --- | --- |
| [酒店筹开项目与开业就绪 Agent](https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases/hotel-opening-readiness-agent/README.md) | 通用 | 做成自己的产品 | 可演示 | 区域筹开团队查看未来 30 天开业组合时，Agent 汇总项目、产品部署、阶段检查与知识资源，按风险排序并给出责任人与人工确认动作。 | 见仓库维护者 |
| [酒店当值运营 Agent](https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases/hotel-operations-agent/README.md) | 通用 | 做成自己的产品 | 可演示 | 酒店当值经理打开一项抵店、接机或特殊膳食业务后，Agent 自动带入最小必要上下文，完成风险检查、跨部门分工和可审核草稿。 | 见仓库维护者 |
| [律所案管与律师 Agent](https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases/law-firm-case-agent/README.md) | 通用 | 做成自己的产品 | 可演示 | 律师从全所检索进入具体案件后，Agent 调用受限的案件与文书工具完成核查、补证和起草，高影响写入与外发仍由律师确认。 | 见仓库维护者 |
| [Qogo · 把 Qoder Agent 装进 Go 原生桌面工作台](https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases/qogo-desktop/README.md) | 通用 | 做成自己的产品 | 可演示 | 开发者在桌面应用里开项目、开聊天，Agent 按 SDK 的进程传输跑在底下：回复流式进窗口，工具调用先问人，改了什么直接看 diff，终端里开过的会话也能接着用。 | 见仓库维护者 |
| [Qoder Agent SDK 桌面演示台 · 八课交互式教学与消息检查器](https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases/sdk-demo-app/README.md) | 通用 | 做成自己的产品 | 可演示 | 讲师要给客户讲清 Agent SDK 能做什么：在桌面应用里按八课剧本逐场景真实执行、每步对照代码注解，工作台用真实凭据对话，检查器把每条 SDK 原始消息摊开，还能现场从内置市场装一个插件或 Skill。 | xiangliang-jinfeng |
| [Slides 素材库与演示文稿组装 Agent](https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases/slides-studio-agent/README.md) | 通用 | 做成自己的产品 | 可演示 | 设计与售前团队导入 PPTX 或 HTML 后，Agent 将页面重建为可检索的结构化素材，并按任务检索、调整和组装成可下载的自包含 HTML Slides。 | 见仓库维护者 |
| [云栖世界 · 多人共创城市画卷](https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases/yunqi-world/README.md) | 传媒内容 | 做成自己的产品 | 可演示 | 观众在云栖大会展台选一块街区，写下改造创意，Agent 调用图像编辑工具给街区上色，再把作品拼回大家共创的城市画卷。 | 见仓库维护者 |
| [订单异常自动排查 Agent](https://github.com/xiangliang-jinfeng/agent-sdk-showcase/blob/master/cases/retail-order-triage/README.md) | 零售电商 | 做成自己的产品 | 构想 | 客服工单进来，Agent 跨订单、物流、库存、支付四个系统查根因，给出处置动作，动钱的操作过业务规则。 | 见仓库维护者 |

<!-- 表格结束 -->

## 目录结构

```
TEMPLATE/README.md               模板，复制整个文件夹去写新案例
cases/<案例名>/README.md          案例说明（必须有）
cases/<案例名>/code/              代码（可选）
scripts/update-table.mjs         重新生成上面那张汇总表
```

## 格式说明

案例 README 开头是几行信息，取值从下面挑。汇总表就是从这几行读出来的，所以字段名别改，值也尽量用表里的词：

| 字段 | 可选值 |
| --- | --- |
| 行业 | 金融 ／ 零售电商 ／ 制造 ／ 互联网科技 ／ 政企与公共服务 ／ 医疗健康 ／ 物流供应链 ／ 能源 ／ 传媒内容 ／ 教育 ／ 汽车出行 ／ 通用 |
| 客户类型 | 接进已有工程流程 ／ 做成自己的产品 |
| 阶段 | 构想 ／ 在建 ／ 可演示 ／ 已跑通 ／ 已落地 |
| 用到的 SDK 能力 | 内置工具 ／ 自定义工具 ／ 自定义提示词 ／ 子 Agent ／ Hooks ／ 权限回调 ／ 会话管理 ／ 运行护栏 ／ 无头集成 ／ 服务账号 |

标题下面那行 `> 一句话` 也会进表格，写清楚「谁的什么活，Agent 怎么替他干」。

「客户类型」这一栏值得多说一句：**接进已有工程流程**（比如 CI 里自动审查）消耗跟着工程活动走；**做成自己的产品**（数字员工、行业助手、生产型 Agent）消耗跟着客户业务规模走。后者是更值得投入的方向，写案例时先把这一栏想清楚。

阶段诚实填就行。在建的别标成已落地——表里有假的「已落地」，比案例少几个危害大得多。

## 案例带代码怎么放

先判断一件事：**这份代码还要继续改吗？**

**还在持续开发** → 不要拷进来，「代码」那一栏贴仓库地址就行。同一份代码在两个仓库里各自演进，比没有代码更麻烦。

**已经冻结**（专门为案例或演示做的，不再动了）→ 整个搬进 `code/`：

```bash
git clone <原仓库地址> /tmp/import && rm -rf /tmp/import/.git
mkdir -p cases/order-triage/code
cp -R /tmp/import/. cases/order-triage/code/
```

代码单独放 `code/`，是为了不让原仓库自带的 README 跟案例说明打架。

提交前把这些删掉：`node_modules`、`dist` 等构建产物、`.env`、录屏和大数据文件。原仓库的 CI 配置、issue 模板这类跟案例无关的东西也一并清掉，留下能说明问题的代码就够。

**不要用 git submodule。**别人 clone 忘了加 `--recursive` 就是一个空目录，还得单独申请原仓库权限。来看案例的人不该被这些绊住。

## 三条红线

没有审核这一关，这三条得靠自觉。前两条特别要紧——**东西一旦推上去，删文件也消不掉 git 历史**：

1. **客户信息脱敏。** 客户名写「某股份制银行」这类匿名描述。没有真实客户来源就不写客户，别编
2. **不放密钥。** 访问令牌、API Key、私钥一律不入库。搬代码进来前先看一眼配置文件和 `.env`
3. **不放大文件。** 录屏、大图放内部网盘贴链接，仓库里只留文字和代码
