---
id: knowledge-workbench-surface-unification
title: 知识库编辑页与管理页对齐主页画布
lifecycleStatus: active
scenario: windows-ui-v2
scenarios:
  - windows-ui-v2
taskType: implementation
diffBase: f249ac29ec947fda7daf9f81b9e459cd085701f1
intent: 让知识库编辑页、待复核队列、复核详情、治理和运行经验与主页（Catalog）使用同一套单层画布、居中栏、细分隔线和控件，每个可见状态只保留一个主操作。
touchedAreas:
  - harness/specs/tasks/knowledge-workbench-surface-unification.md
  - src/pages/Knowledge/**
  - src/lib/knowledge-review-items.ts
  - src/lib/mock-host-bridge.ts
  - shared/i18n/locales/*/knowledge.json
  - tests/unit/knowledge-page.test.tsx
  - tests/unit/knowledge-review-items.test.ts
  - tests/e2e/knowledge-hub.spec.ts
  - tests/e2e/knowledge-review-queue.spec.ts
  - tests/e2e/knowledge-lifecycle.spec.ts
  - tests/e2e/knowledge-steward-config.spec.ts
  - tests/e2e/knowledge-ux-cdp.spec.ts
requiredRules:
  - ui-motion-material-system
  - i18n-locale-coverage
  - renderer-main-boundary
  - disk-temp-policy
requiredProfiles:
  - fast
  - e2e
expectedUserBehavior:
  - 编辑页左栏顶部显示当前知识库的图标、名称和“N 个知识 · 更新于…”，点名称可切换知识库；列表直接列出当前知识库的文档，输入框先在列表内筛选，“在全库搜索”才调用检索。
  - 编辑页采用单画布实时渲染工作台：从知识库卡片打开文档默认收起目录抽屉并居中展示 68ch 文档画布，顶栏提供目录开关、同库文档快速切换、路径字数、`</> 源码` 兜底开关和唯一主按钮“提交”。属性（类型与标签）以轻量胶囊置于 H1 标题上方，点击正文任意块就地展开 Markdown 语法编辑，支持 `/` 模块插入与浮动选区问知识助手。
  - 待复核队列和各详情页使用 1040px 居中栏。详情页顶栏显示“待复核队列 › 标题”面包屑，标题区只有一个主按钮，其余操作在“⋯”菜单里，右侧是 280px 属性栏，可用“上一条 / 下一条”切换。
  - 页面生命周期表单和 Receipt 历史在侧栏 Sheet 中打开，审查页同一时刻只有一个主按钮。
  - 治理和运行经验使用同样的页面骨架，顶栏显示“知识库 › 治理”或“知识库 › 运行经验”；指标合成一块用细线分隔的汇总区，数值大于 0 才显示状态色；运行经验的高级工具默认收起。
requiredTests:
  - pnpm exec vitest run tests/unit/knowledge-page.test.tsx tests/unit/knowledge-source-change.test.tsx tests/unit/knowledge-question-targets.test.tsx tests/unit/knowledge-review-items.test.ts
  - pnpm run i18n:lint
  - pnpm run typecheck
  - pnpm run test:e2e:run tests/e2e/knowledge-hub.spec.ts tests/e2e/knowledge-review-queue.spec.ts tests/e2e/knowledge-lifecycle.spec.ts tests/e2e/knowledge-steward-config.spec.ts tests/e2e/knowledge-ux-cdp.spec.ts
acceptance:
  - 1440×900、浅色、mock 数据下，编辑页分屏可见底色不超过 4 种，整宽分隔线不超过 1 条，没有原生 select；管理页内容栏宽 1040px，没有卡片套卡片。
  - 管理页标题使用 sans 22px/400，不放插画；中文标签不用 500 字重；蓝色只出现在主页标题区、链接、焦点和运行状态。
  - 每个可见状态最多一个默认样式按钮。
  - 现有 data-testid 全部保留；四种语言文案齐全，没有问号占位。
  - mock 模式下打开运行经验不会进入 Error Boundary。
  - 浅色、深色和 960px 宽度截图由 agent 驱动生成并与基线对比。
docs:
  required: false
---

# 知识库编辑页与管理页对齐主页画布

## 背景

主页（`KnowledgeHubCatalog.tsx`）是一整块画布，内容放在居中 1040px 的栏里，知识库以卡片排列。2026-12-01 在浅色、1440×900、mock 数据下的测量：主页可见 4 种底色，没有整宽分隔线；编辑页分屏有 9 种底色、3 条整宽分隔线、2 个原生 select；管理详情页内容宽 1124px，灰色面板里套小卡片。本任务把其余页面改成主页的写法。

## 共用组件（`src/pages/Knowledge/components/`）

| 组件 | 写法 |
|---|---|
| `KnowledgePage` | 外层 `knowledge-scroll flex h-full min-h-0 flex-col overflow-y-auto bg-material-canvas`，内层 `mx-auto flex w-full max-w-[1040px] flex-1 flex-col px-6 pb-28 pt-8 sm:px-10`。外层接收 `data-testid`。 |
| `KnowledgePageHeader` | 标题 `h2` 用 `font-sans text-[22px] font-normal leading-[1.3] tracking-normal`，说明用 `text-meta text-muted-foreground`，可选 chip 行和右侧操作区。不放插画，插画只在主页。 |
| `KnowledgeFilterBar` | `flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 pb-5 pt-2`，左右两个插槽，不画分隔线。 |
| `KnowledgeTextMenu` | 主页“我创建的 ▾”的写法：触发器 `h-8 px-1.5 text-meta text-foreground/80`，加 ChevronDown；菜单用 `MENU_ITEM_CLASS`，选中项右侧是灰色对勾。替换所有原生 select。 |
| `KnowledgeSegmented` | 主页网格/列表切换的写法：容器 `rounded-[var(--radius-md)] bg-foreground/[0.05] p-0.5 shadow-[var(--shadow-hairline)]`，选中项 `bg-surface-modal text-foreground shadow-sm`。`icon` 变体每项 `h-7 w-8` 并带 Tooltip，`label` 变体每项 `h-7 px-2.5 text-xs`，可带计数。编辑模式切换和复核筛选都用它。 |
| `KnowledgeObjectRow` | 主页卡片的写法：图标块（`knowledge-hub-icon-well`）、标题、`·` 分隔的元信息、悬停才出现的操作。`card` 尺寸是 44px 图标块和 15px 标题，`row` 尺寸是 32px 图标块和 13px 标题。标题字重 450，中文标签不用 500。 |
| `KnowledgeSurface` | `.knowledge-surface`：与 `.knowledge-hub-card` 相同的圆角、底色和 1px 描边，但悬停不变色。内部用 `divide-y divide-[var(--color-border)]` 分行，可带标题行。不得嵌套另一个 Surface 或卡片。 |
| `KnowledgePropertyList` | `dl` 属性行。`inline` 布局是左标签右数值，`stacked` 布局是上标签下数值，供 280px 属性栏使用。 |
| `KnowledgeChip` | 安静的状态文字：不加底色和边框，`text-xs text-muted-foreground`。需要用户处理的状态前加 6px 状态点，颜色按 `globals.css` 的状态色写法；中性状态不加点；不用蓝色。 |
| `KnowledgeOverflowMenu` | “⋯”图标按钮加 Radix 菜单，样式同 `KnowledgeTextMenu`。菜单项沿用原按钮的 `data-testid`。 |

## 文件结构

- `index.tsx` 只保留路由入口和外壳：顶栏、错误条、视图切换、Bot 入口、Sheet 与弹窗挂载点。各视图自己负责滚动容器和内边距。
- `use-knowledge-workspace.tsx` 存放原 `KnowledgeWorkspace` 的全部状态、副作用和处理函数（`useKnowledgeWorkspaceController`），并通过 `KnowledgeWorkspaceContext` 提供给各视图。
- `knowledge-model.ts` 存放纯函数和常量（收件项评分、分诊、类型颜色与图标等）。
- 视图文件：`KnowledgeLibrary.tsx`（编辑页）、`KnowledgeInboxDetail.tsx`、`KnowledgeDraftForm.tsx`、`KnowledgeReviewDetail.tsx`、`KnowledgeRuntimeLessons.tsx`、`KnowledgeGovernance.tsx`、`KnowledgeUtilityPanel.tsx`（来源工具、Vault 状态、OKF 侧栏）、`KnowledgeStewardConfigDialog.tsx`。

## 页面规格

**编辑页**：取消“编辑 / 预览 / 分屏”三段式切换与夹在标题正文之间的表单属性条，改为单画布实时渲染工作台。进入知识库集合文档时默认收起左栏以释放居中 68ch 画布，顶栏左侧提供目录抽屉开关（展开后展示 `KnowledgeLibrarySidebar`，支持本地筛选与显式全库检索）和同库文档快速切换菜单，右侧只保留放入草稿、来源工具、`</> 源码` 切换和唯一主按钮“提交”。文档顶部是轻量类型菜单与 `#标签` 胶囊行，其下紧接可编辑的 H1 标题与块级实时渲染正文（点击任意段落/标题/代码/列表块就地展开 Markdown 语法编辑，支持 `/` 模块菜单、任务复选框点击切换与选中文本浮动胶囊直接唤起知识助手），宽屏右侧留白展示章节大纲锚点。

**待复核队列**：套 `KnowledgePage` 和 `KnowledgePageHeader`。筛选用 `KnowledgeSegmented` 的 `label` 变体，右侧是搜索框，下方不画分隔线。列表放在一个 `KnowledgeSurface` 里，每行是 `KnowledgeObjectRow`。摘要去掉 Markdown 标记（`src/lib/knowledge-review-items.ts`）。

**详情模板**（收件项、审查、草稿）：顶栏面包屑为“待复核队列 › 标题”，“待复核队列”一项沿用 `knowledge-review-back`。标题下方是一行灰色元信息（如“收件项 · 待处理 · 需要决定”），只有需要处理的状态带状态点；右侧一个主按钮，其余操作在 `KnowledgeOverflowMenu`，另有“上一条 / 下一条”。正文用 `knowledge-prose` 渲染。右侧 280px 属性栏用 `KnowledgePropertyList`，评分写成一行：“复用性 88% · 独特性 82% · 置信度 91%”。去掉详情页里 340px 的重复列表。

**页面生命周期**：生命周期表单和 Receipt 历史移到 Sheet，从审查详情的“⋯”打开。

**治理**：`KnowledgePageHeader` 标题用 sans。9 个指标合成一个 `KnowledgeSurface` 汇总区，用细线分隔，数值大于 0 才着状态色。“运行健康检查”是主按钮，代码检查和编译放进“⋯”。

**运行经验**：顶部一行汇总“14 轨迹 · 2 未蒸馏 · 6 原则”。各节改成可折叠的行。检索、捕获、批量蒸馏、影子评测收进默认折叠的“高级工具”。

**顶栏与弹窗**：治理和运行经验页显示“知识库 › 治理”面包屑。Steward 配置弹窗改用共用的 `Dialog`。

## 约束

- 现有 `data-testid` 全部保留。若 E2E 依赖的控件移进菜单或折叠区，同步修改 E2E，先打开菜单再操作。
- 不改 host-api、契约和主进程。新文案经 `react-i18next`，`en`、`zh`、`ja`、`ru` 同步更新。
- 颜色和材质使用 `globals.css` 与 `knowledge.css` 已有 token。主页外观保持不变。
- 灰度优先，颜色只表达意图；细节用渐进展开（悬停卡片、折叠行、侧栏），不靠加边框的组件堆叠。

## 暂不处理（需所有者决定）

- 主知识库的全库文档列表接口：`knowledge.search` 不接受空查询，要新增 host 路由并跑 `contract:check`。
- 是否把草稿表单并入编辑器。
- “知识库 / 来源集 / Source Set”统一成哪个名称。

## 验证

- 渲染预览：`.tmp/kb-ui/vite.config.mts` 起仅渲染进程的 mock 开发服务（127.0.0.1:5294）。
- 截图：`node .tmp/kb-p0/shots.mjs <light|dark> 5294 <输出目录> nopatch`，像素对比用 `node .tmp/kb-p0/diff.mjs <基线> <新图>`。截图全部由 agent 驱动，不作真人验收证据。
