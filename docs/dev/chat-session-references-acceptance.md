# 会话引用与归档预览验收

日期：2026-11-29。执行者：Codex，`driven_by: agent`。代码位于独立工作区 `D:/ClawX-work/session-references-20261129`，分支 `codex/chat-session-references-20261129`。

主线整合检出：`D:/ClawX-work/session-references-mainline-20261129`。在本地主线 `deb42e331` 和远端主线 `3fea1bee8` 合并后，仅移入本次会话引用增量。原工作目录的未提交修改与索引保持原位。合并决议保留上下文权限事务、用量归因和保守命令准入，并接入远端协作材料与导航事件。

主线整合同时移除了粘贴会话引用预览的外层蓝框，保留标题、编辑按钮的键盘焦点。独立审查使用 `ccs-ai/gpt-6.1-sol`；按发现修复实际沙箱策略、CLI 历史、引导/排队引用保留、嵌套返回、截断事实及旧归档身份。审查原文及整合回执保存在 `D:/tmp/session-reference-mainline-20261129`，此前截图仍对应各自旧候选。

## 主线整合验证

最终代码候选 `0873d1d6a345045d5e7cc4941c77f8c45db56bdb`，包含本地主线 `deb42e331` 与远端主线 `3fea1bee8`。后续提交只保存本次证据和文档。本地 `main` 的检出位于 `D:/ClawX-work/chat-slider-mainline-20261129`。

| 检查 | 结果 |
| --- | --- |
| 会话引用、恢复、历史、草稿组合 | 142 项通过 |
| 新增沙箱、旧归档、CLI、队列与引导回归 | 30 项通过 |
| 工作区、任务身份、协作材料与用量 | 167 项通过 |
| 上下文运行、权限、回读与经验冷却 | 90 项通过 |
| Main 与前端类型检查 | 两个完整项目均通过 |
| 生产构建 | Main、Preload、前端及构建来源检查通过 |
| Electron | 蓝框移除、Tab 焦点、嵌套返回、草稿保留、归档恢复和删除页返回通过 |
| 独立审查 | `ccs-ai/gpt-6.1-sol`：r4 功能修复及 r5 类型兼容修复均无可操作发现 |
| 规范与通信 | contract、i18n、Harness validate/dry-run、comms replay/compare、源码保留检查通过 |

测试范围有重叠，表中计数不相加。最终截图与完整回执保存在 `harness/specs/fixtures/session-references/20261129-mainline/verification.json`。Electron 运行前后源码一致，应用进程全部退出。浏览器确认预览组仍有焦点时卡片 `outline-style: none`；按钮的键盘焦点由 Electron 单独验证。

![去掉外层蓝框的会话引用](../../harness/specs/fixtures/session-references/20261129-mainline/paste-no-blue.png)

归档记录区复用设置中的聊天气泡和 Markdown 排版，默认仅显示最近两条消息，较早记录按需展开。去掉重复说明，整体宽度收至 760px。删除或无效引用显示居中的“会话不存在”、一句原因说明和一个返回按钮。

## 精简版验证

候选 `c14e711e5269cb088cdfb2d8a7f5250fae67a90c`：19 项相关测试、前端类型检查、生产前端构建和 Electron 交互用例通过；修改文件 ESLint、四语言 i18n 和 Harness validate 通过。

Electron 验证默认两条消息、键盘展开/收起、恢复失败后重试，以及删除页返回来源后保留草稿。归档和删除页面均检查了浅色、深色及 375px 布局；页面无横向溢出，删除页无历史或恢复操作。

截图：[精简归档页](../../harness/specs/fixtures/session-references/20261129-compact/compact-archive-zh-light.png)、[会话不存在](../../harness/specs/fixtures/session-references/20261129-compact/compact-missing-zh-light.png)。机器结果位于 `harness/specs/fixtures/session-references/20261129-compact/verification.json`；下方保留此前完整功能验证记录。

## 验证范围

| 检查 | 结果与证据 |
| --- | --- |
| 归档界面和导航 | Electron 用例通过标题跳转、来源草稿恢复、只读预览、键盘展开详情、取消归档失败后重试、删除引用提示 |
| 消息格式 | 用户气泡、助手列表、引用块、代码块在正式渲染器中显示 |
| 主题和尺寸 | 英文 Electron 浅色/深色/375px 截图，中文浏览器浅色/深色/375px 截图；22px 正文和减少动态效果模式无横向溢出 |
| 运行时读取 | 真实 SQLite/JSONL 测试覆盖活跃与归档读取、错误代次拒绝、自身可见性权限和缺失 owner 不创建数据库 |
| 历史身份 | 真实归档生命周期测试验证恢复 lineage 和 expected generation |
| 模型输入 | 定向测试验证正常 sessions_history 工具调用、权限拒绝、注入文本与读取回执对应 |
| 定向测试 | 最终组合 135/135，加真实历史测试 3/3，共 138 项通过 |
| 类型与构建 | Main 类型检查、前端类型检查、Main/Preload 构建及最终前端生产构建通过 |
| 合同与规范 | contract、四语言 i18n、修改文件 ESLint、Harness validate/dry-run、comms replay/compare 通过 |

UI 数据由固定 fixture 提供，Electron 实际执行生产页面和交互；本地历史读取由独立 Runtime 测试验证。外部模型完成一轮回答不属于本次 UI 验收路径。

前版截图：[中文浅色](../../harness/specs/fixtures/session-references/20261129/archive-zh-light-final.png)、[中文深色](../../harness/specs/fixtures/session-references/20261129/archive-zh-dark-final.png)、[中文窄屏](../../harness/specs/fixtures/session-references/20261129/archive-zh-narrow-final.png)。

## 候选与环境

此前功能与预览重做提交：`cecbe13ef9d4c67f8e74bc2b3a34a475705b3c7f`，按钮间距和窄屏折行提交：`7efa7c1d5`。此前证据摘要保留在 `harness/specs/fixtures/session-references/20261129/verification.json`。

Windows、Electron 40.8.4、仓库锁定的 Node/Vite/TypeScript 依赖。复用本机已安装的同版本依赖；针对测试所需的 OpenTelemetry/Matrix 包补齐隔离工作区 junction。所有大体积临时输出在 D 盘。

生产 Main/Preload 已由生产 Vite 插件构建，前端用同一生产配置串行构建。Electron 的 source-mutation guard 核对运行前后源码一致，退出检查确认本次启动的应用进程已退出。

额外执行的全量测试源码类型检查发现 OpenTelemetry/Matrix 扩展依赖缺失。已补齐 13 个锁定版本依赖；完整重跑因资源队列可用内存不足而未启动。该扩展图检查记录为待验证，相关运行测试和上述 Main/前端类型检查均已通过。

## 交付与保留

完整源码与构建保存在主线整合检出。本地 `main` 使用独立检出；原目录 `D:/ClawX` 位于保留工作分支，既有 Runtime 删除和其他任务的未提交修改继续保留在原位。原目录分支与索引未因本次合入改变。

详细命令日志、资源队列回执和早期失败保留在 `D:/tmp/session-reference-implementation-20261129`。精选截图及机器结果保留在 `harness/specs/fixtures/session-references/20261129`，原始测试输出保留在本地 `test-results/`。
