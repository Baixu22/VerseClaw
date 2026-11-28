# TF-1000 / TF-1001 首轮候选验证

源码候选为 `3e5148024ffbd158ba7121b8767088170d186a30`，tree 为 `03a03d3459155b24f3387c841aaf1425c1474a06`。各项运行开始时工作树干净，结束时源码一致。全部证据为 agent 驱动。

## 功能与标准

TF-1000 将经验链分成合规可用、独立适用标注、目录提供、最终保留、物理请求暴露、引用、采用及独立文件评分。提供来自经验桥接入口，最终保留从完整来源 pin 核对，暴露仍要求传输回执。

`versioned-exposure.json` 保存12个实际Session场景。预算淘汰场景提供2项、最终保留0项；发送前撤销场景选中2项、发送0次、确定未暴露2项；缺响应头场景暴露unknown为2项；仅引用场景引用1项、采用0项。两个检查点保持经验版本隔离，适用未提供、提供未选、选中未进入请求分别公布分子、分母与unknown。

TF-1001 在同一任务合同、库、选择器与预算下比较无经验、完整合规目录、条件目录及固定种子随机目录。`experience-selection.json` 保存种子、顺序、长度分层、估算预算与匹配；`irrelevant-experience-controls.json` 保存反向条件及不合规输入控制。四臂的过期、撤销、越域、权限、重复回执、冲突版本及关闭路径由定向回归验证。

## 验证

| 检查 | 结果 | 磁盘证据 |
|---|---|---|
| 定向回归 | 96通过 | acceptance-r2/unit.json |
| 原Session请求 | 14通过，包含12个目录/控制场景 | acceptance-r2/matrix/tests.json |
| 任务及上下文组合回归 | 200通过 | integration-r2/unit.json |
| Windows Electron | 6通过，0失败，0跳过 | electron-results.json |
| 原生类型 | exit 0 | types-r3/result.json |
| Runtime完整构建 | exit 0 | runtime-build.json |
| 前端与Electron Main构建 | exit 0 | desktop-build.log、resource-receipts.json |
| Harness与通信回放/比较 | exit 0 | acceptance-r2/result.json |
| Electron退出及源码守卫 | passed，sourceChanged=false | electron/ |

每个资源队列回执保存执行身份、原生退出码、完整进程树退出和文件绑定。依赖复用既有安装目录。类型检查使用单Go线程及显式GC参数，完整类型图保持原范围。

## 真实调用来源

`real-usage-provenance.json` 引用先前八场景 `space-bunny` 采集：25次调用、33,226 tokens，八份产物独立评分成功。原采集候选摘要为 `b44a0f5029afd4d622b7f48b754e28eedd79cc03df967a875b8796cc02d3eaac`，实际用量保留该身份。当前候选回读原数据，并以新的请求矩阵验证新增阶段账本。目录估算token与整请求实际usage分开。C13收益实验继续按自身冻结计划推进。

## 首次失败

新增阶段回读用例先执行为11通过、2失败，修复后13通过。第一轮类型检查发现测试直接访问可选指标，改为显式结构断言后通过。首轮Electron缺Runtime构建产物，由本agent按精确PID与创建时间结束该次进程树；完整构建后重新运行六场景通过。准入变化导致的未启动回执与代码执行失败分别保留在 `resource-receipts.json`。

本候选后续审查发现SEKB总开关同步检查遗漏，以及新准入回读成功后仍使用旧有效期的问题。三项新反例复现为8通过、3失败，修复后11通过。本目录保留3e5148024的原验证；最终节点判决以修复后候选及其独立PASS为准。
