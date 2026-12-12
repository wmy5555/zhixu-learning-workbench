# 知序学习工作台

在「发现」看一个情景，先做判断。在「学习」动手试一次，隔天还能接上。打开「我的库」，就能回看自己说过什么、试过什么、写出了什么。

**本机网页版 · 0.x 开发预览**　[快速开始](#快速开始) · [指南](public/guide.html) · [文档](#文档) · [更新记录](CHANGELOG.md) · [CI](https://github.com/wmy5555/zhixu-learning-workbench/actions/workflows/ci.yml)

## 第一次打开

试试这道题。一场 AI 演示只放出了成功的那段录像。如果还能看一段，你想看它重复五次、换一份难处理的文件，还是出错后如何补救？

选一个动作，看看新线索会不会让你改变判断。愿意多走一步，就写下你会怎样测试手边的工具。只想读一读也可以。回答和尝试留在本机，是否掌握仍要看练习和本人确认。

| 想做的事 | 从哪里开始 |
| --- | --- |
| 随便逛逛 | **发现 → 推荐**看图文话题和情景。顶部至多出现一条续读或精选故事。**动态**按来源浏览 AIHOT 和 X 推荐帖。 |
| 接着学或练一件事 | **学习**继续上次的练习，也能查看今日安排、主题学习包、错题与历史。 |
| 回看成果和出处 | **我的库 → 我的足迹**看判断和尝试。「作品」「资料」「对话」分别保存成果、原文与成功问答。需要引用资料写提纲或草稿时，用「问答与输出」。 |
| 直接提问或收集 | 各页可以搜索、收集或打开「问知序」。对话和故事记录保存在本机，仅在对应资料库路径下显示。收藏原帖不会自动把它加入学习计划。 |

头像菜单提供设置和任务记录。首次可直接浏览，无需先配置模型。想完整体验收集、加工、练习和复习，可打开[实操引导](docs/ONBOARDING.md)。练习库与正式库分开，教程中的模型调用仍可能计费。

## 快速开始

需要 **Node.js 24** 与 **pnpm 11.19.0**。已下载源码可跳过前两行。

```sh
git clone https://github.com/wmy5555/zhixu-learning-workbench.git
cd zhixu-learning-workbench
npm install --global pnpm@11.19.0
pnpm install --frozen-lockfile
pnpm start
```

打开 [http://127.0.0.1:4318](http://127.0.0.1:4318)。本项目只监听本机回环地址，窄屏布局也遵守这个限制。

Windows 安装 Node.js 后也可以先双击 `install.cmd` 安装依赖，再双击 `start.cmd`。关闭网页不会停止由该脚本启动的服务，停止请用 `stop.cmd`。关机或休眠时无法保证执行复习调度，重新启动后会补算今日安排。

## AI 与隐私

- 原文和笔记以 Markdown 保存，学习、对话和任务记录保存在本机 SQLite。请勿把资料目录、`.data/`、`vault/`、`.env`、凭据或个人备份提交到公开仓库。
- 模型、搜索、网页读取与向量服务分开配置。「问知序」发送前需同意传输当前问题与本段对话的完整问答。打开、重看对话不会调用模型。连接测试和其他主动发起的 AI 操作可能计费。
- Linux/macOS 保存凭据前需设置私有的 `LEARNING_MASTER_KEY`，见 [.env.example](.env.example)。程序不会自动加载环境文件。已配置时可运行 `node --env-file=.env src/server.mjs`。
- MCP 与 ChatGPT 收集和读取另行授权。启用读取后，所选内容可能进入外部工具的上下文。知序内置对话和从 ChatGPT 导入的原文各自保留来源。

## 文档

| 主题 | 入口 |
| --- | --- |
| 日常使用 | [使用指南](public/guide.html) · [学习与计时](docs/WEB-FEATURES.md) · [新手引导](docs/ONBOARDING.md) |
| 保存与查找 | [数据与恢复](docs/DATA.md) · [附件](docs/SOURCE_FILES.md) · [阅读](docs/READING_DESK.md) · [编辑](docs/MARKDOWN_EDITOR.md) · [检索](docs/SEARCH.md) |
| 外部服务 | [配置](docs/PROVIDERS.md) · [用量与费用](docs/USAGE.md) · [提示词](docs/PROMPTS.md) · [MCP](docs/MCP.md) · [ChatGPT 接入](docs/CHATGPT_MCP.md) · [增量同步](docs/CHATGPT_SYNC.md) |
| 开发维护 | [架构](docs/ARCHITECTURE.md) · [网页模块](docs/WEB_ARCHITECTURE.md) · [界面规范](docs/UI-DESIGN.md) · [维护与发布](docs/MAINTENANCE.md) · [启动诊断](docs/STARTUP_PERFORMANCE.md) · [Windows 更新](docs/WINDOWS_UPDATE.md) |
| 验证和历史 | [验证范围与待办](docs/TEST_RESULTS.md) · [审阅跟进](docs/PR_REVIEW_FOLLOWUP.md) · [公开审计](docs/PUBLIC_RELEASE_AUDIT.md) · [第三方资产](docs/DEPENDENCY_LICENSES.md) |

## 参与贡献

请先读[贡献指南](CONTRIBUTING.md)和[维护说明](docs/MAINTENANCE.md)。AI Agent 还需遵循 [AGENTS.md](AGENTS.md)。项目基于 Node.js 24、ESM、原生 HTML/CSS/JavaScript 和 SQLite，无需网页构建步骤。

按影响范围选择检查。完整验证用 `pnpm verify`，包含仓库检查、全部测试和本地检索质量检查。运行依赖审计用 `pnpm audit --prod --audit-level high`。Linux/macOS 的加密测试使用临时随机主密钥。

[反馈问题](https://github.com/wmy5555/zhixu-learning-workbench/issues)时请提供合成示例、实际结果和期望结果。安全问题按[安全报告说明](SECURITY.md)处理。
