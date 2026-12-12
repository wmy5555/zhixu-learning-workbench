# 审阅跟进

[维护与交接规则](MAINTENANCE.md) · [当前开放请求](https://github.com/wmy5555/zhixu-learning-workbench/pulls) · [最近更新的请求（含已关闭）](https://github.com/wmy5555/zhixu-learning-workbench/pulls?q=is%3Apr+sort%3Aupdated-desc)

核对本次范围内的普通评论、行内意见和审阅总结。已合并的请求也可能有新意见。处理时注明对应的请求、提交、采纳或不采纳的理由、定向验证与剩余边界。需要云端审查时，按[触发与去重规则](MAINTENANCE.md#云端审查的使用时机)核对已有请求，写明请求链接、范围和结果。保留未决项，完成的讨论以 PR 原文为准。

## 本轮归并

- 移动工程已经由 [#108](https://github.com/wmy5555/zhixu-learning-workbench/pull/108) 分离。[#47](https://github.com/wmy5555/zhixu-learning-workbench/pull/47)、[#55](https://github.com/wmy5555/zhixu-learning-workbench/pull/55)、[#67](https://github.com/wmy5555/zhixu-learning-workbench/pull/67)、[#68](https://github.com/wmy5555/zhixu-learning-workbench/pull/68)、[#75](https://github.com/wmy5555/zhixu-learning-workbench/pull/75) 的来源提交与移动端存档对应。网页仓库不再接收这些旧工程。
- [#66](https://github.com/wmy5555/zhixu-learning-workbench/pull/66) 的提交 `b960aa9` 已在 [#71](https://github.com/wmy5555/zhixu-learning-workbench/pull/71) 候选 `403454b` 的历史中。合入时的认证、原文快照和安全跟进测试保留了对应修改。[#103](https://github.com/wmy5555/zhixu-learning-workbench/pull/103) 的斜体修复在 `75cfbe9` 接入，两项阅读测试通过。[#92 的历史日期对照](https://github.com/wmy5555/zhixu-learning-workbench/pull/92/files) 供回查，当前更新记录只维护一份。
- [#106](https://github.com/wmy5555/zhixu-learning-workbench/pull/106) 改动独立插件的启动链路，需单独核实运行方式。依赖升级仍按各自的兼容性和检查结果处理。
- 网页候选包括本机对话、判断与原文的区分、动态访问、检索返回和已有权限边界。已核对相关历史审阅，未向旧请求补发审查。集中提出新请求时，按维护规则查重后进行代码和安全审查，重点看动态媒体请求、会话隔离和已有外发授权。

## 仍需区分的证据

- [#69 的整合回执](https://github.com/wmy5555/zhixu-learning-workbench/pull/69#issuecomment-6193786586)说明其修改随 [#77](https://github.com/wmy5555/zhixu-learning-workbench/pull/77) 合入。原独立安全报告、隔离浏览器 PDF 预览与真实供应商验收曾有缺口。回执及 CI 不能替代这些证据。
- [#81 的安全审查回执](https://github.com/wmy5555/zhixu-learning-workbench/pull/81#issuecomment-6231720287)仅标明审查到的提交 `ea1d79102a`。旧记录里请求发出时尚无结果，不能将该状态延伸到之后的提交。
- [#29 教程草稿定位](https://github.com/wmy5555/zhixu-learning-workbench/pull/29#discussion_r4171130706)提出过误选最新草稿的问题。当前网页的 `onboarding-output.mjs` 按教程中的草稿标识定位，相关用例见 [web-onboarding-output.test.mjs](../tests/web-onboarding-output.test.mjs)。仍要把旧界面、当前网页和用户体验验收区分开。
- 资料加工、原始资料回收与永久删除、调用账本和恢复涉及不同权限。遇到旧候选与新版本差异时，先核对实际使用的实现与回执，不从关闭状态推断单独合入或通过。

## 历史索引

| 主题 | 可追溯的记录 |
| --- | --- |
| 网页分仓、资料分类和恢复 | [#108](https://github.com/wmy5555/zhixu-learning-workbench/pull/108)、[#110](https://github.com/wmy5555/zhixu-learning-workbench/pull/110)、[#111](https://github.com/wmy5555/zhixu-learning-workbench/pull/111) 与[长期业务边界](ARCHITECTURE_PROGRESS.md#长期业务边界) |
| 网页和后端批次 | [原审阅记录](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/PR_REVIEW_FOLLOWUP.md) · [10 月 18 日归集](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/BATCH_2026-10-18.md) · [10 月 27 日后端归集](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/BACKEND_BATCH_2026-10-27.md) |
| 检索、调用和附件 | [检索与回收](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/PR_REVIEW_FOLLOWUP.md#L231-L277) · [账本与恢复](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/PR_REVIEW_FOLLOWUP.md#L330-L357) · [附件处理与访问](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/PR_REVIEW_FOLLOWUP.md#L681-L757) |
| ChatGPT 增量接入 | [回执、撤权与冲突](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/CHATGPT_MCP_REVIEW.md) · [历史传输和恢复](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/PR_REVIEW_FOLLOWUP.md#L412-L453) |
| 原始需求和交接 | [早期产品计划](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/BUILD_PLAN_v1.md) · [设计对齐记录](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/DESIGN_ALIGNMENT_2026-09-29.md) · [来源核对结论](https://github.com/wmy5555/zhixu-learning-workbench/blob/7d3e60d81dbc2b93a0b52bf5aa230d58c24de4dc/docs/PR_REVIEW_FOLLOWUP.md#L451-L453) |

原记录按固定提交引用。维护时只写接续需要的事实与缺口，个人讨论、真实输入和运行日志留在仓库之外。
