---
lifecycleStatus: active
id: autonomy-context-c14
title: 准备串行长程故障恢复与成果保留检查
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 7b929abd35f474776f57f60b2c8e980687df1293
intent: 在原Task、材料、后端能力与回收owner上持续执行冻结轮次，跨进程读取修订、交接、崩溃、未知效果和保留产物。
touchedAreas:
  - scripts/verify-autonomy-context-long-run.mjs
  - tests/fixtures/autonomy-context-c14-worker.mts
  - harness/specs/tasks/autonomy-context-c14.md
  - docs/modules/context-and-memory.md
requiredRules:
  - autonomy-context-system-contract
  - autonomy-worktree-integration
  - durable-task-system-boundary
  - identity-scope-boundary
  - backend-communication-boundary
  - disk-temp-policy
  - repository-artifact-retention
  - docs-sync
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 冻结候选和轮次后串行执行，原Task合同与检查点跨进程恢复，旧writer不能覆盖。
  - 崩溃后实际写入的文件与未结算效果保持原状态，取消和回收继续等待原owner结清。
requiredTests:
  - node scripts/verify-autonomy-context-long-run.mjs --cycles 12 --output-dir artifacts/runs/autonomy-context-long-run
  - pnpm run typecheck
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/autonomy-context-c14.md
acceptance:
  - 原SQLite、检查点、材料状态及产物与冻结输入绑定；记录独立进程身份、原始退出码、资源观察与文件摘要。
  - 同任务重复修订、暂停恢复、handoff/fork、材料撤销与backend切换仍保留关键否定与原owner边界。
  - 原委派中的进程中断保留pending/unknown，旧parent不能重夺writer，取消不能把未知效果结算为无效果。
  - dirty成果与未完成Task继续阻止工作树回收，复核原文件字节。
  - 此驱动的生命周期控制结论与C13统计收益、完整Electron和星驰最终验收分别记录，采用状态保持hold。
docs:
  required: true
  files:
    - harness/specs/tasks/autonomy-context-c14.md
    - docs/modules/context-and-memory.md
---

C14 开发子项 TF-1015 交付原owner的串行混合故障控制驱动。`--cycles` 显式冻结迭代数，最低2轮，用于跨进程切分；它不是收益样本量或资源性能门槛。源码摘要在每阶段前后回读，变化即中止。输出保留第一次失败，进程中断阶段使用自身子进程的固定故障出口。

按所有者开发优先要求，本轮不运行长程验收。C14父节点仍需C13真实四臂/消融与完整成本、受影响Electron、资源释放和指定星驰独立验收；驱动只输出生命周期控制结果与原件，不修改Task Forest、产品开关或采用默认。
