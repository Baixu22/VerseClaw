# 双臂答案输入完整性

干净候选 `72599eb69cc6b221db07c48f912075471d59df88` 通过 19 项测试及 13 步开发验证。实际 CLI 准备 27 题、54 个交错请求槽，并通过既有 Responses helper 的注入式 transport 生成 54 条脚本化响应；CLI check 对实际请求原始字节、原始响应、模型和答案逐项读回，结果 complete。模型调用为 0。

本次修复三个可复现漏洞：重复 response.id 被多个 slot 使用；完整上下文文件中的来源 pin 可被同时替换而消息摘要不变；重复 JSON 键被解析归一化后绕过请求对象比较。现分别校验 response 唯一性、报告行的 contextArtifactDigest 和实际 wire 字节摘要。原始红测试摘要保存在 regressions.json。

候选源码准入使用真实 Git 仓库回归，覆盖普通 tracked blob、未跟踪/忽略文件、Git symlink mode、路径越界、报告变更与源码摘要漂移。源码候选、上下文候选、请求配置与实际响应模型分别绑定；unknown/started和缺失usage保留partial。

四臂回放仍复现54条O3旧臂和27条历史消息；相邻结构加去重包装的完整支持为12/18。108个完整上下文文件摘要均已核对。当前命令负责准备和脚本化读回，真实同模型双臂答案、费用、owner准入和来源族盲测继续由TF-0977后续合同承担。

- checks.json：干净候选、命令、步骤和日志摘要。
- readback.json：54条脚本化请求结果与完整上下文绑定。
- review.json：指定模型独立复核及源码摘要。
- regressions.json：三个红测试和19项绿色验证。
