# Agent resource queue

给资源协调聊天使用的本地命令行组件。Python 3.10+、SQLite 和 psutil；本机已安装 psutil。另一台机器可运行 `python -m pip install psutil`。所有操作结果和错误输出 JSON。

默认状态目录为 `D:/ClawX-acceptance/resource-queue`，临时输出为 `D:/tmp`。程序每 5 秒采样，更新 `status.json` 与 `processes.json`；数据库保存队列、进程归属、状态转换和最近 720 次资源采样。命令日志与回执保存在 `runs/<id>/`。

## Task Forest 统一执行工作流

已接入的仓库使用 `submit` 提交重型命令。调度器负责等待、排序、启动与回执；执行时自动使用 Task Forest 的内存限制与独立 scratch。父进程先退出时等待同一 Job Object 内的子进程结束。原 `enqueue --file` 仍可用，同样经过此执行入口。

```powershell
python D:/ClawX/scripts/resource-queue/resource_queue.py submit --id check-r1 --session-id $env:CODEX_SESSION_ID --task-id TF-1234 --worktree D:/ClawX-work/example --memory-mib 512 --bind D:/ClawX-work/example/check.py -- python check.py
python C:/Users/27933/.codex/skills/task-forest/scripts/task_forest.py work --workspace D:/ClawX --session-id $env:CODEX_SESSION_ID
python C:/Users/27933/.codex/skills/task-forest/scripts/task_forest.py work --workspace D:/ClawX --session-id $env:CODEX_SESSION_ID --after 123 --wait-seconds 60
```

每次消费返回的 `cursor`，下一次传入 `--after`；`hasMore` 为真时继续读取。资源等待由 monitor 完成，会话无需另建预算轮询脚本。`work` 读取队列数据库中的真实终态回执；`show/list/todo` 自动附加 `execution`。回执比开发摘要更新时，`narrativeNeedsRefresh` 标记过期叙述并给出消费回执的下一步。任务的正式验收状态仍由原 acceptance 合同决定。

入队和启动检查有效 claim、session 与工作树。未纳入 TF 的临时工作须写 `--untracked-reason`。若验收使用独立候选工作树，在 JSON 提交中提供 `executionCandidate: {claimWorktree, worktree, commit}`；要求同一 Git 仓库、精确 HEAD 和原 claim，不接受任意临时目录冒充开发树。`bindings` 继续冻结具体源码和驱动。

新受管执行的 `managedExecutionVerified` 同时要求队列回执、资源回执和资源数据库身份匹配，进程与 scratch 回收通过。旧队列成功记录显示 `legacy_completed`，保留原证据并标明没有新资源控制回执。任务尚有 queued/running/attention 或失配回执时，TF 的关闭操作拒绝；历史失败保留供审查。

已注册仓库直接调用 TF `run` 会得到统一提交入口，不能绕过队列抢占。任意 shell 启动的进程由 `workflow.unmanagedHeavyProcesses` 暴露，仍会参与系统容量与 heavy-slot 判定。宿主 shell 权限不属于本工具的安全沙箱，机器检查负责阻止这些进程被误记成受管成功。

安装器通过精确源码锚点更新现有 skill，保存原文件与 SHA256。部署前先结算活动作业、停止 observer，更新代码后恢复相同 dispatch 设置。队列记录、冻结 argv、优先级和产品门槛保持原值。安装命令中的 `--workspace` 和 `--state` 用于启用仓库路由；未传这两项时只安装 skill 适配器。

```powershell
python scripts/resource-queue/install_workflow.py --skill-dir C:/Users/27933/.codex/skills/task-forest --backup D:/tmp/tf-workflow-backup --workspace D:/ClawX --state D:/ClawX-acceptance/resource-queue
```

## 对话接续入口

```powershell
python -X utf8 -B D:/ClawX/scripts/resource-queue/resource_queue.py status
```

也可以直接读取 `D:/ClawX-acceptance/resource-queue/status.json`。`observedAtISO` 和 `validUntil` 表示观察时间与有效期；`jobs` 是本组件队列，`legacy.requests` 是原协调队列，`tracked` 是已登记的外部进程。

模型先看 `legacy.active`、`legacy.errors`、各任务的 `waitReasons`，再决定下一步。`status --refresh` 获取新快照；`inspect <id>` 回读单项；`events --limit 30` 获取状态变更。旧窗口通过 `currentReadyQueue` 和精确 SHA256 读取，旧队列的历史描述不参与本组件准入判断。

```powershell
python -X utf8 -B D:/ClawX/scripts/resource-queue/resource_queue.py init --legacy D:/ClawX-acceptance/g4-relay-01a203a1/runtime-verification-r1/validation-window.json
python -X utf8 -B D:/ClawX/scripts/resource-queue/resource_queue.py start
python -X utf8 -B D:/ClawX/scripts/resource-queue/resource_queue.py processes --name python --limit 30
```

`start` 在 Windows 隐藏启动唯一监控进程。`stop` 请求这个监控进程退出，已启动的任务继续由各自 supervisor 记录。接续时再次 `start` 会返回现有 PID 与创建时间。

## 新任务的登记与执行

将任务写成 JSON 文件，使用绝对 cwd 和 argv 数组。资源值均为 MiB；`cpuSlots` 表示调度份额，`heavy` 表示占用唯一重型任务槽，`exclusive` 表示互斥资源名称。优先级 0 最高，9 最低，同优先级按入队时间排序。

```json
{
  "id": "my-check-r1",
  "title": "Focused local check",
  "owner": "codex/my-chat",
  "threadId": "my-chat-id",
  "cwd": "D:/my-project",
  "argv": ["C:/Program Files/nodejs/node.exe", "scripts/check.mjs"],
  "priority": 5,
  "maxSeconds": 120,
  "resources": {
    "memoryMiB": 512,
    "commitMiB": 512,
    "cpuSlots": 1,
    "diskMiB": 128,
    "heavy": true,
    "exclusive": ["my-project-build"]
  },
  "dependsOn": [],
  "bindings": ["D:/my-project/scripts/check.mjs"]
}
```

`bindings` 可填写文件路径让组件冻结 SHA256，也可使用 `{"path":"...","sha256":"..."}` 指定已有 SHA256。入队和启动前都会核对这些文件。传入 argv 的内容会保存在执行记录中，凭据应通过现有环境变量继承。

```powershell
python -X utf8 -B D:/ClawX/scripts/resource-queue/resource_queue.py enqueue --file D:/tmp/my-check-r1.json
python -X utf8 -B D:/ClawX/scripts/resource-queue/resource_queue.py run my-check-r1
python -X utf8 -B D:/ClawX/scripts/resource-queue/resource_queue.py inspect my-check-r1
```

`run-next` 原子领取当前可运行的下一项；返回 `bypassed` 解释被暂时跳过的等待项。显式 `run <id>` 仍遵守已排队任务的 priority/createdAt 顺序，不能越过更早的 queued 任务。需要自动消化新队列时，使用 `start --dispatch`；已经运行的监控需先 `stop` 并确认退出，再以该参数启动。原 G4 请求只读展示，执行继续使用原协调器的冻结计划与 grant。

默认一次运行一个本组件任务，CPU 份额为物理核心数减一，保留 512 MiB 物理内存、512 MiB 提交余量和 2 GiB 磁盘余量，系统 CPU 高于 85% 时等待。剩余资源还会扣除其他未释放的预约；进程已经消耗的内存按新探针计算，避免重复扣除。

这是启动准入和占用记录。进程超出内存估计会显示在 `currentUsage`、`peaks` 中；超过 `maxSeconds` 会记录 attention 并保留运行，最终回执记为预算超限。Windows 使用 Job Object 观察整个进程树，父进程先退出时仍等待子进程结束。Linux/macOS 使用采样发现的父子关系。

同一任务 id 只允许一次领取。失败回执保留，后续尝试使用新 id。`cancel <id>` 可取消尚未领取的项；取消未启动的预约还需领取时返回的 `--token`。已启动的任务以实际回执结算。

## 外部进程与手动执行

把已有进程登记到模型可读的观察记录：

```powershell
python -X utf8 -B D:/ClawX/scripts/resource-queue/resource_queue.py track --id g4-waiter-r1 --pid 12345 --created 1795590000.123 --owner codex/g4 --thread-id g4-chat-id
```

`--created` 是进程创建时间的 Unix 秒数，可从 `processes.json` 获取；省略时使用登记瞬间的身份。外部进程消失时记为 `exited_unknown`，实际退出码继续从原 driver 回执读取。

手动启动路径依次使用 `reserve <id>`、`attach <id> --token ... --pid ... --created ...`、`finish <id> --token ... --receipt ...`。`finish` 要求进程树已退出，JSON 回执包含匹配的 `jobId`、`commandDigest`、`actor`（等于任务 owner）、`driven_by: "agent"` 和整数 `exitCode`。回执路径和 SHA256 进入事件日志。

预约超过 120 秒没有实际启动、supervisor 消失或回执不匹配时，组件将任务保留在 attention 并继续占用预约。agent 需检查实际进程及回执，再完成结算；程序不会凭计时器重复启动旧任务。

## 验证与文件

```powershell
python -X utf8 -B D:/ClawX/scripts/resource-queue/test_resource_queue.py
```

测试使用独立数据库与短时本地子进程，原始日志和报告留在 `D:/tmp/resource-queue-tests-<run>/`。

| 文件 | 作用 |
| --- | --- |
| `queue.sqlite3` | 事务队列、归属、事件、资源历史 |
| `status.json` | 模型恢复协调状态的入口 |
| `processes.json` | 最新进程身份、CPU、内存与 I/O，包含全机进程清单 |
| `monitor.log` | 监控进程诊断 |
| `runs/<id>/receipt.json` | 命令身份、退出码、进程树退出与资源峰值 |
| `runs/<id>/stdout.log`、`stderr.log` | 保留原始命令输出 |

策略通过 `init --policy <json>` 调整；`--state <absolute-directory>` 或环境变量 `RESOURCE_QUEUE_STATE` 指定独立状态库。Windows 的状态和临时目录使用 D:。Task Forest 继续管理项目任务进度，本组件记录机器占用与执行队列。
