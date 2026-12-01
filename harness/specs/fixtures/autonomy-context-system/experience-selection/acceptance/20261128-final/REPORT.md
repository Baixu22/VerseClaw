# TF-1000 / TF-1001 最终验收

源码候选 `139808ace705c5b5299e5569c961926d42f4c618`，tree `7057e2057cb9d63dc30fb4f255169656abad49a4`。各项运行开始时工作树干净，结束时源码未变；资源回执确认执行进程树退出。全部证据由agent执行。

## 节点交付

TF-1000的`versioned-exposure.json`从12个真实Session场景核算合规可用、独立适用标注、目录提供、最终保留、物理暴露、引用、采用及独立评分。提供来自桥接入口，最终选中从保留的完整来源pin派生。预算淘汰场景提供2项、保留0项；发送前撤销场景发送0次、确定未暴露2项；缺响应头场景暴露unknown为2项；仅引用场景引用1项、采用0项。指标逐项保存分子、分母和unknown。

TF-1001的`experience-selection.json`及`irrelevant-experience-controls.json`保存同一冻结库和任务合同下的四臂目录、抽样种子、次序、条目数、长度分层、预算及无法匹配项。回归覆盖过期、撤销、越域、权限、冲突版本、重复回执与关闭路径。

物理发送边界重新检查当前SEKB总开关，包含环境覆盖。异步owner回读成功后使用新的准入有效期，保持冻结来源pin与原投影；来源或权限变化、新准入过期继续拒绝发送。

## 验证结果

| 检查 | 结果 | 证据 |
|---|---|---|
| 目录、归因及usage定向回归 | 99通过 | acceptance-r3/unit.json |
| 原Session请求矩阵 | 14通过，含12个目录/控制场景 | acceptance-r3/matrix/tests.json |
| 任务与上下文组合回归 | 200通过 | integration-r3/unit.json |
| Windows Electron | 6通过，0失败、0跳过、0flaky | integration-r3/result.json |
| 原生类型 | exit 0 | types-r4/result.json |
| Runtime完整构建 | exit 0 | runtime-build.json |
| 前端及Electron Main新构建 | exit 0 | integration-r3/result.json |
| Harness validate/dry-run及通信回放/比较 | exit 0 | acceptance-r3/result.json |
| 指定模型代码复审 | 零发现，confidence 0.97 | autoreview.json |

依赖复用既有安装目录，临时运行和Electron profile写入D盘。执行命令、候选和结果在各`result.json`，资源准入及原生退出在`resource-receipts.json`，生产源码摘要在`source-bindings.json`。

## 来源与首次失败

先前`space-bunny`八场景采集包含25次请求、33,226 tokens和八份正确产物。`real-usage-provenance.json`保留其原候选摘要`b44a0f5029afd4d622b7f48b754e28eedd79cc03df967a875b8796cc02d3eaac`，当前候选另行验证owner与请求机制。目录估算token与整请求实际usage分别记录。C13收益判决沿原冻结实验推进。

第一次结构化审查发现SEKB总开关遗漏与准入刷新未生效；`first-review.log`保留原发现。三项新反例先执行为8通过、3失败，修复后11通过；最终复审零发现。此前3e5148024的运行证据保留在相邻`20261128/`目录。

`verification-manifest.json`固定覆盖最终运行文件。`independent-acceptance.json`由指定`ccs-ai/gpt-6.1-sol`子代理逐项回读后生成；合并与节点收口以其明确PASS为前提。最终`manifest.json`另外覆盖报告与独立判决。
