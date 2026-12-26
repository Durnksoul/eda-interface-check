# 代码架构与入口

[开发规范](AGENTS.md) · [项目状态](PROJECT-STATUS.md) · [代码架构](ARCHITECTURE.md) · [仿真验证](SIMULATION-VALIDATION.md) · [路线图](ROADMAP.md)

以下无后缀模块均为 `src/` 下的 .mjs 文件，命令行和构建文件单独标路径。

## 菜单与视图

`extension.json` 的四个 registerFn 指向 `src/index.js`。`workbench` 只处理页签、可见性和返回动作，页面各自持有计算结果。切页不应重复请求模型。

| 入口 | HTML / 控制器 | 数据和操作 |
|---|---|---|
| SI 信号完整性 | iframe/board-report.html / board-report-app | 整板分析、接口仿真、风险定位、仿真报告。build.mjs 把 signals.html 和 hdmi.html 嵌入模板，首次打开接口时挂载 Shadow DOM 并初始化 signal-app，通过 interface-root 隔离重复 ID |
| PI 电源完整性 | iframe/power.html / pi-app | 整板分析、直流压降、PDN 阻抗、风险定位、仿真报告。直流和扫频共享端点，切换工况需重算，分别导出单路与整板 |
| AI 模型设置 | iframe/ai-models.html / ai-models-app | 选择本机 Agent 或 API、推荐模型、检测、测试与切回本地规则 |
| 仿真模型库 | iframe/model-library.html / part-model-panel | 目录、来源、验证状态、导入导出及投稿。缺失候选读取当前 PCB 与缓存，不自动联网 |

## 从版图到结果

1. `pcb-board` 读当前板和网表。桌面调用从 `dist/pcb-signal-cli.js` 进入，先 inventory 再按 boardId 校验。板内文本仅作为数据。菜单直接读宿主 API，离线计算不依赖 CLI 常驻。
2. SI 的 `signal-identification`、`basic-screening` 和 `board-routing` 整理端点、布线与首筛。`board-report` 汇总重点通道，`board-prototype-advice` 提供 SI 打样建议，`board-locate` 负责画布定位。`signal-layout`、`channel-run`、`signal-channel` 处理普通通道，HDMI 走 `hdmi-layout` 和 `hdmi-channel`。`stackup-channel` 与 `channel-discontinuities` 处理截面和局部不连续。USB 另有 usb2-network 与 usb-return 系列，存储总线与卡接口见 memory-timing、microsd 相关模块。`channel-models` 只读取受支持的模型子集。
3. PI 的 `pi` 从 powerNets 到 analyzePower，再由 assessPower 按场景汇总。导体网格、有限面积焊盘与过孔构成电阻网络，预条件共轭梯度法求电位，汇总路径压降和局部电流密度。集总 PDN 需另核对地和去耦参数。`pi-loads` 含特定器件场景，不能泛化为所有板子的真实负载。
4. `pi-discovery` 按厂商和完整料号分组。先内置、再本机，显式联网动作才向 `cli/part-model-source.mjs`、`cli/pi-pdf.mjs` 请求支持的原厂资料。每轮最多 16 个新料号，明确未命中短缓存 10 分钟。校验订货号、引脚、封装与供电后由 `part-model-store` 保存。无唯一供电端时可仅列出电流。SI 匹配还用 part-model-schema、part-model-library 和已审核目录，补模需先征得同意。
5. `ai-models` 管理配置和调用，`model-options` 提供建议。`cli/codex-launcher.mjs` 和 `cli/codex-bridge.mjs` 在回环地址工作，使用官方 CLI 已配置的状态。API 支持 OpenAI Chat Completions / Responses、Claude Messages 和 DeepSeek 兼容接口。候选需网表复核，数值始终由 CPU 求解。

## 构建与回归

`build.mjs` 使用 esbuild 和 JSZip，检查面板资源路径，编译 `scripts/BridgeSetup.cs`，嵌入指定 Node、桥接和启动器。扩展分发包和 CLI 构建不同。测试在 `test/`，页面集成还应从最终 ZIP 检查资源、首屏和导航。修改接口面板时同时验证 HDMI、普通通道、卡接口和模型弹窗使用同一作用域。
