# PCB信号仿真 · PCB Signal Simulator

`#嘉立创EDA AI生态热身赛`

嘉立创 EDA 专业版的 SI / PI 打板前初筛扩展。直接读取当前 PCB 的走线、叠层和器件连接，比较接口在不同工作档位下的信号情况，帮助设计者在打板前发现潜在问题。

> 结果是基于 PCB 数据和模型的工程估算，不等同于整机实测或协议认证。项目代码、文档和仿真模型由 AI 生成，仅供参考。

## 能做什么

- **按接口比较档位**：分析 HDMI、USB、DP、PCIe、MIPI 等信号；HDMI 可比较分辨率、刷新率和色深。
- **分析 USB-C 两种插向**：根据实际引脚连接分别计算 USB 2.0 通道，并考虑未使用引脚形成的支线。
- **查看原因和缺项**：计算阻抗、频响和眼图，给出预计能用、预计不能用、有条件或数据不足的判断，并列出影响结论的条件。
- **整板初筛**：识别并筛选重点通道，生成报告；可从报告跳转到 PCB 问题位置，导出 Markdown 或 JSON。
- **本机计算，AI 辅助**：内置求解器可离线运行；AI 可辅助识别信号、分配重点通道或补充器件模型，并非计算引擎。

## 安装和使用

**[v1.0 首个公测版](https://github.com/Durnksoul/eda-interface-check/releases/tag/v1.0)** · [版本与内测代号对照](CHANGELOG.md)

1. 使用嘉立创 EDA 专业版 **4.1.105 至 4.x**，打开有实际走线的 PCB。早期 4.x 版本需支持相关网表、圆弧和叠层 API。
2. 从 [GitHub Releases](https://github.com/Durnksoul/eda-interface-check/releases/tag/v1.0) 下载公开版 `.eext`，在 **高级 → 扩展管理器 → 导入** 中安装并启用。
3. 从 **高级 → PCB信号仿真** 选择入口。

| 入口 | 首次使用 |
|---|---|
| SI 信号完整性 | 一键分析整板，默认深入最多 8 条。原高速信号初筛移到「接口仿真」。在「风险定位」跳转，在「仿真报告」导出 |
| PI 电源完整性 | 先分析整板，再核对负载和地回流。可单独计算直流压降、电流密度和 PDN 阻抗。未算电源不能当作通过 |
| AI 模型设置 | 选择本机 Agent 或 API。无配置时可离线使用本地规则。模型推荐、检测和用量说明见[指南](GUIDE.md) |
| 仿真模型库 | 查内置、本机、在线及缺失候选，核对来源。缺失扫描仅覆盖部分 PI 负载和疑似 ESD |

计算需要相应的走线、叠层和覆铜数据。手动添加信号和板内仿真无需 AI；联网 AI 或本机 Agent 需要额外配置。

## 从源码构建与验证

完整打包用 Windows x64、.NET Framework csc、npm 和官方 Node.js 24.14.1 win-x64。也可以通过 PCB_NODE_X64 指向该版本 node.exe。仅导入无需这些工具。

```bash
npm ci
npm run build
npm test
```

`npm test` 运行离线测试。计算模型、复现用例和已有验证范围见 [模型验证](MODEL-VERIFICATION.md)；版本变化见 [更新记录](CHANGELOG.md)。

## 更多资料

[开发规范](AGENTS.md) · [项目状态](PROJECT-STATUS.md) · [代码架构](ARCHITECTURE.md) · [仿真验证](SIMULATION-VALIDATION.md) · [路线图](ROADMAP.md)

- [详细使用指南](GUIDE.md)：安装、AI、本机 Agent、桌面 Codex 和官方 CLI 的完整说明。
- [模型目录与限制](MODEL-CATALOG.md) · [目标验收表](ACCEPTANCE.md) · [开发时间线](DEVELOPMENT.md)

## English

An extension for JLCEDA Pro that screens high-speed PCB signals using the board's routing, stackup and connections. It compares interface operating modes, estimates impedance and eye diagrams, and reports assumptions and missing data. The built-in solver can run offline; AI assistance is optional.

Install the `.eext` from [GitHub Releases](https://github.com/Durnksoul/eda-interface-check/releases/tag/v1.0), open a routed PCB, and select **Advanced → PCB Signal Simulator**. Results are engineering estimates, not hardware measurements or compliance certification. See the [full guide](GUIDE.md) for setup and limitations.

**v1.0 is the first public beta.** All project code, documentation and simulation models are AI-generated for reference only. Earlier builds are grouped under internal testing in the changelog, including the publicly downloadable v0.8.

The four entries are SI (board scan, interface modes, risk locations and reports), PI (board screening, DC drop, current density, lumped PDN impedance and reports), AI settings and the simulation model library. Missing candidates cover selected power loads and suspected ESD parts only. Check uncomputed rails, load assumptions and return paths before using estimates.

Use JLCEDA Pro 4.1.105–4.x. Offline screening needs no external runtime. For a local Agent on Windows x64, save and run the included installer, enable external interaction and configure an official CLI. API access is optional. Datasheet lookup needs the bridge and Poppler. A full source build requires Windows x64, .NET Framework csc and the pinned Node.js 24.14.1 win-x64 binary.
