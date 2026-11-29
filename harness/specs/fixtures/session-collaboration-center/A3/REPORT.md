# TF-0921 A3 验收证据

候选 `3fea1bee88f6a6581cf241e67fa0cbe79fcda52e`，工作树基线 `9bb3fb82e281c55293b82ea5ced094fa11a2c631`。A3 的条件等待、Workspace 身份绑定与重连恢复验收通过。全部自动化证据标记为 `driven_by: agent`，`realHumanEvidence: false`。

- 定向单测 `98/98` 通过，6 个测试文件。
- `sessions.workspace-binding.test.ts` 的 18 项回归通过。
- Windows Electron Gateway watch E2E `1/1` 通过，覆盖运行终态、idle 区分、重复游标、取消、Gateway 断线/重连、缺失 owner 和 reset generation stale。
- E2E 模型调用计数 `1` → `1`，Workspace 状态前后相同。
- 全量 typecheck、contract check、定向 ESLint、Task Harness validate/dry-run、comms replay/compare 和 `git diff --check` 通过。
- E2E 资源回执 `tf0921-a3-watch-e2e-r10` 退出码 `0`，`sourceUnchanged: true`，峰值 RSS `2714.234 MiB`。

`owner-readbacks.json` 保存 Gateway 原 owner 的完整回读。`first-failures.json` 保留迭代过程中已修复的失败及资源准入记录。该报告与 checks.json、source-binding.json、所有者回读及测试回执组成 TF-0921 的磁盘验收证据。
