# 验证范围与待办

当前提交的结果以其 [CI 运行](https://github.com/wmy5555/zhixu-learning-workbench/actions/workflows/ci.yml)和 PR 里的定向验证为准。以下是查验入口与历史证据，不能据此认定最新提交已上线、实际账户已接通或学习效果已达标。

## 按问题找证据

| 目标 | 要核实的现象 | 参考 |
| --- | --- | --- |
| 发现和学习 | 推荐、阅读原帖、主动选择、实际作答、本人确认互相独立。可继续上次的学习。 | [网页入口](WEB-FEATURES.md) · [学习与来源规则](ARCHITECTURE_PROGRESS.md) |
| 对话与资料 | 对话能在相同空间重开，只有主动同意的当前对话发给模型。导入的原文、AI 摘要和本人判断分开保留。 | [网页与接口](ARCHITECTURE.md) · [ChatGPT 同步](CHATGPT_SYNC.md) |
| 检索、引用和输出 | 核对来源标识、摘录、范围与采用记录。召回成功不能证明引文支持结论。 | [检索与容量](SEARCH.md) · [历史容量基准](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/TEST_RESULTS.md#L242-L271) |
| 数据与恢复 | 核对外部编辑冲突、备份预览、版本和原始附件。关注被移除但仍可恢复的引用。 | [数据](DATA.md) · [附件](SOURCE_FILES.md) · [审阅跟进](PR_REVIEW_FOLLOWUP.md) |
| 接入与外发 | 用临时资料检查主动许可、撤权、预算、失败恢复和未知结果。 | [服务配置](PROVIDERS.md) · [用量](USAGE.md) · [MCP](MCP.md) |

## 仍需单独验收

- 真实模型、搜索、正文读取、向量检索、引用与教学质量、实际费用，以及真实账户中第三方客户端或 Obsidian 的表现。合成数据或单次连接成功只说明对应路径。真实核验应注明供应商、日期、模型、证据、调用量、失败与费用是否可知，避免披露私人资料。
- 长期大库性能、休眠后调度、用户实际使用、换机安装和辅助功能仍需各自证据。网页窄屏不能替代移动设备验收。当前只面向本机单用户。
- 原待办中关于外发分类与主动 AI 能力的取舍，按[现行配置](PROVIDERS.md)和[数据边界](DATA.md)查验。正式对外上线前另行评估服务条款，当前保持开发预览。

## 历史验证

[完整测试记录](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/TEST_RESULTS.md)保留各次执行环境、初次失败、修复后验证、候选状态及未验证范围。多次运行可能覆盖同一批用例，不能直接相加。

- 早期范围可追溯至[需求对照](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/COVERAGE.md)、[原待办](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/TODO.md)、[首轮加工修复](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/FIX_2026-09-20_PROCESSING.md)和[分组核验修复](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/FIX_2026-09-20_GROUPED_RESEARCH.md)。
- [早期引导验收](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/ONBOARDING_ACCEPTANCE.md)及[新版核心步骤记录](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/TEST_RESULTS.md#L803-L870)要结合[当前引导](ONBOARDING.md)理解。旧版选修内容不一定是当前网页入口。
- [移动工程分仓前的样机说明](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/ANDROID_SHARED_UI.md)仅适用于对应历史快照。
