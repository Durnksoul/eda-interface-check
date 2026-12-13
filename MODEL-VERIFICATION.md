# 模型验证

测试使用 PCB 信号仿真 v0.8.5 的 Codex 桥接、识别提示和网表校验。输入是 [可运行脚本](examples/verify-codex.mjs) 内的两条合成网络。含义从两个端点的 CSI 引脚获得，网名没有协议前缀。

准备 Node.js 20 或以上版本和官方 Codex CLI，用支持该模型的账号登录 Codex。若程序未加入 PATH，可设置 `PCB_CODEX_BIN` 为本机官方可执行文件路径。执行：

```powershell
node examples/verify-codex.mjs gpt-5.4-mini
```

预期输出为 `dphy` 数据对 `BOARD_20 / BOARD_21`，并通过板内网表校验。脚本启动独立本机端口，使用官方 CLI 调用所选模型。该试验只发送合成输入。

2026-12-13 使用已登录的 OpenAI Codex CLI 0.177.1 验证 `gpt-5.4-mini`。桥接未收到有效结果，单独的最小请求也未在 45 秒内返回。联机验收待复测。`npm test` 中对各 API 格式的测试使用模拟服务响应。
