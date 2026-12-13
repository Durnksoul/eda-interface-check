# 模型验证

测试使用 PCB 信号仿真 v0.8.5 的 Codex 桥接、识别提示和网表校验。输入是 [可运行脚本](examples/verify-codex.mjs) 内的两条合成网络。含义从两个端点的 CSI 引脚获得，网名没有协议前缀。

准备 Node.js 20 或以上版本和官方 Codex CLI，并用 ChatGPT 账号登录。若程序未加入 PATH，可设置 `PCB_CODEX_BIN` 为本机官方可执行文件路径。

```powershell
node examples/verify-codex.mjs gpt-5.6-terra
```

2026-12-13 使用 Node.js 24.14.1 和已登录的 Codex CLI 0.177.1 实测通过。脚本启动独立的本机桥接端口，以 `gpt-5.6-terra` 发起联网请求。模型根据端点的引脚识别 `BOARD_20 / BOARD_21` 为 MIPI CSI-2 的 D-PHY 数据对，经网表校验保留 1 对，跳过 0 对。此次请求只发送合成数据。

本次测试经电脑上已有的 HTTPS 代理访问 Codex。如果直连超时，可为运行脚本的终端设置 `HTTPS_PROXY` 和 `HTTP_PROXY` 为现有代理地址，并设置 `NO_PROXY=127.0.0.1,localhost`，让本机桥接直接连接。账号需能调用所选模型。若 Codex 拒绝 5.6 Terra，可把命令参数改为同一环境下已跑通样例的 `gpt-6.1-terra`。原样例的 `gpt-5.4-mini` 被服务明确拒绝。 [Codex 模型与下线说明](https://learn.chatgpt.com/docs/models#gpt-56-sol-and-terra-retirement)

## English

Use Node.js 20 or later and sign in to the official Codex CLI with ChatGPT. Run `node examples/verify-codex.mjs gpt-5.6-terra`. If the executable is outside PATH, set `PCB_CODEX_BIN` to its path. The fixture sends two synthetic nets with generic names and CSI-2 pin labels through the project's local Codex bridge. It validates the result against the fixture netlist.

On 2026-12-13, the live run passed on Node.js 24.14.1 and Codex CLI 0.177.1 with `gpt-5.6-terra`. It identified `BOARD_20 / BOARD_21` as one MIPI CSI-2 D-PHY data pair, with zero skipped results. The run used an existing HTTPS proxy. If the direct connection times out, set `HTTPS_PROXY` and `HTTP_PROXY` in the current terminal and set `NO_PROXY=127.0.0.1,localhost` for the local bridge. If your account no longer accepts `gpt-5.6-terra`, the same fixture also passed with `gpt-6.1-terra`. [Codex model availability](https://learn.chatgpt.com/docs/models#gpt-56-sol-and-terra-retirement)

`npm test` 使用模拟服务测试 API 格式。 · The API tests in `npm test` use mock service responses.
