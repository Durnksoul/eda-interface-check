# 嘉立创接口接线验收 · JLCEDA Interface Check

#嘉立创EDA AI生态热身赛

[下载 / Download](https://github.com/Durnksoul/eda-interface-check/releases/latest) · [版本记录 / Changelog](CHANGELOG.md)

## 中文

一个只读的嘉立创 EDA CLI 验收工具。硬件开发者可以把连接器的预期引脚关系写成接线表，再从 PCB 网表检查引脚是否漏接、接错、反接或短接。报告指出对应位号、引脚、期望连接和实际网络，方便回到 EDA 修改。

本项目于 2026 年 12 月 12 日立项，拟申报工具生态赛道。代码与文档由 AI 生成，仅供参考。

[目标验收表](ACCEPTANCE.md)

### 在嘉立创 EDA 导入扩展

在嘉立创 EDA 专业版打开 **高级 → 扩展管理器 → 导入**，选择 `eda-interface-check_v0.1.2.eext` 并启用。打开目标 PCB，从 **高级 → 接口接线验收 → 检查当前 PCB** 进入。选择项目的接线表 JSON，或在面板中填写，再点「检查当前 PCB」。点「试跑离线示例」可先查看漏接和短接报告。扩展读取网表并在本机检查。

从源码打包时，在项目目录运行 `npm ci` 和 `npm run build:extension`。默认输出到上一级的「插件输出目录」，可用 `npm run build:extension -- ./artifacts` 指定输出位置。

### 安装与运行

安装 Node.js 20 或以上版本。从发布页下载 `eda-interface-check_v*.zip` 并解压，或克隆本仓库。在包含 `package.json` 的目录打开终端即可运行。离线用例无需安装其他依赖。

```powershell
node bin/cli.mjs check --contract examples/camera-contract.json --netlist examples/pass.json
node bin/cli.mjs check --contract examples/camera-contract.json --netlist examples/swapped.json
node bin/cli.mjs check --contract examples/camera-contract.json --netlist examples/open-and-short.json
npm test
```

| 用例 | 输入与预期结果 | 退出码 |
| --- | --- | --- |
| 正常接线 | `pass.json`，6/6 通过。两条 GND 连接允许共网。 | 0 |
| P/N 反接 | `swapped.json`，4/6 通过，报告 1 条 `SWAPPED`，指出 DATA_P 和 DATA_N。 | 1 |
| 漏接和短接 | `open-and-short.json`，3/6 通过，报告 `OPEN`（DATA_N 的 U1:11）和 `SHORT`（CAM_EN 与 RESET_N 共网）。 | 1 |

用例是项目自建的可复现样例网表。输入错误或嘉立创 CLI 调用失败时退出码为 2。命令加 `--json` 可供脚本和桌面 AI 判断 `passed`、逐连接状态和 `issues`。

### 验收已打开的嘉立创 PCB

在嘉立创 EDA 专业版切到目标 PCB 标签页。选择 `session list` 中对应的会话 ID，从接线图编写接线表，然后执行检查。[嘉立创 CLI 文档](https://prodocs.lceda.cn/cn/api/guide/cli.html)

```powershell
lceda-pro doctor | Out-String
lceda-pro session list | Out-String
node bin/cli.mjs check --contract path/to/board-contract.json --session SESSION_ID --json
```

官方 CLI 若未加入 PATH，可加 `--eda "C:/path/to/lceda-pro.exe"`。国际版用 `--eda easyeda-pro`。可用 `node bin/cli.mjs snapshot --session SESSION_ID` 把当前板的网表打印到标准输出，再将文件给 `--netlist` 复查。导出的网表可能包含你的 PCB 资料。

### 编写接线表

参照 [相机接口接线表](examples/camera-contract.json)。每条 `links` 记录列出 `id` 及两个 `{ "ref": ..., "pin": ... }` 端点。默认每条记录独立成组。应共网的多个引脚用相同 `group` 表示，例如连接器的多个地脚。要特判反接，在两条记录里互填对方的 `id` 为 `swapWith`。工具按用户写入的接线表核对逻辑同网关系。PCB 是否完成布线、走线质量及电气规格仍由嘉立创 DRC、板级仿真或硬件测试覆盖。

## English

A read-only interface wiring checker for the official JLCEDA Pro CLI. It compares a connector pin contract with a PCB netlist and reports missing, incorrect, reversed, or shorted connections with part and pin references.

The project started on December 12, 2026 for the tooling track. Code and documentation are AI-generated and provided for reference.

[Acceptance criteria](ACCEPTANCE.md)

The `eda-interface-check_v0.1.2.eext` package opens under **Advanced → Interface Wiring Check** after import in JLCEDA Pro's Extension Manager. Select a wiring contract for the current PCB or run the bundled offline example. To build the extension, run `npm ci` and `npm run build:extension -- ./artifacts` in this repository.

Download and extract `eda-interface-check_v*.zip` from Releases, or clone the repository. Open a terminal in the directory containing `package.json` and run the commands in the Chinese section with Node.js 20 or newer. The fixtures exercise a six-link pass, a reversed differential pair, and an open pin combined with two control nets shorted together. `npm test` checks the same outcomes automatically. Exit codes are 0 for pass, 1 for wiring issues and 2 for invalid input or failure to read EDA. Use `--json` for script integration.

On a live board, use `lceda-pro session list` to identify the window, switch to its PCB tab, and pass `--session` with a board-specific contract. Add `--eda` if the executable is outside PATH or named `easyeda-pro`. A contract lists two component-pin endpoints for each link, an optional shared `group`, and an optional reciprocal `swapWith`. The checker reads logical connectivity from the board netlist. Physical routing and electrical performance are separate checks.
