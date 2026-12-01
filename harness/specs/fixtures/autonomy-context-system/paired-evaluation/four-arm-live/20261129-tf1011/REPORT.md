# TF-1011 四臂执行验收

同检查点真实四臂执行、原始请求和成本回放已通过独立验收，模型 ccs-ai/gpt-6.1-sol，结论 PASS。

- 源码候选：`f23a9c77e81bf8e411615a0050601963573045fc`。
- 定向测试：114 项；类型、Lint、Harness、通信检查及脚本四臂通过。
- 真实调用：4 臂、12 次 space-bunny 请求、21718 tokens；原件回放和五项篡改控制通过。
- 检查点准备标记 agent 驱动，复用 Session/Task、原遮蔽与工作视图 owner；真实模型续跑单独保存。
- C13 判决：EVIDENCE_INSUFFICIENT，价格保留 unknown，主实验每层26,173独立配对门槛保持。

默认 relevance 两臂继续可用；显式 --comparison main 使用四臂，每臂最多4次请求，总上限16次，禁止自动重试。
