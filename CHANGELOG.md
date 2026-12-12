# 版本记录 · Changelog

## v0.1.2

- 新增可直接导入嘉立创 EDA 专业版的 `.eext`。在 PCB 面板选择或编辑接线表，查看通过数量、实际引脚和网络，以及漏接、反接、短接等问题。
- 面板与 CLI 共用接线检查逻辑。内置离线示例，可查看含漏接和短接的报告。
- 新增扩展打包命令，默认输出到「插件输出目录」。
- Added an importable JLCEDA Pro extension. The PCB panel accepts editable wiring contracts and shows connection counts, pins, nets, and wiring issues.
- The panel shares the CLI checker and includes an offline example. The extension build emits a local `.eext` package.

## v0.1.1

相比 [v0.1.0](https://github.com/Durnksoul/eda-interface-check/releases/tag/v0.1.0)，本版新增可直接运行的 ZIP，内含 CLI、接线表、三个网表示例和自动测试。使用 Node.js 20 及以上即可跑离线样例。

- README 增加下载、解压及运行指引，并收录逐版本更新说明。演示视频链接待补充，README 当前提供可复现的文本样例。
- 原有接线检查、JSON 报告和退出码适用于新版安装包。
- 验证覆盖正常接线、P/N 反接、漏接和短接，以及错误输入，四项自动测试通过。

Compared with [v0.1.0](https://github.com/Durnksoul/eda-interface-check/releases/tag/v0.1.0), this release adds a ready-to-run ZIP containing the CLI, a wiring contract, three example netlists, and automated tests. Node.js 20 or later can run the offline samples.

- Added download and setup instructions and a version history. The demo video link is pending. The README provides reproducible command-line examples.
- The package includes the existing connectivity checks, JSON reports, and exit codes.
- All four automated tests passed, covering a correctly wired interface, swapped polarity, an open and a short, and invalid input.

## v0.1.0

[首个公开版本 · First public release](https://github.com/Durnksoul/eda-interface-check/releases/tag/v0.1.0)

- 提供 `check` 和 `snapshot`。可读取本地网表，也可通过嘉立创官方 CLI 只读获取当前 PCB 网表。
- 按接线表核对连接器引脚。报告正常、接错、反接、漏接和短接，指出涉及的位号、引脚和网络。
- 提供 JSON 输出与退出码 `0`、`1`、`2`，方便脚本和桌面 AI 调用。附正常接线、P/N 反接、漏接与短接三个离线样例。
- 原版验收记录包含一次实板读取。相机接口的一组 P/N 共两条逻辑连接，两条均通过。

- Added `check` and `snapshot` for local netlists and read-only access to the active PCB through the official JLCEDA CLI.
- Checked connector pins against a wiring contract and reported incorrect, swapped, open, and shorted connections with component, pin, and net details.
- Added JSON output, exit codes `0`, `1`, and `2`, and three offline fixtures for a pass, a polarity swap, and an open plus a short.
- The original acceptance record includes a live PCB check in which both logical connections of one camera P/N pair passed.
