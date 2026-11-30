# TF-0950 完整集成验收报告（2026-11-30）

## 候选与代码变更

- 代码候选：`a01f51a07e54b4e13e286a771399dcf9b1b31de6`（tree `59e95b97bb6f99cb33791f3697442f62c05a84d9`）
- 分支：`codex/tf0950-session-task-integration-20261130`
- 主线基线：`5cc93585a036f3a13eed77f356f8a20c1e7cae66`（已包含 PR #280 与 PR #287 合并提交 `c92ed890056068ca07769c0a410cd0cd90101085`）
- 驱动方式：全部为 `driven_by: agent`（`realHumanEvidence: false`）

本轮集成验收基于当前主线新增修复了四类问题：
1. 修复 `tests/unit/autonomy-context-semantic-state.test.ts` 调用 `verifyContextArchiveHandle` 漏传 `archiveRoot` 导致的 6 项回归失败（首次失败原件保留在 `D:/tmp/tf0950-integration-20261130/serial-r1`）。
2. 修复 `shared/task-system/tool-policy.ts` 的 Git 选项拦截缺口：封堵短选项组合（如 `git grep -nOecho`）、长选项前缀缩写（如 `--open=echo`、`--open-files-in-page=echo`、`--out=`、`--textc`、`--ext-d`、`--pag`、`--git-d=`）及全局短选项组合，同时按子命令吞参规则与 `--` 路径边界放行 `git grep -efoo`、`git grep --text`、`git diff --no-textconv --no-ext-diff -- -notes.txt` 等合法只读命令。
3. 强化 `scripts/session_task_serial_validation.py` 与回归测试：校验 `sources` 真实文件 SHA-256，要求每个步骤显式提供 `observedProcesses` 与空的 `liveProcessIdsAfter`，要求 `retainedReport.sha256` 绑定现存文件且 `observedProcessesNowExited: true`，在 `psutil` 缺失且存在非空 `observedProcesses` 时 fail-closed 拒绝。
4. 对齐 `harness/specs/tasks/session-task-review-fixes-20261125.md` 的 `diffBase` 至本工作树主线基线 `5cc93585a036f3a13eed77f356f8a20c1e7cae66`。

## 同候选验收结果（候选 `a01f51a07`）

- 轻量门禁 10/10 全部通过（exit 0）：校验器常规与 `-S` 无 site-packages 测试（各 5/5）、`check-no-bom`、`contract:check`、`comms:replay`、`comms:compare`、`harness validate`、`harness run --dry-run`、定向 ESLint、`lint:artifact-completion-class`。
- 串行单测 22/22 文件、517/517 用例全部通过，自动建目录生成 `scale-1000.json` 与 `scale-10000.json`（`fullSnapshotCallsDuringAdmission` 均为 0），并经终版 `scripts/session_task_serial_validation.py` 严格回读校验 `status: passed`（覆盖 19 份源码哈希与全部进程退出状态）。
- Runtime 构建与 gateway smoke（含 `llm-core` 声明生成）：通过（exit 0）。
- 类型检查：`versebrowser` 构建、`ext-bridge`、`type-node`、`type-web` 全部通过（exit 0）；`type-test` 在所有 `TF-0950` 相关文件中零报错（其余 13 项报错为 `main` 基线既有范围外测试文件问题，详见 `types-summary.json`）。
- 桌面构建（`prebuild` + `vite build` + `postbuild`）：通过（exit 0）。
- 真实 Electron + 本地 Runtime / scripted provider 端到端测试（`tests/e2e/session-task-review-fixes.spec.ts`）：6/6 全部通过（2.8m，exit 0，源码变更守卫零篡改）。
- 星驰 `ccs-ai/gpt-6.1-sol` 独立代码审查经 4 轮迭代修复后终审通过（`REVIEW_VERDICT: PASS`，0 项 P0/P1/P2 发现，详见 `reviews.json`）。

原始命令日志与完整产物保留在 `D:/tmp/tf0950-integration-20261130/candidate-a01f51a07/`，历史首次复现记录继续保留在 `D:/tmp/clawx-session-task-review-20261125/REPORT.md`。
