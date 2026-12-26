# 仿真模型目录 · Simulation model catalog

对应 PCB 信号仿真 v0.8.18。器件寄生近似进入板内通道求解。通用走线模型按 PCB 几何计算。端点规格只用于判档及说明条件。下表的典型／保守取值为当前代码的仿真输入。

This catalog covers PCB Signal Simulator v0.8.18. Component parasitics contribute to the channel solution. Generic interconnect models use PCB geometry. Endpoint ratings constrain screening verdicts. The typical and stress values shown below are inputs used by the solver.

## 分类与补模 · Categories and model completion

内置库列出 24 条记录。保护器件 8 条、电阻电容 3 条、磁性器件 3 条、连接器与排线 2 条、收发端 5 条、走线与回流 3 条。第七类提供文件检查。高速信号初筛可将匹配文件接入计算。点击记录可查看它参与数值计算、仅限制档位还是仅识别器件。 [目录定义](src/model-profiles.mjs)

- 非 HDMI 单路径通道跟踪标称电感时，采用无损串联电感，工作频带须低于自谐振频率。磁珠、共模器件仍需宽带参数。
- 对缺少标称值的双引脚串联 R、C、L，使用本版桥接。原厂 PDF 订货行须同时包含完整料号、匹配的封装和带单位的数值。Coilcraft、Vishay 和 Murata 需提供受支持的原厂 PDF 地址。仅在核对无极性、1/2 焊盘和预览值后保存。网表可解析的标称值优先。
- **S 参数**支持无源 Touchstone 1.x .s2p 和全矩阵 .s4p，使用显式频率单位、RI／MA／DB 和统一参考阻抗。.s2p 要指定单端或差分等效类型及 PCB 侧端口，差分等效 R 指跨 P/N 阻抗。.s4p 要按 PCB 侧 P/N、外侧 P/N 填写四个端口号。级联边界在指定 PCB 端点外侧。差模结果采用共模匹配端接。文件必须覆盖所选档位的扫频及眼图带宽，最低频点略高于直流时会说明低频近似。
- **IBIS**要求 [Component] 与网表完整原厂料号吻合，所选 [Pin] 能定位到 Input 或 I/O 接收模型。模型使用 C_comp、封装及引脚的 R/L/C 建立线性接收负载。发送电平、边沿和终端门限仍采用协议初筛假设。若用了 [Model Selector]，可填写明确的模型名。对具有不对称寄生的差分接收端，需另行建模。
- HDMI 整口比较仅把外接文件应用在当前选中的数据或时钟通道，其他通道仍按各自 PCB 数据初筛。文件只在本机读取。 [模型读取](src/model-file.mjs) · [通道级联](src/channel-models.mjs)

The 24 entries cover protection parts, passives, magnetics, connectors, endpoints and routing. The screening panel cascades passive Touchstone 1.x S2P or full-matrix S4P models at a selected terminal with explicit port mapping and frequency coverage. For an IBIS receiver, it matches the PCB part and pins, then uses C_comp and lumped package R/L/C. Transmit waveforms and thresholds use the protocol screening assumptions. Series inductors use an ideal below-resonance approximation. Where a series R/C/L value is missing, the updated bridge requires a matching manufacturer row with the exact order code, package and explicit unit. Confirm the nonpolar two-pin connection before saving.

## 器件寄生 · Component parasitics

这些模型用于实际铜线路径上的 ESD 负载。HDMI TMDS 和其他受支持高速接口共用此模型库，仍需读取相应焊盘与铜线。L 为封装寄生的敏感度假设。求解范围为小信号通道。 [匹配规则与参数](src/signal-components.mjs)

The ESD loads apply to routed HDMI TMDS and other supported high-speed channels where the pad and copper can be extracted. Package inductance values are sensitivity assumptions for small-signal screening. [Matching rules and parameters](src/signal-components.mjs)

| 厂家与料号 / Maker and part | 代码匹配 / Match | 模型范围 / Model scope | 资料 / Reference |
| --- | --- | --- | --- |
| TI `TPD1E01B04DPYR` | 完整料号，DPY / X1SON-2；1、2 脚一端信号一端地，可互换 / Exact MPN; either pin may connect to the signal | 内置，HDMI/USB 小信号并联 C 0.20/0.23 pF，L 0.25/0.75 nH / Built-in shunt | [TI PDF](https://www.ti.com/lit/ds/symlink/tpd1e01b04.pdf#page=5) |
| Nexperia `PESD5V0X1BCAL` | 完整料号，SOD882 / DFN1006-2；1、2 脚一端信号一端地，可互换 / Exact MPN; either pin may connect to the signal | 内置，HDMI/USB 小信号并联 C 0.85/0.95 pF，L 0.25/0.75 nH / Built-in shunt | [Nexperia PDF](https://assets.nexperia.com/documents/data-sheet/PESD5V0X1BCAL.pdf#page=4) |
| Semtech `RClamp0524P.TCT`、TECH PUBLIC `RCLAMP0524P` | `RCLAMP0524P`、`C907837` | 两线配对 0.35/0.75 pF，单腿 0.60/0.80 pF，L 0.25/0.75 nH。旧版共用的敏感度近似 / Paired and single-leg sensitivity values shared by legacy matches. | [Semtech](https://www.semtech.com/products/circuit-protection/low-capacitance/rclamp0524p) · [TECH PUBLIC C907837](https://www.lcsc.com/product-detail/C907837.html) |
| Semtech `RClamp0524PATCT` | `RClamp0524PA`、`RClamp0524PATCT`、`C40960` | I/O 间 0.30/0.40 pF，单腿 0.60/0.80 pF，L 0.25/0.75 nH。按 1/2/4/5 加载，6/7/9/10 作为直通位置 / Loads I/O pins; flow-through pads do not add duplicate loads. | [Semtech](https://www.semtech.com/products/circuit-protection/low-capacitance/rclamp0524pa) |
| BORN `0402ESDA-05N` | `0402ESDA-05N`、`C316049` | 单端 1.50/2.50 pF，L 0.35/0.85 nH，均为当前仿真取值 / Single-leg screening values. | [BORN 数据手册 / data sheet](https://datasheet.lcsc.com/datasheet/pdf/886bd0be891ed44e5b17b42153dc1cdb.pdf?productCode=C316049) |
| Will Semiconductor `ESD5344D` | 网表文本 `ESD5344D` / part text | 单腿 0.40/0.50 pF、L 0.25/0.75 nH，通用加载假设。原厂手册源中 I/O 到地最大值为 0.65 pF / Legacy values; the linked data sheet lists a 0.65 pF I/O-to-ground maximum. | [原厂数据手册 / Manufacturer data sheet](https://www.omnivision-group.com/files/product/files/ESD5344D%20-%20Rev%201.6.pdf#page=3) |

## USB 2.0 回流证据 · USB 2.0 return-path evidence

| 厂家与料号 / Maker and part | 代码匹配 / Match | 使用范围 / Usage | 资料 / Reference |
| --- | --- | --- | --- |
| BORN `BDFN2C051V` | `C152024` | USB 2.0 电源覆铜至地的回流支路，以 10 pF 计算理想容抗 / Estimates ideal reactance with 10 pF on a supply-to-ground return branch. | [C152024](https://www.lcsc.com/product-detail/C152024.html) |
| BHFUSE `BSMD0805-100-6V` | `C883112` | USB 2.0 电源回流支路列出 0.04/0.27 Ω 直流电阻。几何下界和后级标称电容独立报告 / Reports DC resistance alongside the routing lower bound and downstream nominal capacitance. | [C883112](https://www.lcsc.com/product-detail/C883112.html) |

高速档先以 0.22 mm 网格核对铜形连通性，需要时降至 0.12 mm。相邻连通单元合并成约 2.6 mm 的求解节点。用铜形和叠层估算平面电阻、电感和到地分布电容，过孔按 RL 支路处理。以地层为理想端，按 5%／20% 的差分耦合把换层点阻抗带入板内眼图。耦合参数用于敏感度估算。 [回流网格](src/usb-return-mesh.mjs) · [频域求解](src/usb-return-solve.mjs) · [电源与地平面网格法参考](https://epsilon.ece.gatech.edu/publications/2014/Triangle.pdf)

High Speed uses a 0.22 mm raster for copper connectivity and retries at 0.12 mm when necessary. Connected cells are grouped into roughly 2.6 mm circuit elements. Copper geometry and stackup define sheet resistance, inductance and capacitance to the ideal ground plane. Vias are RL branches. Transition impedances enter the eye calculation with assumed 5% and 20% differential coupling. [Return mesh](src/usb-return-mesh.mjs) · [Frequency-domain solver](src/usb-return-solve.mjs)

两组器件寄生假设 / Component sensitivity assumptions

| 寄生参数 / Parasitic | 典型假设 / Typical | 保守假设 / Stress |
| --- | --- | --- |
| 单颗去耦 ESR / ESL | 0.02 Ω / 0.5 nH | 0.10 Ω / 2 nH |
| 馈电器件 ESL / Feeder ESL | 0.5 nH | 3 nH |
| 对地二极管 ESR / ESL | 0.05 Ω / 0.25 nH | 0.25 Ω / 0.75 nH |

## 通用走线与无源器件 · Generic routing and passives

| 类型 / Type | 使用范围与参数 / Scope and parameters |
| --- | --- |
| 顶、底层微带 / Outer-layer microstrip | 以线宽、间距、铜厚、距参考层高度及介电常数估算阻抗和传播时延。损耗使用介损和铜粗糙度假设 / Uses trace and stackup geometry for impedance and delay; loss uses dielectric and copper roughness assumptions. [截面公式 / Cross-section](src/microstrip.mjs) |
| 过孔、参考层开口 / Vias and plane openings | 顶底贯通过孔使用集总电感、电容，参考层开口按可确认的邻近参考铜修正。缺数据的段会在报告指出 / Through vias use a lumped equivalent; nearby confirmed copper informs return-path estimates. [不连续点 / Discontinuities](src/channel-discontinuities.mjs) |
| 分支、回并 / Stubs and reconvergent branches | 传输线及负载。USB 2.0 分叉回并采用节点导纳；已知的不活动 Type-C 触点按开路 / Transmission lines and loads. USB 2.0 uses a nodal solver for reconvergence and opens known inactive Type-C contacts. [USB 分支 / USB branch solver](src/usb2-network.mjs) |
| 电阻、电容 / R and C | 按双焊盘拓扑和网表可解析标称值建模，适用于可追踪的高速通道串联或分流 / Uses nominal netlist values where two-pad series or shunt topology is confirmed. [器件参数 / Part handling](src/signal-components.mjs) |

## 用于判档的端点资料 · Endpoint ratings used in screening

| 厂家与料号 / Maker and part | 匹配与用途 / Match and use | 资料 / Reference |
| --- | --- | --- |
| Toshiba `TC358743XBG` | `TC358743` 或 `TC358743XBG` 加已核对的 CSI-2 引脚对；1 Gb/s/通道 / CSI-2 matching requires the documented pair; 1 Gb/s per lane. | [Toshiba](https://toshiba.semicon-storage.com/info/TC358743XBG_datasheet_en_20260511.pdf?did=35655&prodName=TC358743XBG) |
| Toshiba `TC358743XBG` HDMI 输入 / HDMI input | 核对 HDMI BGA 引脚后采用 1080p60 和 165 MHz TMDS 规格 / Checks BGA pin mapping before applying the documented 1080p60 and 165 MHz limits. | [Toshiba](https://toshiba-semicon-storage.com/info/TC358743XBG_datasheet_en_20260305.pdf?did=35655&prodName=TC358743XBG) |
| Raspberry Pi `CM0 / CM0Lite` HDMI 输出 / HDMI output | 核对 HDMI 引脚后按原厂明确给出的 1080p30 支持范围作判断，低分辨率模式仍依赖固件和 EDID / Uses the published 1080p30 support after checking the pin mapping. Lower-resolution configurations depend on firmware and EDID. | [Raspberry Pi](https://pip-assets.raspberrypi.com/categories/1286-raspberry-pi-compute-module-zero/documents/RP-009251-DS-3-cm0-datasheet.pdf#page=6) |
| `TC358743XBG → CM0` CSI 驱动档 / CSI driver presets | 时钟与四条数据通道的 P/N 逐一匹配，桥接芯片网表有 27 MHz 参考时钟时增加 594 和 972 Mb/s/通道；对应的驱动配置需同时满足 / Adds the 594 and 972 Mb/s-per-lane configurations when pin mapping and the 27 MHz reference are verified. The running driver configuration still matters. | [Raspberry Pi Linux](https://github.com/raspberrypi/linux/blob/rpi-6.18.y/drivers/media/i2c/tc358743.c#L1955-L1992) |
| `GM8775C` | 同型号 DSI 接收端，1 Gb/s/通道。所链接规格书由 NXP 社区附件提供，代码无厂商字段匹配 / DSI receiver, 1 Gb/s per lane. The code matches part text; source is a data sheet attached to the NXP forum. | [规格书 / Data sheet](https://community.nxp.com/pwmxy87654/attachments/pwmxy87654/imx-processors/174443/1/GM8775C%20%E8%A7%84%E6%A0%BC%E4%B9%A6%20%28%20MIPI%20%E8%BD%AC%E5%8D%95%E5%8F%8C%E9%80%9A%E9%81%93LVDS%29.pdf#page=4) |
| Raspberry Pi `Compute Module Zero` | `CM0`。MIPI 100 Ω 布线目标、P/N 长差 0.15 mm，单通道速率待查 / MIPI routing guidance of 100 Ω and 0.15 mm length mismatch. Lane rate remains unknown. | [Raspberry Pi](https://pip-assets.raspberrypi.com/categories/1286-raspberry-pi-compute-module-zero/documents/RP-009251-DS-3-cm0-datasheet.pdf) |
| `HC-FPC-05-09-22RLTAG` | 同型号或 `C5213756`。FPC 连接器，报告缺外接屏与排线速率 / Identifies FPC and reports missing display and flex data. | [C5213756](https://www.lcsc.com/product-detail/C5213756.html) |
| Realtek `RTL8211F` 系列 / family | 型号文本匹配，读取 RGMII TX/RX 延时绑带。实际设置还取决于 PHY 与 MAC 寄存器 / Reads straps for RGMII timing; actual delay also depends on register settings. | [判定代码 / Screening logic](src/signal-components.mjs) |

## 在线目录和本机补模 · Online catalog and local additions

| 审核种子目录 / Reviewed seed catalog | 封装和引脚 / Package and pins | 典型和保守 / Typical and stress |
| --- | --- | --- |
| [TI `TPD1E01B04DPLR`](https://www.ti.com/lit/ds/symlink/tpd1e01b04.pdf#page=5) | DPL / X2SON-2；1、2 脚可互换作为信号和地 / Reversible | C 0.18/0.20 pF，1 MHz，0 V；L 0.25/0.75 nH |
| [TI `TPD1E05U06DPYR`、`TPD1E05U06DYAR`](https://www.ti.com/lit/ds/symlink/tpd1e05u06.pdf#page=7) | DPY / X1SON-2，DYA / SOD-523；1 信号，2 地 / 1 I/O, 2 GND | C 0.42/0.55 pF，1 MHz，2.5 V；L 0.25/0.75 nH。0.55 pF 为保守估算 / 0.55 pF is estimated |

扩充目录有 15 条记录，其中 10 条是 ESD，5 条是串联标称值。后者覆盖 Vishay 100 Ω 电阻、KEMET 10 pF 与 100 nF 电容、Coilcraft 4.7 nH 与 10 nH 电感。串联档采用通用器件寄生和已读出的板内几何。电感用于自谐振频率以下的估算。旧地址保留五条 ESD 供旧版使用。 [结构化模型代码](src/part-model-catalog.mjs)

扩充后的补模通过本机桥接和 Poppler 读取受支持厂家官方 PDF。KEMET MLCC 可自动定位到完整料号的规格书，核对首面的料号、标称值和 EIA 封装。其他支持的串联器件允许 AI 引用分开列出的订货行与标称值行，两处均须明确写出同一完整料号。选定的联网 AI 只提取表格证据。扩展核对完整料号、实际焊盘、测量条件与单位，预览确认后保存并重算。同一接法后续可离线复用。封装电感采用敏感度估算。PDF 缺文字或关键表格、料号或接法不同、器件是多路阵列或所需模型超出格式时，报告说明具体缺项。 [资料校验](src/part-model-evidence.mjs)

The expanded catalog includes 10 ESD shunts and five nominal series passive records. The legacy feed retains the five original ESD entries. Existing locally stored models remain usable. Series models use nominal values with the existing solver assumptions, including ideal inductance below self-resonance. The bridge reads text PDFs from TI, Nexperia, ST and onsemi using Poppler. The chosen hosted AI extracts table evidence; the extension checks the literal part number, pads, units and source rows before showing a preview. Confirmed models rerun the channel and can be reused offline. Missing or unsupported evidence remains visible in the screening report. [Model validation](src/part-model-evidence.mjs)

## 目录构建与投稿 · Catalog build and submissions

在项目目录运行 `npm run build:models`，生成 `docs/index.html`、`docs/catalog-v2.json`、兼容版 `docs/catalog-v1.json` 及带目录版本号的快照。GitHub Pages 从参赛仓库 `Durnksoul/eda-interface-check` 的 `pcb-signal-review` 分支 `/docs` 路径发布。

Run `npm run build:models` to generate the site, expanded and compatibility feeds, and revision snapshots. GitHub Pages publishes the `/docs` folder of the `pcb-signal-review` branch in the contest repository. [GitHub Pages publishing sources](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

投稿只包含结构化参数及公开的原厂链接。维护者审核原厂订购行、封装、引脚、电容单位、假设和求解器范围，再把模型加入 `reviewedPartModels`、更新目录版本并跑测试。原厂 PDF 保留为链接。 [目录代码](src/part-model-catalog.mjs) · [回归测试](test/part-model-workflow.test.mjs)

Submissions contain structured parameters and public manufacturer URLs. A maintainer verifies ordering, package, pins, units, assumptions and solver coverage before adding a reviewed record, updating its catalog revision and running the tests. Manufacturer PDFs remain linked at their sources. [Catalog code](src/part-model-catalog.mjs)

## v0.9.15 存储器时序 / Memory timing

| 料号和接法 / Part and pins | 采用的时序 / Timing (ns) |
| --- | --- |
| [ISSI IS62/65WV51216EALL 或 EBLL](https://www.issi.com/WW/pdf/62-65WV51216EALL-BLL.pdf#page=7) · TSOP 44 | 45/55 ns，连续读 tAA 45/55，tOHA 8。写 tPWE 35/40，tSD 28，tHD 0。 |
| [Microchip AT27C256R-45PU / -70PU](https://www.microchip.com/en-us/product/AT27C256R) · 28 PDIP | tACC 45/70，tOH 7。仅连续读，VCC 5 V。 |
| [Winbond W25Q128JV](https://www.winbond.com/hq/support/documentation/?pno=W25Q128JVSIQ) · SIQ/SIM 等八脚映射 | 3.0–3.6 V 标准 Fast Read。tCLQV 6，tCLQX 1.5，tDVCH 1，tCHDX 2。普通 03h 另限 50 MHz。 |
| [ISSI IS42/45S16400J](https://www.issi.com/ww/pdf/42-45s16400j.pdf#page=16) · TSOP II 54 | CL3，tCK 5/6/7，tAC 4.8/5.4/5.4，tOH 2.5/2.5/2.7，输入建立 1.5、保持 0.8。 |

按已核对的主控至存储器焊盘最短铜路径估算时延。假设主控输出在 0 至 2 ns 内，建立 1 ns、保持 0.5 ns，每侧留 0.3 ns，均可修改。固定接地、上拉或缺失的必需信号未核实前，整组不判通过。未模拟电平兼容、负载全波形、刷新调度、读写总线换向及 Quad SPI。以上是时序约束模型，不是 IBIS。
Timing budgets use verified endpoint propagation delays and adjustable controller assumptions. They do not validate voltage compatibility, refresh scheduling, turnaround, Quad SPI or full loaded waveforms.
